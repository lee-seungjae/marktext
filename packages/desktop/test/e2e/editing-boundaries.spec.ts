import type { Muya } from '@muyajs/core'
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { expect, test } from '@playwright/test'
import { clickMenuById, getMarkdownContent, launchWithMarkdown, sendIpcToRenderer } from './helpers'

const state = (page: Page) => page.locator('.mu-content').first().evaluate(node => {
  const { muya } = (node as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
  muya.flush()
  const range = muya.editor.selection.getTextSelection()
  return {
    md: muya.getMarkdown(true).replaceAll('\r', ''),
    text: range?.focus.block.text,
    offset: range?.focus.offset,
    anchored: range?.isCollapsed && range.focus.block.domNode?.contains(window.getSelection()?.focusNode ?? null),
    composing: muya.editor.isComposing,
    selection: window.getSelection()?.toString()
  }
})

const expectCaret = async(page: Page, text: string, offset: number) => {
  await expect.poll(() => state(page)).toMatchObject({ text, offset, anchored: true, composing: false })
}

for (const action of ['commit', 'cancel', 'word', 'selected word', 'forward word']) {
  test('IME at ' + action, async() => {
    const image = action === 'commit' || action === 'cancel'
    const first = image ? '가나 ![sample](missing.png)' : '가나'
    const { app, page } = await launchWithMarkdown(first + '\n\n다라\n')
    try {
      await page.locator('.mu-paragraph-content').first().click({ position: { x: 2, y: 8 } })
      await page.keyboard.press('End')
      if (image) await page.keyboard.press('ArrowRight')
      await expectCaret(page, first, first.length)
      if (action === 'selected word') await page.keyboard.press('Shift+Home')
      const session = await page.context().newCDPSession(page)
      await session.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 })
      if (!image) await page.keyboard.press(action === 'forward word' ? 'Control+Delete' : 'Control+Backspace')
      if (action === 'cancel') {
        await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      } else {
        await session.send('Input.insertText', { text: '한' })
      }
      await session.detach()
      await page.keyboard.press('x')
      const expected = (action === 'selected word' ? '' : first) + (action === 'cancel' ? 'x' : '한x')
      await expectCaret(page, expected, expected.length)
      expect((await state(page)).md).toBe(expected + '\n\n다라\n')
      if (action === 'word' && process.platform !== 'darwin') {
        await page.keyboard.type(' test')
        await page.keyboard.press('Control+Backspace')
        await expectCaret(page, expected + ' ', expected.length + 1)
      }
    } finally {
      await app.close()
    }
  })
}

for (const [label, line] of [
  ['link', 'head [link](https://example.com) tail'],
  ['math', 'head $x+y$ tail'],
  ['image placeholder', 'head ![alt](missing.png) tail'],
  ['wrapped text', 'head '.repeat(80) + '![alt](missing.png) tail']
]) {
  test('Shift+Home and Shift+End follow visual line boundaries with ' + label, async() => {
    const { app, page } = await launchWithMarkdown(line + '\n')
    try {
      const first = page.locator('.mu-paragraph-content').first()
      await first.locator('.mu-plain-text').last().click()
      for (const [start, key] of [['Home', 'End'], ['End', 'Home']]) {
        await page.keyboard.press('Control+' + start)
        await page.keyboard.press(key)
        const expected = (await state(page)).offset
        expect(expected).toBeDefined()
        await page.keyboard.press('Control+' + start)
        await page.keyboard.press('Shift+' + key)
        const result = await state(page)
        expect(result.offset).toBe(expected)
        expect(result.selection).not.toBe('')
        expect(result.md).toBe(line + '\n')
      }
    } finally {
      await app.close()
    }
  })
}

for (const target of ['code', 'language', 'plain fallback']) {
  test('HTML clipboard in ' + target, async() => {
    const { app, page } = await launchWithMarkdown('```js\ncode\n```\n')
    try {
      const language = target === 'language'
      await page.locator('.mu-codeblock-content').first().click()
      if (language) await page.locator('.mu-language-input').first().click()
      await page.keyboard.press('End')
      if (language) await page.keyboard.press('Shift+Home')
      await app.evaluate(({ clipboard, ClipboardItem }, target) => clipboard.write([new ClipboardItem({
        'text/html': target === 'language' ? '<b>ts</b>' : '<p>붙임<br>글자</p>',
        ...(target === 'plain fallback' ? { 'text/plain': 'literal' } : {})
      })]), target)
      await page.keyboard.press('ControlOrMeta+v')
      const text = language ? 'ts' : target === 'code' ? 'code붙임\n글자' : 'codeliteral'
      await expect.poll(async() => (await state(page)).text).toBe(text)
      await page.keyboard.press('z')
      await expectCaret(page, text + 'z', text.length + 1)
      expect((await state(page)).md).toBe(language ? '```tsz\ncode\n```\n' : '```js\n' + text + 'z\n```\n')
    } finally {
      await app.close()
    }
  })
}

