import { IncomingMessage, ServerResponse } from 'http'

import { prisma } from '../../database/prisma'
import { requireSession } from '../../auth/requireSession'
import { PUBLIC_URL } from '../../config/mode'
import { error } from '@/server/utils/logger'
import { isAddonTarget, loadAddon } from '../../services/downloads/addonSource'
import { cleanServerName, personalizeAddon } from '../../services/downloads/personalize'

// GET /api/dashboard/networks/:id/addon?target=realm|bedrock[&name=Server name]
// Only the network's owner can call it. Sends the add-on with the key (and, for Realms, the bridge
// bot name) already filled in, plus this server's own address. The key is never written to logs.

export async function handlePersonalizedAddon(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (req.method !== 'GET' || !pathname.startsWith('/api/dashboard/networks/')) return false
  const parts = pathname.split('/')
  if (parts.length !== 6 || parts[5] !== 'addon') return false

  const send = (code: number, message?: string) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ error: message ?? null }))
    return true
  }

  const user = await requireSession(req.headers.cookie)
  if (!user) return send(401)

  const url = new URL(req.url ?? '', 'http://localhost')
  const target = url.searchParams.get('target')
  if (!isAddonTarget(target)) return send(400, 'target must be realm or bedrock')

  const network = await prisma.network.findFirst({
    where: { id: parts[4], ownerId: user.id },
    select: { activationKey: true, realmLink: { select: { accountGamertag: true } } },
  })
  if (!network) return send(404)
  if (!network.activationKey) return send(409, 'This network has no activation key yet.')

  try {
    const addon = await loadAddon(target)
    if (!addon) {
      return send(
        502,
        'No add-on file found. Put the official .mcaddon / .zip into the addons folder (ADDON_DIR) of this server.',
      )
    }

    const out = personalizeAddon(addon.data, {
      activationKey: network.activationKey,
      serverUrl: PUBLIC_URL,
      bridgeGamertag: target === 'realm' ? network.realmLink?.accountGamertag : null,
      serverName: target === 'bedrock' ? cleanServerName(url.searchParams.get('name')) : null,
    })

    const ext = /\.(mcaddon|mcpack|zip)$/i.exec(addon.name)?.[0] ?? '.mcaddon'
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="SculWave-${target === 'realm' ? 'Realm' : 'Server'}-Addon-configured${ext}"`,
      'Content-Length': String(out.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(out)
  } catch (e) {
    error('PersonalizedAddon', 'failed target=%s %s', target, e instanceof Error ? e.message : 'unknown')
    if (!res.headersSent) return send(500, 'Could not build the add-on.')
    res.end()
  }
  return true
}
