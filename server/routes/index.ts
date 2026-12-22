import type { IncomingMessage, ServerResponse } from 'http'

import { Server } from 'socket.io'

import {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from '../types/socket'

import { handleDashboardSession } from './dashboard/session'
import { handleGetNetworks } from './dashboard/networks'
import { handleCreateNetwork } from './networks/createNetwork'
import { handleBackendActivate } from './backend/activate'
import { handleActivationKey } from './backend/activationKey'
import { handleRegenerateActivationKey } from './backend/regenerateActivationKey'
import { handleRenameNetwork } from './dashboard/renameNetwork'
import { handleToggleNetwork } from './dashboard/toggleNetwork'
import { handleDeleteNetwork } from './dashboard/deleteNetwork'
import { handleHealth } from './health'
import { handleDistributedTest } from './test/handleTestRedis'
import { handleSocketDebug } from './test/handleSocketDebug'
import { handleNetworkSettings } from './dashboard/networkSettings'
import { handleDiscoveryNetworks } from './networks/networks'
import { handleResolveNetwork } from './networks/resolve'
import { handleNetworkMedia } from './dashboard/networkMedia'
import { handlePersonalizedAddon } from './dashboard/personalizedAddon'
import { handleRealm } from './dashboard/realm'

export async function handleApiRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  io: Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>,
): Promise<boolean> {
  if (await handleDashboardSession(req, res, pathname)) {
    return true
  }
  if (await handleGetNetworks(req, res, pathname)) {
    return true
  }



  if (await handleCreateNetwork(req, res, pathname)) return true

  if (await handleBackendActivate(req, res, pathname)) return true

  if (await handleActivationKey(req, res, pathname)) return true

  if (await handleRegenerateActivationKey(req, res, pathname)) return true

  if (await handleRenameNetwork(req, res, pathname)) return true

  if (await handleToggleNetwork(req, res, pathname)) return true

  if (await handleDeleteNetwork(req, res, pathname)) return true


  if (await handleHealth(req, res, pathname)) {
    return true
  }

  // Developer-only routes: they can broadcast any event to every connected client and write to Redis.
  // Off unless ENABLE_DEBUG_ROUTES=true, and never in a production build.
  const debugRoutes =
    process.env.ENABLE_DEBUG_ROUTES === 'true' && process.env.NODE_ENV !== 'production'

  if (debugRoutes && (await handleDistributedTest(req, res, pathname))) {
    return true
  }

  if (debugRoutes && (await handleSocketDebug(req, res, pathname, io))) {
    return true
  }



  if (await handleNetworkSettings(req, res, pathname)) {
    return true
  }

  if (await handleDiscoveryNetworks(req, res, pathname)) {
    return true
  }

  if (await handleResolveNetwork(req, res, pathname)) return true

  if (await handleNetworkMedia(req, res, pathname)) {
    return true
  }

  if (await handlePersonalizedAddon(req, res, pathname)) return true

  if (await handleRealm(req, res, pathname)) return true



  return false
}
