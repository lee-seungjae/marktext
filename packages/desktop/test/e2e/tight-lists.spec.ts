import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { clickMenuById, launchElectron, launchWithMarkdown, placeCaretInEditor, setSourceMarkdown } from './helpers'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

test('new lists stay tight even with an old Loose preference', async() => {
  const { app, page, filePath } = await launchWithMarkdown('one\n', {
    preferences: { preferLooseListItem: true }
  })
  try {
    expect(await app.evaluate(({ Menu }) =>
      !!Menu.getApplicationMenu()?.getMenuItemById('looseListItemMenuItem')
    )).toBe(false)
    await placeCaretInEditor(page)
    await clickMenuById(app, 'bulletListMenuItem')
    await expect(page.locator('.mu-container ul.mu-tight-list li')).toHaveText('one')
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('둘')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toMatch(/^([-+*]) one\n\1 둘\n$/)
  } finally {
    await app.close()
  }
})

test('the entire connected list becomes tight across save, undo and redo', async() => {
  const raw = '- 하나\n\n  - 둘\n\n  - 셋\n\n- 넷\n\n  - 다섯\n\n  - 여섯\n\n끝\n\n- 별도\n\n- 유지\n'
  const { app, page, filePath } = await launchWithMarkdown(raw)
  try {
    const lists = page.locator('.mu-container ul')
    await expect(lists).toHaveCount(4)
    const save = async(markdown: string, tight: number) => {
      await expect(page.locator('.mu-container ul.mu-tight-list')).toHaveCount(tight)
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(markdown)
    }
    await save(raw, 0)
    const child = page.locator('.mu-paragraph-content').nth(1)
    await child.click()
    await child.evaluate((el) => {
      const selection = window.getSelection()
      if (!selection) throw new Error('Missing editor selection')
      selection.selectAllChildren(el)
      selection.collapseToEnd()
      document.dispatchEvent(new Event('selectionchange'))
    })
    await page.keyboard.insertText('!')
    const expected = '- 하나\n  - 둘!\n  - 셋\n- 넷\n  - 다섯\n  - 여섯\n\n끝\n\n- 별도\n\n- 유지\n'
    await save(expected, 3)
    await clickMenuById(app, 'undoMenuItem')
    await save(raw, 0)
    await clickMenuById(app, 'redoMenuItem')
    await save(expected, 3)
    await setSourceMarkdown(page, app, raw.replace('끝', '새 문서'))
    await save(raw.replace('끝', '새 문서'), 0)
  } finally {
    await app.close()
  }
})

test('pasted nested lists compact while a separate paragraph stays separate', async() => {
  const { app, page, filePath } = await launchWithMarkdown('start\n')
  try {
    const pasted = '- 부모\n\n  - 하나\n\n  - 둘\n\n- 다음\n\n  문단\n'
    await app.evaluate(({ clipboard }, value) => clipboard.writeText(value), pasted)
    await placeCaretInEditor(page)
    await page.keyboard.press('Enter')
    await page.keyboard.press(mod + '+v')
    await expect(page.locator('.mu-container li')).toHaveCount(4)
    await expect(page.locator('.mu-container ul.mu-tight-list')).toHaveCount(1)
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', ''))
      .toBe('start\n\n' + pasted.replace('하나\n\n', '하나\n'))
  } finally {
    await app.close()
  }
})

