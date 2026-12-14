import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { getMarkdownContent, launchWithMarkdown, placeCaretInEditor } from './helpers'

const fences = ['plantuml', 'vega-lite', 'sequence', 'flowchart']
const source = fences.map(lang => ['```' + lang, 'Alice -> Bob: 한글', '```'].join('\n')).join('\n\n')

for (const server of [undefined, 'http://127.0.0.1:9999/plantuml']) {
  test(`keeps unsupported diagrams as code with a ${server ? 'saved' : 'default'} server`, async() => {
    const preferences = server ? { plantumlServer: server } : {}
    const { app, page, filePath } = await launchWithMarkdown(source, { preferences })
    try {
      await expect(page.locator('pre.mu-code-block')).toHaveCount(fences.length)
      await expect(page.locator('.mu-diagram-preview, img[src*="/plantuml/"]')).toHaveCount(0)
      expect(await getMarkdownContent(page, app)).toBe(source)
      await expect(page.locator('pre.mu-code-block')).toHaveCount(fences.length)
      expect(readFileSync(filePath, 'utf8')).toBe(source)
    } finally {
      await app.close()
    }
  })
}

test('quick insert only offers Mermaid and a typed PlantUML fence stays code', async() => {
  const { app, page } = await launchWithMarkdown('본문')
  try {
    await placeCaretInEditor(page)
    await page.keyboard.press('Enter')
    await page.keyboard.type('/')
    const quick = page.locator('.mu-quick-insert')
    await expect(quick.locator('[data-label="diagram mermaid"]')).toHaveCount(1)
    await expect(quick.locator('[data-label^="diagram "]')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('```plantuml')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Alice -> Bob')
    await expect(page.locator('pre.mu-code-block')).toHaveCount(1)
    expect(await getMarkdownContent(page, app)).toContain('```plantuml\nAlice -> Bob\n```')
  } finally {
    await app.close()
  }
})
