export interface BackendRegistrationNetwork {
  id: string
  instanceId: string
  activationKey: string
  active: boolean
}

export interface BackendRegistrationRecord {
  backendId: string
  networkId: string
}

export interface BackendRegistrationRequest {
  backendId: string
  instanceId: string
  activationKey: string
}

export function isBackendRegistrationAuthorized(
  network: BackendRegistrationNetwork | null,
  backend: BackendRegistrationRecord | null,
  request: BackendRegistrationRequest,
): boolean {
  return Boolean(
    network &&
      backend &&
      network.active &&
      network.activationKey === request.activationKey &&
      network.instanceId === request.instanceId &&
      backend.backendId === request.backendId &&
      backend.networkId === network.id,
  )
}
