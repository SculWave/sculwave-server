'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'

import RevealActivationKey from '@/app/components/dashbord/RevealActionKey'

type RealmSummary = {
  id: string
  name: string
  owner: string | null
  state: string
}

type Status = {
  phase: 'signed_out' | 'awaiting_code' | 'signed_in' | 'connecting' | 'online' | 'error'
  signedIn: boolean
  gamertag: string | null
  realm: { id: string; name: string; enabled: boolean } | null
  realms: RealmSummary[] | null
  code: { userCode: string; verificationUri: string; expiresAt: number } | null
  error: string | null
  addonConnected: boolean
  backendConnected: boolean
  bridgeCommand: string | null
}

const PHASE_LABEL: Record<Status['phase'], string> = {
  signed_out: 'Not signed in',
  awaiting_code: 'Waiting for sign-in',
  signed_in: 'Signed in',
  connecting: 'Joining Realm',
  online: 'Online',
  error: 'Error',
}

export default function RealmLinkPanel({ networkId }: { networkId: string }) {
  const base = `/api/dashboard/networks/${networkId}/realm`

  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch(base)

      if (!response.ok) return

      setStatus(await response.json())
    } catch {
      // keep the last known status; the next poll retries
    }
  }, [base])

  useEffect(() => {
    load()

    const interval = setInterval(load, 3000)
    return () => clearInterval(interval)
  }, [load])

  useEffect(() => {
    if (!confirmingDisconnect) return

    const timeout = setTimeout(() => setConfirmingDisconnect(false), 4000)
    return () => clearTimeout(timeout)
  }, [confirmingDisconnect])

  async function post(name: string, body?: unknown, failure = 'Unable to complete that action.') {
    if (busy) return false

    setBusy(true)
    setAction(name)

    try {
      const response = await fetch(`${base}/${name}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body ?? {}),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => null)

        toast.error(data?.message ?? failure)
        return false
      }

      await load()
      return true
    } finally {
      setBusy(false)
      setAction('')
    }
  }

  async function signIn() {
    await post('login', undefined, 'Unable to start the Microsoft sign-in.')
  }

  async function linkRealm(body: { realmId?: string; inviteCode?: string }) {
    if (await post('select', body, 'Unable to link the Realm.')) {
      setInviteCode('')
      toast.success('Realm linked. The bot is joining now.')
    }
  }

  async function togglePaused() {
    if (!status?.realm) return

    await post('toggle', { enabled: !status.realm.enabled }, 'Unable to change the bridge.')
  }

  async function handleDisconnectClick() {
    if (!confirmingDisconnect) {
      setConfirmingDisconnect(true)
      return
    }

    setConfirmingDisconnect(false)

    if (await post('disconnect', undefined, 'Unable to disconnect the account.')) {
      toast.success('Account and Realm disconnected.')
    }
  }

  async function copy(text: string) {
    await navigator.clipboard.writeText(text)
    toast.success('Command copied.')
  }

  if (!status) {
    return (
      <section className="border border-border bg-card p-8">
        <p className="text-muted-foreground">Loading…</p>
      </section>
    )
  }

  const bridgeCommand = status.bridgeCommand ?? '/scriptevent sculwave:bridge <bot gamertag>'

  return (
    <div className="space-y-4">
      {/* Step 1 */}

      <section className="border border-border bg-card p-8">
        <div className="flex items-start gap-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-primary text-lg font-bold text-primary">
            1
          </div>

          <div className="flex-1">
            <h2 className="text-xl font-semibold text-foreground">Bot Account</h2>

            <p className="mt-2 text-muted-foreground">
              Use a separate Microsoft account that owns Minecraft Bedrock. It takes one player slot
              in your Realm.
            </p>

            {status.code ? (
              <div className="mt-6 space-y-4">
                <p className="text-muted-foreground">
                  Open{' '}
                  <a
                    href={status.code.verificationUri}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary underline"
                  >
                    {status.code.verificationUri}
                  </a>{' '}
                  and enter this code.
                </p>

                <div className="break-all border border-border bg-secondary/40 p-4 font-mono text-xs text-accent sm:text-sm">
                  {status.code.userCode}
                </div>
              </div>
            ) : status.signedIn ? (
              <div className="mt-6 inline-flex border border-primary/20 bg-primary/10 px-4 py-2 text-sm font-semibold text-primary">
                Signed in{status.gamertag ? ` as ${status.gamertag}` : ''}
              </div>
            ) : null}

            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <button
                onClick={signIn}
                disabled={busy || status.phase === 'awaiting_code'}
                className="w-full border border-primary bg-primary px-6 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {action === 'login' ? 'Starting…' : status.signedIn ? 'Sign in again' : 'Sign in with Microsoft'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Step 2 */}

      <section className="border border-border bg-card p-8">
        <div className="flex items-start gap-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-primary text-lg font-bold text-primary">
            2
          </div>

          <div className="flex-1">
            <h2 className="text-xl font-semibold text-foreground">Choose Realm</h2>

            <p className="mt-2 text-muted-foreground">
              Pick a Realm the bot account has joined, or paste an invite code. Make the bot an
              operator on the Realm so it can send voice updates.
            </p>

            {!status.signedIn ? (
              <div className="mt-6 border border-dashed border-border py-10 text-center text-muted-foreground">
                Sign in the bot account first.
              </div>
            ) : (
              <div className="mt-6 space-y-6">
                {status.realms && status.realms.length > 0 ? (
                  <div className="flex flex-col gap-3">
                    {status.realms.map((realm) => (
                      <div
                        key={realm.id}
                        className="border border-border bg-secondary/40 p-5 transition-colors hover:border-primary"
                      >
                        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                          <div>
                            <h3 className="text-lg font-semibold text-foreground">{realm.name}</h3>

                            <p className="mt-1 text-sm text-muted-foreground">
                              {realm.owner ?? 'Unknown owner'} • {realm.state}
                            </p>
                          </div>

                          <button
                            onClick={() => linkRealm({ realmId: realm.id })}
                            disabled={busy || status.realm?.id === realm.id}
                            className="w-full border border-border bg-secondary px-4 py-2 text-foreground transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50 md:w-auto"
                          >
                            {status.realm?.id === realm.id ? 'Linked' : 'Use this Realm'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="border border-dashed border-border py-10 text-center text-muted-foreground">
                    No Realms found for this account yet. Invite it to your Realm, then use the
                    invite code below.
                  </div>
                )}

                <div>
                  <label htmlFor="realm-invite" className="text-sm font-medium text-foreground">
                    Realm Invite Code
                  </label>

                  <input
                    id="realm-invite"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    maxLength={64}
                    placeholder="Paste the invite code or link"
                    className="mt-2 w-full border border-border bg-secondary px-4 py-3 text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-primary"
                  />

                  <button
                    onClick={() => linkRealm({ inviteCode: inviteCode.trim() })}
                    disabled={busy || !inviteCode.trim()}
                    className="mt-4 border border-primary bg-primary px-6 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {action === 'select' ? 'Linking…' : 'Join with Invite'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Step 3 */}

      <section className="border border-border bg-card p-8">
        <div className="flex items-start gap-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-primary text-lg font-bold text-primary">
            3
          </div>

          <div className="flex-1">
            <h2 className="text-xl font-semibold text-foreground">Configure Addon</h2>

            <p className="mt-2 text-muted-foreground">
              Import the Realm addon into your world, then run this command in the Realm as an
              admin.
            </p>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
              <a
                href={`/api/dashboard/networks/${networkId}/addon?target=realm`}
                className="inline-flex w-full items-center justify-center border border-primary bg-primary px-6 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 sm:w-auto"
              >
                Download Pre-configured Addon
              </a>
            </div>

            <p className="mt-3 text-sm text-muted-foreground">
              The pre-configured addon already contains your activation key, this server's address
              {status.gamertag
                ? ' and your bridge bot name, so you can skip the commands below.'
                : '. Sign in the bridge bot first to have its name included too.'}{' '}
              It is private to your network, so do not share or post the file. If you would rather
              use the plain addon, use the commands below.
            </p>

            <pre className="mt-6 overflow-x-auto border border-border bg-secondary/40 p-6 font-mono text-sm text-accent">
              {bridgeCommand}
            </pre>

            <div className="mt-4">
              <button
                onClick={() => copy(bridgeCommand)}
                disabled={!status.bridgeCommand}
                className="w-full border border-border bg-secondary px-4 py-2 text-foreground transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                Copy
              </button>
            </div>

            <p className="mt-6 text-muted-foreground">
              Then activate it with your network key:
              <code className="mx-1 border border-border bg-secondary px-2 py-1">
                /scriptevent sculwave:activation &lt;key&gt;
              </code>
            </p>

            <div className="mt-6">
              <RevealActivationKey networkId={networkId} />
            </div>
          </div>
        </div>
      </section>

      {/* Connection Status */}

      <section className="border border-border bg-card p-8">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold text-foreground">Bridge Status</h2>

            <p className="mt-1 text-muted-foreground">
              {status.realm ? `Linked to ${status.realm.name}.` : 'No Realm linked yet.'}
            </p>
          </div>

          <div
            className={`border px-4 py-2 text-sm font-semibold ${
              status.phase === 'error'
                ? 'border-destructive/20 bg-destructive/10 text-destructive'
                : 'border-primary/20 bg-primary/10 text-primary'
            }`}
          >
            {PHASE_LABEL[status.phase]}
          </div>
        </div>

        {status.error ? (
          <div className="mt-6 border border-destructive/20 bg-destructive/10 p-4 text-sm text-destructive">
            {status.error}
          </div>
        ) : null}

        <div className="mt-8 grid gap-4 md:grid-cols-2">
          <div className="border border-border bg-secondary/40 p-5">
            <p className="text-sm font-medium text-muted-foreground">Addon</p>

            <p className="mt-2 text-lg font-semibold text-foreground">
              {status.addonConnected ? 'Talking to the bot' : 'Waiting for the addon'}
            </p>
          </div>

          <div className="border border-border bg-secondary/40 p-5">
            <p className="text-sm font-medium text-muted-foreground">Voice Server</p>

            <p className="mt-2 text-lg font-semibold text-foreground">
              {status.backendConnected ? 'Connected' : 'Not connected'}
            </p>
          </div>
        </div>

        {status.realm || status.signedIn ? (
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            {status.realm ? (
              <button
                onClick={togglePaused}
                disabled={busy}
                className="w-full border border-border bg-secondary px-4 py-2 text-foreground transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {action === 'toggle' ? 'Updating…' : status.realm.enabled ? 'Pause Bridge' : 'Resume Bridge'}
              </button>
            ) : null}

            <button
              onClick={handleDisconnectClick}
              disabled={busy}
              className="w-full border border-destructive px-4 py-2 text-destructive transition-colors hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              {action === 'disconnect' ? 'Disconnecting…' : confirmingDisconnect ? 'Confirm disconnect?' : 'Disconnect Account'}
            </button>
          </div>
        ) : null}
      </section>
    </div>
  )
}