for (const scenario of [
  { label: 'parent through child', markdown: '- A\n  - B\n    - C\n    - D\n  - E\n- F\n', first: 0, last: 1 },
  { label: 'selected parent with surviving descendants', markdown: '- A\n- B\n  - C\n  - D\n    - E\n- F\n', first: 0, last: 2 },
  { label: 'child through uncle', markdown: '- A\n- B\n  - C\n  - D\n- E\n', first: 3, last: 4 },
  { label: 'nested tasks', markdown: '- [x] A\n  - [ ] B\n  - [x] C\n- [ ] D\n', first: 2, last: 3 },
  { label: 'nested numbers', markdown: '1. A\n   1. B\n   2. C\n2. D\n', first: 0, last: 1 }
]) {
  test('copy and cut across list levels preserve unselected branches — ' + scenario.label, async() => {
    const { markdown, first, last } = scenario
    const { app, page, filePath } = await launchWithMarkdown(markdown)
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      const parents = () => page.locator('.mu-container li').evaluateAll((items) => items.map(item =>
        item.parentElement?.closest('li')?.querySelector(':scope > p')?.textContent ?? null
      ))
      const expectedParents = await parents()
      const expectedLabels = await paragraphs.allTextContents()
      for (const cut of [false, true]) {
        await paragraphs.nth(first).click()
        await paragraphs.evaluateAll((nodes, { first, last, cut }) => {
          const text = (i: number) => document.createTreeWalker(nodes[i], NodeFilter.SHOW_TEXT).nextNode()
          const a = text(first)
          const b = text(last)
          const selection = window.getSelection()
          if (!selection || !a || !b) throw new Error('Missing list text or selection')
          if (cut) selection.setBaseAndExtent(b, 1, a, 0)
          else selection.setBaseAndExtent(a, 0, b, 1)
          document.dispatchEvent(new Event('selectionchange'))
        }, { first, last, cut })
        await page.keyboard.press(mod + (cut ? '+x' : '+c'))
        await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
          .toContain(expectedLabels[first])
        if (cut) {
          // Pasting at the cut location can restore the original tree even
          // when the cut incorrectly left selected ancestors behind.
          const remaining = expectedLabels.slice(0, first).concat(expectedLabels.slice(last + 1))
          await expect.poll(async() => (await paragraphs.allTextContents()).filter(Boolean)).toEqual(remaining)
        }
        await page.keyboard.press(mod + '+v')
        await expect.poll(() => page.evaluate(() => window.getSelection()?.isCollapsed)).toBe(true)
        await expect(paragraphs).toHaveText(expectedLabels)
        expect(await parents()).toEqual(expectedParents)
        await clickMenuById(app, 'fileSaveMenuItem')
        await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(markdown)
      }
    } finally {
      await app.close()
    }
  })
}

for (const key of ['Delete', 'Backspace']) {
  test(`${key} joins a following paragraph to the final list item at the same caret position`, async() => {
    const list = '- 하나\n  - 둘\n- 셋\n- 넷\n- 이건 루즈'
    const source = list + '\n\n빈 문단\n'
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await paragraphs.filter({ hasText: key === 'Delete' ? '이건 루즈' : '빈 문단' }).click()
      await page.keyboard.press(key === 'Delete' ? 'End' : 'Home')
      await page.keyboard.press(key)
      await expect(paragraphs).toHaveCount(5)
      const save = async(expected: string) => {
        await clickMenuById(app, 'fileSaveMenuItem')
        await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
      }
      await save(list + '빈 문단\n')
      await clickMenuById(app, 'undoMenuItem')
      await save(source)
      await clickMenuById(app, 'redoMenuItem')
      await expect(paragraphs).toHaveCount(5)
      await page.keyboard.insertText('!')
      await save(list + '!빈 문단\n')
    } finally {
      await app.close()
    }
  })
}

test('Backspace removes the final bullet before joining its text on the second press', async() => {
  const list = '- 하나\n  - 둘\n- 셋\n- 넷\n- 이건 루즈'
  const source = list + '\n- 문단으히히\n'
  const split = list + '\n\n문단으히히\n'
  const { app, page, filePath } = await launchWithMarkdown(source)
  try {
    const save = async(expected: string) => {
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
    }
    await page.locator('.mu-paragraph-content').filter({ hasText: '문단으히히' }).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Backspace')
    await save(split)
    await page.keyboard.press('Backspace')
    await save(list + '문단으히히\n')
    await clickMenuById(app, 'undoMenuItem')
    await save(split)
    await clickMenuById(app, 'undoMenuItem')
    await save(source)
    await clickMenuById(app, 'redoMenuItem')
    await page.keyboard.insertText('!')
    await save(list + '\n\n!문단으히히\n')
  } finally {
    await app.close()
  }
})

