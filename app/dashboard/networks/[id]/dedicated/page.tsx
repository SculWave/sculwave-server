import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import Link from 'next/link'

import { prisma } from '@/server/database/prisma'
import { getUserFromCookie } from '@/server/auth/session'
import RevealActivationKey from '@/app/components/dashbord/RevealActionKey'
import { PUBLIC_URL } from '@/server/config/mode'

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{
    id: string
  }>
}

export default async function DedicatedServerPage({ params }: Props) {
  const { id } = await params

  const cookieStore = await cookies()

  const user = await getUserFromCookie(cookieStore.toString())

  if (!user) {
    notFound()
  }

  const network = await prisma.network.findFirst({
    where: {
      id,
      ownerId: user.id,
    },
  })

  if (!network) {
    notFound()
  }

  const onlineBackends = await prisma.backend.findMany({
    where: {
      networkId: network.id,
      online: true,
    },
    orderBy: {
      createdAt: 'desc',
    },
  })

  return (
    <div className="space-y-8">
      {/* Hero */}

      <section className="border border-border bg-card p-8 lg:p-10">
        <div className="inline-flex border border-border px-3 py-1.5 text-xs font-semibold text-primary">
          Dedicated Server Setup
        </div>

        <h1 className="mt-4 text-3xl font-bold tracking-tight text-foreground lg:text-4xl">
          Connect Your Bedrock Dedicated Server
        </h1>

        <p className="mt-3 max-w-2xl text-muted-foreground">
          Install the SculWave add-on on your Bedrock Dedicated Server. It needs Minecraft 1.26.60 or
          newer and the Beta APIs experiment turned on for the world.
        </p>
      </section>

      {/* Setup Steps */}

      <div className="space-y-4">
        {/* Step 1 */}

        <section className="border border-border bg-card p-8">
          <div className="flex items-start gap-5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-primary text-lg font-bold text-primary">
              1
            </div>

            <div className="flex-1">
              <h2 className="text-xl font-semibold text-foreground">Download Add-on</h2>

              <p className="mt-2 text-muted-foreground">
                Download the add-on and copy its two packs into your server&apos;s
                <code className="mx-1 border border-border bg-secondary px-2 py-1">behavior_packs</code>
                and
                <code className="mx-1 border border-border bg-secondary px-2 py-1">resource_packs</code>
                folders.
              </p>

              <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
                <a
                  href={`/api/dashboard/networks/${network.id}/addon?target=bedrock`}
                  className="inline-flex w-full items-center justify-center border border-primary bg-primary px-6 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 sm:w-auto"
                >
                  Download Pre-configured Add-on
                </a>

                <Link
                  href="https://sculwave.com/downloads#bedrock"
                  className="inline-flex w-full items-center justify-center border border-border bg-secondary px-4 py-2 text-foreground transition-colors hover:border-primary sm:w-auto"
                >
                  Plain add-on (manual setup)
                </Link>
              </div>

              <p className="mt-4 text-sm text-muted-foreground">
                The pre-configured add-on already contains your activation key and this server&apos;s
                address ({PUBLIC_URL}), so you can skip steps 2 and 3. It is private to your network,
                so do not share or post the file.
              </p>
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
              <h2 className="text-xl font-semibold text-foreground">Activation Key</h2>

              <p className="mt-2 text-muted-foreground">
                Only needed with the plain add-on. Reveal your unique activation key. Each network has
                its own key.
              </p>

              <div className="mt-6">
                <RevealActivationKey networkId={network.id} />
              </div>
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
              <h2 className="text-xl font-semibold text-foreground">Activate In Game</h2>

              <p className="mt-2 text-muted-foreground">
                Only needed with the plain add-on. Run these as an operator who has the
                <code className="mx-1 border border-border bg-secondary px-2 py-1">admin</code>
                tag.
              </p>

              <pre className="mt-6 overflow-x-auto border border-border bg-secondary/40 p-6 font-mono text-sm text-accent">
                {`/tag @s add admin\n/scriptevent sculwave:serverurl ${PUBLIC_URL}\n/scriptevent sculwave:activation <your activation key>`}
              </pre>
            </div>
          </div>
        </section>
      </div>

      {/* Connection Status */}

      <section className="border border-border bg-card p-8">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold text-foreground">Connected Servers</h2>

            <p className="mt-1 text-muted-foreground">
              Servers that are currently connected to this network.
            </p>
          </div>

          <div className="border border-primary/20 bg-primary/10 px-4 py-2 text-sm font-semibold text-primary">
            {onlineBackends.length} Online
          </div>
        </div>

        {onlineBackends.length === 0 ? (
          <div className="mt-8 border border-dashed border-border py-16 text-center">
            <h3 className="text-lg font-semibold text-foreground">Waiting for your first server…</h3>

            <p className="mt-3 text-muted-foreground">
              Install the add-on, restart your Bedrock server and run{' '}
              <code className="border border-border bg-secondary px-2 py-1">/scriptevent sculwave:status</code>.
            </p>
          </div>
        ) : (
          <div className="mt-8 flex flex-col gap-3">
            {onlineBackends.map((server) => (
              <div
                key={server.id}
                className="border border-border bg-secondary/40 p-5 transition-colors hover:border-primary"
              >
                <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                  <div>
                    <h3 className="text-lg font-semibold text-foreground">{server.name}</h3>

                    <p className="mt-1 text-sm text-muted-foreground">
                      {server.platform} • {server.mcVersion}
                    </p>
                  </div>

                  <span className="inline-flex w-fit items-center gap-2 border border-primary/20 bg-primary/15 px-3 py-1.5 text-sm font-semibold text-primary">
                    <span className="h-2 w-2 bg-current" />
                    Online
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
