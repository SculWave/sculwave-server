import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isBackendRegistrationAuthorized,
  type BackendRegistrationNetwork,
  type BackendRegistrationRecord,
  type BackendRegistrationRequest,
} from './backendRegistrationAuthorization'

const network: BackendRegistrationNetwork = {
  id: 'network-a',
  instanceId: 'instance-a',
  activationKey: 'secret-a',
  active: true,
}

const backend: BackendRegistrationRecord = {
  backendId: 'backend-a',
  networkId: 'network-a',
}

const request: BackendRegistrationRequest = {
  backendId: 'backend-a',
  instanceId: 'instance-a',
  activationKey: 'secret-a',
}

test('allows an active backend with matching network credentials', () => {
  assert.equal(isBackendRegistrationAuthorized(network, backend, request), true)
})

test('rejects a missing or inactive network', () => {
  assert.equal(isBackendRegistrationAuthorized(null, backend, request), false)
  assert.equal(
    isBackendRegistrationAuthorized({ ...network, active: false }, backend, request),
    false,
  )
})

test('rejects mismatched activation keys and instance IDs', () => {
  assert.equal(
    isBackendRegistrationAuthorized(
      network,
      backend,
      { ...request, activationKey: 'wrong-secret' },
    ),
    false,
  )
  assert.equal(
    isBackendRegistrationAuthorized(
      network,
      backend,
      { ...request, instanceId: 'instance-b' },
    ),
    false,
  )
})

test('rejects missing and cross-network backends', () => {
  assert.equal(isBackendRegistrationAuthorized(network, null, request), false)
  assert.equal(
    isBackendRegistrationAuthorized(
      network,
      { ...backend, networkId: 'network-b' },
      request,
    ),
    false,
  )
  assert.equal(
    isBackendRegistrationAuthorized(
      network,
      { ...backend, backendId: 'backend-b' },
      request,
    ),
    false,
  )
})