test('Backspace at the end of a Korean list item tightens a loose list', async() => {
  const text = '여기서 백스페이스하면 루즈가 타이트로 바뀌어야 할듯'
  const raw = '- ' + text + '\n\n- 다음리스트\n'
  const { app, page, filePath } = await launchWithMarkdown(raw)
  try {
    const tight = page.locator('.mu-container ul.mu-tight-list')
    const first = page.locator('.mu-paragraph-content').first()
    const gap = () => page.locator('.mu-paragraph-content').evaluateAll(([a, b]) =>
      b.getBoundingClientRect().top - a.getBoundingClientRect().bottom
    )
    const looseGap = await gap()
    await first.click()
    await page.keyboard.press('End')
    await expect(tight).toHaveCount(0)
    await page.keyboard.press('Backspace')
    await expect(first).toHaveText(text.slice(0, -1))
    await expect(tight).toHaveCount(1)
    await expect.poll(gap).toBeLessThan(looseGap)
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('- ' + text.slice(0, -1) + '\n- 다음리스트\n')
    await clickMenuById(app, 'undoMenuItem')
    await expect(first).toHaveText(text)
    await expect(tight).toHaveCount(0)
  } finally {
    await app.close()
  }
})

for (const key of ['Delete', 'Backspace']) {
  test(key + ' joins tight lists as soon as their blank paragraph disappears', async() => {
    const raw = '- 앞\n\n&nbsp;\n\n- 뒤\n'
    const joined = '- 앞\n- 뒤\n'
    const { app, page, filePath } = await launchWithMarkdown(raw)
    let gap: number
    try {
      const lists = page.locator('.mu-container ul.mu-tight-list')
      const paragraphs = page.locator('.mu-paragraph-content')
      await expect(lists).toHaveCount(2)
      await paragraphs.nth(1).click()
      await page.keyboard.press(key)
      await expect(lists).toHaveCount(1)
      await expect(lists.locator('li')).toHaveText(['앞', '뒤'])
      gap = await paragraphs.evaluateAll(([a, b]) =>
        b.getBoundingClientRect().top - a.getBoundingClientRect().bottom
      )
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(joined)
      await clickMenuById(app, 'undoMenuItem')
      await expect(lists).toHaveCount(2)
      await expect(paragraphs).toHaveCount(3)
      await clickMenuById(app, 'redoMenuItem')
      await expect(lists).toHaveCount(1)
      await page.keyboard.insertText('!')
      await expect(paragraphs).toHaveText(key === 'Delete' ? ['앞', '!뒤'] : ['앞!', '뒤'])
    } finally {
      await app.close()
    }
    const reopened = await launchElectron([filePath])
    try {
      const paragraphs = reopened.page.locator('.mu-paragraph-content')
      await expect(reopened.page.locator('.mu-container ul.mu-tight-list')).toHaveCount(1)
      await expect(paragraphs).toHaveText(['앞', '뒤'])
      expect(await paragraphs.evaluateAll(([a, b]) =>
        b.getBoundingClientRect().top - a.getBoundingClientRect().bottom
      )).toBeCloseTo(gap)
    } finally {
      await reopened.app.close()
    }
  })
}

