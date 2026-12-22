import { beforeEach, expect, it, vi } from 'vitest'
import { ipcMain } from 'electron'
import { registerWindowHandlers } from 'main_renderer/ipc/window'
import configureMenu from 'main_renderer/menu/templates'
import { setLanguage } from 'main_renderer/i18n'
import type Keybindings from 'main_renderer/keyboard/shortcutHandler'
import type Preference from 'main_renderer/preferences'
import ko from '../../../static/locales/ko.json'

const { win, getMenu } = vi.hoisted(() => ({ win: { id: 1 }, getMenu: vi.fn() }))
vi.mock('electron', async() => {
  const { EventEmitter } = await import('node:events')
  return {
    app: { quit: vi.fn() },
    BrowserWindow: { fromWebContents: () => win, getAllWindows: () => [] },
    ipcMain: Object.assign(new EventEmitter(), { handle: vi.fn() }),
    Menu: { buildFromTemplate: vi.fn(), getApplicationMenu: getMenu }
  }
})
vi.mock('main_renderer/commands', async() => ({
  COMMANDS: (await import('common/commands/constants')).default
}))
vi.mock('main_renderer/menu/actions/file', () => ({}))
vi.mock('main_renderer/updates', () => ({ updateAsset: () => null }))
vi.mock('main_renderer/utils/pandoc', () => ({ PANDOC_EXPORT_FORMATS: [] }))

registerWindowHandlers()
const position = { x: 23, y: 20 }
const open = (submenu?: string) => {
  ipcMain.emit('mt::menu::popup-application', { sender: {} }, { ...position, submenu })
}

beforeEach(() => {
  getMenu.mockReset()
})

it('opens each existing Korean submenu by ID regardless of display order', () => {
  setLanguage('ko')
  const template = configureMenu(
    { getAccelerator: vi.fn() } as unknown as Keybindings,
    { getAll: () => ({}), getItem: vi.fn() } as unknown as Preference
  )
  const items = template.reverse().map(({ id, label, submenu }) => ({
    id, label, visible: true, enabled: true, submenu: submenu && { popup: vi.fn() }
  }))
  const popup = vi.fn()
  getMenu.mockReturnValue({ items, popup })
  const { file, edit, paragraph, format, window, theme, view, help } = ko.menu
  for (const [id, label] of Object.entries({
    fileMenu: file.file, editMenu: edit.edit, paragraphMenuEntry: paragraph.title,
    formatMenuItem: format.format, windowMenu: window.title, themeMenu: theme.theme,
    viewMenu: view.view, helpMenu: help.help
  })) {
    open(id)
    const target = items.find(item => item.label === label)
    expect(target?.submenu?.popup).toHaveBeenCalledExactlyOnceWith({ window: win, ...position })
  }
  expect(popup).not.toHaveBeenCalled()
  open()
  expect(popup).toHaveBeenCalledExactlyOnceWith({ window: win, ...position })
})

it('does not open disabled, hidden or unknown entries or fall back to the root menu', () => {
  const popup = vi.fn()
  getMenu.mockReturnValue({
    popup,
    items: [
      { id: 'formatMenuItem', enabled: false, visible: true, submenu: { popup } },
      { id: 'fileMenu', enabled: true, visible: false, submenu: { popup } }
    ]
  })
  open('formatMenuItem')
  open('fileMenu')
  open('missing')
  expect(popup).not.toHaveBeenCalled()
})
