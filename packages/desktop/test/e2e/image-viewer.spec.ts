import type { Muya } from '@muyajs/core'
import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { ElectronApplication, Page } from 'playwright'
import {
  clickMenuById,
  launchWithMarkdown,
  getMarkdownContent,
  expectNoRendererErrors,
  clearRendererErrors
} from './helpers'

// 1x1 red SVG, base64-encoded. `getImageSrc` (packages/muya/src/utils/image.ts)
// recognises this via DATA_URL_REG so the preview path resolves a real src.
const SVG_DATA_URI =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxIiBoZWlnaHQ9IjEiPjxyZWN0IHdpZHRoPSIxIiBoZWlnaHQ9IjEiIGZpbGw9IiNmMDAiLz48L3N2Zz4='

// editor.vue computes the modifier as (isOsx && metaKey) || (!isOsx && ctrlKey),
// so mirror that for the Cmd/Ctrl-click test.
const modifierKey: 'Meta' | 'Control' = process.platform === 'darwin' ? 'Meta' : 'Control'

const viewerVisible = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const el = document.querySelector('.image-viewer') as HTMLElement | null
    if (!el) return false
    // v-show toggles `display: none`; treat that as hidden.
    return el.offsetParent !== null || getComputedStyle(el).display !== 'none'
  })

const viewerImgCount = (page: Page): Promise<number> =>
  page.locator('.image-viewer img').count()

// Click the rendered inline image to populate the engine's selected-image
// state (ImageSelection._handleClick → selectImage). Returns the clicked
// element handle so the caller can keep driving it.
const selectImage = async(page: Page): Promise<void> => {
  const img = page.locator('.editor-component .mu-inline-image .mu-image-container img').first()
  await img.waitFor({ state: 'attached', timeout: 15000 })
  await img.click({ timeout: 5000 })
}

test.describe('image preview (Space-to-preview + Esc close)', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(`![alt](${SVG_DATA_URI})\n`, {
      suppressErrorDialog: true
    })
    app = launched.app
    page = launched.page
    // The data-URI <img> mounts via the async loadImageAsync path; wait for the
    // success state so the image is selectable.
    await page.waitForSelector(
      '.editor-component .mu-inline-image.mu-image-success img',
      { state: 'attached', timeout: 15000 }
    )
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test.beforeEach(async() => {
    const open = await viewerVisible(page)
    if (open) {
      await page.keyboard.press('Escape')
      await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(false)
    }
    // Restore a real text caret in the image's paragraph before each test.
    // After a Space-preview/Escape cycle the paragraph stays the active block
    // but its DOM selection is null; re-clicking the image from that state
    // trips a pre-existing engine `blurHandler` crash (see the `bug` report) —
    // unrelated to the viewer feature under test. Clicking the paragraph
    // content span gives the block a live selection so each test starts clean,
    // matching how a real user always has a caret somewhere.
    await page
      .locator('.editor-component .mu-paragraph-content')
      .first()
      .click({ position: { x: 2, y: 2 }, timeout: 5000 })
      .catch(() => {})
    await page.waitForTimeout(120)
    await clearRendererErrors(app)
  })

  test('image renders as a selectable inline image', async() => {
    const imgCount = await page
      .locator('.editor-component .mu-inline-image .mu-image-container img')
      .count()
    expect(imgCount).toBeGreaterThanOrEqual(1)
    expect(await viewerVisible(page)).toBe(false)
  })

  test('Space on a selected image opens the .image-viewer overlay', async() => {
    await selectImage(page)
    await page.keyboard.press('Space')

    await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(true)
    await expect.poll(() => viewerImgCount(page), { timeout: 5000 }).toBeGreaterThanOrEqual(1)

    const overlaySrc = await page.locator('.image-viewer img').first().getAttribute('src')
    expect(overlaySrc).toBe(SVG_DATA_URI)

    await expectNoRendererErrors(app)
  })

  test('Esc closes the viewer and destroys its mounted image', async() => {
    await selectImage(page)
    await page.keyboard.press('Space')
    await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(true)

    await page.keyboard.press('Escape')
    await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(false)
    // setImageViewerVisible(false) calls imageViewer.destroy(), which empties
    // the container, so no <img> remains mounted in the overlay.
    await expect.poll(() => viewerImgCount(page), { timeout: 5000 }).toBe(0)

    await expectNoRendererErrors(app)
  })

  test('Space on a selected image does NOT insert a literal space into the markdown', async() => {
    const before = await getMarkdownContent(page, app)

    await selectImage(page)
    await page.keyboard.press('Space')
    await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(true)

    // Close the viewer before reading the document so getMarkdownContent's
    // source-mode toggle is not racing the overlay.
    await page.keyboard.press('Escape')
    await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(false)

    const after = await getMarkdownContent(page, app)
    expect(after.trim()).toBe(before.trim())
    expect(after).toContain(`![alt](${SVG_DATA_URI})`)

    await expectNoRendererErrors(app)
  })

  test('Cmd/Ctrl-click on an image opens the same viewer', async() => {
    const img = page
      .locator('.editor-component .mu-inline-image .mu-image-container img')
      .first()
    await img.waitFor({ state: 'attached', timeout: 15000 })
    await img.click({ timeout: 5000, modifiers: [modifierKey] })

    await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(true)
    await expect.poll(() => viewerImgCount(page), { timeout: 5000 }).toBeGreaterThanOrEqual(1)

    const overlaySrc = await page.locator('.image-viewer img').first().getAttribute('src')
    expect(overlaySrc).toBe(SVG_DATA_URI)

    await page.locator('.image-viewer .icon-close').click({ timeout: 5000 })
    await expect.poll(() => viewerVisible(page), { timeout: 5000 }).toBe(false)
    await expect.poll(() => viewerImgCount(page), { timeout: 5000 }).toBe(0)

    await expectNoRendererErrors(app)
  })
})

