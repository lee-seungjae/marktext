import { BrowserWindow, ipcMain, type Menu } from 'electron'
import {
  menuAccessKeys,
  type ApplicationMenuEntry,
  type ApplicationMenuId,
  type MenuPopupPosition
} from '@shared/types/menu'

const menuIds = Object.values(menuAccessKeys)

export function registerMenuAccessKeys(getMenu: (windowId: number) => Menu | null | undefined): void {
  ipcMain.handle('mt::menu::application-items', (event): ApplicationMenuEntry[] => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win?.isFocused()) return []
    const items = getMenu(win.id)?.items ?? []
    return items.flatMap(item => {
      const id = menuIds.find(id => id === item.id)
      if (!id || !item.visible || !item.submenu) return []
      return [{ id, label: item.label.replace(/&(&?)/g, '$1'), enabled: item.enabled }]
    })
  })

  ipcMain.handle('mt::menu::popup-submenu', async(event, id: ApplicationMenuId, position: MenuPopupPosition) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win?.isFocused() || !menuIds.includes(id)) return
    if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return
    // The menu may have been rebuilt or disabled since the access key was pressed.
    const item = getMenu(win.id)?.items.find(entry => entry.id === id)
    const submenu = item?.submenu
    if (!item?.visible || !item.enabled || !submenu) return

    // DOM rectangles use CSS pixels, while Electron positions popups in window DIPs.
    const zoom = event.sender.getZoomFactor()
    await new Promise<void>(resolve => {
      submenu.popup({
        window: win,
        x: Math.round(position.x * zoom),
        y: Math.round(position.y * zoom),
        sourceType: 'keyboard',
        callback: resolve
      })
    })
  })
}