for (const key of ['Delete', 'Backspace']) {
  test(key + ' joins numbered lists when the intervening text joins item three', async() => {
    const lead = '1. 123\n2. 123\n3. 123123213'
    const middle = '여기서 백스페이스를 누르거나 바로 위 항목에서 delete 누르면.'
    const initial = lead + '\n\n' + middle + '\n\n1. 12312123\n'
    const source = initial + '2. \n'
    const joined = lead + middle + '\n4. 12312123\n5. \n'
    const { app, page, filePath } = await launchWithMarkdown(key === 'Delete' ? source : initial)
    try {
      const lists = page.locator('.mu-container ol')
      const paragraphs = page.locator('.mu-paragraph-content')
      const save = async(expected: string) => {
        await clickMenuById(app, 'fileSaveMenuItem')
        await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
      }
      await expect(lists).toHaveCount(2)
      if (key === 'Backspace') {
        await paragraphs.last().click()
        await page.keyboard.press('End')
        await page.keyboard.press('Enter')
      }
      await expect(lists.last().locator('li')).toHaveCount(2)
      await save(source)
      await paragraphs.nth(key === 'Delete' ? 2 : 3).click()
      await page.keyboard.press(key === 'Delete' ? 'End' : 'Home')
      await page.keyboard.press(key)
      await expect(lists).toHaveCount(1)
      await expect(lists.locator('li')).toHaveCount(5)
      await expect(lists).toHaveClass(/mu-tight-list/)
      await save(joined)
      await clickMenuById(app, 'undoMenuItem')
      await expect(lists).toHaveCount(2)
      await save(source)
      await clickMenuById(app, 'redoMenuItem')
      await expect(lists).toHaveCount(1)
      await page.keyboard.insertText('!')
      await save(joined.replace(middle, '!' + middle))
    } finally {
      await app.close()
    }
  })
}

for (const via of ['marker', 'menu']) {
  test('converting a paragraph via ' + via + ' joins both adjacent lists', async() => {
    const { app, page } = await launchWithMarkdown('- 앞\n\n중간\n\n- 뒤\n')
    try {
      const lists = page.locator('.mu-container ul')
      const paragraphs = page.locator('.mu-paragraph-content')
      await paragraphs.nth(1).click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home')
      expect(await paragraphs.nth(1).evaluate((label) => {
        const selection = window.getSelection()
        return label.contains(selection?.focusNode ?? null) && selection?.focusOffset === 0
      })).toBe(true)
      if (via === 'marker') await page.keyboard.type('- ')
      else await clickMenuById(app, 'bulletListMenuItem')
      await expect(lists).toHaveCount(1)
      await expect(lists.locator('li')).toHaveText(['앞', '중간', '뒤'])
      await page.keyboard.insertText('!')
      await expect(paragraphs).toHaveText(['앞', '!중간', '뒤'])
    } finally {
      await app.close()
    }
  })
}

test('duplicating a list joins the copy and keeps the caret at the start of its last item', async() => {
  const { app, page, filePath } = await launchWithMarkdown('1. 하나\n2. 둘\n')
  try {
    const lists = page.locator('.mu-container ol')
    await page.locator('.mu-paragraph-content').first().click()
    await clickMenuById(app, 'duplicateMenuItem')
    await expect(lists).toHaveCount(1)
    await expect(lists.locator('li')).toHaveText(['하나', '둘', '하나', '둘'])
    await clickMenuById(app, 'undoMenuItem')
    await expect(lists.locator('li')).toHaveText(['하나', '둘'])
    await clickMenuById(app, 'redoMenuItem')
    await page.keyboard.insertText('!')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('1. 하나\n2. 둘\n3. 하나\n4. !둘\n')
  } finally {
    await app.close()
  }
})

test('typing after Shift+Enter replaces only the selected part of a list item', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- 가나다라마바사\n  - 자식\n- 다음\n')
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    await paragraphs.first().click()
    for (const key of ['Home', 'ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+Enter'])
      await page.keyboard.press(key)
    await page.keyboard.insertText('한')
    await expect(paragraphs).toHaveText(['가\n한라마바사', '자식', '다음'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', ''))
      .toBe('- 가  \n  한라마바사\n  - 자식\n- 다음\n')
  } finally {
    await app.close()
  }
})

