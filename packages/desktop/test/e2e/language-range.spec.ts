import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

test('extending a language selection into code dismisses autocomplete before Enter', async() => {
  const { app, page } = await launchWithMarkdown('    code\n')
  try {
    const body = page.locator('.mu-codeblock-content')
    await body.click()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('x')
    await expect(page.locator('.mu-language-input')).toHaveText('x')
    await page.keyboard.press('Shift+ArrowDown')
    const selected = await page.evaluate(() => window.getSelection()?.toString().trim() ?? '')
    expect(selected).toMatch(/^c(o(de?)?)?$/)
    await page.keyboard.press('Enter')
    await page.keyboard.press('a')
    await expect(body).toHaveCount(0)
    await expect(page.locator('.mu-paragraph-content')).toHaveText(['x', 'a' + 'code'.slice(selected.length)])
  } finally {
    await app.close()
  }
})
