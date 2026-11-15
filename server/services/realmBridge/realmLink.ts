import { randomUUID } from 'node:crypto'

import type { RealmLink } from './bridge.js'

/** REALM_DEBUG=1 logs the first received chat lines, command results and kick details. */
const DEBUG = process.env.REALM_DEBUG === '1'
const IGNORED_TEXT_TYPES = new Set(['chat', 'whisper', 'announcement'])

export interface BedrockRealmLinkOptions {
  /** Auth cache key: must match the one used for the dashboard sign-in. */
  username: string
  /** Folder holding the cached Microsoft tokens for this account. */
  authDir: string
  realmId: string
  minecraftVersion?: string
  log: (message: string) => void
  onMsaCode: (code: { userCode: string; verificationUri: string; expiresInSec: number }) => void
  onProfile: (gamertag: string) => void
  onError: (message: string) => void
}

/** Joins a Realm as a bot (bedrock-protocol). Loaded lazily so the server only pays for it when used. */
export class BedrockRealmLink implements RealmLink {
  private textCb: (t: string) => void = () => {}
  private readonly stateCbs: Array<(up: boolean) => void> = []
  private emitState(up: boolean): void {
    for (const cb of this.stateCbs) {
      try {
        cb(up)
      } catch {
        /* a listener must not break the others */
      }
    }
  }
  private client: any
  private entityId: any = 0
  private backoff = 5000
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly o: BedrockRealmLinkOptions) {}

  onText(cb: (t: string) => void): void {
    this.textCb = cb
  }
  /** Several listeners are allowed (the bridge and the status tracker both need it). */
  onState(cb: (up: boolean) => void): void {
    this.stateCbs.push(cb)
  }

  start(): void {
    this.stopped = false
    void this.connect()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    const c = this.client
    this.client = undefined
    try {
      c?.disconnect?.()
    } catch {
      /* ignore */
    }
    this.emitState(false)
  }

  private async connect(): Promise<void> {
    if (this.stopped) return
    let bedrock: any
    try {
      const mod: any = await import('bedrock-protocol')
      bedrock = mod.default ?? mod
    } catch (error) {
      this.o.onError(`bedrock-protocol is not installed: ${String(error)}`)
      return
    }

    const options: Record<string, unknown> = {
      username: this.o.username,
      profilesFolder: this.o.authDir,
      realms: { realmId: this.o.realmId },
      conLog: () => {},
      onMsaCode: (data: any) =>
        this.o.onMsaCode({
          userCode: String(data.user_code),
          verificationUri: String(data.verification_uri),
          expiresInSec: Number(data.expires_in ?? 900),
        }),
    }
    if (this.o.minecraftVersion) options.version = this.o.minecraftVersion
    // Realms now join over NetherNet (WebRTC); bedrock-protocol picks the transport itself.
    // If the default pure-JS backend fails on Realms, set REALM_WEBRTC_BACKEND=wrtc.
    const backend = process.env.REALM_WEBRTC_BACKEND?.trim()
    if (backend === 'wrtc' || backend === 'werift') options.nethernet = { webrtcBackend: backend }

    this.o.log('Joining Realm...')
    let client: any
    try {
      client = bedrock.createClient(options)
    } catch (error) {
      this.o.onError(`Could not start the Realm client: ${String(error)}`)
      return this.scheduleReconnect()
    }
    this.client = client

    client.on('start_game', (p: any) => {
      this.entityId = p.entity_id ?? p.runtime_entity_id ?? 0
    })
    client.on('spawn', () => {
      this.backoff = 5000
      const name = client.profile?.name ?? client.username
      if (name) this.o.onProfile(String(name))
      this.o.log('Bot spawned in the Realm.')
      this.emitState(true)
    })
    client.on('text', (p: any) => {
      if (DEBUG && this.debugSeen < 40) {
        this.debugSeen++
        this.o.log(`[debug] text type=${String(p.type)} source=${String(p.source_name ?? '')} msg=${JSON.stringify(String(p.message ?? '')).slice(0, 160)}`)
      }
      if (IGNORED_TEXT_TYPES.has(String(p.type))) return
      const text = this.extractText(p)
      if (text) this.textCb(text)
    })
    const down = (why: string) => {
      if (this.client !== client) return
      this.client = undefined
      this.o.onError(`Disconnected from the Realm (${why}).`)
      this.emitState(false)
      this.scheduleReconnect()
    }
    client.on('close', () => down('closed'))
    client.on('kick', (p: any) => down(`kicked: ${p?.message || ''} ${DEBUG ? JSON.stringify(p) : ''}`.trim()))
    if (DEBUG) {
      client.on('disconnect', (p: any) => this.o.log(`[debug] disconnect packet ${JSON.stringify(p)}`))
      client.on('command_output', (p: any) => this.o.log(`[debug] command_output ${JSON.stringify(p).slice(0, 300)}`))
    }
    client.on('error', (e: unknown) => this.o.log(`client error: ${String(e)}`))
  }

  private extractText(p: any): string {
    const message = String(p.message ?? '')
    if (message.startsWith('{')) {
      try {
        const j = JSON.parse(message)
        if (Array.isArray(j.rawtext)) return j.rawtext.map((r: any) => String(r.text ?? '')).join('')
      } catch {
        /* not json */
      }
    }
    return message
  }

  private scheduleReconnect(): void {
    if (this.stopped) return
    const wait = this.backoff
    this.backoff = Math.min(this.backoff * 2, 60_000)
    this.o.log(`Reconnecting to the Realm in ${Math.round(wait / 1000)}s.`)
    this.timer = setTimeout(() => void this.connect(), wait)
  }

  private debugSeen = 0
  private debugCmds = 0

  sendCommand(command: string): void {
    if (!this.client) return
    if (DEBUG && this.debugCmds < 15) {
      this.debugCmds++
      this.o.log(`[debug] command ${command.slice(0, 120)}`)
    }
    this.client.queue('command_request', {
      command,
      origin: {
        type: 'player',
        uuid: this.client.profile?.uuid ?? randomUUID(),
        request_id: '',
        player_entity_id: this.entityId,
      },
      internal: false,
      version: 'latest',
    })
  }
}
