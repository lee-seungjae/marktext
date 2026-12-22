import type { Muya } from '@muyajs/core'
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { clickMenuById, launchWithMarkdown, sendIpcToRenderer } from './helpers'

const markdown = '| alpha | bravo |\n| --- | --- |\n| charlie | delta |\n'

test('table selection supports typing, IME cancellation and Select All escalation', async() => {
  const { app, page } = await launchWithMarkdown(markdown)
  try {
    const cells = page.locator('td.mu-table-cell')
    const selected = page.locator('.mu-table-cell-selected')
    const selectAll = () => page.keyboard.press('ControlOrMeta+a')
    await cells.first().click()
    await page.keyboard.press('Home')
    await selectAll()
    await expect(selected).toHaveCount(1)
    await page.keyboard.type('xy')
    await expect(cells).toHaveText(['xy', 'bravo', 'charlie', 'delta'])

    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'selectAll')
    await expect(selected).toHaveCount(1)
    const ime = await page.context().newCDPSession(page)
    const compose = (text: string) =>
      ime.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length
      })
    await compose('ㅎ')
    await expect(cells.first()).toHaveText('ㅎ')
    await compose('')
    await expect(selected).toHaveCount(0)
    await expect(cells.first()).toHaveText('')
    await page.keyboard.press('z')
    await expect(cells.first()).toHaveText('z')
    await selectAll()
    await compose('ㅎ')
    await ime.send('Input.insertText', { text: '한' })
    await expect(cells.first()).toHaveText('한')

    await selectAll()
    await expect(selected).toHaveCount(1)
    await selectAll()
    await expect(selected).toHaveCount(4)
    await page.keyboard.press('x')
    await compose('ㅎ')
    await ime.send('Input.insertText', { text: '한' })
    await expect(selected).toHaveCount(4)
    await expect(cells).toHaveText(['한', 'bravo', 'charlie', 'delta'])
    await selectAll()
    await expect(selected).toHaveCount(0)
    await page.keyboard.press('z')
    await expect(page.locator('.mu-paragraph-content')).toHaveText('z')
  } finally {
    await app.close()
  }
})

test('Tab and Shift+Tab enter opposite corners after a diagonal drag', async() => {
  const { app, page } = await launchWithMarkdown(markdown)
  try {
    const cells = page.locator('td.mu-table-cell')
    const selected = page.locator('.mu-table-cell-selected')
    await cells.nth(1).click()
    await page.keyboard.press('ControlOrMeta+a')
    await expect(selected).toHaveCount(1)
    await page.keyboard.press('Shift+Tab')
    await expect(selected).toHaveCount(0)
    await page.keyboard.press('y')
    await expect(cells.nth(1)).toHaveText('ybravo')
    await page.keyboard.press('Tab')
    await page.keyboard.press('z')
    await expect(cells.nth(2)).toHaveText('zcharlie')

    for (const key of ['Escape', 'Tab', 'Shift+Tab']) {
      await cells.nth(2).hover()
      await page.mouse.down()
      await cells.nth(1).hover()
      await page.mouse.up()
      await expect(selected).toHaveCount(4)
      await page.keyboard.press(key)
      await expect(selected).toHaveCount(0)
      await expect(page.locator('.mu-editor')).toBeFocused()
      if (key !== 'Escape') await page.keyboard.press('x')
    }
    await expect(cells).toHaveText(['xalpha', 'ybravo', 'zcharlie', 'xdelta'])
  } finally {
    await app.close()
  }
})

