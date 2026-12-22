import { expect, test } from '@playwright/test'
import type { KeyboardInputEvent } from 'electron'
import type { ElectronApplication, Page } from 'playwright'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  clickMenuById,
  enterSourceMode,
  exitSourceMode,
  getMarkdownContent,
  launchElectron,
  launchWithMarkdown,
  placeCaretInEditor,
  sendIpcToRenderer,
  setSourceMarkdown,
  waitForEditor
} from './helpers'

async function pressShortcut(app: ElectronApplication, page: Page, keyCode: 'S' | 'U' | 'Z') {
  const win = await app.browserWindow(page)
  await win.evaluate((window, keyCode) => {
    window.focus()
    const modifiers: KeyboardInputEvent['modifiers'] = process.platform === 'darwin' ? ['meta'] : ['control']
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }, keyCode)
}

async function saveWithShortcut(app: ElectronApplication, page: Page) {
  await pressShortcut(app, page, 'S')
}

async function pasteBitmap(app: ElectronApplication, page: Page) {
  await app.evaluate(async({ clipboard, nativeImage, ClipboardItem }) => {
    const png = nativeImage.createFromBitmap(Buffer.from([0, 0, 255, 255]), { width: 1, height: 1 }).toPNG()
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
  })
  await page.keyboard.press('ControlOrMeta+v')
}

test('GitHub defaults render footnotes and both GitHub math forms on first open', async() => {
  const source = '수식 $`a+b`$과 각주[^a]\n\n```math\na+b\n```\n\n[^a]: 각주 내용'
  const { app, page } = await launchWithMarkdown(source)
  try {
    await expect(page.locator('figure.mu-footnote')).toHaveCount(1)
    await expect(page.locator('sup.mu-inline-footnote-identifier')).toHaveCount(1)
    await expect(page.locator('.mu-editor .katex')).toHaveCount(2)
    expect(await getMarkdownContent(page, app)).toBe(source)
  } finally {
    await app.close()
  }
})

test('Ctrl+U saves ins, toggles it off and the toolbar has no color picker', async() => {
  const { app, page, filePath } = await launchWithMarkdown('한글')
  try {
    await placeCaretInEditor(page)
    await page.keyboard.press('Shift+Home')
    await expect(page.locator('.mu-format-picker .item.u')).toBeVisible()
    await expect(page.locator('.mu-format-picker .item.color')).toHaveCount(0)
    await pressShortcut(app, page, 'U')
    await expect(page.locator('.mu-paragraph-content ins')).toHaveText('한글')
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('<ins>한글</ins>')
    await pressShortcut(app, page, 'U')
    await expect(page.locator('.mu-paragraph-content ins')).toHaveCount(0)
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('한글')
  } finally {
    await app.close()
  }
})

test('Ctrl+V preserves HTML underlines and leaves existing Markdown alone', async() => {
  const { app, page, filePath } = await launchWithMarkdown('메모\n\n<u>기존</u>')
  try {
    await placeCaretInEditor(page)
    await app.evaluate(async({ clipboard, ClipboardItem }) => {
      await clipboard.write([new ClipboardItem({
        'text/plain': '신규',
        'text/html': new Blob(['<p><u>신규</u></p>'], { type: 'text/html' })
      })])
    })
    await page.keyboard.press('ControlOrMeta+v')
    await expect(page.locator('.mu-paragraph-content ins')).toHaveText('신규')
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('메모<ins>신규</ins>\n\n<u>기존</u>')
  } finally {
    await app.close()
  }
})

