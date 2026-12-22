import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { clickMenuById, launchWithMarkdown } from './helpers'

const source = '- A\n- B\n  - 다섯\n  - 여섯\n- D\n'
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

for (const mode of ['join', 'replace', 'paste', 'refill', 'copy', 'compose', 'cancel', 'compose-single', 'cancel-single'] as const) {
  test('nested list ' + mode, async() => {
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await expect(paragraphs).toHaveCount(5)
      const join = mode === 'join'
      await paragraphs.nth(join ? 0 : 2).click()
      await paragraphs.evaluateAll((nodes, mode) => {
        const selection = window.getSelection()
        if (!selection) throw new Error('Missing editor selection')
        const text = (index: number) => {
          const leaf = document.createTreeWalker(nodes[index], NodeFilter.SHOW_TEXT).nextNode()
          if (!leaf) throw new Error('Missing list text')
          return leaf
        }
        if (mode === 'join') {
          selection.collapse(text(0), 1)
        } else {
          const last = mode === 'refill' || mode.endsWith('-single') ? 2 : 3
          selection.setBaseAndExtent(text(2), 0, text(last), 2)
        }
        document.dispatchEvent(new Event('selectionchange'))
      }, mode)
      const press = (key: string) => page.keyboard.press(key)
      let expected = source
      if (join) {
        await press('Shift+ArrowRight')
        await press('Delete')
        expected = source.replace('A\n- B', 'AB')
      } else if (mode === 'replace') {
        await press('x')
        expected = source.replace('다섯\n  - 여섯', 'x')
      } else if (mode.startsWith('compose') || mode.startsWith('cancel')) {
        const session = await page.context().newCDPSession(page)
        const compose = (text: string) => session.send('Input.imeSetComposition', {
          text, selectionStart: text.length, selectionEnd: text.length
        })
        for (const text of ['ㅎ', '하', '한']) await compose(text)
        if (mode.startsWith('compose')) {
          await session.send('Input.insertText', { text: '한' })
          expected = source.replace(mode === 'compose-single' ? '다섯' : '다섯\n  - 여섯', '한')
        } else {
          await compose('')
          await expect(paragraphs.nth(2)).toHaveText('')
          await press('x')
          expected = source.replace(mode === 'cancel-single' ? '다섯' : '다섯\n  - 여섯', 'x')
        }
        await session.detach()
      } else if (mode === 'refill') {
        await press('Backspace')
        await expect(page.locator('.mu-container ul.mu-tight-list')).toHaveCount(2)
        await clickMenuById(app, 'fileSaveMenuItem')
        await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(source.replace('다섯', '&nbsp;'))
        await page.keyboard.insertText('다섯')
      } else {
        if (mode === 'copy') {
          await press(mod + '+c')
          await expect.poll(() => app.evaluate(async({ clipboard }) =>
            (await clipboard.readText()).replaceAll('\r', '')
          )).toBe('- 다섯\n- 여섯\n')
        } else {
          await app.evaluate(({ clipboard }) => clipboard.writeText('- a\n\n- b\n'))
          expected = source.replace('다섯', 'a').replace('여섯', 'b')
        }
        await press(mod + '+v')
      }
      const rows = page.locator('.mu-container li')
      const labels = (markdown: string) => markdown.trimEnd().split('\n').map(s => s.replace(/^ *- /, ''))
      const check = async(markdown: string) => {
        await expect(paragraphs).toHaveText(labels(markdown))
        await expect(page.locator('.mu-container ul.mu-tight-list')).toHaveCount(2)
        await expect(rows.locator(':scope > ul').first().locator(':scope > li')).toHaveCount(
          markdown.split('\n  - ').length - 1
        )
        await clickMenuById(app, 'fileSaveMenuItem')
        await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(markdown)
      }
      await check(expected)
      if (expected !== source) {
        await clickMenuById(app, 'undoMenuItem')
        if (mode.startsWith('cancel')) {
          // Typing after cancellation is a separate edit from the deletion.
          await expect(paragraphs.nth(2)).toHaveText('')
          await clickMenuById(app, 'undoMenuItem')
        }
        await check(source)
        await clickMenuById(app, 'redoMenuItem')
        if (mode.startsWith('cancel')) {
          await expect(paragraphs.nth(2)).toHaveText('')
          await clickMenuById(app, 'redoMenuItem')
        }
        await check(expected)
      }
    } finally {
      await app.close()
    }
  })
}

for (const marker of ['-', '*']) {
  test(`typing across the checkbox boundary keeps the new ${marker} item attached`, async() => {
    const source = `- parent\n  ${marker} label\n  - [ ] task\n`
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await expect(paragraphs).toHaveCount(3)
      await paragraphs.nth(1).click()
      // Start at a known text offset. Platform line-end shortcuts can
      // cross the checkbox before the Shift+Right under test.
      await paragraphs.nth(1).evaluate(node => {
        const label = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode()
        if (label?.textContent !== 'label') throw new Error('Missing list label')
        window.getSelection()!.collapse(label, label.textContent.length)
        document.dispatchEvent(new Event('selectionchange'))
      })
      await page.keyboard.press('Shift+ArrowRight')
      await page.keyboard.press('x')
      await page.keyboard.press('Enter')
      await page.keyboard.press('y')
      await expect(paragraphs).toHaveText(['parent', 'labelx', 'y', 'task'])
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(
        source.replace('label', `labelx\n  ${marker} y`)
      )
    } finally {
      await app.close()
    }
  })
}