test('Escape restores a caret in the first selected cell and subsequent typing is saved', async() => {
  const { app, page, filePath } = await launchWithMarkdown(markdown)
  try {
    const cells = page.locator('td.mu-table-cell')
    const selected = page.locator('.mu-table-cell-selected')
    await cells.nth(1).click()
    await page.keyboard.press('ControlOrMeta+a')
    await expect(selected).toHaveCount(1)
    await page.keyboard.press('Escape')
    await page.keyboard.press('x')
    await expect(cells.nth(1)).toHaveText('xbravo')

    await cells.nth(3).hover()
    await page.mouse.down()
    await cells.nth(2).hover()
    await page.mouse.up()
    await expect(selected).toHaveCount(2)
    await page.keyboard.press('Escape')
    await page.keyboard.press('y')
    await expect(cells.nth(2)).toHaveText('ycharlie')

    await page.keyboard.press('ControlOrMeta+a')
    await expect(selected).toHaveCount(1)
    await page.keyboard.press('ControlOrMeta+a')
    await expect(selected).toHaveCount(4)
    await page.keyboard.press('Escape')
    await page.keyboard.press('z')
    await expect(cells).toHaveText(['zalpha', 'xbravo', 'ycharlie', 'delta'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8')).toMatch(/zalpha +\| +xbravo[\s\S]*ycharlie +\| +delta/)
  } finally {
    await app.close()
  }
})

for (const [kind, source, selector] of [
  ['task', '- [ ] alpha\n- [x] bravo\n', '.mu-paragraph-content'],
  ['table', markdown, '.mu-table-cell-content']
]) {
  test(`typing survives a backward selection at the first ${kind} boundary`, async() => {
    const { app, page } = await launchWithMarkdown(source)
    try {
      const start = process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home'
      const first = page.locator(selector).first()
      for (const collapse of [false, true]) {
        await first.click()
        await page.keyboard.press(start)
        await page.keyboard.press('Shift+ArrowLeft')
        if (collapse) await page.keyboard.press(start)
        await page.keyboard.press('x')
        await expect(first).toHaveText(collapse ? 'xxalpha' : 'xalpha')
        await expect(page.locator(selector).nth(1)).toHaveText('bravo')
      }
    } finally {
      await app.close()
    }
  })
}

for (const [suffix, selector] of [
  ['tail', '.mu-paragraph-content'],
  ['tail\n===', '.mu-setextheading-content'],
  ['- tail', '.mu-paragraph-content']
]) {
  test(`typing across the trailing table boundary preserves ${JSON.stringify(suffix)}`, async() => {
    const { app, page } = await launchWithMarkdown(markdown + '\n' + suffix + '\n')
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      const label = page.locator(selector).last()
      await label.click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home')
      await page.keyboard.press('Shift+ArrowLeft')
      await page.keyboard.press('x')
      await expect(label).toHaveText('xtail')
      await page.keyboard.press('Backspace')
      await expect(label).toHaveText('tail')
      await expect(page.locator('td.mu-table-cell')).toHaveText(['alpha', 'bravo', 'charlie', 'delta'])
      expect(errors).toEqual([])
    } finally {
      await app.close()
    }
  })
}

test('typing after a forward selection from a task checkbox preserves the line break', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- [ ] \n')
  try {
    const label = page.locator('.mu-paragraph-content').first()
    await label.click()
    for (const key of ['Shift+Enter', 'ArrowLeft', 'Shift+ArrowDown', 'x']) await page.keyboard.press(key)
    await expect(label).toContainText('x')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('- [ ] &nbsp;  \n  x\n')
  } finally {
    await app.close()
  }
})

test('mouse and keyboard selections stay inside the table they start in', async() => {
  const { app, page } = await launchWithMarkdown('before\n\n' + markdown + '\nafter\n')
  try {
    const cells = page.locator('.mu-table-cell-content')
    const selected = page.locator('.mu-table-cell-selected')
    const after = page.locator('.mu-paragraph-content').last()
    await cells.first().click()
    await page.keyboard.press('Control+Shift+End')
    await expect(selected).toHaveCount(4)
    await page.keyboard.press('Escape')
    await cells.last().click()
    await page.keyboard.press('Shift+ArrowDown')
    await expect(selected).toHaveCount(0)
    await page.keyboard.press('Shift+ArrowUp')
    await expect(selected).toHaveCount(0)
    await page.keyboard.press('Escape')
    await cells.first().dragTo(after, { steps: 12 })
    await expect(selected).not.toHaveCount(0)
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
    await page.keyboard.press('Escape')
    await expect(after).toHaveText('after')
    await expect(cells).toHaveText(['alpha', 'bravo', 'charlie', 'delta'])
  } finally {
    await app.close()
  }
})

