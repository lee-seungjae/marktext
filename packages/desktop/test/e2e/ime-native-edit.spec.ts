import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { clickMenuById, launchWithMarkdown } from './helpers'

for (const key of ['Enter', 'Shift+Enter', 'Backspace', 'Delete']) {
  test('IME replacement survives ' + key + ' before commit', async() => {
    const { app, page, filePath } = await launchWithMarkdown('가나\n\n다라\n')
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await paragraphs.first().click()
      await page.keyboard.press('End')
      await page.keyboard.press('Shift+Home')
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('가나')

      const session = await page.context().newCDPSession(page)
      await session.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 })
      await page.keyboard.press(key)
      await session.send('Input.insertText', { text: '한' })
      await session.detach()
      await page.keyboard.press('x')

      await expect(paragraphs).toHaveText(['한x', '다라'])
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('한x\n\n다라\n')
    } finally {
      await app.close()
    }
  })
}
