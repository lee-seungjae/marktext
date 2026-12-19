import {
  app,
  clipboard,
  dialog,
  net,
  shell,
  type BrowserWindow,
  type MessageBoxOptions
} from 'electron'
import log from 'electron-log'
import { t } from './i18n'
import { findUpdate, forkUrl, releaseAsset, releasesApi } from './githubRelease'

let checking = false

export function updateAsset(): string | null {
  const arch =
    process.platform === 'darwin' && app.runningUnderARM64Translation ? 'arm64' : process.arch
  return releaseAsset(process.platform, arch)
}

export function registerStartupUpdateCheck(): void {
  if (!app.isPackaged || !updateAsset()) return
  app.once('browser-window-focus', (_event, window) => {
    void checkForUpdate(window, 'startup')
  })
}

async function showMessage(
  window: BrowserWindow | null,
  options: MessageBoxOptions
): Promise<number> {
  if (window?.isDestroyed()) return -1
  const result = window
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options)
  return result.response
}

async function offerUpdate(
  window: BrowserWindow | null,
  tag: string,
  asset: string
): Promise<void> {
  const choice = await showMessage(window, {
    type: 'info',
    title: 'MarkText for GitHub',
    message: t('forkUpdate.available', { tag }),
    detail: t('forkUpdate.detail', { current: MARKTEXT_VERSION_STRING, asset }),
    buttons: [t('forkUpdate.copy'), t('forkUpdate.download'), t('forkUpdate.later')],
    defaultId: 2,
    cancelId: 2,
    noLink: true
  })
  if (choice === 0) {
    const instructions = `${forkUrl}/blob/github-editing/INSTALL.md`
    clipboard.writeText(t('forkUpdate.prompt', { tag, instructions }))
  } else if (choice === 1) {
    // Only the validated tag and a local filename enter the browser URL.
    await shell.openExternal(`${forkUrl}/releases/download/${tag}/${asset}`)
  }
}

export async function checkForUpdate(
  window: BrowserWindow | null,
  trigger: 'startup' | 'manual' = 'manual'
): Promise<void> {
  const asset = updateAsset()
  if (!asset || checking || window?.isDestroyed()) return
  checking = true
  try {
    // The fork publishes pre-releases, which GitHub excludes from /releases/latest.
    const response = await net.fetch(releasesApi, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MarkText-for-GitHub' },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    })
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`)
    const tag = findUpdate(await response.json(), MARKTEXT_VERSION_STRING, asset)
    if (tag) {
      await offerUpdate(window, tag, asset)
    } else if (trigger === 'manual') {
      await showMessage(window, { type: 'info', message: t('forkUpdate.current') })
    }
  } catch (error) {
    log.warn('MarkText for GitHub update check failed', error)
    if (trigger === 'manual') {
      await showMessage(window, { type: 'warning', message: t('forkUpdate.error') })
    }
  } finally {
    checking = false
  }
}