for (const reverse of [false, true]) {
  test(`selecting into a table from ${reverse ? 'below' : 'above'} includes the whole table`, async() => {
    const { app, page } = await launchWithMarkdown('before\n\n' + markdown + '\nafter\n')
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      const outside = reverse ? paragraphs.last() : paragraphs.first()
      const cells = page.locator('.mu-table-cell-content')
      const selectedText = () => page.evaluate(() => window.getSelection()?.toString())
      await outside.click()
      await page.keyboard.press(reverse ? 'Shift+ArrowUp' : 'Shift+ArrowDown')
      await expect.poll(selectedText).toMatch(/alpha[\s\S]*delta/)
      await page.keyboard.press('ArrowRight')
      const start = await outside.boundingBox()
      const end = await cells.nth(reverse ? 2 : 1).boundingBox()
      if (!start || !end) throw new Error('Missing drag target')
      await page.mouse.move(start.x + 15, start.y + start.height / 2)
      await page.mouse.down()
      await page.mouse.move(end.x + 15, end.y + end.height / 2, { steps: 15 })
      await page.mouse.up()
      await expect.poll(selectedText).toMatch(/alpha[\s\S]*delta/)
      const text = (await selectedText()) ?? ''
      const expected = reverse
        ? 'after'.slice(text.slice(text.lastIndexOf('delta') + 5).trim().length)
        : 'before'.slice(0, 6 - text.split('alpha')[0].trim().length)
      await page.keyboard.press('ControlOrMeta+x')
      await expect(cells).toHaveCount(0)
      await expect(outside).toHaveText(expected)
      await clickMenuById(app, 'undoMenuItem')
      await expect(cells).toHaveText(['alpha', 'bravo', 'charlie', 'delta'])
      await expect(paragraphs).toHaveText(['before', 'after'])
    } finally {
      await app.close()
    }
  })
}

