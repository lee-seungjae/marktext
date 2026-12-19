import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveClipboardAsset } from 'main_renderer/filesystem/clipboardAsset'

const { uuid } = vi.hoisted(() => ({ uuid: vi.fn() }))
vi.mock('node:crypto', async(importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  randomUUID: uuid
}))

let directory: string
let document: string
beforeEach(async() => {
  directory = await mkdtemp(path.join(tmpdir(), '한글 문서 '))
  document = path.join(directory, '설계 문서.md')
  await writeFile(document, '')
})
afterEach(async() => {
  await rm(directory, { recursive: true, force: true })
})

it('creates document-relative PNG paths and retries without overwriting an existing asset', async() => {
  uuid.mockReturnValueOnce('first').mockReturnValueOnce('first').mockReturnValueOnce('second')
  const original = await saveClipboardAsset(document, Buffer.from('original'))
  const next = await saveClipboardAsset(document, Buffer.from('new'))
  expect(original).toBe('설계 문서.assets/first.png')
  expect(next).toBe('설계 문서.assets/second.png')
  expect(await readFile(path.join(directory, original), 'utf8')).toBe('original')
  expect(await readFile(path.join(directory, next), 'utf8')).toBe('new')
  expect((await readdir(directory)).sort()).toEqual(['설계 문서.assets', '설계 문서.md'])
})

it('isolates documents in the same directory and removes only the final extension', async() => {
  uuid.mockReturnValue('shared')
  for (const name of ['Design', 'Design.v2']) {
    const asset = await saveClipboardAsset(path.join(directory, name + '.md'), Buffer.from(name))
    expect(asset).toBe(`${name}.assets/shared.png`)
    expect(await readFile(path.join(directory, asset), 'utf8')).toBe(name)
  }
})
