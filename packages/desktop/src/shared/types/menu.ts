// Menu template shapes used across main↔renderer. Mirrors the Electron
// MenuItemConstructorOptions surface narrowly enough for our use without
// pulling Electron types into renderer-only consumers.

export interface MenuTemplateItem {
  id?: string
  label?: string
  type?: 'normal' | 'separator' | 'submenu' | 'checkbox' | 'radio'
  accelerator?: string
  enabled?: boolean
  visible?: boolean
  checked?: boolean
  role?: string
  click?: string
  submenu?: MenuTemplateItem[]
  // Open shape — main-side menu builder occasionally tucks extra metadata in.
  [key: string]: unknown
}

export type MenuTemplate = MenuTemplateItem[]

export interface MenuPopupPosition {
  x: number
  y: number
}

export const menuAccessKeys = {
  KeyF: 'fileMenu',
  KeyE: 'editMenu',
  KeyP: 'paragraphMenuEntry',
  KeyO: 'formatMenuItem',
  KeyW: 'windowMenu',
  KeyT: 'themeMenu',
  KeyV: 'viewMenu',
  KeyH: 'helpMenu'
} as const

export type ApplicationMenuId = (typeof menuAccessKeys)[keyof typeof menuAccessKeys]

export interface ApplicationMenuEntry {
  id: ApplicationMenuId
  label: string
  enabled: boolean
}
