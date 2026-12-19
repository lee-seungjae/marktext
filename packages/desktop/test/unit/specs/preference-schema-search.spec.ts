import { expect, it, vi } from 'vitest'
import { getTranslatedSearchContent, matchesSearch } from '../../../src/renderer/src/prefComponents/sideBar/config'

vi.mock('../../../src/renderer/src/i18n', () => ({ t: (key: string) => key }))

it('hides image storage and upload preferences while retaining export controls', () => {
  const keys = getTranslatedSearchContent().map(entry => entry.key)
  expect(keys).toContain('showPandocConvert')
  for (const key of ['imageInsertAction', 'imageFolderPath', 'imagePreferRelativeDirectory',
    'imageRelativeDirectoryBase', 'imageRelativeDirectoryName', 'imageUploader', 'cliScript']) {
    expect(keys).not.toContain(key)
  }
})

it('indexes startup restoration controls alongside existing preferences', () => {
  const entries = getTranslatedSearchContent()
  for (const key of ['autoSave', 'restoreLayoutState', 'restoreEditors', 'restoreViewState']) {
    expect(entries.find(entry => entry.key === key)).toMatchObject({
      routeCategory: 'files',
      categoryEn: 'Files',
      description: expect.any(String)
    })
  }
})

it('finds smooth scrolling in Appearance by its label and motion preference', () => {
  const entry = getTranslatedSearchContent().find(entry => entry.key === 'smoothScrolling')
  expect(entry).toMatchObject({ routeCategory: 'appearance' })
  if (!entry) return
  for (const query of ['smoothScrolling', 'Smooth scrolling', 'reduce motion']) {
    expect(matchesSearch(entry, query)).toBe(true)
  }
})

it('routes the fancy-list search result to Markdown preferences', () => {
  const entry = getTranslatedSearchContent().find(entry => entry.key === 'fancyLists')
  expect(entry).toMatchObject({
    routeCategory: 'markdown',
    categoryEn: 'Markdown',
    preference: 'preferences.markdown.extensions.fancyLists'
  })
})

it('finds CJK compatibility by its key, label and CommonMark explanation', () => {
  const entry = getTranslatedSearchContent().find(entry => entry.key === 'cjkEmphasis')
  expect(entry).toMatchObject({
    routeCategory: 'markdown',
    preference: 'preferences.markdown.compatibility.cjkEmphasis'
  })
  if (!entry) return
  for (const query of ['cjkEmphasis', 'CJK emphasis', 'CommonMark']) {
    expect(matchesSearch(entry, query)).toBe(true)
  }
})

it('includes auxiliary controls and searches real labels, descriptions and stable IDs', () => {
  const entries = getTranslatedSearchContent()
  for (const key of ['treePathExcludePatterns', 'customCss']) {
    expect(entries.some(entry => entry.key === key)).toBe(true)
  }
  const task = entries.find(entry => entry.key === 'autoCheck')
  expect(task).toBeDefined()
  if (!task) return
  expect(matchesSearch(task, 'parent subtasks')).toBe(true)
  expect(matchesSearch(task, 'autoCheck')).toBe(true)
  expect(matchesSearch(task, 'encoding')).toBe(false)
})

it('offers only Mermaid diagram settings in GitHub editing', () => {
  const keys = getTranslatedSearchContent().map(entry => entry.key)
  expect(keys).toContain('mermaidLightTheme')
  expect(keys).toContain('mermaidDarkTheme')
  expect(keys).not.toContain('plantumlServer')
  expect(keys).not.toContain('sequenceTheme')
})
