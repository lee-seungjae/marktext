import { expect, test } from '@playwright/test'
import type { KeyboardInputEvent } from 'electron'
import type { ElectronApplication, Page } from 'playwright'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { launchElectron, launchWithMarkdown, placeCaretInEditor, sendIpcToRenderer, setSourceMarkdown, waitForEditor } from './helpers'

async function saveWithShortcut(app: ElectronApplication, page: Page) {
  const win = await app.browserWindow(page)
  await win.evaluate((window) => {
    window.focus()
    const modifiers: KeyboardInputEvent['modifiers'] = process.platform === 'darwin' ? ['meta'] : ['control']
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers })
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers })
  })
}

async function pasteBitmap(app: ElectronApplication, page: Page) {
  await app.evaluate(async({ clipboard, nativeImage, ClipboardItem }) => {
    const png = nativeImage.createFromBitmap(Buffer.from([0, 0, 255, 255]), { width: 1, height: 1 }).toPNG()
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
  })
  await page.keyboard.press('ControlOrMeta+v')
}

test('opens a file, edits across modes and saves a clipboard PNG next to the document', async() => {
  const original = 'Hello\r\nWorld\r\n\r\n한글\r\n문단'
  const { app, page, filePath } = await launchWithMarkdown(original)
  try {
    const first = page.locator('.mu-paragraph-content').first()
    await expect(first).toHaveText('Hello World', { useInnerText: true })
    expect(await first.textContent()).toBe('Hello World')
    await saveWithShortcut(app, page)
    await placeCaretInEditor(page)
    expect(readFileSync(filePath, 'utf8')).toBe(original)
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('Next')
    await expect(first).toContainText('Next')
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('Hello World  \r\nNext\r\n\r\n한글\r\n문단')
    await setSourceMarkdown(page, app, 'Source\nmode\n\n한글\n문단')
    await expect.poll(() => first.textContent()).toBe('Source mode')
    await placeCaretInEditor(page)
    await pasteBitmap(app, page)
    await expect.poll(() => first.locator('img').evaluateAll(imgs =>
      imgs.some(img => (img as HTMLImageElement).naturalWidth === 1)
    )).toBe(true)
    await saveWithShortcut(app, page)
    const read = () => readFileSync(filePath, 'utf8')
    await expect.poll(read).toMatch(/^Source mode!\[\]\(assets\/[a-f0-9-]+\.png\)\r\n\r\n한글\r\n문단$/)
    const asset = read().split('(')[1].split(')')[0]
    expect(readFileSync(path.join(path.dirname(filePath), asset)).subarray(1, 4).toString()).toBe('PNG')
  } finally {
    await app.close()
  }
})

test('first bitmap waits for Save As and survives reopening from a Korean path', async() => {
  const directory = test.info().outputPath('한글 저장소')
  mkdirSync(directory, { recursive: true })
  const filePath = path.join(directory, '설계 문서.md')
  const { app, page } = await launchElectron([])
  try {
    await waitForEditor(page)
    await placeCaretInEditor(page)
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async() => {
        process.env.MT_TEST_CANCELED = 'yes'
        return { canceled: true, filePath: '' }
      }
    })
    await pasteBitmap(app, page)
    await expect.poll(() => app.evaluate(() => process.env.MT_TEST_CANCELED)).toBe('yes')
    expect(existsSync(filePath)).toBe(false)
    await expect(page.locator('.mu-editor img')).toHaveCount(0)
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async() => ({ canceled: false, filePath })
    }, filePath)
    await placeCaretInEditor(page)
    await pasteBitmap(app, page)
    await expect(page.locator('.mu-editor img')).toHaveCount(1)
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8').trim()).toMatch(/^!\[\]\(assets\/[a-f0-9-]+\.png\)$/)
  } finally {
    await app.close()
  }
  const reopened = await launchElectron([filePath])
  try {
    await expect(reopened.page.locator('.mu-editor img')).toHaveJSProperty('naturalWidth', 1)
  } finally {
    await reopened.app.close()
  }
})