test('Shift+Enter replaces a selection across items with one hard break', async() => {
  const raw = '- 가나\n- 다라\n  - 자식\n- 다음\n'
  const { app, page, filePath } = await launchWithMarkdown(raw)
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    await paragraphs.first().click()
    await paragraphs.evaluateAll(nodes => {
      const text = (i: number) => document.createTreeWalker(nodes[i], NodeFilter.SHOW_TEXT).nextNode()
      const selection = window.getSelection()
      const first = text(0)
      const second = text(1)
      if (!selection || !first || !second) throw new Error('Missing list selection')
      selection.setBaseAndExtent(second, 1, first, 1)
      document.dispatchEvent(new Event('selectionchange'))
    })
    const save = async(expected: string) => {
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
    }
    await page.keyboard.press('Shift+Enter')
    await expect(paragraphs).toHaveText(['가\n라', '자식', '다음'])
    await save('- 가  \n  라\n  - 자식\n- 다음\n')
    await clickMenuById(app, 'undoMenuItem')
    await save(raw)
    await clickMenuById(app, 'redoMenuItem')
    await page.keyboard.insertText('한')
    await save('- 가  \n  한라\n  - 자식\n- 다음\n')
  } finally {
    await app.close()
  }
})

for (const key of ['Shift+Tab', 'Backspace']) {
  test(key + ' keeps children of a pasted bullet inside a numbered item', async() => {
    const { app, page, filePath } = await launchWithMarkdown('8. 가나\n9. 다라\n   1. 마바\n   2. 사아\n10. 자차\n')
    try {
      const paragraphs = page.locator('.mu-paragraph-content')
      await paragraphs.nth(3).click()
      await page.keyboard.press('Home')
      await app.evaluate(({ clipboard }) => clipboard.writeText('- 새글\n  - 첫줄\n  - 끝줄'))
      await page.keyboard.press(mod + '+v')
      await expect(paragraphs).toHaveText(['가나', '다라', '마바', '새글', '첫줄', '끝줄사아', '자차'])
      const save = async(body: string) => {
        await clickMenuById(app, 'fileSaveMenuItem')
        await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', ''))
          .toBe('8. 가나\n9. 다라\n   1. 마바\n   2. ' + body + '\n10. 자차\n')
      }
      const pasted = '- 새글\n        - 첫줄\n        - 끝줄사아'
      const promoted = '새글\n      - 첫줄\n      - 끝줄사아'
      await save(pasted)
      await paragraphs.nth(3).click()
      await page.keyboard.press('Home')
      await page.keyboard.press(key)
      await save(promoted)
      await clickMenuById(app, 'undoMenuItem')
      await save(pasted)
      await clickMenuById(app, 'redoMenuItem')
      await save(promoted)
    } finally {
      await app.close()
    }
  })
}

