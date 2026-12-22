const MAX_ROOM_CODE_LENGTH = 16
const MAX_GAMERTAG_LENGTH = 32

/** Accepts only plain strings of a sane size; the socket payload comes from the network. */
export function cleanJoinInput(
  roomCode: unknown,
  gamertag: unknown,
): { roomCode: string; gamertag: string } | null {
  if (typeof roomCode !== 'string' || typeof gamertag !== 'string') return null

  const room = roomCode.trim()
  const name = gamertag.trim()

  if (room.length === 0 || room.length > MAX_ROOM_CODE_LENGTH) return null
  if (name.length === 0 || name.length > MAX_GAMERTAG_LENGTH) return null

  return { roomCode: room, gamertag: name }
}

