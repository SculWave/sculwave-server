import { Server, Namespace } from 'socket.io'

import { getBackend, registerBackend, removeBackend } from '../managers/backendManager'

import type {
  BackendClientToServerEvents,
  BackendServerToClientEvents,
  BackendInterServerEvents,
  BackendSocketData,
} from '../types/backendSocket'
import { backendSocketStore } from '../services/backendRedis/backendSocketStore'
import { processBackendHeartbeat } from '../services/backendHeartbeatService'
import {
  markBackendOffline,
  markBackendOnline,
  updateBackendHeartbeat,
} from '../services/backendSyncService'
import { error, info, log, warn } from '../utils/logger'
import { createRoom, deleteRoom, getRoomByCode, touchRoom } from '../managers/roomManger'
import { destroyLiveKitRoom } from '../services/livekit/rooms'
import { roomIndexStore } from '../services/roomIndexRedis/RoomIndexStore'
import { speakingMonitor } from '../services/livekit/SpeakingMonitor'
import { voiceStateBridge } from '../services/livekit/VoiceStateBridge'
import { svcBridge } from '../services/svcBridge/SvcBridgeManager'
import { SVC_BRIDGE_ENABLED } from '../config/env'
import { SVC_MAX_OPUS_PACKET_BYTES } from '../config/constants'
import { prisma } from '../database/prisma'
import { startVerifyBridge, verifyEnabled, verifyStore } from '../services/voiceVerify'
import { playerEventStore } from '../services/playerEventRedis/PlayerEventStore'
import { playerSessionStore } from '../services/playerSessionRedis/PlayerSessionStor'

const MAX_ID_LENGTH = 64
// Far more than one Minecraft server can hold; stops a runaway or hostile heartbeat.
const MAX_HEARTBEAT_PLAYERS = 1000

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH

/**
 * A backend may only register if it was created by a real activation: its id exists in the
 * database, belongs to an active network, and the instance id matches that network.
 */
async function isActivatedBackend(backendId: string, instanceId: string): Promise<boolean> {
  const backend = await prisma.backend.findUnique({
    where: { backendId },
    select: { network: { select: { instanceId: true, active: true } } },
  })

  return !!backend && backend.network.active && backend.network.instanceId === instanceId
}

type BackendNamespace = Namespace<
  BackendClientToServerEvents,
  BackendServerToClientEvents,
  BackendInterServerEvents,
  BackendSocketData
>

