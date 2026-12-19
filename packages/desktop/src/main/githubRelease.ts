const repository = 'lee-seungjae/marktext'
export const releasesApi = `https://api.github.com/repos/${repository}/releases?per_page=100`
export const forkUrl = `https://github.com/${repository}`

export function releaseAsset(platform: string, arch: string): string | null {
  if (platform === 'win32' && arch === 'x64') return 'MarkText-GitHub-win-x64.zip'
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) {
    return `MarkText-GitHub-mac-${arch}.dmg`
  }
  return null
}

function versionParts(tag: unknown): number[] | null {
  if (typeof tag !== 'string') return null
  const match = /^v(\d+)\.(\d+)\.(\d+)-github\.(\d+)$/.exec(tag)
  if (!match) return null
  const parts = match.slice(1).map(Number)
  return parts.every(Number.isSafeInteger) ? parts : null
}

function isNewer(candidate: number[], current: number[]): boolean {
  const index = candidate.findIndex((part, i) => part !== current[i])
  return index !== -1 && candidate[index] > current[index]
}

export function findUpdate(releases: unknown, installed: string, asset: string): string | null {
  let newest = versionParts(installed)
  if (!newest || !Array.isArray(releases)) throw new Error('Invalid fork release metadata')

  let tag: string | null = null
  for (const release of releases) {
    if (release?.draft !== false || typeof release.tag_name !== 'string') continue
    const parts = versionParts(release.tag_name)
    if (!parts || !isNewer(parts, newest) || !Array.isArray(release.assets)) continue
    const available = release.assets.some(
      (file: { name?: string; state?: string } | null) =>
        file?.name === asset && file.state === 'uploaded'
    )
    if (available) {
      newest = parts
      tag = release.tag_name
    }
  }
  return tag
}
