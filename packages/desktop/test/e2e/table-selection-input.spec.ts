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
    await compose('')
    await expect(selected).toHaveCount(1)
    await expect(cells.first()).toHaveText('xy')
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
