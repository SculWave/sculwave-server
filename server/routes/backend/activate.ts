import crypto from 'crypto'
import { IncomingMessage, ServerResponse } from 'http'

import { prisma } from '../../database/prisma'
import { error, info, log } from '@/server/utils/logger'
import { requestIp } from '../../utils/clientIp'
import { RateLimiter } from '../../utils/rateLimit'

const MAX_BODY_BYTES = 8 * 1024
// Activation is called once per add-on start, so a handful per minute per address is plenty.
const activateAttempts = new RateLimiter(30, 60_000)

/** Plain text of a sane size, or undefined. Keeps odd values out of the database. */
function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const v = value.trim()
  return v.length > 0 && v.length <= max ? v : undefined
}

export async function handleBackendActivate(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  log('BackendActivate', 'ENTER %s %s', req.method, pathname)

  if (req.method !== 'POST' || pathname !== '/api/backend/activate') {
    return false
  }

  log('BackendActivate', 'MATCHED ROUTE')

  if (!activateAttempts.allow(requestIp(req))) {
    res.writeHead(429)
    res.end()
    return true
  }

  let body = ''
  let tooLarge = false

  req.on('data', (chunk) => {
    if (tooLarge) return
    body += chunk
    if (body.length > MAX_BODY_BYTES) {
      tooLarge = true
      res.writeHead(413)
      res.end()
      req.destroy()
    }
  })

  req.on('end', async () => {
    if (tooLarge) return
    // The body holds the activation key, so it is never logged.
    try {
      const {
        activationKey,
        backendId,
        serverName,
        platform,
        pluginVersion,
        minecraftVersion,
        entryPoint,
        entryPointPriority,
      } = JSON.parse(body)

      const cleanName = text(serverName, 64) ?? 'Server'
      const cleanPlatform = text(platform, 32)
      const cleanPluginVersion = text(pluginVersion, 32)
      const cleanMcVersion = text(minecraftVersion, 32)

      if (typeof activationKey !== 'string' || activationKey.length === 0) {
        res.writeHead(400)
        res.end()
        return
      }

      const network = await prisma.network.findUnique({
        where: {
          activationKey,
        },
      })

      if (!network || !network.active) {
        res.writeHead(401)

        res.end(
          JSON.stringify({
            success: false,
            message: 'Invalid activation key.',
          }),
        )

        return
      }

      let backend = null

      if (typeof backendId === 'string' && backendId.length > 0 && backendId.length <= 64) {
        // Only a backend of THIS network may be updated. A key must never touch another network's server.
        backend = await prisma.backend.findFirst({
          where: {
            backendId,
            networkId: network.id,
          },
        })
      }

      if (backend) {
        backend = await prisma.backend.update({
          where: {
            backendId: backend.backendId,
          },

          data: {
            name: cleanName,
            platform: cleanPlatform,
            pluginVersion: cleanPluginVersion,
            mcVersion: cleanMcVersion,
            entryPoint: entryPoint === true,
            entryPointPriority:
              entryPoint === true && Number.isInteger(entryPointPriority) && entryPointPriority >= 1
                ? entryPointPriority
                : null,
            online: true,
            lastSeen: new Date(),
          }
        })
      } else {
        backend = await prisma.backend.create({
          data: {
            backendId: crypto.randomUUID(),
            networkId: network.id,
            name: cleanName,
            platform: cleanPlatform,
            pluginVersion: cleanPluginVersion,
            mcVersion: cleanMcVersion,
            entryPoint: entryPoint === true,
            entryPointPriority:
              entryPoint === true && Number.isInteger(entryPointPriority) && entryPointPriority >= 1
                ? entryPointPriority
                : null,
            online: true,
            lastSeen: new Date(),
          }
        })
      }


      info('Activate', 'Created/Found backend: %o', {
        backendId: backend.backendId,
        networkId: network.id,
      })

      res.writeHead(200, {
        'Content-Type': 'application/json',
      })

      res.end(
        JSON.stringify({
          success: true,

          backendId: backend.backendId,

          instanceId: network.instanceId,

          heartbeatInterval: 15000,
        }),
      )
    } catch (err) {
      error('Server', '%o', err)

      res.writeHead(500, {
        'Content-Type': 'application/json',
      })

      res.end(
        JSON.stringify({
          success: false,
          message: 'Internal server error.',
        }),
      )
    }
  })

  return true
}
