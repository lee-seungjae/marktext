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
const entries = [
  ['F', 'ㄹ', 'fileMenu', '파일'],
  ['E', 'ㄷ', 'editMenu', '편집'],
  ['P', 'ㅔ', 'paragraphMenuEntry', '단락'],
  ['O', 'ㅐ', 'formatMenuItem', '서식'],
  ['W', 'ㅈ', 'windowMenu', '창'],
  ['T', 'ㅅ', 'themeMenu', '테마'],
  ['V', 'ㅍ', 'viewMenu', '보기'],
  ['H', 'ㅗ', 'helpMenu', '도움말']
]

const mount = (platform = 'win32') => {
  const popup = vi.fn()
  const items = entries.map(([, , id, label]) => ({ id, label, enabled: true }))
  const invoke = vi.fn().mockResolvedValue(items)
  vi.stubGlobal('electron', {
    ipcRenderer: { on: () => () => {}, invoke },
    windowControl: { isFullScreen: () => false, isMaximized: () => false, popupApplicationMenu: popup }
  })
  const root = document.createElement('div')
  app = createApp(TitleBar, { platform })
  app.use(ElementPlus)
  app.use(createI18n({ legacy: false, locale: 'ko', messages: { ko } }))
  app.mount(root)
  return { root, popup, invoke, items }
}

afterEach(() => {
  app?.unmount()
  app = undefined
  titleBarStyle.value = 'custom'
  vi.unstubAllGlobals()
})

const press = (options: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: 'F10', bubbles: true, cancelable: true, ...options })
  document.activeElement?.dispatchEvent(event)
  return event
}
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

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

it.each(entries)('focuses the parent row for Alt+%s with Latin and Korean input', async(letter, hangul, _id, label) => {
  const { popup, invoke } = mount()
  for (const key of [letter.toLowerCase(), letter, hangul]) {
    const event = press({ key, code: 'Key' + letter, altKey: true })
    expect(event.defaultPrevented).toBe(true)
    await flush()
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(8)
    expect(document.activeElement?.textContent?.trim()).toBe(label)
    expect(document.activeElement?.getAttribute('aria-expanded')).toBe('false')
    expect(invoke).toHaveBeenCalledExactlyOnceWith('mt::menu::application-items')
    expect(popup).not.toHaveBeenCalled()
    press({ key: 'Escape' })
    await nextTick()
    invoke.mockClear()
  }
})

const altF = { key: 'f', code: 'KeyF', altKey: true }

it('skips disabled rows, handles another access key, and restores focus on Escape', async() => {
  const { items } = mount()
  items[1].enabled = false
  const editor = document.createElement('textarea')
  document.body.append(editor)
  editor.focus()
  press(altF)
  await flush()
  press({ key: 'ArrowDown' })
  await nextTick()
  expect(document.activeElement?.textContent?.trim()).toBe('단락')
  press(altF)
  await nextTick()
  expect(document.activeElement?.textContent?.trim()).toBe('파일')
  press({ key: 'ArrowUp' })
  expect(document.activeElement?.textContent?.trim()).toBe('도움말')
  press({ key: 'Escape' })
  await nextTick()
  expect(document.activeElement).toBe(editor)
  expect(document.querySelector('[role="menu"]')).toBeNull()
  editor.remove()
})

it('does not open a disabled parent or leave the menu behind on window blur', async() => {
  const { items, invoke } = mount()
  items[0].enabled = false
  press(altF)
  await flush()
  expect(document.querySelector('[role="menu"]')).toBeNull()
  press({ key: 'e', altKey: true })
  await flush()
  expect(document.activeElement?.textContent?.trim()).toBe('편집')
  window.dispatchEvent(new Event('blur'))
  await nextTick()
  expect(document.querySelector('[role="menu"]')).toBeNull()
  expect(invoke).not.toHaveBeenCalledWith('mt::menu::popup-submenu', expect.anything(), expect.anything())
})

it.each(['ArrowRight', 'Enter', 'click'])('keeps the parent visible until the submenu closes via %s', async(key) => {
  const { invoke } = mount()
  press(altF)
  await flush()
  const button = document.activeElement as HTMLButtonElement
  let closePopup!: () => void
  invoke.mockReturnValueOnce(new Promise<void>(resolve => { closePopup = resolve }))
  if (key === 'click') button.click()
  else press({ key })
  await nextTick()
  expect(invoke).toHaveBeenLastCalledWith('mt::menu::popup-submenu', 'fileMenu', { x: 0, y: 0 })
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(button.isConnected).toBe(true)
  closePopup()
  await flush()
  expect(button.isConnected).toBe(false)
})

it('preserves other shortcuts, AltGr and IME processing', async() => {
  const { popup, invoke } = mount()
  for (const options of [
    { key: 'F4', code: 'F4' }, { key: 'x', code: 'KeyX' }, { altKey: false },
    { key: 'e', code: 'KeyE', ctrlKey: true }, { shiftKey: true }, { metaKey: true },
    { modifierAltGraph: true }, { repeat: true }, { isComposing: true }, { key: 'Process' }
  ]) {
    expect(press({ ...altF, ...options }).defaultPrevented).toBe(false)
  }
  await nextTick()
  expect(invoke).not.toHaveBeenCalled()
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

it.each(['darwin', 'linux'])('leaves menu keys alone on %s', async(platform) => {
  const { popup, invoke } = mount(platform)
  expect(press().defaultPrevented).toBe(false)
  expect(press(altF).defaultPrevented).toBe(false)
  await nextTick()
  expect(invoke).not.toHaveBeenCalled()
  expect(popup).not.toHaveBeenCalled()
})