for (const [index, key, selected, replacement, offset] of [
  [3, 'Shift+ArrowUp', 's', 'abbravo', 2],
  [1, 'Shift+ArrowDown', 'tail', 'qab', 3],
  [3, 'Control+Shift+ArrowUp', 's', 'abbravo', 2],
  [3, 'Shift+ArrowLeft', 's', 'abbravo', 2],
  [3, 'Shift+ArrowRight', 'b', 'sabravo', 3]
] as const) {
  test(`typing after ${key} replaces only the selected cell text`, async() => {
    const { app, page } = await launchWithMarkdown('| p | qtail |\n| --- | --- |\n| r | sbravo |\n')
    try {
      const cells = page.locator('.mu-table-cell-content')
      const cell = cells.nth(index)
      await cell.click()
      await page.keyboard.press('Home')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press(key)
      await expect(page.locator('.mu-table-cell-selected')).toHaveCount(0)
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(selected)
      await page.keyboard.type('ab')
      const expected = ['p', 'qtail', 'r', 'sbravo']
      expected[index] = replacement
      await expect(cells).toHaveText(expected)
      await expect(page.locator('.mu-table-cell-selected')).toHaveCount(0)
      const state = await cell.evaluate((node) => {
        const { muya } = (node as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
        const caret = muya.editor.selection.getTextSelection()
        return {
          blocks: muya.getState().map(block => block.name),
          markdown: muya.getMarkdown(true).replace(/ +\|/g, ' |').replace(/-{3,}/g, '---'),
          offset: caret?.focus.offset,
          inside: caret?.isCollapsed && caret.focus.block.domNode === node && node.contains(window.getSelection()?.focusNode ?? null)
        }
      })
      expect(state).toEqual({
        blocks: ['table'],
        markdown: `| p | ${expected[1]} |\n| --- | --- |\n| r | ${expected[3]} |\n`,
        offset,
        inside: true
      })
    } finally {
      await app.close()
    }
  })
}

test('Enter over selected cells cannot insert an untracked paragraph above a nested table', async() => {
  const { app, page } = await launchWithMarkdown('- one\n  ' + markdown.trimEnd().replaceAll('\n', '\n  ') + '\n- two\n')
  try {
    const cells = page.locator('.mu-table-cell-content')
    const selected = page.locator('.mu-table-cell-selected')
    for (const method of ['mouse', 'keyboard']) {
      if (method === 'mouse') await cells.first().dragTo(cells.last(), { steps: 12 })
      else {
        await cells.first().click()
        await page.keyboard.press('Control+Shift+End')
      }
      const count = 4
      await expect(selected).toHaveCount(count)
      const before = await page.locator('.mu-container').innerText()
      for (const key of ['Enter', 'Shift+Enter']) {
        await page.keyboard.press(key)
        await expect(selected).toHaveCount(count)
        expect(await page.locator('.mu-container').innerText()).toBe(before)
        await expect(page.locator('.mu-paragraph-content')).toHaveText(['one', 'two'])
      }
      await page.keyboard.press('Escape')
    }
    await page.keyboard.press('x')
    await expect(cells.first()).toHaveText('xalpha')
  } finally {
    await app.close()
  }
})

test('dragging off a format button keeps the selected cell text editable', async() => {
  const { app, page } = await launchWithMarkdown('before\n\n' + markdown + '\nafter\n')
  try {
    const cells = page.locator('.mu-table-cell-content')
    await cells.last().click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    await expect(page.locator('.mu-format-picker-container')).toHaveCSS('opacity', '1')
    await page.locator('.mu-format-picker .item.strong').dragTo(page.locator('.mu-paragraph-content').last(), { steps: 10 })
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('delta')
    await page.keyboard.type('xy')
    await expect(cells).toHaveText(['alpha', 'bravo', 'charlie', 'xy'])
  } finally {
    await app.close()
  }
})

test('typing after Shift+Right at an empty paragraph before a table preserves both blocks', async() => {
  const { app, page } = await launchWithMarkdown('a\n\n' + markdown + '\ntail\n')
  try {
    const labels = page.locator('.mu-paragraph-content')
    await labels.first().click()
    for (const key of ['End', 'Backspace', 'Shift+ArrowRight', 'x', 'y']) await page.keyboard.press(key)
    await expect(labels).toHaveText(['xy', 'tail'])
    await expect(page.locator('.mu-table-cell-content')).toHaveText(['alpha', 'bravo', 'charlie', 'delta'])
  } finally {
    await app.close()
  }
})

test('IME replaces a backward range starting at a hidden table break at composition start', async() => {
  const source = 'before\n\n' + markdown.replace('alpha', '<br/>alpha') + '\ntail\n'
  const { app, page, filePath } = await launchWithMarkdown(source)
  try {
    const cells = page.locator('.mu-table-cell-content')
    const tail = page.locator('.mu-paragraph-content').last()
    const session = await page.context().newCDPSession(page)
    for (const cancel of [true, false]) {
      const start = await tail.boundingBox()
      const end = await cells.first().boundingBox()
      if (!start || !end) throw new Error('Missing selection endpoints')
      await page.mouse.move(start.x + 1, start.y + start.height / 2)
      await page.mouse.down()
      await page.mouse.move(end.x + 20, end.y + end.height / 2, { steps: 12 })
      await page.mouse.up()
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain('delta')
      for (const text of ['ㅎ', '한']) {
        await session.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 })
      }
      if (cancel) {
        await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
        await expect(cells).toHaveCount(0)
        await expect(tail).toHaveText('tail')
        await clickMenuById(app, 'undoMenuItem')
        await expect(cells).toHaveCount(4)
        await page.keyboard.press('ArrowRight')
      } else {
        await session.send('Input.insertText', { text: '한' })
        await page.keyboard.press('x')
        await expect(cells).toHaveCount(0)
        await expect(tail).toHaveText('한xtail')
      }
    }
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('before\n\n한xtail\n')
  } finally {
    await app.close()
  }
})

