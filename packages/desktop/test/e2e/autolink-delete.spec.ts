import type { Muya } from '@muyajs/core'
import { expect, test } from '@playwright/test'
import { launchWithMarkdown, sendIpcToRenderer } from './helpers'

for (const [text, select, remove] of [
  ['https://example.com', 'Shift+ArrowUp', 'Backspace'],
  ['alpha https://example.com', 'Shift+Home', 'Delete'],
  ['www.example.com', 'selectAll', 'Backspace'],
  ['ftp://example.com', 'Shift+ArrowUp', 'Backspace']
]) {
  test(`typing after deleting a paragraph ending in ${text}`, async() => {
    const { app, page } = await launchWithMarkdown(text + '\n')
    try {
      const paragraph = page.locator('.mu-paragraph-content')
      const snapshot = () => paragraph.evaluate((node) => {
        const { muya } = (node as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
        const caret = muya.editor.selection.getTextSelection()
        return {
          blocks: muya.getState(),
          markdown: muya.getMarkdown(true),
          offset: caret?.focus.offset,
          inside: caret?.isCollapsed && caret.focus.block.domNode === node && node.contains(window.getSelection()?.focusNode ?? null)
        }
      })
      const expected = (value: string) => ({
        blocks: [{ name: 'paragraph', text: value }],
        markdown: value ? value + '\n' : '',
        offset: value.length,
        inside: true
      })
      await paragraph.click()
      await page.keyboard.press('End')
      if (select === 'selectAll') await sendIpcToRenderer(app, 'mt::editor-edit-action', 'selectAll')
      else await page.keyboard.press(select)
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(text)
      await page.keyboard.press(remove)
      await expect(paragraph).toHaveCount(1)
      expect(await snapshot()).toEqual(expected(''))
      await page.keyboard.type('ab')
      expect(await snapshot()).toEqual(expected('ab'))
    } finally {
      await app.close()
    }
  })
}
