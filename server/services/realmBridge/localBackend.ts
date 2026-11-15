import { io } from 'socket.io-client'

import type { BackendLink, BackendSocketHandle, BackendSocketHandlers } from './bridge.js'

/**
 * Connects the bridge to this same server, exactly like a Paper plugin or the Bedrock
 * addon would (HTTP activation + Socket.IO /backend). The rest of the server cannot tell
 * the difference.
 */
export class LocalBackend implements BackendLink {
  constructor(private readonly serverUrl: string) {}

  async postJson(path: string, body: string): Promise<{ status: number; body: string }> {
    const res = await fetch(this.serverUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(8000),
    })
    return { status: res.status, body: await res.text() }
  }

  openSocket(h: BackendSocketHandlers): BackendSocketHandle {
    const socket = io(this.serverUrl + '/backend', {
      transports: ['websocket'],
      reconnection: false,
    })
    socket.on('connect', () => h.onConnect())
    socket.on('disconnect', (reason: unknown) => h.onDisconnect(String(reason)))
    socket.on('connect_error', (err: any) => h.onError(String(err?.message ?? err)))
    socket.onAny((event: string, ...args: unknown[]) => h.onEvent(event, args[0]))
    return {
      get connected() {
        return socket.connected
      },
      emit: (event, data) => {
        socket.emit(event, data)
      },
      close: () => {
        socket.removeAllListeners()
        socket.offAny()
        socket.disconnect()
      },
    }
  }
}