test('IME Enter after Shift+Up commits at the original cell without moving rows', async() => {
  const { app, page, filePath } = await launchWithMarkdown(markdown + '\ntail\n')
  try {
    const cells = page.locator('.mu-table-cell-content')
    await cells.nth(2).click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+ArrowUp')
    await expect(page.locator('.mu-table-cell-selected')).toHaveCount(0)
    const session = await page.context().newCDPSession(page)
    await session.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 })
    await page.keyboard.press('Enter')
    await session.send('Input.insertText', { text: '한' })
    await session.detach()
    await page.keyboard.press('x')
    await expect(cells).toHaveText(['alpha', 'bravo', '한x', 'delta'])
    await expect(page.locator('.mu-paragraph-content')).toHaveText(['tail'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8')).toContain('한x')
  } finally {
    await app.close()
  }
})

for (const cancel of [false, true]) {
  test(`IME ${cancel ? 'cancel' : 'commit'} after extending a multiline cell stays in that cell`, async() => {
    const { app, page, filePath } = await launchWithMarkdown('before\n\n' + markdown)
    try {
      const cell = page.locator('.mu-table-cell-content').nth(2)
      await cell.click()
      for (const key of ['End', 'Shift+Enter', 'x', 'Shift+ArrowRight']) await page.keyboard.press(key)
      await expect(page.locator('.mu-table-cell-selected')).toHaveCount(0)
      const session = await page.context().newCDPSession(page)
      await session.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 })
      if (cancel) {
        await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      } else {
        await session.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 })
        await session.send('Input.insertText', { text: '한' })
      }
      await session.detach()
      await page.keyboard.press('z')
      const expected = cancel ? 'charlie<br/>xz' : 'charlie<br/>x한z'
      const state = await cell.evaluate((node) => {
        const { muya } = (node as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
        const caret = muya.editor.selection.getTextSelection()
        return {
          composing: muya.editor.isComposing,
          text: caret?.focus.block.text,
          offset: caret?.focus.offset,
          inside: caret?.isCollapsed && caret.focus.block.domNode === node
        }
      })
      expect(state).toEqual({ composing: false, text: expected, offset: expected.length, inside: true })
      await expect(page.locator('.mu-paragraph-content')).toHaveText('before')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8')).toContain(expected)
    } finally {
      await app.close()
    }
  })
}

test('Shift+arrows follow visual lines and stop at either edge of the cell', async() => {
  const text = 'wrap these words '.repeat(24).trim()
  const { app, page } = await launchWithMarkdown(markdown.replace('charlie', text))
  try {
    const cell = page.locator('.mu-table-cell-content').nth(2)
    await cell.click()
    await cell.evaluate((node) => {
      const selection = window.getSelection()
      if (!selection) throw new Error('Missing cell selection')
      selection.selectAllChildren(node)
      selection.collapseToStart()
    })
    const selected = () => page.evaluate(() => window.getSelection()?.toString() ?? '')
    await page.keyboard.press('Shift+ArrowLeft')
    expect(await selected()).toBe('')
    await page.keyboard.press('Shift+ArrowDown')
    const line = await selected()
    expect(line.length).toBeGreaterThan(0)
    expect(line.length).toBeLessThan(text.length)
    expect(text.startsWith(line)).toBe(true)
    for (let i = 0; i < 30; i++) await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+ArrowRight')
    expect(await selected()).toBe(text)
    await expect(page.locator('.mu-table-cell-selected')).toHaveCount(0)
    await page.keyboard.press('x')
    await expect(page.locator('.mu-table-cell-content')).toHaveText(['alpha', 'bravo', 'x', 'delta'])
  } finally {
    await app.close()
  }
})
