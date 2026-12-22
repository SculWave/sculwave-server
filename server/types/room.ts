import { Player } from './player'

export interface RoomData {
  roomCode: string
  authToken: string
  lastSeen: number
  players: Player[]
}

export interface JoinVoiceRoomPayload {
  roomCode: string
  gamertag: string
  /** Random per-install id, lets the server remember a confirmed device. Optional. */
  deviceId?: string
}
