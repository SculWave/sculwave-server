# Self-hosted server: update notes

No telemetry of any kind was added. The leftover `TELEMETRY_ENABLED` flag (imported but never used) and the
`/telemetry` protected paths were removed, so this tree has no telemetry code or setting.

## READ FIRST: rotate your secrets

The old `.env.example` (and a `.env` identical to it) shipped fixed passwords and LiveKit keys. Anyone who has
seen the repository or a zip of it knows them. The server now **refuses to start** while a dashboard password,
PostgreSQL password or LiveKit key is a placeholder or one of those old values.

```bash
cd /opt/sculwave
./tools/setup-env.sh --force      # new random secrets; prints the new dashboard password once
nano .env                         # set PUBLIC_URL and LIVEKIT_PUB_URL
```

- `POSTGRES_PASSWORD` is only applied when the database is first created. On an existing database, change the
  role password inside PostgreSQL first (see docs/ENVIRONMENT.md), then update `.env`.
- The LiveKit key/secret must match `docker/livekit/livekit.selfhost.yaml` (it reads them from the environment).
- Also remove the old `.env` from any repository, backup or zip you shared.
- `.env.example` no longer contains a personal Tailscale hostname.

## New features

| Feature | Notes |
|---|---|
| Join confirmation (Allow / Deny window in Minecraft) | `VOICE_VERIFY=1` (set in `.env.example`; code default is off). Needs add-on 1.2.0+. Older add-ons are not asked. Chat fallback `!allow` / `!deny`. No app or web change needed. |
| Private-call fix ("works once, then stops") | Subscriptions are fully re-sent when a private call is switched, and only remembered once a track is known. |
| Backend keeps its room on reconnect | A restart or the Realm bot rejoining no longer creates a second room. |
| Pre-configured add-on download | New page **Dedicated Server Setup** and a button on **Realm Setup**. The file contains the activation key, **this server's `PUBLIC_URL`** and (Realm) the bridge bot name. Add-on files are read from `data/addons/`, GitHub only as fallback. |

## Security fixes

| Issue | Fix |
|---|---|
| Any client could register a backend socket with an invented id and create rooms | `backend-register` now requires an activated backend of an active network with a matching instance id. |
| Joining voice as another player's gamertag | Closed by the join confirmation (`VOICE_VERIFY=1`). Join payloads are also type- and size-checked. |
| Room codes guessable with no limit; weak `Math.random` tokens | Codes and room tokens use `crypto`; wrong room codes are limited to 15/minute and joins to 60/minute per address. |
| Activation endpoint touched other networks' backends, had no body limit and logged the key | Backend must belong to the key's network; 8 KB limit; 30 requests/minute; body never logged; text fields validated. |
| Login lockout used the proxy's address (one visitor could lock everyone out) | Uses the real visitor address when `TRUSTED_PROXY=true`. Without it the header is ignored (it can be forged). |
| Debug routes (`/api/debug/*`) could broadcast any event or write to Redis | Off unless `ENABLE_DEBUG_ROUTES=true`, and never in a production build. |
| Example secrets | See "READ FIRST". |
| Unused `livekit@0.0.1` npm package (not the LiveKit SDK, never imported) | Removed from `package.json` and `package-lock.json`. Run `npm ci` once to confirm the lockfile. |
| Banner/website/discord URLs accepted any scheme | Only `http(s)://` or `/path` accepted (blocks `javascript:`). |
| Realm bot token folder created world-readable | Created with mode 700. |
| No security headers | Caddy now sends HSTS, `nosniff`, frame-deny and a referrer policy. |
| Event arguments (tokens, keys, gamertags) written to logs | Only event names are logged; heartbeat player lists and the activation body are no longer logged. |

## Not changed (needs a decision or an add-on/app change)

- **Joining as another player** is only closed while `VOICE_VERIFY=1` and the add-on is 1.2.0+. Players on an older add-on can still be impersonated.
- **Activation keys are stored in plain text** in the database (so the dashboard can show them). Hashing them means showing a key only once.
- **Realm bridge frames are not authenticated.** Any Realm member who can message the bot could try to take over the bridge session. Fixing it needs a shared secret in the add-on.
- **Docker image runs as root** and `livekit-server:latest` is unpinned. Run as a non-root user and pin the image after testing on your host.
- **Socket.IO accepts any origin** because the Android app and web client connect from different origins.
- **Dashboard sessions are stored unhashed** and there is one shared admin account without 2FA.
- **Public discovery** returns the room code of networks the owner marked public. That is how listing works.
- **Realm bot for Minecraft 26.70** (the `bedrock-protocol` update) is not ported; it needs `npm install` and a test against a real Realm.

## Checked

- Server bundles with esbuild; the TypeScript check shows no new errors compared with the original.
- Tested: join input checks, rate limiter, secret check (the old example values are recognised), client-address logic with and without a trusted proxy, add-on source and personalization on your two real add-on files (key, bridge name, server URL written; `javascript:` URL and bad key rejected).
- **Not run:** the full app against a live Redis, PostgreSQL, LiveKit and Minecraft server. Please test a join, an Allow press, a private call toggle and a pre-configured download on your server.
