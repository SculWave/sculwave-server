import crypto from 'node:crypto'

/**
 * End-to-end encryption of LiveKit audio.
 *
 * Every room gets its own random-looking key, derived from a master secret and the room code:
 *   key = HMAC-SHA256(E2EE_MASTER_SECRET, "sculwave-e2ee-v1:" + roomCode)
 * Nothing is stored, so every node derives the same key, and a new room code means a new key.
 * The key is sent to the app together with its LiveKit token, over the player's own socket.
 * LiveKit and anyone on the network only ever see encrypted audio.
 *
 * Off unless E2EE_ENABLED=true and E2EE_MASTER_SECRET holds at least 32 characters.
 * Turn it on only after every app version in use can handle encrypted rooms.
 *
 * Self-hosted: the Simple Voice Chat bridge publishes and listens to audio from this server, and
 * it cannot take part in an encrypted room. So E2EE stays off while the bridge is on; set
 * SVC_BRIDGE_ENABLED=false to use E2EE (SVC players then cannot join the voice rooms).
 */

const MIN_SECRET_LENGTH = 32

function flag(value: string | undefined): boolean {
  return ['1', 'true', 'yes', 'on'].includes((value ?? '').trim().toLowerCase())
}

/** Same rule as SVC_BRIDGE_ENABLED in config/env.ts (on unless set to "false"). */
function svcBridgeOn(): boolean {
  return process.env.SVC_BRIDGE_ENABLED !== 'false'
}

export function isE2eeEnabled(): boolean {
  return (
    flag(process.env.E2EE_ENABLED) &&
    (process.env.E2EE_MASTER_SECRET ?? '').length >= MIN_SECRET_LENGTH &&
    !svcBridgeOn()
  )
}

/** Base64 key for the room, or undefined when E2EE is off. */
export function getRoomE2eeKey(roomCode: string): string | undefined {
  if (!isE2eeEnabled()) return undefined
  return crypto
    .createHmac('sha256', process.env.E2EE_MASTER_SECRET!)
    .update(`sculwave-e2ee-v1:${roomCode.toUpperCase().trim()}`)
    .digest('base64')
}

/** Logged once at start-up so a half-configured setup does not fail silently. */
export function warnIfE2eeMisconfigured(warn: (message: string) => void): void {
  if (!flag(process.env.E2EE_ENABLED)) return
  if ((process.env.E2EE_MASTER_SECRET ?? '').length < MIN_SECRET_LENGTH) {
    warn('E2EE_ENABLED is set but E2EE_MASTER_SECRET is missing or shorter than 32 characters; E2EE stays off.')
  } else if (svcBridgeOn()) {
    warn('E2EE_ENABLED is set but the Simple Voice Chat bridge is on; E2EE stays off. Set SVC_BRIDGE_ENABLED=false to use E2EE.')
  }
}