for (const [label, source] of [
  ['paragraph', 'alpha bravo\n\ncharlie delta\n'],
  ['language', '```js\nalpha bravo\n```\n\ncharlie delta\n']
]) {
  test('drag from ' + (label === 'language' ? 'selected language text' : 'paragraph whitespace starts a new selection'), async() => {
    const { app, page } = await launchWithMarkdown(source)
    try {
      const language = label === 'language'
      const from = language ? page.locator('.mu-language-input').first() : page.locator('.mu-content').filter({ hasText: 'alpha bravo' }).first()
      const to = page.locator('.mu-content').filter({ hasText: 'charlie delta' }).first()
      if (language) await page.locator('.mu-codeblock-content').click()
      await from.click()
      await page.keyboard.press('End')
      await page.keyboard.press('Shift+Home')
      const selected = language ? 'js' : 'alpha bravo'
      expect((await state(page)).selection).toBe(selected)
      const point = await page.evaluate(language => {
        const rect = window.getSelection()?.getRangeAt(0).getBoundingClientRect()
        if (!rect) throw new Error('No selection')
        return { x: rect.right + (language ? -4 : 112), y: rect.top + rect.height / 2 }
      }, language)
      const target = await to.boundingBox()
      if (!target) throw new Error('No drop target')
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      await page.mouse.move(target.x + 150, target.y + target.height / 2, { steps: 10 })
      await page.mouse.up()
      const result = await state(page)
      expect(result.md).toBe(source)
      expect(result.selection?.trim()).toBe(language ? 'js' : 'charlie delta')
      if (language) {
        await page.keyboard.press('q')
        await expectCaret(page, 'q', 1)
        expect((await state(page)).md).toBe(source.replace(selected, 'q'))
      }
    } finally {
      await app.close()
    }
  })
}

for (const mode of ['partial', 'whole', 'forward', 'backward', 'all', 'cell']) {
  test('IME removes selected text before commit — ' + mode, async() => {
    const multi = ['forward', 'backward', 'all'].includes(mode)
    const whole = mode === 'whole' || mode === 'all'
    const cell = mode === 'cell'
    const source = cell ? '| alpha bravo charlie | b |\n| --- | --- |\n| c | d |'
      : multi ? 'alpha bravo\n\nmiddle\n\ndelta charlie' : 'alpha bravo charlie'
    const { app, page } = await launchWithMarkdown(source + '\n')
    try {
      const blocks = page.locator(cell ? '.mu-table-cell-content' : '.mu-paragraph-content')
      await blocks.first().click()
      if (mode === 'all') {
        // The first invocation selects the paragraph, the second the document.
        await sendIpcToRenderer(app, 'mt::editor-edit-action', 'selectAll')
        await expect.poll(async() => (await state(page)).selection).toBe('alpha bravo')
        await sendIpcToRenderer(app, 'mt::editor-edit-action', 'selectAll')
        await expect.poll(async() => (await state(page)).selection).toContain('delta charlie')
      } else {
        await blocks.evaluateAll((nodes, mode) => {
          const leaf = (node: Element) => document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode()!
          const a = leaf(nodes[0])
          const b = leaf(mode === 'cell' ? nodes[0] : nodes[nodes.length - 1])
          const start = mode === 'whole' ? 0 : 6
          const end = mode === 'whole' ? 19 : a === b ? 11 : 5
          if (mode === 'backward') window.getSelection()!.setBaseAndExtent(b, end, a, start)
          else window.getSelection()!.setBaseAndExtent(a, start, b, end)
          document.dispatchEvent(new Event('selectionchange'))
        }, mode)
      }
      const ime = await page.context().newCDPSession(page)
      const compose = (text: string) => ime.send('Input.imeSetComposition', {
        text, selectionStart: text.length, selectionEnd: text.length
      })
      const result = (s: string) => whole ? s : 'alpha ' + s + ' charlie'
      const offset = whole ? 0 : 6
      await compose('하')
      await expect(blocks.first()).toHaveText(result('하'))
      await expect(blocks).toHaveCount(cell ? 4 : 1)
      expect((await state(page)).md).not.toContain('bravo')
      if (mode === 'partial') {
        // Hold the preedit beyond the ordinary typing undo group.
        await page.waitForTimeout(1100)
      }
      await ime.send('Input.insertText', { text: '한' })
      await expectCaret(page, result('한'), offset + 1)
      await expect(blocks.first()).toHaveText(result('한'))
      await clickMenuById(app, 'undoMenuItem')
      await expect.poll(async() => (await state(page)).md).toContain('bravo')
      await expect(blocks).toHaveCount(cell ? 4 : multi ? 3 : 1)
      await clickMenuById(app, 'redoMenuItem')
      await expectCaret(page, result('한'), offset + 1)
      await compose('그')
      await ime.send('Input.insertText', { text: '글' })
      await page.keyboard.press('x')
      await expectCaret(page, result('한글x'), offset + 3)
      expect((await state(page)).md).toContain(result('한글x'))
    } finally {
      await app.close()
    }
  })
}