test('edits a hard break with the keyboard without exposing Markdown spaces', async() => {
  const { app, page, filePath } = await launchWithMarkdown('Hello', { preferences: { endOfLine: 'lf' } })
  try {
    const paragraph = page.locator('.mu-paragraph-content').first()
    const check = async(text: string, markdown: string) => {
      await expect.poll(() => paragraph.textContent()).toBe(text)
      await saveWithShortcut(app, page)
      await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(markdown)
    }
    await placeCaretInEditor(page)
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('World')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('End')
    await page.keyboard.press('Backspace')
    await check('Hell\nWorld', 'Hell  \nWorld')
    await page.keyboard.press('Delete')
    await check('HellWorld', 'HellWorld')
    await page.keyboard.press('Shift+Enter')
    await check('Hell\nWorld', 'Hell  \nWorld')
    await page.keyboard.press('Backspace')
    await check('HellWorld', 'HellWorld')
    await setSourceMarkdown(page, app, 'Hell  \nWorld')
    await check('Hell\nWorld', 'Hell  \nWorld')
    await setSourceMarkdown(page, app, 'Hell \nWorld')
    await check('Hell World', 'Hell \nWorld')
  } finally {
    await app.close()
  }
})

test('repeated Enter saves one paragraph separator and reopens without extra blanks', async() => {
  const { app, page, filePath } = await launchWithMarkdown('A', { preferences: { endOfLine: 'lf' }, windowLayout: { showTabBar: true } })
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    const active = page.locator('.tabs-container > li.active')
    await placeCaretInEditor(page)
    const lines = ['A']
    for (const [count, next] of [[1, 'B'], [2, 'C'], [10, 'D']] as const) {
      for (let i = 0; i < count; i++) await page.keyboard.press('Enter')
      await expect(paragraphs).toHaveText([...lines, ''])
      await expect(active).not.toHaveClass(/unsaved/)
      await saveWithShortcut(app, page)
      await page.keyboard.type(next)
      lines.push(next)
      await expect(paragraphs).toHaveText(lines)
      await saveWithShortcut(app, page)
      await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(lines.join('\n\n'))
      await expect(active).not.toHaveClass(/unsaved/)
    }
    await placeCaretInEditor(page)
    await page.keyboard.press('Home')
    await page.keyboard.press('Enter')
    await expect(paragraphs).toHaveText(['', ...lines])
    await page.locator('.mu-paragraph').first().click()
    await page.keyboard.press('Backspace')
    await expect(paragraphs).toHaveText(lines)
    await expect(active).not.toHaveClass(/unsaved/)
  } finally {
    await app.close()
  }
  const reopened = await launchElectron([filePath])
  try {
    await waitForEditor(reopened.page)
    await expect(reopened.page.locator('.mu-paragraph-content')).toHaveText(['A', 'B', 'C', 'D'])
  } finally {
    await reopened.app.close()
  }
})

test('a temporary paragraph between blocks stays clean and undoable across tabs', async() => {
  const source = 'First\nline\n\n\nSecond\nline\n'
  const { app, page, filePath } = await launchWithMarkdown(source, { windowLayout: { showTabBar: true } })
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    const active = page.locator('.tabs-container > li.active')
    await placeCaretInEditor(page)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(paragraphs).toHaveText(['First line', '', 'Second line'])
    await expect(active).not.toHaveClass(/unsaved/)
    await saveWithShortcut(app, page)
    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'Other')
    await expect(paragraphs).toHaveText(['Other'])
    expect(readFileSync(filePath, 'utf8')).toBe(source)
    await page.locator('.tabs-container > li').first().click()
    await expect(paragraphs).toHaveText(['First line', '', 'Second line'])
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
    await expect(paragraphs).toHaveText(['First line', 'Second line'])
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'redo')
    await expect(paragraphs).toHaveText(['First line', '', 'Second line'])
    await expect(active).not.toHaveClass(/unsaved/)
    await paragraphs.nth(1).click()
    await page.keyboard.type('Middle')
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('First\nline\n\nMiddle\n\nSecond\nline\n')
  } finally {
    await app.close()
  }
})