for (const optIn of [false, true]) {
  test(`Korean emphasis follows CommonMark unless CJK compatibility is enabled (opt-in ${optIn})`, async() => {
    const source = '**[확인]**을 누르세요.\n\n[**확인**]을 누르세요.'
    const options = optIn ? { preferences: { cjkEmphasis: true } } : {}
    const { app, page, filePath } = await launchWithMarkdown(source, options)
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await expect(paragraphs.nth(1).locator('strong')).toHaveText('확인')
      await expect(paragraphs.first().locator('strong')).toHaveCount(optIn ? 1 : 0)
      await saveWithShortcut(app, page)
      expect(readFileSync(filePath, 'utf8')).toBe(source)
    } finally {
      await app.close()
    }
  })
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
    await expect.poll(read).toMatch(/^Source mode!\[\]\(note\.assets\/[a-f0-9-]+\.png\)\r\n\r\n한글\r\n문단$/)
    const asset = read().split('(')[1].split(')')[0]
    expect(readFileSync(path.join(path.dirname(filePath), asset)).subarray(1, 4).toString()).toBe('PNG')
  } finally {
    await app.close()
  }
})

test('first bitmap waits for Save As and survives reopening from a Korean path', async() => {
  const directory = test.info().outputPath('한글 저장소')
  mkdirSync(directory, { recursive: true })
  const filePath = path.join(directory, '설계 문서 50% #1 %20.md')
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
    await expect.poll(() => readFileSync(filePath, 'utf8').trim()).toMatch(/^!\[\]\(설계%20문서%2050%25%20%231%20%2520\.assets\/[a-f0-9-]+\.png\)$/)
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
  const { app, page, filePath } = await launchWithMarkdown('Hello')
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

test('native Enter preserves additional blank paragraphs after save and reopen', async() => {
  const { app, page, filePath } = await launchWithMarkdown('A', { windowLayout: { showTabBar: true } })
  const lines = ['A']
  const source = () => lines.map(line => line || '&nbsp;').join('\n\n')
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    const active = page.locator('.tabs-container > li.active')
    await placeCaretInEditor(page)
    for (const [count, next] of [[1, 'B'], [2, 'C'], [3, 'D'], [10, 'E']] as const) {
      for (let i = 0; i < count; i++) await page.keyboard.press('Enter')
      for (let i = 1; i < count; i++) lines.push('')
      await expect(paragraphs).toHaveText([...lines, ''])
      await saveWithShortcut(app, page)
      await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(source())
      await page.keyboard.type(next)
      lines.push(next)
      await expect(paragraphs).toHaveText(lines)
      await saveWithShortcut(app, page)
      await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(source())
      await expect(active).not.toHaveClass(/unsaved/)
    }
    expect(await getMarkdownContent(page, app)).toBe(source())
    await expect(paragraphs).toHaveText(lines)
  } finally {
    await app.close()
  }
  const reopened = await launchElectron([filePath])
  try {
    await waitForEditor(reopened.page)
    const paragraphs = reopened.page.locator('.mu-paragraph-content')
    await expect(paragraphs).toHaveText(lines)
    await paragraphs.nth(2).click()
    await reopened.page.keyboard.insertText('가운데')
    lines[2] = '가운데'
    await saveWithShortcut(reopened.app, reopened.page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(source())
  } finally {
    await reopened.app.close()
  }
})

test('blank paragraphs remain editable and undoable across tabs without changing wrapped text', async() => {
  const source = 'First\nline\n\n\nSecond\nline\n'
  const { app, page, filePath } = await launchWithMarkdown(source, { windowLayout: { showTabBar: true } })
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    const active = page.locator('.tabs-container > li.active')
    await placeCaretInEditor(page)
    await page.keyboard.press('Enter')
    await expect(paragraphs).toHaveText(['First line', '', 'Second line'])
    await expect(active).toHaveClass(/unsaved/)
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('First\nline\n\n&nbsp;\n\nSecond\nline\n')
    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'Other')
    await expect(paragraphs).toHaveText(['Other'])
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

for (const key of ['Enter', 'Shift+Enter']) {
  test(`${key} at EOF keeps the typing position across Ctrl+S, tab and source switches`, async() => {
    const original = '문서\r\n본문'
    const { app, page, filePath } = await launchWithMarkdown(original, { windowLayout: { showTabBar: true } })
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await placeCaretInEditor(page)
      await page.keyboard.press(key)
      const expected = key === 'Enter' ? ['문서 본문', ''] : ['문서 본문\n']
      await expect.poll(() => paragraphs.allTextContents()).toEqual(expected)
      await saveWithShortcut(app, page)
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'Other')
      await expect(paragraphs).toHaveText(['Other'])
      await page.locator('.tabs-container > li').first().click()
      await expect.poll(() => paragraphs.allTextContents()).toEqual(expected)
      expect(await getMarkdownContent(page, app)).toBe('문서\n본문')
      await expect.poll(() => paragraphs.allTextContents()).toEqual(expected)
      expect(readFileSync(filePath, 'utf8')).toBe(original)
      await page.keyboard.insertText('다음')
      await saveWithShortcut(app, page)
      const saved = key === 'Enter' ? '문서\r\n본문\r\n\r\n다음' : '문서 본문  \r\n다음'
      await expect.poll(() => readFileSync(filePath, 'utf8')).toBe(saved)
    } finally {
      await app.close()
    }
  })
}

test('deleting a middle line and typing into it after a tab switch keeps one paragraph', async() => {
  const { app, page, filePath } = await launchWithMarkdown('A  \r\nedit  \r\nB', { windowLayout: { showTabBar: true } })
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    await placeCaretInEditor(page)
    for (const key of ['Control+Home', 'ArrowDown', 'Home', 'Shift+End', 'Backspace']) {
      await page.keyboard.press(key)
    }
    await expect.poll(() => paragraphs.allTextContents()).toEqual(['A\n\nB'])
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('A  \r\n&nbsp;  \r\nB')
    await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'Other')
    await expect(paragraphs).toHaveText(['Other'])
    await page.locator('.tabs-container > li').first().click()
    await expect.poll(() => paragraphs.allTextContents()).toEqual(['A\n\nB'])
    await page.keyboard.insertText('사이')
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('A  \r\n사이  \r\nB')
  } finally {
    await app.close()
  }
})