test('IME cancellation leaves the deleted range empty for the next syllables', async() => {
  const { app, page } = await launchWithMarkdown('alpha bravo charlie\n')
  try {
    const p = page.locator('.mu-paragraph-content').first()
    await p.click()
    await page.keyboard.press('Home')
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight')
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight')
    expect((await state(page)).selection).toBe('bravo')
    const ime = await page.context().newCDPSession(page)
    const compose = (text: string) => ime.send('Input.imeSetComposition', {
      text, selectionStart: text.length, selectionEnd: text.length
    })
    await compose('하')
    await expect(p).toHaveText('alpha 하 charlie')
    await compose('')
    await expectCaret(page, 'alpha  charlie', 6)
    expect((await state(page)).md).toBe('alpha  charlie\n')
    await compose('하')
    await ime.send('Input.insertText', { text: '한' })
    await compose('그')
    await ime.send('Input.insertText', { text: '글' })
    await page.keyboard.press('x')
    await expectCaret(page, 'alpha 한글x charlie', 9)
    expect((await state(page)).md).toBe('alpha 한글x charlie\n')
  } finally {
    await app.close()
  }
})

for (const action of ['undo', 'menu undo', 'paste', 'double paste', 'cancel after undo', 'cancel after paste']) {
  test('IME on the last empty paragraph survives ' + action, async() => {
    const { app, page, filePath } = await launchWithMarkdown('가나다\n')
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await paragraphs.first().click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await expectCaret(page, '', 0)
      const paste = action.endsWith('paste')
      const cancel = action.startsWith('cancel')
      if (paste) await app.evaluate(({ clipboard }) => clipboard.writeText('붙임'))
      const ime = await page.context().newCDPSession(page)
      await ime.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 })
      if (action === 'menu undo') await clickMenuById(app, 'undoMenuItem')
      else await page.keyboard.press(paste ? 'ControlOrMeta+v' : 'ControlOrMeta+z')
      if (action === 'double paste') {
        await app.evaluate(({ clipboard }) => clipboard.writeText('둘'))
        await page.keyboard.press('ControlOrMeta+v')
      }
      if (cancel) await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      else await ime.send('Input.insertText', { text: '한' })
      await ime.detach()
      const committed = (cancel ? '' : '한') + (paste ? '붙임' : '') + (action === 'double paste' ? '둘' : '')
      await expectCaret(page, committed, committed.length)
      await page.keyboard.press('x')
      await expectCaret(page, committed + 'x', committed.length + 1)
      await expect(paragraphs).toHaveText(['가나다', committed + 'x'])
      const expected = '가나다\n\n' + committed + 'x'
      expect((await getMarkdownContent(page, app)).trimEnd()).toBe(expected)
      await paragraphs.last().click()
      await page.keyboard.press('End')
      await page.keyboard.press('y')
      await expectCaret(page, committed + 'xy', committed.length + 2)
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected + 'y\n')
    } finally {
      await app.close()
    }
  })
}
