/**
 * Refuses to start a self-hosted server that still uses the example secrets.
 *
 * Older copies of .env.example shipped fixed passwords and LiveKit keys, so anyone who copied the file
 * unchanged ran with credentials that are public. Those old values are recognised here by their
 * SHA-256 hash (so this file does not repeat them), together with the "REPLACE_ME" placeholders.
 * To generate a fresh .env run: ./tools/setup-env.sh
 * To start anyway (not recommended), set ALLOW_WEAK_SECRETS=true.
 */
import { createHash } from 'node:crypto'

import { SELF_HOSTED } from './mode'

const WATCHED = ['DASHBOARD_PASSWORD', 'POSTGRES_PASSWORD', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'] as const

const KNOWN_EXAMPLE_HASHES = new Set([
  'ca069d05d2491ef304d7e55ecffd88f5bb8518f12ae4c2606ebe574355574405',
  '59953998e54a579be74c1b7344cd55c64981451b066a35c9d7baf5497f16d865',
  '8398981c74cf34e372c7fc5be00a0475fd15b345eac3d0da8a3f20340b2ac210',
  'ccf172262dec49119f04a3326532eedaa814595b1c2aac7f0ea5ff26ca823735',
])

const PLACEHOLDER = /^(replace[-_ ]?me|replace-with|change[-_ ]?me)/i

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

/** Names of watched settings that are missing, still a placeholder, or a known example value. */
export function findWeakSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const weak: string[] = []

  for (const name of WATCHED) {
    const value = env[name]?.trim()
    if (!value || PLACEHOLDER.test(value) || KNOWN_EXAMPLE_HASHES.has(sha256(value))) weak.push(name)
  }

  return weak
}

export function assertStrongSecrets(): void {
  if (!SELF_HOSTED) return
  if (['1', 'true', 'yes', 'on'].includes((process.env.ALLOW_WEAK_SECRETS ?? '').trim().toLowerCase())) return

  const weak = findWeakSecrets()
  if (weak.length === 0) return

  console.error(
    [
      '',
      'Refusing to start: these settings are empty, a placeholder, or a known example value:',
      ...weak.map((name) => `  - ${name}`),
      '',
      'Anyone who has read the example file knows these values. Generate new ones with:',
      '  ./tools/setup-env.sh',
      'then run: docker compose -f docker-compose.selfhost.yml up -d --force-recreate',
      '(For a one-off test only: ALLOW_WEAK_SECRETS=true)',
      '',
    ].join('\n'),
  )

  process.exit(1)
}
