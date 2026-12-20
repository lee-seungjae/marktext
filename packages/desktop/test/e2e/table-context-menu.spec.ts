import { expect, test, type Locator } from '@playwright/test'
import { launchWithMarkdown, sendIpcToRenderer } from './helpers'

const markdown = [
  'Outside the table',
  '',
  '| a | b | c |',
  '| --- | --- | --- |',
  '| d | e | f |',
  '| g | h | i |',
  ''
].join('\n')

test('the native menu targets the clicked cell or the selected rectangle', async() => {
  const { app, page } = await launchWithMarkdown(markdown, { preferences: { language: 'ko' } })
  try {
    // Keep the real menu and its callbacks, without blocking on an OS popup.
    const popup = await app.evaluateHandle(({ Menu }) => {
      const state: { menu?: Electron.Menu; close?: () => void } = {}
      Menu.prototype.popup = function(options) {
        state.menu = this
        state.close = options?.callback
      }
      return state
    })
    const open = async(locator: Locator) => {
      await popup.evaluate(state => { state.menu = undefined })
      await locator.click({ button: 'right' })
      await expect.poll(() => popup.evaluate(state => !!state.menu)).toBe(true)
      return popup.evaluate(state => state.menu?.items.map(({ id, label, enabled }) => ({ id, label, enabled })) ?? [])
    }
    const choose = (id: string) => popup.evaluate((state, id) => {
      const item = state.menu?.getMenuItemById(id)
      if (!item?.enabled) throw new Error('Unavailable menu item ' + id)
      item.click()
      state.close?.()
    }, id)

    const cells = page.locator('td.mu-table-cell')
    const selected = page.locator('.mu-table-cell-selected')
    await cells.first().click()
    const single = await open(cells.nth(4))
    expect(single.filter(item => item.id?.startsWith('table-'))).toHaveLength(7)
    expect(single.some(item => item.id === 'pasteMenuItem')).toBe(true)
    await choose('table-insertColumnRight')
    await expect(cells).toHaveText(['a', 'b', '', 'c', 'd', 'e', '', 'f', 'g', 'h', '', 'i'])
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
    await expect(cells).toHaveCount(9)

    await cells.last().hover()
    await page.mouse.down()
    await cells.nth(3).hover()
    await page.mouse.up()
    await expect(selected).toHaveCount(6)
    const multiple = await open(cells.nth(4))
    await expect(selected).toHaveCount(6)
    expect(multiple).toContainEqual({ id: 'table-removeRow', label: '행 삭제 (×2)', enabled: true })
    expect(multiple).toContainEqual({ id: 'table-removeColumn', label: '열 삭제 (×3)', enabled: false })
    expect(multiple.find(item => item.id === 'copyMenuItem')?.enabled).toBe(true)
    expect(multiple.find(item => item.id === 'cutMenuItem')?.enabled).toBe(true)
    await choose('table-clearCells')
    await expect(cells).toHaveText(['a', 'b', 'c', '', '', '', '', '', ''])
    await sendIpcToRenderer(app, 'mt::editor-edit-action', 'undo')
    await expect(cells).toHaveText(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'])

    const paragraph = await open(page.locator('.mu-paragraph-content').first())
    expect(paragraph.some(item => item.id?.startsWith('table-'))).toBe(false)
    expect(paragraph.some(item => item.id === 'copyMenuItem')).toBe(true)
  } finally {
    await app.close()
  }
})