test('a source caret move or edit takes precedence over the unfinished final line', async() => {
  const { app, page, filePath } = await launchWithMarkdown('A')
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    await placeCaretInEditor(page)
    await page.keyboard.press('Shift+Enter')
    await enterSourceMode(page, app)
    await page.keyboard.press('ControlOrMeta+Home')
    await exitSourceMode(page, app)
    await page.keyboard.type('X')
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('XA')
    await placeCaretInEditor(page)
    await page.keyboard.press('Enter')
    await setSourceMarkdown(page, app, 'XA\n\n&nbsp;\n\nB')
    await expect(paragraphs).toHaveText(['XA', '', 'B'])
    await paragraphs.nth(1).click()
    await page.keyboard.type('Y')
    await saveWithShortcut(app, page)
    await expect.poll(() => readFileSync(filePath, 'utf8')).toBe('XA\n\nY\n\nB')
  } finally {
    await app.close()
  }
})

for (const key of ['Delete', 'Backspace']) {
  test(`${key} removes the blank above a heading without changing the nested list`, async() => {
    const body = '## asdf f\n\n- 하나\n  - 둘\n- 셋\n- 넷\n'
    const { app, page, filePath } = await launchWithMarkdown('&nbsp;\n\n' + body)
    try {
      const heading = page.locator('.mu-container h2 .mu-atxheading-content')
      const paragraphs = page.locator('.mu-container .mu-paragraph-content')
      await expect(paragraphs).toHaveCount(5)
      if (key === 'Delete') {
        await paragraphs.first().click()
      } else {
        await heading.click()
        await page.keyboard.press('Home')
      }
      await page.keyboard.press(key)
      await expect(paragraphs).toHaveCount(4)
      await expect(heading).toContainText('asdf f')
      await pressShortcut(app, page, 'Z')
      await expect(paragraphs).toHaveCount(5)
      await clickMenuById(app, 'redoMenuItem')
      await expect(paragraphs).toHaveCount(4)
      await page.keyboard.insertText('새')
      await expect(heading).toContainText('새asdf f')
      await saveWithShortcut(app, page)
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', ''))
        .toBe(body.replace('asdf', '새asdf'))
    } finally {
      await app.close()
    }
  })
}

