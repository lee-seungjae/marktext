import { type MenuItemConstructorOptions } from 'electron'
import edit from './edit'
import prefEdit from './prefEdit'
import file from './file'
import help from './help'
import marktext from './marktext'
import view from './view'
import window from './window'
import paragraph from './paragraph'
import format from './format'
import theme from './theme'
import { isOsx } from '../../config'
import type Keybindings from '../../keyboard/shortcutHandler'
import type Preference from '../../preferences'

export { default as dockMenu } from './dock'

export const configSettingMenu = (keybindings: Keybindings): MenuItemConstructorOptions[] => {
  return [
    ...(isOsx ? [marktext(keybindings)] : []),
    prefEdit(keybindings),
    help()
  ]
}

// MarkText handles commands in before-input-event. Keep shortcut text on the
// menu without registering a second handler, including implicit role shortcuts.
function disableCommandAccelerators(item: MenuItemConstructorOptions): void {
  if (Array.isArray(item.submenu)) {
    item.submenu.forEach(disableCommandAccelerators)
  } else {
    item.registerAccelerator = false
  }
}

export default function(
  keybindings: Keybindings,
  preferences: Preference,
  recentlyUsedFiles: string[] = [],
  useWindowsMenuBar = false
): MenuItemConstructorOptions[] {
  const topLevel = (key: string, item: MenuItemConstructorOptions): MenuItemConstructorOptions => {
    if (!useWindowsMenuBar) return item

    disableCommandAccelerators(item)
    // Some translations already mark a mnemonic, e.g. "&테마" or "主题(&T)".
    const label = (item.label ?? '').replaceAll('&', '')
    const index = label.toLowerCase().indexOf(key.toLowerCase())
    item.label = index < 0 ? `${label}(&${key})` : `${label.slice(0, index)}&${label.slice(index)}`
    return item
  }

  return [
    ...(isOsx ? [marktext(keybindings)] : []),
    topLevel('F', file(keybindings, preferences, recentlyUsedFiles)),
    topLevel('E', edit(keybindings)),
    topLevel('P', paragraph(keybindings, preferences)),
    topLevel('O', format(keybindings)),
    topLevel('W', window(keybindings)),
    topLevel('T', theme(preferences)),
    topLevel('V', view(keybindings)),
    topLevel('H', help())
  ]
}
