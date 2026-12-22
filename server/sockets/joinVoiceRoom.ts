import { LIVEKIT_PUB_URL } from '../config/env'

import { getRoomByCode } from '../managers/roomManger'
import { generateLiveKitToken } from '../services/tokenService'
import { getRoomE2eeKey } from '../services/e2ee'
import { refreshParticipantCache } from '../services/livekit/participants'

import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../types/socket'

import type { Server, Socket } from 'socket.io'
import { registerPlayerSocket } from '../managers/socketManager'
import { roomIndexStore } from '../services/roomIndexRedis/RoomIndexStore'
import { error, info, log } from '../utils/logger'
import { playerSessionStore } from '../services/playerSessionRedis/PlayerSessionStor'
import {
  verifyEnabled,
  verifyStore,
  clientIp,
  markWaiting,
  takeWaiting,
  sendVerifyRequest,
} from '../services/voiceVerify'
import {
  PENDING_TTL_S,
  blockKeysFor,
  cleanDeviceId,
  deviceLabel,
} from '../services/voiceVerifyCore'
import { RateLimiter } from '../utils/rateLimit'
import { cleanJoinInput } from './joinInput'

type VoiceServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
type VoiceSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>

interface VerifyInfo {
  deviceId?: string
  blockKeys: string[]
  label: string
  ip?: string
}

// Room codes are short, so guessing them has to be slow: only a few wrong codes per address.
const wrongRoomAttempts = new RateLimiter(15, 60_000)
const joinAttempts = new RateLimiter(60, 60_000)

export async function handleJoinVoiceRoom(
  io: VoiceServer,
  socket: VoiceSocket,
  roomCode: unknown,
  gamertag: unknown,
  rawDeviceId?: unknown,
) {
  const input = cleanJoinInput(roomCode, gamertag)

  if (!input) {
    socket.emit('voice-join-rejected', { code: 'UNKNOWN', reason: 'Invalid join request.' })
    return
  }

  const ip = clientIp(socket)

  if (!joinAttempts.allow(ip)) {
    socket.emit('voice-join-rejected', {
      code: 'UNKNOWN',
      reason: 'Too many attempts. Try again in a minute.',
    })
    return
  }

  const normalizedRoom = input.roomCode.toUpperCase()
  const name = input.gamertag
  const room = getRoomByCode(normalizedRoom)

  log('JoinVoice', 'HOST=%s', process.env.HOSTNAME)

  if (!room) {
    if (!wrongRoomAttempts.allow(ip)) {
      socket.emit('voice-join-rejected', {
        code: 'UNKNOWN',
        reason: 'Too many wrong room codes. Try again in a minute.',
      })
      return
    }

    socket.emit('voice-join-rejected', {
      code: 'ROOM_NOT_FOUND',
      reason: 'This room session does not exist!',
    })
    return
  }

  // In-game confirmation (VOICE_VERIFY=1): a device that has not been confirmed for this gamertag
  // has to be approved by the real player in Minecraft before anything below touches their session.
  let verifyInfo: VerifyInfo | undefined
  if (verifyEnabled()) {
    const gate = await verifyGate(socket, room, normalizedRoom, name, rawDeviceId)
    if (gate.action === 'wait') return
    verifyInfo = gate.verifyInfo
  }

  await proceedJoin(io, socket, normalizedRoom, name, verifyInfo)
}

