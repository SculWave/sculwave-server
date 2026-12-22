import type { Server } from 'socket.io'

import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../types/socket'

import { handleJoinVoiceRoom } from './joinVoiceRoom'
import { handleDisconnect } from './disconnect'
import { error, log } from '../utils/logger'

export function registerSocketHandlers(
  io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>,
) {
  io.on('connection', (socket) => {
    log('Socket', 'CONNECTED %s', socket.id)

    // Event names only. The arguments can carry room tokens, keys and player names.
    socket.onAny((event) => {
      log('Socket', 'EVENT %s', event)
    })

    socket.emit('debug-instance', {
      hostname: process.env.HOSTNAME!,
    })

    socket.on('join-voice-room', (payload) => {
      const { roomCode, gamertag, deviceId } = payload ?? ({} as Record<string, unknown>)

      handleJoinVoiceRoom(io, socket, roomCode, gamertag, deviceId).catch((err) => {
        error('JoinVoice', 'join failed: %o', err)
        socket.emit('voice-join-rejected', { code: 'UNKNOWN', reason: 'Unable to start voice chat.' })
      })
    })

    socket.on('disconnect', () => handleDisconnect(io, socket))
  })
}
