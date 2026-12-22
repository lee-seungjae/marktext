import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { setLanguage } from 'main_renderer/i18n'
import keybindingsWindows from 'main_renderer/keyboard/keybindingsWindows'
import AppMenu from 'main_renderer/menu'

vi.mock('electron', () => ({
  app: { quit: vi.fn() },
  BrowserWindow: { fromId: () => null, getAllWindows: () => [] },
  ipcMain: { on: vi.fn(), handle: vi.fn() },
  Menu: {
    buildFromTemplate: (items: MenuItemConstructorOptions[]) => ({ items, getMenuItemById: () => null }),
    getApplicationMenu: () => null
  }
}))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), error: vi.fn() } }))
vi.mock('main_renderer/config', () => ({ isWindows: true, isOsx: false, isLinux: false }))
vi.mock('main_renderer/menu/actions/file', () => ({}))
vi.mock('main_renderer/menu/actions/marktext', () => ({}))
vi.mock('main_renderer/commands', async() => ({ COMMANDS: (await import('common/commands/constants')).default }))

function setup() {
  const preferences = { getAll: () => ({}), getItem: (key: string) => key === 'language' ? 'ko' : undefined }
  const bindings = {
    getAccelerator: (id: string) => keybindingsWindows.get(id),
    registerEditorKeyHandlers: vi.fn(),
    registerAccelerator: vi.fn()
  }
  const menus = new AppMenu(preferences as never, bindings as never, '/tmp/mt-test')
  vi.spyOn(menus, 'getRecentlyUsedDocuments').mockReturnValue([])
  const native = { id: 1 }
  const custom = { id: 2 }
  menus.addEditorMenu(native as never, { useWindowsMenuBar: true })
  menus.addEditorMenu(custom as never)
  const items = (id: number) => menus.getWindowMenuById(id)?.items as unknown as MenuItemConstructorOptions[]
  return { menus, bindings, native, custom, items }
}

describe('Windows native menu bar', () => {
  it('keeps access keys per window through recent-file, shortcut and language changes', () => {
    const { menus, items } = setup()
    const labels = (id: number) => items(id).map(item => item.label)
    const korean = ['파일(&F)', '편집(&E)', '단락(&P)', '서식(&O)', '창(&W)', '테마(&T)', '보기(&V)', '도움말(&H)']
    expect(labels(1)).toEqual(korean)
    menus.updateAppMenu(['a&b.md'])
    expect(labels(1)).toEqual(korean)
    menus.updateKeybindings()
    expect(labels(1)).toEqual(korean)
    expect(labels(2)).toEqual(['파일', '편집', '단락', '서식', '창', '&테마', '보기', '도움말'])
    setLanguage('en')
    menus.updateAppMenu()
    expect(labels(1)).toEqual(['&File', '&Edit', '&Paragraph', 'F&ormat', '&Window', '&Theme', '&View', '&Help'])
    expect(labels(2)[0]).toBe('File')
  })

  it('leaves commands with MarkText and uses the Alt+F4 workaround only on the custom frame', () => {
    const { bindings, native, custom, items } = setup()
    const file = items(1)[0].submenu as MenuItemConstructorOptions[]
    const edit = items(1)[1].submenu as MenuItemConstructorOptions[]
    expect(file.find(item => item.accelerator === 'Ctrl+S')?.registerAccelerator).toBe(false)
    expect(edit.find(item => item.role === 'copy')?.registerAccelerator).toBe(false)
    expect(file.some(item => Array.isArray(item.submenu) && item.submenu.some(
      child => child.accelerator === 'Ctrl+Alt+E' && child.registerAccelerator === false
    ))).toBe(true)
    expect(bindings.registerEditorKeyHandlers).toHaveBeenCalledWith(native)
    expect(bindings.registerAccelerator).toHaveBeenCalledExactlyOnceWith(custom, 'Alt+F4', expect.any(Function))
  })
})