for (const [kind, source, selector, expected] of [
  ['ATX', '# title\n', '.mu-atxheading-content', '# titlexy\n'],
  ['Setext', 'title\n=====\n', '.mu-setextheading-content', 'titlexy\n=====\n']
]) {
  test(kind + ' heading keeps the caret through Tab and Shift+Tab', async() => {
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const heading = page.locator(selector).first()
      await heading.click()
      await page.keyboard.press('End')
      for (const [key, letter] of [['Tab', 'x'], ['Shift+Tab', 'y']]) {
        await page.keyboard.press(key)
        await expect(page.locator('.mu-editor')).toBeFocused()
        await page.keyboard.press(letter)
      }
      await expect(heading).toContainText('titlexy')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
    } finally {
      await app.close()
    }
  })
}

test('code language keeps the caret through Tab and Shift+Tab', async() => {
  const { app, page, filePath } = await launchWithMarkdown('```js\nbody\n```\n')
  try {
    await page.locator('.mu-codeblock-content').first().click()
    const language = page.locator('.mu-language-input').first()
    for (const [key, expected] of [['Tab', 'jsx'], ['Shift+Tab', 'jsxx']]) {
      await language.click()
      await page.keyboard.press('End')
      await page.keyboard.press(key)
      await page.keyboard.press('x')
      await expect(language).toHaveText(expected)
      await page.keyboard.press('Escape')
    }
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('```jsxx\nbody\n```\n')
  } finally {
    await app.close()
  }
})

test('code language commits IME text once and keeps focus after composition', async() => {
  const { app, page, filePath } = await launchWithMarkdown('```\nbody\n```\n')
  try {
    await page.locator('.mu-codeblock-content').first().click()
    const language = page.locator('.mu-language-input').first()
    await language.click()
    const session = await page.context().newCDPSession(page)
    for (const text of ['ㅎ', '하', '한']) {
      await session.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
    }
    await session.send('Input.insertText', { text: '한' })
    await session.detach()
    await expect(language).toHaveText('한')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('x')
    await expect(language).toHaveText('한x')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('```한x\nbody\n```\n')
  } finally {
    await app.close()
  }
})

test('IME removes a range from code through a following paragraph at composition start', async() => {
  const source = '```\n가나\n```\n\n다라\n'
  const { app, page, filePath } = await launchWithMarkdown(source)
  try {
    const session = await page.context().newCDPSession(page)
    const code = page.locator('.mu-codeblock-content').first()
    const paragraph = page.locator('.mu-paragraph-content').first()
    for (const cancel of [true, false]) {
      await code.click()
      await page.evaluate(reverse => {
        const leaf = (selector: string) => {
          const node = document.querySelector(selector)
          const text = node && document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode()
          if (!text) throw new Error('Missing selection endpoint')
          return text
        }
        const a = leaf('.mu-codeblock-content')
        const b = leaf('.mu-paragraph-content')
        window.getSelection()?.setBaseAndExtent(reverse ? b : a, 1, reverse ? a : b, 1)
        document.dispatchEvent(new Event('selectionchange'))
      }, cancel)
      for (const text of ['ㅎ', '하', '한']) {
        await session.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
      }
      await expect(code).toHaveText('가한라')
      await expect(paragraph).toHaveCount(0)
      if (cancel) {
        await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
        await expect(code).toHaveText('가라')
        await clickMenuById(app, 'undoMenuItem')
        await expect(code).toHaveText('가나')
        await expect(paragraph).toHaveText('다라')
      } else {
        await session.send('Input.insertText', { text: '한' })
        await expect(code).toHaveText('가한라')
        await expect(paragraph).toHaveCount(0)
      }
    }
    await session.detach()
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('```\n가한라\n```\n')
    await clickMenuById(app, 'undoMenuItem')
    await expect(code).toHaveText('가나')
    await expect(paragraph).toHaveText('다라')
  } finally {
    await app.close()
  }
})

