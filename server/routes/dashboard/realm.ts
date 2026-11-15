import type { IncomingMessage, ServerResponse } from 'http'

import { prisma } from '../../database/prisma'
import { requireSession } from '../../auth/requireSession'
import { REALM_BRIDGE_ENABLED } from '../../config/mode'
import {
  disconnect,
  getStatus,
  pauseOrResume,
  refreshRealms,
  selectRealm,
  startLogin,
} from '../../services/realmBridge/manager'

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 4096) {
        reject(new Error('too large'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {})
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })
}

/**
 * /api/dashboard/networks/:id/realm[/login|/realms|/select|/toggle|/disconnect]
 * Lets the network owner link a Minecraft Realm: sign the bot account in, pick the Realm.
 */
export async function handleRealm(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  const parts = pathname.split('/')
  // ['', 'api', 'dashboard', 'networks', ':id', 'realm', action?]
  if (
    parts.length < 6 ||
    parts.length > 7 ||
    parts[1] !== 'api' ||
    parts[2] !== 'dashboard' ||
    parts[3] !== 'networks' ||
    parts[5] !== 'realm'
  ) {
    return false
  }

  const user = await requireSession(req.headers.cookie)
  if (!user) {
    send(res, 401, { error: 'UNAUTHORIZED' })
    return true
  }

  const networkId = parts[4] as string
  const action = parts[6] ?? ''

  const network = await prisma.network.findFirst({ where: { id: networkId, ownerId: user.id } })
  if (!network) {
    send(res, 404, { error: 'NOT_FOUND' })
    return true
  }

  if (!REALM_BRIDGE_ENABLED) {
    send(res, 403, { error: 'REALM_BRIDGE_DISABLED' })
    return true
  }

  try {
    if (req.method === 'GET' && action === '') {
      send(res, 200, await getStatus(networkId))
      return true
    }

    if (req.method === 'GET' && action === 'realms') {
      send(res, 200, { realms: await refreshRealms(networkId) })
      return true
    }

    if (req.method !== 'POST') return false

    if (action === 'login') {
      startLogin(networkId)
      send(res, 202, { started: true })
      return true
    }

    if (action === 'select') {
      const body = await readJson(req)
      const realmId = typeof body.realmId === 'string' ? body.realmId : undefined
      const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode : undefined
      if (!realmId && !inviteCode) {
        send(res, 400, { error: 'MISSING_REALM' })
        return true
      }
      await selectRealm(networkId, {
        ...(realmId ? { realmId } : {}),
        ...(inviteCode ? { inviteCode } : {}),
      })
      send(res, 200, { success: true })
      return true
    }

    if (action === 'toggle') {
      const body = await readJson(req)
      if (typeof body.enabled !== 'boolean') {
        send(res, 400, { error: 'INVALID_ENABLED' })
        return true
      }
      await pauseOrResume(networkId, body.enabled)
      send(res, 200, { success: true })
      return true
    }

    if (action === 'disconnect') {
      await disconnect(networkId)
      send(res, 200, { success: true })
      return true
    }
  } catch (error) {
    send(res, 400, { error: 'REALM_ERROR', message: error instanceof Error ? error.message : String(error) })
    return true
  }

  return false
}
