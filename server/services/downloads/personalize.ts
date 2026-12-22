// Builds a copy of the official add-on release with the owner's own settings baked into
// scripts/generated/config.js (the same file the add-on already reads at start-up).
// Nothing else in the add-on is touched, so the manual setup keeps working unchanged.

import { patchZip } from './zipPatch'

export type PersonalizeOptions = {
  activationKey: string
  /** Address of THIS server, so the add-on does not call the public SculWave service. */
  serverUrl?: string | null
  /** Realm builds: the bridge bot's gamertag, when known. */
  bridgeGamertag?: string | null
  /** Dedicated-server builds: the name shown for this server. */
  serverName?: string | null
}

const CONFIG_PATH = /(^|\/)scripts\/generated\/config\.js$/
const CONFIG_BODY = /export\s+const\s+BackendConfig\s*=\s*(\{[\s\S]*?\})\s*(?:as\s+const\s*)?;?/

/** An http(s) address without a trailing slash, or null. */
export function cleanServerUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const u = new URL(value.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`.slice(0, 200)
  } catch {
    return null
  }
}

export function cleanServerName(value: string | null | undefined): string | null {
  if (!value) return null
  const v = value.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 48)
  return v || null
}

export function cleanGamertag(value: string | null | undefined): string | null {
  if (!value) return null
  const v = value.replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 32)
  return v || null
}

export function personalizeAddon(zip: Buffer, opts: PersonalizeOptions): Buffer {
  if (!opts.activationKey || /[\r\n"\\]/.test(opts.activationKey)) throw new Error('invalid activation key')
  const serverName = cleanServerName(opts.serverName)
  const gamertag = cleanGamertag(opts.bridgeGamertag)
  const serverUrl = cleanServerUrl(opts.serverUrl)

  const { output, hits } = patchZip(zip, (p) => CONFIG_PATH.test(p), (_p, content) => {
    const text = content.toString('utf8')
    const m = CONFIG_BODY.exec(text)
    if (!m) return null
    const cfg = JSON.parse(m[1]) as Record<string, unknown>
    cfg.activationKey = opts.activationKey
    if (serverUrl) cfg.serverUrl = serverUrl
    if (gamertag) cfg.realmBridgeGamertag = gamertag
    if (serverName) cfg.serverName = serverName
    return Buffer.from(`export const BackendConfig = ${JSON.stringify(cfg, null, 4)};\n`, 'utf8')
  })
  if (hits === 0) throw new Error('add-on config file not found in release')
  return output
}
