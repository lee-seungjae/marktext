import { beforeEach, expect, it, vi } from 'vitest'
import { ipcMain } from 'electron'
import { registerWindowHandlers } from 'main_renderer/ipc/window'
import { registerMenuAccessKeys } from 'main_renderer/menu/accessKeys'
import configureMenu from 'main_renderer/menu/templates'
import { setLanguage } from 'main_renderer/i18n'
import type Keybindings from 'main_renderer/keyboard/shortcutHandler'
import type Preference from 'main_renderer/preferences'
import ko from '../../../static/locales/ko.json'

const { win, getMenu, handle } = vi.hoisted(() => ({
  win: { id: 1, isFocused: () => true }, getMenu: vi.fn(), handle: vi.fn()
}))
vi.mock('electron', async() => {
  const { EventEmitter } = await import('node:events')
  return {
    app: { quit: vi.fn() },
    BrowserWindow: { fromWebContents: () => win, getAllWindows: () => [] },
    ipcMain: Object.assign(new EventEmitter(), { handle }),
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
const event = { sender: { getZoomFactor: () => 1.5 } }
const invoke = (channel: string, ...args: unknown[]) => {
  const call = handle.mock.calls.find(([name]) => name === channel)
  if (!call) throw new Error('Missing handler ' + channel)
  return call[1](event, ...args)
}

beforeEach(() => {
  getMenu.mockReset()
  handle.mockClear()
  registerMenuAccessKeys(getMenu)
})

it('provides the current window’s Korean menu in display order without opening a submenu', () => {
  setLanguage('ko')
  const template = configureMenu(
    { getAccelerator: vi.fn() } as unknown as Keybindings,
    { getAll: () => ({}), getItem: vi.fn() } as unknown as Preference
  )
  const items = template.reverse().map(({ id, label, submenu }) => ({
    id, label, visible: true, enabled: id !== 'formatMenuItem', submenu: submenu && { popup: vi.fn() }
  }))
  const popup = vi.fn()
  getMenu.mockReturnValue({ items, popup })
  const { file, edit, paragraph, format, window, theme, view, help } = ko.menu
  expect(invoke('mt::menu::application-items')).toEqual([
    { id: 'helpMenu', label: help.help, enabled: true },
    { id: 'viewMenu', label: view.view, enabled: true },
    { id: 'themeMenu', label: theme.theme.replace('&', ''), enabled: true },
    { id: 'windowMenu', label: window.title, enabled: true },
    { id: 'formatMenuItem', label: format.format, enabled: false },
    { id: 'paragraphMenuEntry', label: paragraph.title, enabled: true },
    { id: 'editMenu', label: edit.edit, enabled: true },
    { id: 'fileMenu', label: file.file, enabled: true }
  ])
  expect(getMenu).toHaveBeenCalledWith(win.id)
  for (const item of items) expect(item.submenu?.popup).not.toHaveBeenCalled()
  expect(popup).not.toHaveBeenCalled()
  ipcMain.emit('mt::menu::popup-application', event, position)
  expect(popup).toHaveBeenCalledExactlyOnceWith({ window: win, ...position })
})

it('opens a native submenu only on activation at the zoom-adjusted edge of its row', async() => {
  const popup = vi.fn()
  getMenu.mockReturnValue({
    items: [{ id: 'fileMenu', enabled: true, visible: true, submenu: { popup } }]
  })
  const closed = invoke('mt::menu::popup-submenu', 'fileMenu', { x: 151, y: 32 })
  expect(popup).toHaveBeenCalledExactlyOnceWith({
    window: win, x: 227, y: 48, sourceType: 'keyboard', callback: expect.any(Function)
  })
  popup.mock.calls[0][0].callback()
  await closed
})

it('does not open disabled, hidden or unknown entries or fall back to the root menu', async() => {
  const popup = vi.fn()
  getMenu.mockReturnValue({
    popup,
    items: [
      { id: 'formatMenuItem', enabled: false, visible: true, submenu: { popup } },
      { id: 'fileMenu', enabled: true, visible: false, submenu: { popup } }
    ]
  })
  await invoke('mt::menu::popup-submenu', 'formatMenuItem', position)
  await invoke('mt::menu::popup-submenu', 'fileMenu', position)
  await invoke('mt::menu::popup-submenu', 'missing', position)
  expect(popup).not.toHaveBeenCalled()
})
