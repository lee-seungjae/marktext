import { expect, test } from '@playwright/test'
import { getMarkdownContent, launchWithMarkdown } from './helpers'

test('a fence typed before existing text keeps the text out of language completion', async() => {
  const { app, page } = await launchWithMarkdown('alpha bravo\n')
  try {
    await page.locator('.mu-paragraph-content').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home')
    await page.keyboard.type('```')
    await page.keyboard.press('Enter')
    await page.keyboard.press('x')
    await expect(page.locator('.mu-codeblock-content')).toHaveText('xalpha bravo')
    expect(await getMarkdownContent(page, app)).toBe('```\nxalpha bravo\n```\n')
  } finally {
    await app.close()
  }
})