test('cutting and repasting a partial quote through a nested list restores both edges', async() => {
  const source = '> 가나다\n>\n> 라마바\n\n- 사아자\n  - 차카타\n  - 파하\n- 끝\n'
  const { app, page, filePath } = await launchWithMarkdown(source)
  try {
    const paragraphs = page.locator('.mu-paragraph-content')
    await paragraphs.first().click()
    await paragraphs.evaluateAll(nodes => {
      const start = document.createTreeWalker(nodes[0], NodeFilter.SHOW_TEXT).nextNode()
      const end = document.createTreeWalker(nodes[3], NodeFilter.SHOW_TEXT).nextNode()
      const selection = window.getSelection()
      if (!start || !end || !selection) throw new Error('Missing text selection')
      selection.setBaseAndExtent(end, 2, start, 1)
      document.dispatchEvent(new Event('selectionchange'))
    })
    await page.keyboard.press(mod + '+x')
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toContain('차카')
    await expect.poll(async() => (await paragraphs.allTextContents()).join('')).toBe('가타파하끝')
    await page.keyboard.press(mod + '+v')
    await expect(paragraphs).toHaveText(['가나다', '라마바', '사아자', '차카타', '파하', '끝'])
    await expect(page.locator('.mu-container blockquote .mu-paragraph-content')).toHaveCount(2)
    await expect(page.locator('.mu-container ul ul .mu-paragraph-content')).toHaveText(['차카타', '파하'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(source)
  } finally {
    await app.close()
  }
})

for (const [position, keys, expected] of [
  ['start', ['Home', 'Enter'], '- x\n- 하나\n  - 둘\n- 셋\n'],
  ['middle', ['Home', 'ArrowRight', 'Enter'], '- 하\n- x나\n  - 둘\n- 셋\n'],
  ['end', ['End', 'Enter'], '- 하나\n  - x\n  - 둘\n- 셋\n'],
  ['hard break', ['End', 'Shift+Enter'], '- 하나  \n  x\n  - 둘\n- 셋\n']
] as const) {
  test('Enter on a parent label keeps its branch tight — ' + position, async() => {
    const { app, page, filePath } = await launchWithMarkdown('- 하나\n  - 둘\n- 셋\n')
    try {
      await page.locator('.mu-paragraph-content').first().click()
      for (const key of keys) await page.keyboard.press(key)
      await page.keyboard.press('x')
      await expect(page.locator('ul.mu-tight-list')).toHaveCount(2)
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
    } finally {
      await app.close()
    }
  })
}

test('Enter on a newly indented empty item outdents once then exits the list', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- 하나\n')
  try {
    await page.locator('.mu-paragraph-content').first().click()
    for (const key of ['End', 'Enter', 'Tab']) await page.keyboard.press(key)
    await expect(page.locator('.mu-container ul ul li')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(page.locator('.mu-container ul')).toHaveCount(1)
    await expect(page.locator('.mu-container ul.mu-tight-list > li')).toHaveCount(2)
    await page.keyboard.press('Enter')
    await page.keyboard.press('x')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('- 하나\n\nx\n')
  } finally {
    await app.close()
  }
})

for (const key of ['Enter', 'ArrowDown', 'ArrowUp']) {
  test(key + ' reaches a bare nested bullet loaded from disk', async() => {
    const source = '- alpha\n  - \n' + (key === 'Enter' ? '' : '- charlie\n')
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const paragraphs = page.locator('.mu-container .mu-paragraph-content')
      const child = page.locator('.mu-container ul ul .mu-paragraph-content')
      await expect(child).toHaveCount(1)
      await expect(child).toHaveText('')
      const start = key === 'Enter' ? child : key === 'ArrowDown' ? paragraphs.first() : paragraphs.last()
      await start.click()
      await page.keyboard.press('Home')
      await page.keyboard.press(key)
      await page.keyboard.press('x')
      await clickMenuById(app, 'fileSaveMenuItem')
      const expected = key === 'Enter' ? '- alpha\n- x\n' : '- alpha\n  - x\n- charlie\n'
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
    } finally {
      await app.close()
    }
  })
}

// The third column records normal Markdown formatting when typing x alone.
for (const [kind, child, savedChild = child] of [
  ['nested list', '  - bravo\n    - charlie'],
  ['numbered list', '  1. bravo'],
  ['task list', '  - [x] bravo'],
  ['indented code', '\n      code', '\n      code\n'],
  ['fenced code', '  ```js\n  code\n  ```'],
  ['quote', '  > quote'],
  ['table', '  | a | b |\n  | --- | --- |\n  | c | d |', '  | a   | b   |\n  | --- | --- |\n  | c   | d   |'],
  ['heading', '  # title'],
  ['continuation', '\n  continuation', '\n  continuation\n']
]) {
  test('Enter then Backspace restores typing before ' + kind, async() => {
    const source = '- alpha\n' + child + '\n- delta\n'
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const labels = page.locator('.mu-container .mu-paragraph-content')
      await labels.first().click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await expect(page.locator('.mu-container li li .mu-paragraph-content').first()).toHaveText('')
      await page.keyboard.press('Backspace')
      await page.keyboard.press('x')
      await expect(labels.first()).toHaveText('alphax')
      await clickMenuById(app, 'fileSaveMenuItem')
      const expected = '- alphax\n' + savedChild + '\n- delta\n'
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(expected)
    } finally {
      await app.close()
    }
  })
}

