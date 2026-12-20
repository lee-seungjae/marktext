import type { Muya } from '@muyajs/core'
import type { Page } from 'playwright'
import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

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
  ['middle', 'head ![alt](image.png) tail'],
  ['leading', '![alt](image.png) tail'],
  ['reverse', 'head ![alt](image.png) tail'],
  ['two', 'head ![a](1.png) mid ![b](2.png) tail']
]) {
  test('select line with image ' + label, async() => {
    const { app, page } = await launchWithMarkdown(line + '\n\nend\n')
    try {
      const first = page.locator('.mu-paragraph-content').first()
      await first.locator('.mu-plain-text').last().click()
      if (label === 'reverse') {
        await page.keyboard.press('Control+End')
        await page.keyboard.press('Home')
        await page.keyboard.press('ArrowLeft')
        await expectCaret(page, line, line.length)
        await page.keyboard.press('Shift+Home')
      } else {
        await page.keyboard.press('Control+Home')
        await page.keyboard.press('Shift+End')
      }
      await page.keyboard.press('x')
      await expectCaret(page, 'x', 1)
      expect((await state(page)).md).toBe('x\n\nend\n')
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
  ['partial', 'alpha bravo\n\ncharlie delta\n'],
  ['upward', 'charlie delta\n\nalpha bravo\n'],
  ['list', '- alpha bravo\n- charlie delta\n'],
  ['quote', '> alpha bravo\n\ncharlie delta\n'],
  ['code', '```js\nalpha bravo\n```\n\ncharlie delta\n'],
  ['language', '```js\nalpha bravo\n```\n\ncharlie delta\n']
]) {
  test('drag from selection edge in ' + label, async() => {
    const { app, page } = await launchWithMarkdown(source)
    try {
      const language = label === 'language'
      const from = language ? page.locator('.mu-language-input').first() : page.locator('.mu-content').filter({ hasText: 'alpha bravo' }).first()
      const to = page.locator('.mu-content').filter({ hasText: 'charlie delta' }).first()
      if (language) await page.locator('.mu-codeblock-content').click()
      await from.click()
      await page.keyboard.press('End')
      await page.keyboard.press(label === 'partial' ? 'Control+Shift+ArrowLeft' : 'Shift+Home')
      const selected = language ? 'js' : label === 'partial' ? 'bravo' : 'alpha bravo'
      expect((await state(page)).selection).toBe(selected)
      const point = await page.evaluate(language => {
        const rect = window.getSelection()?.getRangeAt(0).getBoundingClientRect()
        if (!rect) throw new Error('No selection')
        return { x: rect.right + (language ? -4 : 8), y: rect.top + rect.height / 2 }
      }, language)
      const target = await to.boundingBox()
      if (!target) throw new Error('No drop target')
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      await page.mouse.move(target.x + 150, target.y + target.height / 2, { steps: 10 })
      await page.mouse.up()
      expect(await state(page)).toMatchObject({ selection: selected, md: source })
      await page.keyboard.press('q')
      const text = label === 'partial' ? 'alpha q' : 'q'
      await expectCaret(page, text, text.length)
      expect((await state(page)).md).toBe(source.replace(selected, 'q'))
    } finally {
      await app.close()
    }
  })
}