test('vertical arrows leave a selected image and put typing in the adjacent paragraph', async() => {
  const filler = Array.from({ length: 30 }, (_, i) => String(i)).join('\n\n')
  const { app, page } = await launchWithMarkdown(`${filler}\n\n위\n\n![alt](${SVG_DATA_URI})\n\n아래\n\n${filler}`)
  try {
    const image = page.locator('.mu-inline-image.mu-image-success img').first()
    await image.evaluate(el => el.scrollIntoView({ block: 'center' }))
    for (const [key, expected] of [['ArrowDown', '새아래'], ['ArrowUp', '위새']]) {
      await selectImage(page)
      await expect(page.locator('.mu-inline-image-selected')).toHaveCount(1)
      const top = await image.evaluate(el => el.getBoundingClientRect().top)
      await page.keyboard.press(key)
      await expect(page.locator('.mu-inline-image-selected')).toHaveCount(0)
      await page.keyboard.insertText('새')
      await expect(page.locator('.mu-paragraph-content').filter({ hasText: expected })).toHaveCount(1)
      expect(Math.abs(await image.evaluate(el => el.getBoundingClientRect().top) - top)).toBeLessThan(3)
    }
  } finally {
    await app.close()
  }
})

test('arrows at a standalone image let text be inserted on either side', async() => {
  const raw = `![alt](${SVG_DATA_URI})`
  const { app, page } = await launchWithMarkdown(raw)
  try {
    await selectImage(page)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.insertText('뒤')
    await selectImage(page)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.insertText('앞')
    await expect(page.locator('.mu-paragraph-content')).toContainText('앞')
    expect(await getMarkdownContent(page, app)).toBe(`앞${raw}뒤`)
  } finally {
    await app.close()
  }
})

test('arrows also exit an image selected with Backspace', async() => {
  const raw = `![alt](${SVG_DATA_URI})`
  const { app, page } = await launchWithMarkdown(raw)
  try {
    await selectImage(page)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Backspace')
    await expect(page.locator('.mu-inline-image-selected')).toHaveCount(1)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.insertText('앞')
    await expect(page.locator('.mu-paragraph-content')).toContainText('앞')
    expect(await getMarkdownContent(page, app)).toBe(`앞${raw}`)
  } finally {
    await app.close()
  }
})

for (const gap of ['', '\n\n', '  \n']) {
  test(`vertical arrows visit the text next to a centered image with gap ${JSON.stringify(gap)}`, async() => {
    const image = `<img src="${SVG_DATA_URI}" alt="사진" data-align="center" />`
    const { app, page } = await launchWithMarkdown(`첫 문단\n\n바로 위${gap}${image}${gap}바로 아래\n\n끝 문단`)
    try {
      await selectImage(page)
      await page.keyboard.press('ArrowUp')
      await page.keyboard.insertText('!')
      await expect(page.locator('.mu-paragraph-content').filter({ hasText: '바로 위!' })).toHaveCount(1)
      await selectImage(page)
      await page.keyboard.press('ArrowDown')
      await page.keyboard.insertText('?')
      await expect(page.locator('.mu-paragraph-content').filter({ hasText: '?바로 아래' })).toHaveCount(1)
    } finally {
      await app.close()
    }
  })
}

