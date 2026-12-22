// Where the official add-on files come from. A self-hosted server can run offline, so the files are
// read from a local folder first; GitHub releases are only the fallback.
//
//   ADDON_DIR (default /app/data/addons): put the add-on files here, e.g.
//       SculWave-Realm.mcaddon      (name contains "realm"  -> Realm build)
//       sculwave-bedrock.zip        (any other name         -> Dedicated Server build)
//     The newest matching file wins, so updating means dropping in the new file.
//   GITHUB_REPO_REALM / GITHUB_REPO_BEDROCK (default SculWave/sculwave-plugin), GITHUB_TOKEN optional:
//     used only when the folder has no matching file.

import fs from 'node:fs'
import path from 'node:path'

export type AddonTarget = 'realm' | 'bedrock'

export type AddonFile = { name: string; data: Buffer }

const ADDON_FILE = /\.(mcaddon|mcpack|zip)$/i
const MAX_ASSET_BYTES = 40 * 1024 * 1024
const DEFAULT_REPO = 'SculWave/sculwave-plugin'
const CACHE_MS = 10 * 60 * 1000

const matches: Record<AddonTarget, (name: string) => boolean> = {
  realm: (name) => ADDON_FILE.test(name) && /realm/i.test(name),
  bedrock: (name) => ADDON_FILE.test(name) && !/realm/i.test(name),
}

export function isAddonTarget(value: string | null): value is AddonTarget {
  return value === 'realm' || value === 'bedrock'
}

function fromFolder(target: AddonTarget): AddonFile | null {
  const dir = process.env.ADDON_DIR?.trim() || '/app/data/addons'

  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return null
  }

  const candidates = names
    .filter(matches[target])
    .map((name) => ({ name, file: path.join(dir, name) }))
    .map((c) => ({ ...c, stat: fs.statSync(c.file) }))
    .filter((c) => c.stat.isFile() && c.stat.size > 0 && c.stat.size <= MAX_ASSET_BYTES)
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)

  const best = candidates[0]
  return best ? { name: best.name, data: fs.readFileSync(best.file) } : null
}

type GitHubAsset = { name: string; url: string; size: number }
type GitHubRelease = { tag_name: string; assets?: GitHubAsset[] }

const githubCache = new Map<string, { at: number; file: AddonFile }>()

async function fromGitHub(target: AddonTarget): Promise<AddonFile | null> {
  const repo =
    (target === 'realm' ? process.env.GITHUB_REPO_REALM : undefined) ??
    process.env.GITHUB_REPO_BEDROCK ??
    DEFAULT_REPO
  const token = process.env.GITHUB_TOKEN?.trim()
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers })
  if (!res.ok) return null

  const release = (await res.json()) as GitHubRelease
  const asset = release.assets?.find((a) => matches[target](a.name))
  if (!asset || asset.size > MAX_ASSET_BYTES) return null

  const key = `${target}:${release.tag_name}:${asset.name}:${asset.size}`
  const hit = githubCache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.file

  const download = await fetch(asset.url, {
    headers: { ...headers, Accept: 'application/octet-stream' },
    redirect: 'follow',
  })
  if (!download.ok) return null

  const file = { name: asset.name, data: Buffer.from(await download.arrayBuffer()) }
  githubCache.clear()
  githubCache.set(key, { at: Date.now(), file })
  return file
}

export async function loadAddon(target: AddonTarget): Promise<AddonFile | null> {
  const local = fromFolder(target)
  if (local) return local

  try {
    return await fromGitHub(target)
  } catch {
    return null
  }
}
