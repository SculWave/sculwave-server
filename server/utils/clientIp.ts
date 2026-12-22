import type { IncomingMessage } from 'http'
import type { Socket } from 'socket.io'

/**
 * Address of the real client.
 *
 * Behind a reverse proxy (Caddy, nginx) the TCP peer is always the proxy, so every visitor would
 * look like one address. Set TRUSTED_PROXY=true only when the app is reachable ONLY through such a
 * proxy; then the last X-Forwarded-For entry (the one the proxy itself added) is used. Without it
 * the header is ignored, because anyone can send a fake one.
 */
const trustProxy = ['1', 'true', 'yes', 'on'].includes((process.env.TRUSTED_PROXY ?? '').trim().toLowerCase())

function fromHeaders(
  forwarded: string | string[] | undefined,
  peer: string | undefined,
): string | undefined {
  if (trustProxy) {
    const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded
    const last = raw?.split(',').pop()?.trim()
    if (last) return last
  }
  return peer || undefined
}

export function requestIp(req: IncomingMessage): string | undefined {
  return fromHeaders(req.headers['x-forwarded-for'], req.socket.remoteAddress)
}

export function clientIp(socket: Socket): string | undefined {
  return fromHeaders(socket.handshake.headers['x-forwarded-for'], socket.handshake.address)
}
