import { Server } from 'socket.io'

import { playerEventStore } from '../services/playerEventRedis/PlayerEventStore'
import { playerSockets } from '../state/socketIndex'
import { takeWaiting } from '../services/voiceVerify'
import { proceedJoin } from './joinVoiceRoom'

import type {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../types/socket'

export function registerPlayerEventHandler(
  io: Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >,
) {
  playerEventStore.subscribe(async (event) => {

    // The player answered the in-game confirmation. The waiting client is not registered under its
    // gamertag yet, so this is handled before the lookup below. Only the node that holds that client
    // knows the request id; every other node ignores it.
    if (event.type === 'VERIFY_ANSWERED') {
      if (event.mode !== 'join' || !event.socketId) return
      if (!takeWaiting(event.requestId)) return

      const waitingSocket = io.sockets.sockets.get(event.socketId)
      if (!waitingSocket) return

      if (event.approved) {
        await proceedJoin(io, waitingSocket, event.roomCode, event.gamertag)
      } else {
        waitingSocket.emit('voice-join-rejected', {
          code: 'VERIFY_DENIED',
          reason: 'The player denied this device in Minecraft.',
        })
      }
      return
    }

    const socketId = playerSockets.get(
      event.gamertag.toLowerCase(),
    )

    if (!socketId) {
      return
    }

    const socket = io.sockets.sockets.get(socketId)

    if (!socket) {
      return
    }

    switch (event.type) {

      case 'VOICE_TOKEN_READY':
        socket.emit('voice-token-ready', {
          token: event.token,
          url: event.url,
          e2eeKey: event.e2eeKey,
        })
        break

      case 'VOICE_ROOM_SWITCH':
        socket.leave(event.previousRoomCode)
        
        socket.join(event.roomCode)

        socket.emit('voice-room-switch', {
          roomCode: event.roomCode,
          token: event.token,
          url: event.url,
          e2eeKey: event.e2eeKey,
        })
        break

      case 'VOICE_REJECTED':
        socket.emit(
          'voice-join-rejected',
          event.payload,
        )
        break

      case 'POSITIONS_UPDATED':
        socket.emit('positions-updated', {
          players: event.players,
          hearablePlayers: event.hearablePlayers,
          voiceEnabled: event.voiceEnabled,
        })
        break

      default: {
        const exhaustive: never = event
        return exhaustive
      }
    }
  })
}