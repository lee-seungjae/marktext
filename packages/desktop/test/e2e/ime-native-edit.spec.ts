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

for (const boundary of ['hidden tags', 'trailing image']) {
  test('IME cancellation restores a backward selection at ' + boundary, async() => {
    const source = boundary === 'hidden tags'
      ? '9) <u>사아</u>\n   - 자차\n   - <u>거너</u>\n'
      : '9) 가나 ![sample](missing.png)\n   - [x] 다라\n   - 커터\n'
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await paragraphs.nth(1).click()
      // Dragging upward can land on hidden source or the parent span after an image.
      await paragraphs.evaluateAll(([first, , last], boundary) => {
        const selection = window.getSelection()!
        if (boundary === 'hidden tags') {
          selection.setBaseAndExtent(last.querySelector('.mu-hide')!.firstChild!, 3,
            first.querySelector('.mu-hide')!.firstChild!, 0)
        } else {
          selection.setBaseAndExtent(last.querySelector('.mu-plain-text')!.firstChild!, 0,
            first, first.childNodes.length)
        }
      }, boundary)
      const session = await page.context().newCDPSession(page)
      await session.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 })
      await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      await session.detach()
      await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain(
        boundary === 'hidden tags' ? '자차' : '다라'
      )
      await page.keyboard.press('x')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8')).toContain(
        boundary === 'hidden tags' ? 'x거너' : '![sample](missing.png)x커터'
      )
    } finally {
      await app.close()
    }
  })
}

for (const cancel of [false, true]) {
  test(`IME ${cancel ? 'cancel' : 'commit'} between an image and trailing text preserves the caret`, async() => {
    const image = 'ab ![img](missing.png)'
    const { app, page, filePath } = await launchWithMarkdown(image + ' cd\n\nnext\n')
    try {
      const first = page.locator('.mu-paragraph-content').first()
      await first.click({ position: { x: 2, y: 5 } })
      await page.keyboard.press('Home')
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
      const session = await page.context().newCDPSession(page)
      await session.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 })
      if (cancel) {
        await session.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
      } else {
        await session.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 })
        await session.send('Input.insertText', { text: '한' })
      }
      await session.detach()
      await page.keyboard.press('x')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(
        image + (cancel ? 'x' : '한x') + ' cd\n\nnext\n'
      )
    } finally {
      await app.close()
    }
  })
}

for (const [key, label] of [['ArrowRight', '**bold**'], ['ArrowDown', '~~strike~~']]) {
  test(`IME survives ${key} leaving a formatted paragraph during composition`, async() => {
    const { app, page, filePath } = await launchWithMarkdown(`ab ${label}\n\nnext\n`)
    try {
      await page.locator('.mu-paragraph-content').first().click()
      await page.keyboard.press('End')
      const session = await page.context().newCDPSession(page)
      await session.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 })
      await page.keyboard.press(key)
      await session.send('Input.insertText', { text: '한' })
      await session.detach()
      await page.keyboard.press('x')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(
        `ab ${label}한x\n\nnext\n`
      )
    } finally {
      await app.close()
    }
  })
}