test('an empty slash search cannot execute the previous command', async() => {
  const { app, page } = await launchWithMarkdown('\n')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.locator('.mu-paragraph-content').first().click()
    await page.keyboard.type('/zzzzzzz')
    await expect(page.locator('.no-result').first()).toBeVisible()
    for (const key of ['ArrowUp', 'ArrowDown', 'Tab', 'Enter']) await page.keyboard.press(key)
    await page.keyboard.press('x')
    await expect(page.locator('.mu-container')).toContainText('/zzzzzzz')
    await expect(page.locator('.mu-container')).toContainText('x')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('typing over text and a trailing image preserves the replacement and undo', async() => {
  const source = '가나 ![sample](missing.png)\n\n다음\n'
  const { app, page, filePath } = await launchWithMarkdown(source)
  try {
    const first = page.locator('.mu-paragraph-content').first()
    await expect(first.locator('.mu-inline-image')).toHaveCount(1)
    for (const backward of [true, false]) {
      await first.locator('.mu-plain-text').first().click()
      await first.evaluate((node, reverse) => {
        const text = node.querySelector('.mu-plain-text')?.firstChild
        const end = node.childNodes.length
        const selection = window.getSelection()
        if (!selection || !text) throw new Error('Missing image selection endpoints')
        if (reverse) selection.setBaseAndExtent(node, end, text, 0)
        else selection.setBaseAndExtent(text, 0, node, end)
        document.dispatchEvent(new Event('selectionchange'))
      }, backward)
      await page.keyboard.press('x')
      await expect(first).toHaveText('x')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('x\n\n다음\n')
      await clickMenuById(app, 'undoMenuItem')
      await expect(first.locator('.mu-inline-image')).toHaveCount(1)
      await expect(first).toContainText('가나')
    }
  } finally {
    await app.close()
  }
})

test('HTML-only clipboard paste preserves explicit breaks and list structure', async() => {
  const { app, page, filePath } = await launchWithMarkdown('앞\n')
  try {
    await page.locator('.mu-paragraph-content').first().click()
    await page.keyboard.press('End')
    await app.evaluate(({ clipboard, ClipboardItem }) => clipboard.write([
      new ClipboardItem({ 'text/html': '<p>붙임<br>글자</p><ul><li>항목</li></ul>' })
    ]))
    await page.keyboard.press('ControlOrMeta+v')
    await expect(page.locator('.mu-container li')).toHaveText('항목')
    await page.keyboard.press('x')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('앞붙임  \n글자\n\n- 항목x\n')
    await clickMenuById(app, 'undoMenuItem')
    await expect(page.locator('.mu-container li')).toHaveText('항목')
    await clickMenuById(app, 'undoMenuItem')
    await expect(page.locator('.mu-paragraph-content')).toHaveText(['앞'])
  } finally {
    await app.close()
  }
})

test('a selection above a pasted footnote cannot end in its identifier', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- [ ] 가나\n  - [x] 다라\n- [ ] 마바\n')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    const labels = page.locator('li .mu-paragraph-content')
    await labels.last().click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await app.evaluate(({ clipboard }) => clipboard.writeText('각주[^1]\n\n[^1]: 정의\n'))
    await page.keyboard.press('ControlOrMeta+v')
    await expect(page.locator('.mu-footnote .mu-paragraph-content')).toHaveText('정의바')
    await page.keyboard.press('Shift+ArrowUp')
    expect(await page.evaluate(() => {
      const selection = window.getSelection()
      return selection?.focusNode?.parentElement?.closest('.mu-content') != null && selection.toString().includes('정의')
    })).toBe(true)
    await page.keyboard.press('Delete')
    await page.keyboard.press('x')
    await expect(labels.first()).toHaveText('가나')
    await expect(labels.last()).toHaveText(/x바$/)
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8')).toMatch(/x바\r?\n$/)
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
