import { randomUUID } from 'node:crypto'
import { lstat, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { imageAssetDirectory } from '../../shared/imageAssets'

export async function saveClipboardAsset(document: string, png: Uint8Array): Promise<string> {
  if (!path.isAbsolute(document) || !png.length) throw new Error('Missing document or PNG')
  const directory = path.join(path.dirname(document), imageAssetDirectory(path.basename(document)))
  await mkdir(directory, { recursive: true })
  if ((await lstat(directory)).isSymbolicLink()) throw new Error('Linked assets directory')
  for (let attempt = 0; attempt < 5; attempt++) {
    const name = randomUUID() + '.png'
    try {
      await writeFile(path.join(directory, name), png, { flag: 'wx' })
      return path.basename(directory) + '/' + name
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('Could not allocate a unique image name')
}
