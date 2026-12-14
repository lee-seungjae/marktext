import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { saveClipboardAsset } from 'main_renderer/filesystem/clipboardAsset'

const { uuid } = vi.hoisted(() => ({ uuid: vi.fn() }))
vi.mock('node:crypto', async(importOriginal) => ({
  ...await importOriginal<typeof import('node:crypto')>(),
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
  expect(original).toBe('assets/first.png')
  expect(next).toBe('assets/second.png')
  expect(await readFile(path.join(directory, original), 'utf8')).toBe('original')
  expect(await readFile(path.join(directory, next), 'utf8')).toBe('new')
  expect((await readdir(directory)).sort()).toEqual(['assets', '설계 문서.md'])
})
