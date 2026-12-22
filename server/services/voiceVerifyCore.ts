/**
 * In-game voice confirmation: the pure state logic (no Redis / socket imports, so it can be tested alone).
 *
 * A join from a device we do not trust yet is held until the real player confirms it in Minecraft chat
 * (!allow / !deny). Only the real player can send chat as their own gamertag, so this proves identity
 * without any sign-in. Approved devices are remembered so the prompt appears once per device.
 */

export interface KV {
  get(key: string): Promise<string | null>
  /** Returns false when nx is set and the key already exists. */
  set(key: string, value: string, opts?: { exSeconds?: number; nx?: boolean }): Promise<boolean>
  del(key: string): Promise<void>
  /** Increments and (re)sets the expiry on first use. Returns the new count. */
  incr(key: string, exSeconds: number): Promise<number>
}

import { randomBytes } from 'node:crypto'

export const PENDING_TTL_S = 60
export const TRUST_TTL_S = 30 * 24 * 3600
export const BLOCK_TTL_S = 5 * 60
export const RATE_WINDOW_S = 10 * 60
export const RATE_MAX = 10
export const CAP_TTL_S = 14 * 24 * 3600

export type VerifyMode = 'join' | 'held'

export interface PendingVerify {
  id: string
  gamertag: string
  mode: VerifyMode
  backendId: string
  instanceId: string
  roomCode: string
  socketId?: string
  deviceId?: string
  /** Keys that get blocked if the player says !deny (this device / address asking for this gamertag). */
  blockKeys: string[]
  /** Network address of the asking client, used only for rate limiting. */
  ip?: string
  label: string
  createdAt: number
}

export type CreateResult =
  | { ok: true; pending: PendingVerify }
  | { ok: false; reason: 'BLOCKED' | 'PENDING' | 'RATE' }

export const norm = (gamertag: string) => gamertag.trim().toLowerCase()

/** Accepts only a plausible random id; anything else is treated as "no device id". */
export function cleanDeviceId(raw: unknown): string | undefined {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(raw) ? raw : undefined
}

/**
 * A deny blocks that device / address from asking for THIS gamertag again. It is per gamertag on purpose:
 * many players share one mobile network address, and one denied request must not block them all.
 */
export function blockKeysFor(gamertag: string, deviceId: string | undefined, ip: string | undefined): string[] {
  const g = norm(gamertag)
  const keys: string[] = []
  if (deviceId) keys.push(`d:${deviceId}:${g}`)
  if (ip) keys.push(`ip:${ip}:${g}`)
  return keys
}

export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? ''
  if (/okhttp|sculwave/i.test(ua) || /Android/i.test(ua)) return 'Android app'
  if (/iPhone|iPad/i.test(ua)) return 'iPhone or iPad browser'
  return 'web browser'
}

const pendingKey = (g: string) => `vv:pending:${norm(g)}`
const trustKey = (g: string, d: string) => `vv:trust:${norm(g)}:${d}`

export class VerifyStore {
  private readonly kv: KV
  private readonly now: () => number
  private readonly newId: () => string

  constructor(
    kv: KV,
    now: () => number = Date.now,
    newId: () => string = () => randomBytes(6).toString('hex'),
  ) {
    this.kv = kv
    this.now = now
    this.newId = newId
  }

  async isTrusted(gamertag: string, deviceId?: string): Promise<boolean> {
    if (!deviceId) return false
    return (await this.kv.get(trustKey(gamertag, deviceId))) !== null
  }

  async trust(gamertag: string, deviceId: string): Promise<void> {
    await this.kv.set(trustKey(gamertag, deviceId), '1', { exSeconds: TRUST_TTL_S })
  }

  /** A backend whose addon can show the prompt says so; others are never asked (no lock-out). */
  async markSupported(backendId: string): Promise<void> {
    await this.kv.set(`vv:cap:${backendId}`, '1', { exSeconds: CAP_TTL_S })
  }

  async isSupported(backendId: string): Promise<boolean> {
    return (await this.kv.get(`vv:cap:${backendId}`)) !== null
  }

  async isBlocked(blockKeys: string[]): Promise<boolean> {
    for (const k of blockKeys) {
      if ((await this.kv.get(`vv:block:${k}`)) !== null) return true
    }
    return false
  }

  async block(blockKeys: string[]): Promise<void> {
    for (const k of blockKeys) await this.kv.set(`vv:block:${k}`, '1', { exSeconds: BLOCK_TTL_S })
  }

  async get(gamertag: string): Promise<PendingVerify | null> {
    const raw = await this.kv.get(pendingKey(gamertag))
    if (!raw) return null
    try {
      return JSON.parse(raw) as PendingVerify
    } catch {
      return null
    }
  }

  /**
   * Starts a confirmation. Only one may be pending per gamertag, so a second device cannot replace
   * (and then get approved by) the first one. Attempts are rate-limited per network address, not per
   * gamertag, so an attacker cannot lock the real player out by spamming their name.
   */
  async create(p: Omit<PendingVerify, 'id' | 'createdAt'>): Promise<CreateResult> {
    if (await this.isBlocked(p.blockKeys)) return { ok: false, reason: 'BLOCKED' }

    const pending: PendingVerify = { ...p, id: this.newId(), createdAt: this.now() }
    const stored = await this.kv.set(pendingKey(p.gamertag), JSON.stringify(pending), {
      exSeconds: PENDING_TTL_S,
      nx: true,
    })
    if (!stored) return { ok: false, reason: 'PENDING' }

    if (p.ip) {
      const n = await this.kv.incr(`vv:rate:${p.ip}`, RATE_WINDOW_S)
      if (n > RATE_MAX) {
        await this.kv.del(pendingKey(p.gamertag))
        return { ok: false, reason: 'RATE' }
      }
    }
    return { ok: true, pending }
  }

  /** Applies the player's answer. Returns null if there is no matching, current request. */
  async resolve(gamertag: string, id: string, approved: boolean): Promise<PendingVerify | null> {
    const pending = await this.get(gamertag)
    if (!pending || pending.id !== id) return null
    await this.kv.del(pendingKey(gamertag))
    if (approved) {
      if (pending.deviceId) await this.trust(gamertag, pending.deviceId)
    } else {
      await this.block(pending.blockKeys)
    }
    return pending
  }

  async clear(gamertag: string, id?: string): Promise<void> {
    if (id) {
      const p = await this.get(gamertag)
      if (!p || p.id !== id) return
    }
    await this.kv.del(pendingKey(gamertag))
  }
}
