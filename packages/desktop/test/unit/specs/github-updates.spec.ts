// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as releases from 'main_renderer/githubRelease'
import { setLanguage } from 'main_renderer/i18n'
import { checkForUpdate, registerStartupUpdateCheck } from 'main_renderer/updates'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  message: vi.fn(),
  open: vi.fn(),
  copy: vi.fn(),
  warn: vi.fn()
}))

const app = Object.assign(new EventEmitter(), { isPackaged: true })

vi.mock('electron', () => ({
  get app() {
    return app
  },
  BrowserWindow: { getAllWindows: () => [] },
  net: { fetch: mocks.fetch },
  clipboard: { writeText: mocks.copy },
  shell: { openExternal: mocks.open },
  dialog: { showMessageBox: mocks.message }
}))
vi.mock('electron-log', () => ({ default: { warn: mocks.warn } }))

const asset = 'MarkText-GitHub-win-x64.zip'
const installed = 'v0.24.0-github.9'
const tag = 'v0.24.0-github.10'
const release = (version: string, name = asset) => ({
  tag_name: version,
  draft: false,
  prerelease: true,
  assets: [{ name, state: 'uploaded', browser_download_url: 'https://example.org/other.zip' }]
})

describe('fork release selection', () => {
  it('selects the newest compatible published fork tag, including pre-releases', () => {
    const candidates = [
      release('v0.24.0-github.8'),
      release(tag),
      release('v0.25.0-github.1', 'MarkText-GitHub-mac-arm64.dmg'),
      release('v0.26.0'),
      release('v0.27.0-github.1/other'),
      { ...release('v0.28.0-github.1'), draft: true },
      { ...release('v0.29.0-github.1'), assets: [{ name: asset, state: 'starter' }] },
      null
    ]
    expect(releases.findUpdate(candidates, installed, asset)).toBe(tag)
    expect(releases.findUpdate(candidates, tag, asset)).toBeNull()
    expect(releases.findUpdate([release('v0.25.0-github.1'), release(tag)], installed, asset)).toBe(
      'v0.25.0-github.1'
    )
    expect(() => releases.findUpdate({}, tag, asset)).toThrow()
  })

  it('selects only the published platform and architecture combinations', () => {
    expect(releases.releaseAsset('win32', 'x64')).toBe(asset)
    expect(releases.releaseAsset('darwin', 'x64')).toBe('MarkText-GitHub-mac-x64.dmg')
    expect(releases.releaseAsset('darwin', 'arm64')).toBe('MarkText-GitHub-mac-arm64.dmg')
    expect(releases.releaseAsset('linux', 'x64')).toBeNull()
    expect(releases.releaseAsset('win32', 'arm64')).toBeNull()
  })
})

describe('fork update notification', () => {
  const win = { isDestroyed: () => false } as BrowserWindow
  beforeEach(() => {
    app.isPackaged = true
    vi.stubGlobal('MARKTEXT_VERSION_STRING', installed)
    vi.spyOn(releases, 'releaseAsset').mockReturnValue(asset)
    setLanguage('ko')
    mocks.fetch.mockResolvedValue({ ok: true, json: async() => [release(tag)] })
    mocks.message.mockResolvedValue({ response: 2 })
  })

  afterEach(() => {
    app.removeAllListeners()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('checks once on first focus, and Later neither downloads nor copies', async() => {
    registerStartupUpdateCheck()
    expect(mocks.fetch).not.toHaveBeenCalled()
    app.emit('browser-window-focus', {}, win)
    app.emit('browser-window-focus', {}, win)
    await vi.waitFor(() => expect(mocks.message).toHaveBeenCalledOnce())
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(
      'https://api.github.com/repos/lee-seungjae/marktext/releases?per_page=100',
      expect.objectContaining({ credentials: 'omit', signal: expect.any(AbortSignal) })
    )
    expect(mocks.message).toHaveBeenCalledWith(
      win,
      expect.objectContaining({
        message: expect.stringContaining(tag),
        detail: expect.stringContaining(installed),
        buttons: ['AI 업데이트 요청문 복사', '직접 다운로드', '나중에'],
        defaultId: 2,
        cancelId: 2
      })
    )
    expect(mocks.copy).not.toHaveBeenCalled()
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('does not query GitHub on a development launch', () => {
    app.isPackaged = false
    registerStartupUpdateCheck()
    app.emit('browser-window-focus', {}, win)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('copies the selected release and trusted install guide without opening a URL', async() => {
    mocks.message.mockResolvedValue({ response: 0 })
    await checkForUpdate(win, 'startup')
    const prompt = mocks.copy.mock.calls[0][0]
    expect(prompt).toContain(tag)
    expect(prompt).toContain(
      'https://github.com/lee-seungjae/marktext/blob/github-editing/INSTALL.md'
    )
    expect(prompt).toContain('SHA-256')
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it('opens only the canonical fork asset URL and prevents duplicate dialogs', async() => {
    mocks.message.mockResolvedValue({ response: 1 })
    await Promise.all([checkForUpdate(win, 'startup'), checkForUpdate(win)])
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith(
      `https://github.com/lee-seungjae/marktext/releases/download/${tag}/${asset}`
    )
    expect(mocks.copy).not.toHaveBeenCalled()
  })

  it('keeps network failures and current versions quiet at startup and allows manual retries', async() => {
    mocks.fetch
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValue({ ok: true, json: async() => [release(installed)] })
    await checkForUpdate(win, 'startup')
    await checkForUpdate(win, 'startup')
    await checkForUpdate(win, 'startup')
    expect(mocks.message).not.toHaveBeenCalled()
    await checkForUpdate(win)
    expect(mocks.message).toHaveBeenCalledWith(
      win,
      expect.objectContaining({ message: '이미 최신 버전입니다.' })
    )
    mocks.fetch.mockRejectedValueOnce(new Error('offline'))
    await checkForUpdate(win)
    expect(mocks.message).toHaveBeenLastCalledWith(
      win,
      expect.objectContaining({ type: 'warning' })
    )
  })

  it('never prompts on a window closed during the request', async() => {
    const isDestroyed = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    await checkForUpdate({ isDestroyed } as unknown as BrowserWindow, 'startup')
    expect(mocks.message).not.toHaveBeenCalled()
  })
})