test('Backspace on an empty child returns typing to the parent label', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- alpha\n  - \n- charlie\n')
  try {
    const labels = page.locator('.mu-container .mu-paragraph-content')
    await labels.first().click()
    for (const key of ['Home', 'ArrowDown', 'Backspace']) await page.keyboard.press(key)
    await expect(labels).toHaveText(['alpha', 'charlie'])
    await page.keyboard.press('x')
    await expect(labels).toHaveText(['alphax', 'charlie'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('- alphax\n- charlie\n')
  } finally {
    await app.close()
  }
})

for (const key of [mod + '+[', 'Shift+Tab']) {
  test(key + ' outdents into a label-less numbered item without adding a sibling', async() => {
    const { app, page, filePath } = await launchWithMarkdown('1. - alpha\n2. - bravo\n')
    try {
      const labels = page.locator('.mu-container .mu-paragraph-content')
      await labels.last().click()
      for (const press of ['Home', 'ArrowRight', key]) await page.keyboard.press(press)
      await expect(page.locator('.mu-container ol > li')).toHaveCount(2)
      await expect(page.locator('.mu-container ol > li > ul')).toHaveCount(1)
      await page.keyboard.press('x')
      await expect(labels).toHaveText(['alpha', 'bxravo'])
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('1. - alpha\n2. bxravo\n')
    } finally {
      await app.close()
    }
  })
}

for (const marker of ['- [ ] ', '- [x] ', '- ']) {
  test('typing replaces a backward selection at the first label — ' + marker.trim(), async() => {
    const source = marker + 'alpha\n- [x] charlie\n'
    const { app, page, filePath } = await launchWithMarkdown(source)
    try {
      const labels = page.locator('.mu-container .mu-paragraph-content')
      await labels.first().click()
      await page.keyboard.press('End')
      await page.keyboard.press('Shift+ArrowUp')
      expect(await page.evaluate(() => window.getSelection()?.toString().trim())).toBe('alpha')
      await page.keyboard.press('b')
      await expect(labels).toHaveText(['b', 'charlie'])
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(source.replace('alpha', 'b'))
      await clickMenuById(app, 'undoMenuItem')
      await expect(labels).toHaveText(['alpha', 'charlie'])
      await clickMenuById(app, 'redoMenuItem')
      await expect(labels).toHaveText(['b', 'charlie'])
    } finally {
      await app.close()
    }
  })
}

test('typing after Shift+Left in a new task stays in its empty label', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- [x] alpha\n')
  try {
    const labels = page.locator('.mu-container .mu-paragraph-content')
    await labels.first().click()
    for (const key of ['End', 'Enter', 'Shift+ArrowLeft', 'b']) await page.keyboard.press(key)
    await expect(labels).toHaveText(['alpha', 'b'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('- [x] alpha\n- [ ] b\n')
  } finally {
    await app.close()
  }
})

test('Enter after deleting a parent label opens a paragraph and promotes its children', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- alpha\n  - bravo\n- delta\n')
  try {
    const labels = page.locator('.mu-container .mu-paragraph-content')
    await labels.first().click()
    for (const key of ['End', 'Shift+Home', 'Backspace', 'Enter']) await page.keyboard.press(key)
    await expect(labels).toHaveText(['', 'bravo', 'delta'])
    await expect(page.locator('.mu-container li li')).toHaveCount(0)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('x')
    await expect(labels).toHaveText(['x', 'bravo', 'delta'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('x\n\n- bravo\n- delta\n')
  } finally {
    await app.close()
  }
})

for (const [kind, child, keys, expected] of [
  ['whole label', '  > quote', ['Shift+Home'], 'x'],
  ['label suffix', '\n      code', ['Shift+ArrowLeft', 'Shift+ArrowLeft'], 'alpx']
] as const) {
  test('Enter then Backspace restores the parent after selecting ' + kind, async() => {
    const { app, page } = await launchWithMarkdown('- alpha\n' + child + '\n- delta\n')
    try {
      const label = page.locator('.mu-container .mu-paragraph-content').first()
      await label.click()
      for (const key of ['End', ...keys, 'Enter']) await page.keyboard.press(key)
      await expect(page.locator('.mu-container li li .mu-paragraph-content').first()).toHaveText('')
      await page.keyboard.press('Backspace')
      await page.keyboard.press('x')
      await expect(label).toHaveText(expected)
    } finally {
      await app.close()
    }
  })
}

for (const marker of ['- [ ] ', '- ', '1. ']) {
  test('Space, Tab and ArrowUp keep typing in the list label — ' + marker.trim(), async() => {
    const { app, page, filePath } = await launchWithMarkdown(marker + '사아\n')
    try {
      const label = page.locator('.mu-container li .mu-paragraph-content')
      await label.click()
      for (const key of ['Home', 'Space', 'Tab', 'ArrowUp']) await page.keyboard.press(key)
      await page.keyboard.insertText('가')
      await expect(label).toHaveText('가 사아')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe(marker + '가     사아\n')
    } finally {
      await app.close()
    }
  })
}

for (const marker of ['- ', '1. ', '- [ ] ']) {
  test('typing survives a space and indent shortcut in a new item — ' + marker.trim(), async() => {
    const { app, page, filePath } = await launchWithMarkdown(marker + '가나\n')
    try {
      const labels = page.locator('li .mu-paragraph-content')
      await labels.first().click()
      for (const key of ['End', 'Enter', 'Space', mod + '+]']) await page.keyboard.press(key)
      await page.keyboard.type('xy')
      await expect(page.locator('li li .mu-paragraph-content')).toHaveText('xy')
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8')).toContain('xy')
      await page.keyboard.press('End')
      await page.keyboard.press('Space')
      await page.keyboard.press(mod + '+[')
      await page.keyboard.type('ab')
      await expect(labels).toHaveText(['가나', 'xy ab'])
    } finally {
      await app.close()
    }
  })
}

for (const marker of ['- ', '- [ ] ', '1. ']) {
  test('typing after collapsing a selection onto a whitespace-only item — ' + marker.trim(), async() => {
    const { app, page, filePath } = await launchWithMarkdown(marker + 'abc\n')
    try {
      const labels = page.locator('li .mu-paragraph-content')
      await labels.first().click()
      for (const key of ['Home', 'Space', 'Enter', 'x', 'Shift+ArrowUp', 'ArrowLeft', 'y', 'z']) {
        await page.keyboard.press(key)
      }
      await expect(labels).toHaveText(['yz', 'xabc'])
      await clickMenuById(app, 'fileSaveMenuItem')
      await expect.poll(() => readFileSync(filePath, 'utf8')).toMatch(/yz\s+[\s\S]*xabc/)
    } finally {
      await app.close()
    }
  })
}

test('a space after Shift+Enter keeps Delete and Enter on the correct list item', async() => {
  const { app, page, filePath } = await launchWithMarkdown('- \n- abc\n')
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    const items = page.locator('.mu-container li')
    await page.locator('.mu-paragraph-content').first().click()
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.press('Space')
    await page.keyboard.press('Delete')
    await expect(items).toHaveCount(1)
    await page.keyboard.press('Enter')
    await page.keyboard.press('x')
    await expect(items).toHaveCount(2)
    await expect(items.last()).toHaveText('xabc')
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replaceAll('\r', '')).toBe('- &nbsp;  \n  &nbsp;\n- xabc\n')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
