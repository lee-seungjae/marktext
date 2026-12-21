import type { Muya } from '@muyajs/core'
import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

for (const backward of [true, false]) {
  test(`deleting a hard break keeps adjacent paragraphs attached with ${backward ? 'word backspace' : 'Delete'}`, async() => {
    const { app, page } = await launchWithMarkdown(backward ? 'a\n' : 'hello\n\n&nbsp;  \n&nbsp;\n\nworld\n')
    try {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      const rows = page.locator('.mu-paragraph-content')
      const row = rows.nth(backward ? 0 : 1)
      await row.click()
      if (!backward) {
        await row.evaluate((el) => {
          const block = (el as HTMLElement & { __MUYA_BLOCK__: { setCursor: (a: number, b: number, force: boolean) => void } }).__MUYA_BLOCK__
          block.setCursor(0, 0, true)
        })
      }
      const keys = backward
        ? ['End', 'Enter', 'Shift+Enter', process.platform === 'darwin' ? 'Alt+Backspace' : 'Control+Backspace', 'Enter']
        : ['Delete']
      for (const key of keys) await page.keyboard.press(key)
      await page.keyboard.press('x')
      expect(errors).toEqual([])
      const texts = backward ? ['a', '', 'x'] : ['hello', 'x', 'world']
      await expect(rows).toHaveText(texts)
      const snapshot = await rows.first().evaluate((el) => {
        const { muya } = (el as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
        const focus = muya.editor.selection.getTextSelection()?.focus
        return [muya.getState(), muya.getMarkdown(true), focus?.block.text, focus?.offset]
      })
      expect(snapshot).toEqual([
        texts.map(text => ({ name: 'paragraph', text })),
        backward ? 'a\n\n&nbsp;\n\nx\n' : 'hello\n\nx\n\nworld\n',
        'x', 1
      ])
    } finally {
      await app.close()
    }
  })
}

for (const action of ['Enter', 'list', 'alert']) {
  test(`word Delete between heading images keeps the next paragraph attached before ${action}`, async() => {
    const { app, page } = await launchWithMarkdown('# a ![foo](b.png)\n\npara\n')
    try {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      const heading = page.locator('h1.mu-atx-heading .mu-content')
      await heading.evaluate((node) => {
        const { muya } = (node as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
        muya.editor.scrollPage?.firstContentInDescendant()?.setCursor(4, 4, true)
      })
      await page.keyboard.insertText('![a](i.png)')
      await page.keyboard.press(process.platform === 'darwin' ? 'Alt+Delete' : 'Control+Delete')
      await expect(heading.locator('.mu-inline-image')).toHaveCount(1)
      await expect(page.locator('.mu-paragraph-content')).toHaveText('para')
      if (action === 'Enter') await page.keyboard.press('Enter')
      else {
        const text = action === 'list' ? '1. one\n2. two\n   - nested\n' : '> [!NOTE]\n> pasted alert\n'
        await app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text)
        await page.keyboard.press('ControlOrMeta+v')
        await expect(page.locator('.mu-container')).toContainText(action === 'list' ? 'nested' : 'pasted alert')
      }
      await page.keyboard.press('x')
      const snapshot = await heading.evaluate((node) => {
        const { muya } = (node as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
        const caret = muya.editor.selection.getTextSelection()?.focus
        return { md: muya.getMarkdown(true), text: caret?.block.text, connected: caret?.block.domNode?.isConnected }
      })
      const body = action === 'list' ? '1. one\n2. two\n   - nestedx' : action === 'alert' ? '> [!NOTE]\n> pasted alertx' : 'x'
      expect(snapshot.md).toBe(`# a ![a](i.png)\n\n${body}\n\npara\n`)
      expect(snapshot.text).toMatch(/x$/)
      expect(snapshot.connected).toBe(true)
      expect(errors).toEqual([])
    } finally {
      await app.close()
    }
  })
}
