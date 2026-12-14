import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { launchElectron, launchWithMarkdown, placeCaretInEditor, sendIpcToRenderer, setSourceMarkdown, waitForEditor } from './helpers'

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
    await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
    await placeCaretInEditor(page)
    expect(readFileSync(filePath, 'utf8')).toBe(original)
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('Next')
    await expect(first).toContainText('Next')
    await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('Hello World  \r\nNext\r\n\r\n한글\r\n문단')
    await setSourceMarkdown(page, app, 'Source\nmode\n\n한글\n문단')
    await expect.poll(() => first.textContent()).toBe('Source mode')
    await placeCaretInEditor(page)
    await pasteBitmap(app, page)
    await expect.poll(() => first.locator('img').evaluateAll(imgs =>
      imgs.some(img => (img as HTMLImageElement).naturalWidth === 1)
    )).toBe(true)
    await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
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
    await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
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