async function verifyGate(
  socket: VoiceSocket,
  room: { players: Array<{ gamertag: string }> },
  normalizedRoom: string,
  gamertag: string,
  rawDeviceId: unknown,
): Promise<{ action: 'proceed'; verifyInfo?: VerifyInfo } | { action: 'wait' }> {
  const deviceId = cleanDeviceId(rawDeviceId)

  try {
    if (await verifyStore.isTrusted(gamertag, deviceId)) return { action: 'proceed' }

    // An add-on that cannot show the window (not updated yet) must not lock its players out.
    const location = roomIndexStore.get(normalizedRoom)
    if (!location || !(await verifyStore.isSupported(location.backendId))) {
      return { action: 'proceed' }
    }

    const ip = clientIp(socket)
    const blockKeys = blockKeysFor(gamertag, deviceId, ip)
    const label = deviceLabel(socket.handshake.headers['user-agent'])
    const isPlayerInGame = room.players.some(
      (p) => p.gamertag.toLowerCase() === gamertag.toLowerCase(),
    )

    // Not in Minecraft yet: use the normal holding queue. The window opens when they enter the game.
    if (!isPlayerInGame) return { action: 'proceed', verifyInfo: { deviceId, blockKeys, label, ip } }

    const res = await verifyStore.create({
      gamertag,
      mode: 'join',
      backendId: location.backendId,
      instanceId: location.instanceId,
      roomCode: normalizedRoom,
      socketId: socket.id,
      deviceId,
      blockKeys,
      ip,
      label,
    })

    if (!res.ok) {
      const map = {
        PENDING: [
          'VERIFY_PENDING',
          'Another voice join for this gamertag is waiting for confirmation in Minecraft. Try again in a minute.',
        ],
        BLOCKED: [
          'VERIFY_BLOCKED',
          'This device was denied for that gamertag. Try again in a few minutes.',
        ],
        RATE: ['VERIFY_RATE_LIMIT', 'Too many confirmation attempts. Try again later.'],
      } as const
      const [code, reason] = map[res.reason]
      socket.emit('voice-join-rejected', { code, reason })
      return { action: 'wait' }
    }

    const id = res.pending.id
    markWaiting(id, socket.id)
    await sendVerifyRequest({
      backendId: location.backendId,
      gamertag,
      id,
      label,
      ttl: PENDING_TTL_S,
    })

    socket.emit('voice-join-holding', {
      message: 'Open Minecraft and press Allow on the SculWave confirmation window to confirm it is you.',
      expiresAt: Date.now() + PENDING_TTL_S * 1000,
    })

    // No answer in time -> tell this client. Disconnecting cancels the request.
    const timer = setTimeout(async () => {
      if (!takeWaiting(id)) return
      await verifyStore.clear(gamertag, id)
      socket.emit('voice-join-rejected', {
        code: 'VERIFY_TIMEOUT',
        reason: 'No confirmation received in Minecraft. Join again and press Allow on the confirmation window.',
      })
    }, (PENDING_TTL_S + 2) * 1000)

    socket.once('disconnect', () => {
      clearTimeout(timer)
      if (takeWaiting(id)) void verifyStore.clear(gamertag, id)
    })

    return { action: 'wait' }
  } catch (err) {
    // Fail closed for this join only, never for everybody.
    error('VoiceVerify', 'verification failed: %o', err)
    socket.emit('voice-join-rejected', { code: 'UNKNOWN', reason: 'Unable to start voice chat.' })
    return { action: 'wait' }
  }
}

/** The rest of the join, once the room exists and the device is trusted or confirmed. */
export async function proceedJoin(
  io: VoiceServer,
  socket: VoiceSocket,
  normalizedRoom: string,
  gamertag: string,
  verifyInfo?: VerifyInfo,
) {
  const key = gamertag.toLowerCase()
  const room = getRoomByCode(normalizedRoom)

  if (!room) {
    socket.emit('voice-join-rejected', {
      code: 'ROOM_NOT_FOUND',
      reason: 'This room session does not exist!',
    })
    return
  }

  socket.data.gamertag = gamertag
  socket.data.roomCode = normalizedRoom
  const location = roomIndexStore.get(normalizedRoom)

  await playerSessionStore.set(key, {
    hasVoiceToken: false,
    isSwitchingBackend: false,
    selectedInstanceId: location?.instanceId,
    selectedRoomCode: normalizedRoom,
    ...(verifyInfo
      ? {
          verifyRequired: true,
          verified: false,
          deviceId: verifyInfo.deviceId,
          blockKeys: verifyInfo.blockKeys,
          verifyIp: verifyInfo.ip,
          deviceLabel: verifyInfo.label,
        }
      : {}),
  })

  registerPlayerSocket(gamertag, socket.id)

  socket.join(normalizedRoom)

  const isPlayerInGame = room.players.some((p: { gamertag: string }) => p.gamertag.toLowerCase() === key)

  if (!isPlayerInGame) {
    info('QueueSystem', 'A player was placed in a 15-minute hold for room %s', normalizedRoom)

    const session = playerSessionStore.get(key)

    if (session) {
      session.holdStartedAt = Date.now()

      await playerSessionStore.set(key, session)
    }

    socket.emit('voice-join-holding', {
      message: verifyInfo
        ? 'Holding room active! Minimize this app and connect to the Minecraft server. When you join, a SculWave confirmation window opens in Minecraft. Press Allow to confirm it is you.'
        : 'Holding room active! Minimize this app and connect to the Minecraft server.',
      expiresAt: Date.now() + 15 * 60 * 1000,
    })

    return
  }

  info('InstantVerification', 'Player is already online. Generating token...')

  try {
    if (!location) {
      socket.emit('voice-join-rejected', {
        code: 'ROOM_NOT_FOUND',
        reason: 'This room session does not exist.',
      })
      return
    }

    const token = await generateLiveKitToken(normalizedRoom, gamertag)

    const session = playerSessionStore.get(key)

    if (session) {
      session.hasVoiceToken = true
      session.holdStartedAt = undefined

      await playerSessionStore.set(key, session)
    }

    socket.emit('voice-token-ready', {
      token,
      url: LIVEKIT_PUB_URL,
      e2eeKey: getRoomE2eeKey(normalizedRoom),
    })

    setTimeout(async () => {
      await refreshParticipantCache(normalizedRoom)
    }, 3000)

    io.to(normalizedRoom).emit('player-joined-voice', { gamertag })
  } catch (err) {
    error('LiveKitToken', '%o', err)
    socket.emit('voice-join-rejected', {
      code: 'TOKEN_FAILED',
      reason: 'Failed to allocate voice chat credentials.',
    })
  }
}
