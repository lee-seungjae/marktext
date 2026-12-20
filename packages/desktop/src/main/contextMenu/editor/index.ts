import { Menu, MenuItem, type BrowserWindow, type IpcMainEvent, type MenuItemConstructorOptions } from 'electron'
import type { TableMenuContext } from '@shared/types/ipc'
import {
  getCUT,
  getCOPY,
  getPASTE,
  getCopyAsRich,
  getCopyAsHtml,
  getPasteAsPlainText,
  getLookUp,
  SEPARATOR,
  getInsertBefore,
  getInsertAfter
} from './menuItems'
import spellcheckMenuBuilder from './spellcheck'
import { t } from '../../i18n'
import { isOsx } from '../../config'

interface ContextMenuParams {
  isEditable: boolean
  hasImageContents?: boolean
  selectionText: string
  inputFieldType?: string
  editFlags: {
    canCut: boolean
    canCopy: boolean
    canPaste: boolean
    canEditRichly: boolean
  }
  misspelledWord?: string
  dictionarySuggestions?: string[]
  // Coordinates of the context-menu request. Electron names them `x`/`y` on
  // the params (not the event); the renderer passes them through unchanged.
  x: number
  y: number
}

type ContextMenuEvent = {
  preventDefault?: () => void
  readonly defaultPrevented?: boolean
}

const getContextItems = (): MenuItemConstructorOptions[] => [
  getInsertBefore(),
  getInsertAfter(),
  SEPARATOR,
  getCUT(),
  getCOPY(),
  getPASTE(),
  SEPARATOR,
  getCopyAsRich(),
  getCopyAsHtml(),
  getPasteAsPlainText()
]

const isInsideEditor = (params: ContextMenuParams): boolean => {
  const { isEditable, editFlags, inputFieldType } = params
  // WORKAROUND for Electron#32102: `params.spellcheckEnabled` is always false. Try to detect the editor container via other information.
  return isEditable && !inputFieldType && !!editFlags.canEditRichly
}

let nextRequest = 0

const requestTableContext = (win: BrowserWindow, request: number) =>
  new Promise<TableMenuContext | null>((resolve) => {
    const { ipc } = win.webContents
    const finish = (context: TableMenuContext | null) => {
      clearTimeout(timer)
      ipc.off('mt::cm-table-items', receive)
      resolve(context)
    }
    const receive = (_event: IpcMainEvent, id: number, context: TableMenuContext | null) => {
      if (id === request) finish(context)
    }
    // The normal editing menu must also work while the rich editor is unmounted.
    const timer = setTimeout(() => finish(null), 250)
    ipc.on('mt::cm-table-items', receive)
    win.webContents.send('mt::cm-table-request', request)
  })

export const showEditorContextMenu = async(
  win: BrowserWindow,
  _event: ContextMenuEvent,
  params: ContextMenuParams,
  isSpellcheckerEnabled: boolean
): Promise<void> => {
  const {
    isEditable,
    hasImageContents,
    selectionText,
    editFlags,
    misspelledWord,
    dictionarySuggestions
  } = params

  // NOTE: We have to get the word suggestions from this event because `webFrame.getWordSuggestions` and
  //       `webFrame.isWordMisspelled` doesn't work on Windows (Electron#28684).

  if (isInsideEditor(params) && !hasImageContents) {
    const hasText = selectionText.trim().length > 0
    const request = ++nextRequest
    const table = await requestTableContext(win, request)
    if (win.isDestroyed() || win.webContents.isDestroyed()) return

    // A rectangle is highlighted by Muya without a native text selection.
    const canCopy = table?.hasSelection || (hasText && editFlags.canCut && editFlags.canCopy)
    const isMisspelled = isEditable && !!selectionText && !!misspelledWord

    const menu = new Menu()
    if (isOsx && hasText) {
      menu.append(new MenuItem(getLookUp(selectionText)))
      menu.append(new MenuItem(SEPARATOR))
    }

    if (isSpellcheckerEnabled) {
      const spellingSubmenu = spellcheckMenuBuilder(
        isMisspelled,
        misspelledWord,
        dictionarySuggestions
      )
      menu.append(
        new MenuItem({
          label: t('contextMenu.spelling'),
          submenu: spellingSubmenu as Electron.MenuItemConstructorOptions[]
        })
      )
      menu.append(new MenuItem(SEPARATOR))
    }

    for (const { id, label, enabled } of table?.items ?? []) {
      menu.append(new MenuItem({
        id: `table-${id}`,
        label,
        enabled,
        click: () => win.webContents.send('mt::cm-table-action', request, id)
      }))
      if (id === 'removeRow' || id === 'removeColumn') menu.append(new MenuItem(SEPARATOR))
    }
    if (table) menu.append(new MenuItem(SEPARATOR))

    const contextItems = getContextItems()
    const copyItemIds = new Set([
      'cutMenuItem',
      'copyMenuItem',
      'copyAsHtmlMenuItem',
      'copyAsRichMenuItem'
    ])
    contextItems.forEach((item) => {
      if (item.id && copyItemIds.has(item.id)) {
        item.enabled = canCopy
      }
      menu.append(new MenuItem(item))
    })
    menu.popup({
      window: win,
      x: params.x,
      y: params.y,
      callback: () => {
        if (table && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('mt::cm-table-action', request, null)
      }
    })
  }
}