test('centering a picture separates its paragraph on disk and undoes as one edit', async() => {
  const source = `첫 문단\n\n바로 위![사진](${SVG_DATA_URI})바로 아래\n`
  const { app, page, filePath } = await launchWithMarkdown(source)
  try {
    const save = async() => {
      await clickMenuById(app, 'fileSaveMenuItem')
    }
    const read = () => readFileSync(filePath, 'utf8').replaceAll('\r', '')
    await selectImage(page)
    await page.locator('.mu-image-toolbar .item.center').click()
    await expect(page.locator('.mu-inline-image.center')).toHaveCount(1)
    await save()
    await expect.poll(read).toMatch(/^첫 문단\n\n바로 위\n\n<img [^>]+data-align="center"[^>]*>\n\n바로 아래\n$/)
    const saved = read()
    await clickMenuById(app, 'undoMenuItem')
    await save()
    await expect.poll(read).toBe(source)
    await clickMenuById(app, 'redoMenuItem')
    await save()
    await expect.poll(read).toBe(saved)
    await selectImage(page)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.insertText('!')
    await save()
    await expect.poll(read).toBe(saved.replace('바로 위', '바로 위!'))
  } finally {
    await app.close()
  }
})

for (const keys of [['Delete'], ['Shift+End', 'Backspace']]) {
  test('typing after removing a standalone image with ' + keys.join(' then '), async() => {
    const { app, page, filePath } = await launchWithMarkdown(`![이미지](${SVG_DATA_URI})\n\ntail\n`)
    try {
      await selectImage(page)
      await page.keyboard.press('ArrowLeft')
      for (const key of keys) await page.keyboard.press(key)
      await page.keyboard.type('xy')
      await expect(page.locator('.mu-paragraph-content')).toHaveText(['xy', 'tail'])
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('xy\n\ntail\n')
    } finally {
      await app.close()
    }
  })
}

for (const action of ['Delete', 'selection', 'autolink']) {
  test('typing in a cell after clearing an atomic inline with ' + action, async() => {
    const link = action === 'autolink'
    const value = link ? 'https://example.com' : `![이미지](${SVG_DATA_URI})`
    const { app, page, filePath } = await launchWithMarkdown(`| ${value} | b |\n| --- | --- |\n| c | d |\n`)
    try {
      const cells = page.locator('.mu-table-cell-content')
      if (link) {
        await cells.first().click()
        await page.keyboard.press('Home')
      } else {
        await selectImage(page)
        await page.keyboard.press('ArrowLeft')
      }
      if (action !== 'Delete') await page.keyboard.press('Shift+End')
      await page.keyboard.press(action === 'Delete' ? 'Delete' : 'Backspace')
      await page.keyboard.type('xy')
      await expect(cells).toHaveText(['xy', 'b', 'c', 'd'])
      expect(await cells.first().evaluate(node => {
        const { muya } = (node as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }).__MUYA_BLOCK__
        const caret = muya.editor.selection.getTextSelection()
        return [caret?.focus.block.domNode === node, caret?.focus.offset, caret?.focus.block.text]
      })).toEqual([true, 2, 'xy'])
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8')).toMatch(/^\| xy +\| b +\|/)
    } finally {
      await app.close()
    }
  })
}

for (const action of ['type', 'escape', 'paste', 'compose', 'enter', 'break']) {
  test(`editing after a selected image preserves it on ${action}`, async() => {
    const raw = `![alt](${SVG_DATA_URI})`
    const prefix = action === 'type' ? '# head ' : 'alpha '
    const { app, page } = await launchWithMarkdown(`${prefix}${raw} tail\n`)
    try {
      await selectImage(page)
      await expect(page.locator('.mu-inline-image-selected')).toHaveCount(1)
      let inserted = ''
      if (action === 'escape') {
        await page.keyboard.press('Escape')
        await expect(page.locator('.mu-inline-image-selected')).toHaveCount(0)
      } else if (action === 'paste') {
        await app.evaluate(({ clipboard }) => clipboard.writeText('paste'))
        await page.keyboard.press('ControlOrMeta+v')
        await expect(page.locator('.mu-paragraph-content')).toContainText('paste')
        inserted = 'paste'
      } else if (action === 'compose') {
        const session = await page.context().newCDPSession(page)
        await session.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 })
        await session.send('Input.insertText', { text: '한' })
        inserted = '한'
      } else if (action === 'enter' || action === 'break') {
        await page.keyboard.press(action === 'enter' ? 'Enter' : 'Shift+Enter')
        inserted = action === 'enter' ? '\n\n' : '  \n'
      }
      await page.keyboard.type('hi')
      await expect(page.locator('.mu-inline-image-selected')).toHaveCount(0)
      expect(await getMarkdownContent(page, app)).toBe(`${prefix}${raw}${inserted}hi tail\n`)
    } finally {
      await app.close()
    }
  })
}
