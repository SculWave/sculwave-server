export type PlayerEvent =
    | VoiceTokenReadyEvent
    | VoiceRoomSwitchEvent
    | PositionsUpdatedEvent
    | VoiceRejectedEvent
    | VerifyAnsweredEvent

export interface VoiceTokenReadyEvent {
  type: 'VOICE_TOKEN_READY'

  gamertag: string

  token: string

  url: string

  e2eeKey?: string
}

export interface VoiceRoomSwitchEvent {
  type: 'VOICE_ROOM_SWITCH'

  gamertag: string

  previousRoomCode: string

  roomCode: string

  token: string

  url: string

  e2eeKey?: string
}

export interface PositionsUpdatedEvent {
  type: 'POSITIONS_UPDATED'

  gamertag: string

  players: any[]

  hearablePlayers: string[]

  voiceEnabled: boolean
}

export interface VoiceRejectedEvent {
  type: 'VOICE_REJECTED'

  gamertag: string

  payload: VoiceRejectedPayload
}


export interface VoiceRejectedPayload {
  code:
  | 'ROOM_NOT_FOUND'
  | 'TOKEN_FAILED'
  | 'UNKNOWN'
  | 'TIMEOUT'
  | 'VERIFY_DENIED'
  | 'VERIFY_PENDING'
  | 'VERIFY_BLOCKED'
  | 'VERIFY_RATE_LIMIT'
  | 'VERIFY_TIMEOUT'

  reason: string
}

/** The player answered the in-game confirmation window (or !allow / !deny). */
export interface VerifyAnsweredEvent {
  type: 'VERIFY_ANSWERED'
  gamertag: string
  requestId: string
  approved: boolean
  mode: 'join' | 'held'
  roomCode: string
  socketId?: string
}
