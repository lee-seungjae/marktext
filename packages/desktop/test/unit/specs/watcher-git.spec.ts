import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { expect, it, vi } from 'vitest'
import Watcher from 'main_renderer/filesystem/watcher'

vi.mock('main_renderer/filesystem/markdown', () => ({ loadMarkdownFile: vi.fn() }))

it('excludes Git metadata from the initial project scan and directory watches', async() => {
  const root = await mkdtemp(join(tmpdir(), 'marktext-watch-'))
  const watcher = new Watcher({
    getItem: (key: string) => key === 'treePathExcludePatterns' ? [] : false
  } as never)
  const send = vi.fn()
  try {
    for (const folder of ['.git/objects', 'sub/.git/refs', '.github', '.git-backup', '.notes']) {
      await mkdir(join(root, folder), { recursive: true })
    }
    watcher.watch({ id: 1, webContents: { send } } as never, root, 'dir')
    const { watcher: tree } = Object.values(watcher.watchers)[0]
    await once(tree, 'ready')
    const watched = Object.keys(tree.getWatched()).map(dir => relative(root, dir))
    expect(watched).toEqual(expect.arrayContaining(['sub', '.github', '.git-backup', '.notes']))
    expect(watched).not.toContain('.git')
    expect(watched).not.toContain(join('sub', '.git'))
    expect(send).not.toHaveBeenCalledWith('mt::update-object-tree',
      expect.objectContaining({ change: expect.objectContaining({ name: '.git' }) }))
  } finally {
    for (const entry of Object.values(watcher.watchers)) await entry.watcher.close()
    await rm(root, { recursive: true, force: true })
  }
})
