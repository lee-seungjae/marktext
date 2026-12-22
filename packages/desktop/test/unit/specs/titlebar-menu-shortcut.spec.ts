import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref, type App } from 'vue'
import { createI18n } from 'vue-i18n'
import ElementPlus from 'element-plus'
import TitleBar from '@/components/titleBar/index.vue'
import ko from '../../../static/locales/ko.json'

const titleBarStyle = ref('custom')
vi.mock('@/config', () => ({ PATH_SEPARATOR: '\\' }))
vi.mock('@/store/preferences', () => ({ usePreferencesStore: () => ({ titleBarStyle }) }))
vi.mock('@/store/layout', () => ({ useLayoutStore: () => ({ showTabBar: ref(true) }) }))
vi.mock('@/store/editor', () => ({ useEditorStore: () => ({ currentFile: ref(null) }) }))

let app: App | undefined
const mount = (platform = 'win32') => {
  const popup = vi.fn()
  vi.stubGlobal('electron', {
    ipcRenderer: { on: () => () => {} },
    windowControl: { isFullScreen: () => false, isMaximized: () => false, popupApplicationMenu: popup }
  })
  const root = document.createElement('div')
  app = createApp(TitleBar, { platform })
  app.use(ElementPlus)
  app.use(createI18n({ legacy: false, locale: 'ko', messages: { ko } }))
  app.mount(root)
  return { root, popup }
}

afterEach(() => {
  app?.unmount()
  app = undefined
  titleBarStyle.value = 'custom'
  vi.unstubAllGlobals()
})

const press = (options: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: 'F10', bubbles: true, cancelable: true, ...options })
  document.body.dispatchEvent(event)
  return event
}

it('opens the same Korean application menu with F10 as with the Windows hamburger button', () => {
  const { root, popup } = mount()
  const button = root.querySelector<HTMLButtonElement>('.frameless-titlebar-menu')
  expect(button?.getAttribute('aria-keyshortcuts')).toBe('F10')
  button?.click()
  expect(popup).toHaveBeenCalledExactlyOnceWith({ x: 23, y: 20 })
  expect(press().defaultPrevented).toBe(true)
  expect(popup).toHaveBeenCalledTimes(2)
  expect(popup.mock.calls[1]).toEqual(popup.mock.calls[0])
  app?.unmount()
  app = undefined
  expect(press().defaultPrevented).toBe(false)
})

it.each([
  ['F', 'ㄹ', 'fileMenu'],
  ['E', 'ㄷ', 'editMenu'],
  ['P', 'ㅔ', 'paragraphMenuEntry'],
  ['O', 'ㅐ', 'formatMenuItem'],
  ['W', 'ㅈ', 'windowMenu'],
  ['T', 'ㅅ', 'themeMenu'],
  ['V', 'ㅍ', 'viewMenu'],
  ['H', 'ㅗ', 'helpMenu']
])('opens Alt+%s directly with Latin and Korean input', (letter, hangul, submenu) => {
  const { popup } = mount()
  for (const key of [letter.toLowerCase(), letter, hangul]) {
    const event = press({ key, code: 'Key' + letter, altKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(popup).toHaveBeenCalledExactlyOnceWith({ x: 23, y: 20, submenu })
    popup.mockClear()
  }
})

const altF = { key: 'f', code: 'KeyF', altKey: true }

it('preserves other shortcuts, AltGr and IME processing', () => {
  const { popup } = mount()
  for (const options of [
    { key: 'F4', code: 'F4' }, { key: 'x', code: 'KeyX' }, { altKey: false },
    { key: 'e', code: 'KeyE', ctrlKey: true }, { shiftKey: true }, { metaKey: true },
    { modifierAltGraph: true }, { repeat: true }, { isComposing: true }, { key: 'Process' }
  ]) {
    expect(press({ ...altF, ...options }).defaultPrevented).toBe(false)
  }
  expect(popup).not.toHaveBeenCalled()
})

it('leaves modified keys, composition, repeats and the native menu alone', async() => {
  const { popup } = mount()
  for (const options of [
    { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true },
    { isComposing: true }, { repeat: true }, { key: 'F9' }
  ]) {
    expect(press(options).defaultPrevented).toBe(false)
  }
  titleBarStyle.value = 'native'
  await nextTick()
  expect(press().defaultPrevented).toBe(false)
  expect(press(altF).defaultPrevented).toBe(false)
  expect(popup).not.toHaveBeenCalled()
})

it.each(['darwin', 'linux'])('leaves menu keys alone on %s', (platform) => {
  const { popup } = mount(platform)
  expect(press().defaultPrevented).toBe(false)
  expect(press(altF).defaultPrevented).toBe(false)
  expect(popup).not.toHaveBeenCalled()
})
