export interface PlayerSession {
  hasVoiceToken: boolean
  isSwitchingBackend: boolean
  holdStartedAt?: number
  selectedInstanceId?: string
  selectedRoomCode?: string
  /** Set when the join came from a device that still has to be confirmed in Minecraft. */
  verifyRequired?: boolean
  verified?: boolean
  deviceId?: string
  blockKeys?: string[]
  verifyIp?: string
  deviceLabel?: string
}

export const playerSessions = new Map<string, PlayerSession>()