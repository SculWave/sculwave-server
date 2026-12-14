# Security review summary

## Findings addressed

| Severity | Location | Finding | Resolution |
|---|---|---|---|
| Critical | `server/sockets/backend.ts` | Unauthenticated clients could register arbitrary backends and receive room credentials. | Registration now requires the network activation key, an active network, the matching instance ID, and a backend belonging to that network. |
| High | `server/routes/backend/activate.ts` | An activation key could be used to update a backend owned by another network. | Existing backend IDs are accepted only when their persisted `networkId` matches the network resolved from the activation key. Unknown or foreign IDs are rejected. |
| Medium | `server/routes/backend/activate.ts` | The complete activation request body, including its secret key, was written to logs. | Raw request-body logging and the redundant full-record debug query/log were removed. |

## Client protocol requirement

The backend client must include the network's `activationKey` in the
`backend-register` event along with `backendId` and `instanceId`. The backend
plugin/addon source is not part of this repository, so it must be updated before
clients using the old event payload can register. Continue to send credentials
only over TLS and rotate activation keys if their values may already exist in
retained logs.

## Verification

Focused authorization tests are available with `npm run test:security`.