export function registerBackendSocketHandlers(io: Server) {
  const backendNamespace = io.of('/backend') as BackendNamespace


  voiceStateBridge.start(backendNamespace)

  if (verifyEnabled()) startVerifyBridge(backendNamespace)


  backendNamespace.on('connection', (socket) => {
    log('BackendSocket', 'CONNECTED socket=%s', socket.id)

    // Room of this backend, remembered so the high-rate 'svc-audio' events need no lookup.
    let svcRoomCode: string | undefined

    socket.on('disconnect', (reason) => {
      backendSocketStore.delete(socket.data.backendId!)

      if (svcRoomCode) {
        void svcBridge.stopRoom(svcRoomCode)
      }


      log('BackendSocket', 'DISCONNECTED socket=%s reason=%s', socket.id, reason)
    })

    socket.on('backend-auth', async (data) => {
      if (!data || !isId(data.backendId) || !isId(data.instanceId) || typeof data.token !== 'string') {
        socket.emit('backend-auth-failed', 'INVALID_REQUEST')

        socket.disconnect()

        return
      }

      const backend = getBackend(data.backendId, data.instanceId)

      if (!backend) {
        socket.emit('backend-auth-failed', 'NOT_FOUND')

        socket.disconnect()

        return
      }

      const roomCode = await roomIndexStore.findByBackend(data.backendId, data.instanceId)

      if (!roomCode) {
        socket.emit('backend-auth-failed', 'ROOM_NOT_FOUND')

        socket.disconnect()

        return
      }

      const room = getRoomByCode(roomCode)

      if (!room) {
        socket.emit('backend-auth-failed', 'ROOM_NOT_FOUND')

        socket.disconnect()

        return
      }

      if (room.authToken !== data.token) {
        socket.emit('backend-auth-failed', 'INVALID_TOKEN')

        socket.disconnect()

        return
      }
      socket.data.backendId = data.backendId
      socket.data.instanceId = data.instanceId
      socket.data.authenticated = true

      backendSocketStore.set(data.backendId, socket.id)


      socket.emit('backend-auth-success')
    })

    socket.on('backend-register', async (data) => {
      if (!data || !isId(data.backendId) || !isId(data.instanceId)) {
        socket.emit('backend-register-failed', 'INVALID_REQUEST')

        return
      }

      try {
        // Unknown ids are refused: the activation key only proves itself over HTTP, so the backend id
        // it hands out is what proves a registration is genuine.
        if (!(await isActivatedBackend(data.backendId, data.instanceId))) {
          warn('BackendSocket', 'registration refused: backend is not activated')
          socket.emit('backend-register-failed', 'NOT_ACTIVATED')

          return
        }

        socket.data.backendId = data.backendId
        socket.data.instanceId = data.instanceId

        await registerBackend(data.backendId, data.instanceId)

        await markBackendOnline(data.backendId)

        // A backend that reconnects (a restart, a dropped socket, the Realm bot rejoining) keeps its
        // room while the room is still alive. A second room for the same backend would be left
        // behind, and when the old one expired it took the new one's registration with it.
        const existingCode = await roomIndexStore.findByBackend(data.backendId, data.instanceId)
        const existingRoom = existingCode ? getRoomByCode(existingCode) : undefined

        const room = existingRoom ?? (await createRoom(data.instanceId, data.backendId))

        if (existingRoom) {
          await touchRoom(existingRoom.roomCode)
          log('BackendSocket', 'Reusing room %s for a reconnecting backend', existingRoom.roomCode)
        }

        await speakingMonitor.start(room.roomCode)

        socket.emit('backend-register-success', {
          roomCode: room.roomCode,
          token: room.authToken,
        })
      } catch {
        socket.emit('backend-register-failed', 'REGISTER_FAILED')
      }
    })

    socket.on('backend-heartbeat', async (payload) => {
      log('Heartbeat', 'backendId=%s instanceId=%s', socket.data.backendId, socket.data.instanceId)

      if (!socket.data.authenticated) {
        socket.disconnect()
        return
      }

      if (
        !payload ||
        !Array.isArray(payload.players) ||
        payload.players.length > MAX_HEARTBEAT_PLAYERS
      ) {
        return
      }

      // Keep the "supports confirmation" mark alive for backends that stay connected for weeks.
      if (
        socket.data.verifyReady &&
        socket.data.backendId &&
        Date.now() - (socket.data.verifyRefreshedAt ?? 0) > 6 * 3600 * 1000
      ) {
        socket.data.verifyRefreshedAt = Date.now()
        void verifyStore.markSupported(socket.data.backendId)
      }

      const roomCode = await roomIndexStore.findByBackend(socket.data.backendId!, socket.data.instanceId!)

      if (!roomCode) {
        return
      }

      const room = getRoomByCode(roomCode)

      if (!room) {
        return
      }

      svcRoomCode = room.roomCode

      await processBackendHeartbeat(
        io,
        room,
        payload.players,
        socket.data.backendId!,
        socket.data.instanceId!,
        payload.timestamp,
        payload.voiceEnabled,
      )

      await updateBackendHeartbeat(
        socket.data.backendId!,
        socket.data.instanceId!,
      )

      if (SVC_BRIDGE_ENABLED) {
        // processBackendHeartbeat updated room.players in place, so positions are current.
        const svcPlayers = Array.isArray(payload.svcPlayers) ? payload.svcPlayers : []

        void svcBridge.sync(room.roomCode, svcPlayers, room.players, (gamertag, opus) => {
          socket.emit('svc-playback', gamertag, opus)
        })
      }
    })

    // The add-on says it can show the confirmation window. Backends that never say so are not asked.
    socket.on('voice-verify-ready', async () => {
      if (!socket.data.authenticated || !socket.data.backendId) return
      socket.data.verifyReady = true
      socket.data.verifyRefreshedAt = Date.now()
      await verifyStore.markSupported(socket.data.backendId)
      info('VoiceVerify', 'backend %s supports confirmation', socket.data.backendId)
    })

    // The player answered the in-game confirmation window (or !allow / !deny) through the add-on.
    socket.on('voice-verify-response', async (data) => {
      try {
        if (!verifyEnabled() || !socket.data.authenticated) return
        if (!data || typeof data.gamertag !== 'string' || typeof data.id !== 'string') return
        const approved = data.approved === true

        const pending = await verifyStore.get(data.gamertag)
        if (!pending || pending.id !== data.id) return
        // Only the backend that was asked may answer.
        if (pending.backendId !== socket.data.backendId || pending.instanceId !== socket.data.instanceId) {
          warn('VoiceVerify', 'answer from the wrong backend %s', socket.data.backendId)
          return
        }

        const resolved = await verifyStore.resolve(data.gamertag, data.id, approved)
        if (!resolved) return

        info('VoiceVerify', 'a join was %s (%s)', approved ? 'approved' : 'denied', resolved.mode)

        if (resolved.mode === 'held') {
          const key = resolved.gamertag.toLowerCase()
          const session = playerSessionStore.get(key)
          if (session) {
            if (approved) {
              session.verified = true
            } else {
              session.holdStartedAt = undefined
              session.verifyRequired = false
            }
            await playerSessionStore.set(key, session)
          }
          if (!approved) {
            await playerEventStore.publish({
              type: 'VOICE_REJECTED',
              gamertag: resolved.gamertag,
              payload: { code: 'VERIFY_DENIED', reason: 'The player denied this device in Minecraft.' },
            })
          }
          return
        }

        await playerEventStore.publish({
          type: 'VERIFY_ANSWERED',
          gamertag: resolved.gamertag,
          requestId: resolved.id,
          approved,
          mode: resolved.mode,
          roomCode: resolved.roomCode,
          socketId: resolved.socketId,
        })
      } catch (err) {
        error('VoiceVerify', 'voice-verify-response failed: %o', err)
      }
    })

    // Simple Voice Chat bridge: one Opus frame from a mod player.
    socket.on('svc-audio', (gamertag, opus) => {
      if (!SVC_BRIDGE_ENABLED || !socket.data.authenticated || !svcRoomCode) return

      if (
        typeof gamertag !== 'string' ||
        gamertag.length === 0 ||
        gamertag.length > 32 ||
        !Buffer.isBuffer(opus) ||
        opus.length === 0 ||
        opus.length > SVC_MAX_OPUS_PACKET_BYTES
      ) {
        return
      }

      svcBridge.ingest(svcRoomCode, gamertag, opus)
    })

    socket.on('backend-shutdown', async () => {
      if (!socket.data.authenticated) {
        socket.disconnect()
        return
      }

      const roomCode = await roomIndexStore.findByBackend(socket.data.backendId!, socket.data.instanceId!)

      if (!roomCode) {
        return
      }

      const room = getRoomByCode(roomCode)

      if (!room) {
        return
      }

      io.to(room.roomCode).emit('room-expired')
      await svcBridge.stopRoom(room.roomCode)
      await speakingMonitor.stop(room.roomCode)
      await destroyLiveKitRoom(room.roomCode)

      await deleteRoom(room.roomCode)


      await removeBackend(socket.data.backendId!, socket.data.instanceId!)

      await markBackendOffline(socket.data.backendId!)

      socket.disconnect(true)
    })
  })
}
