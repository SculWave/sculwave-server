/**
 * In-game voice confirmation, server wiring. The logic lives in voiceVerifyCore.ts.
 * Enabled with VOICE_VERIFY=1 (off by default: nothing below runs unless it is on).
 */
import type { Namespace, Socket } from 'socket.io'

import { redis } from './redis'
import { eventBus } from './redis/EventBus'
import { backendSocketStore } from './backendRedis/backendSocketStore'
import { log } from '@/server/utils/logger'
import { VerifyStore, type KV } from './voiceVerifyCore'

export const verifyEnabled = () => process.env.VOICE_VERIFY === '1'

const kv: KV = {
  async get(key) {
    return (await redis.get(key)) ?? null
  },
  async set(key, value, opts) {
    const r = await redis.set(key, value, {
      ...(opts?.exSeconds ? { expiration: { type: 'EX' as const, value: opts.exSeconds } } : {}),
      ...(opts?.nx ? { condition: 'NX' as const } : {}),
    })
    return r === 'OK'
  },
  async del(key) {
    await redis.del(key)
  },
  async incr(key, exSeconds) {
    const n = await redis.incr(key)
    if (n === 1) await redis.expire(key, exSeconds)
    return n
  },
}

export const verifyStore = new VerifyStore(kv)

export { clientIp } from '../utils/clientIp'

// Requests waiting for an answer on THIS node (request id -> client socket id). Used for timeouts.
const waiting = new Map<string, string>()
export const markWaiting = (id: string, socketId: string) => void waiting.set(id, socketId)
export const takeWaiting = (id: string): string | undefined => {
  const s = waiting.get(id)
  waiting.delete(id)
  return s
}

const CHANNEL = 'voice-verify-request'

export interface VerifyRequestMsg {
  backendId: string
  gamertag: string
  id: string
  label: string
  ttl: number
}

/** Asks the backend (addon) that the player is on to show them the confirmation prompt. */
export async function sendVerifyRequest(msg: VerifyRequestMsg): Promise<void> {
  await eventBus.publish<VerifyRequestMsg>(CHANNEL, msg)
}

/** Every node listens; only the node that holds that backend's socket delivers it. */
export function startVerifyBridge(namespace: Namespace<any, any, any, any>) {
  void eventBus.subscribe<VerifyRequestMsg>(CHANNEL, (msg) => {
    const socketId = backendSocketStore.get(msg.backendId)
    if (!socketId) return
    const socket = namespace.sockets.get(socketId)
    if (!socket || !socket.data.authenticated) return
    socket.emit('voice-verify-request', {
      id: msg.id,
      gamertag: msg.gamertag,
      label: msg.label,
      ttl: msg.ttl,
    })
    log('VoiceVerify', 'prompt sent backend=%s id=%s', msg.backendId, msg.id)
  })
}
