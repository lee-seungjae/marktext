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
