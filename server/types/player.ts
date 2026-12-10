export interface Player {
  gamertag: string
  x?: number
  y?: number
  z?: number
  dimension?: string
  groupId?: string
  /** The player's group is in a private call: only group members hear them or are heard by them. */
  groupPrivate?: boolean
  isMuted?: boolean
}

export interface PositionUpdatePayload {
  players: Player[]
  hearablePlayers: string[]
  voiceEnabled: boolean
}
