import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'

import { prisma } from '@/server/database/prisma'
import { getUserFromCookie } from '@/server/auth/session'
import { REALM_BRIDGE_ENABLED } from '@/server/config/mode'
import RealmLinkPanel from '@/app/components/dashbord/RealmLinkPanel'

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{
    id: string
  }>
}

export default async function RealmPage({ params }: Props) {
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

  return (
    <div className="space-y-8">
      {/* Hero */}

      <section className="border border-border bg-card p-8 lg:p-10">
        <div className="inline-flex border border-border px-3 py-1.5 text-xs font-semibold text-primary">
          Realm Setup
        </div>

        <h1 className="mt-4 text-3xl font-bold tracking-tight text-foreground lg:text-4xl">
          Connect Your Minecraft Realm
        </h1>

        <p className="mt-3 max-w-2xl text-muted-foreground">
          Realms cannot reach the internet on their own. Sign in a Minecraft account for the bridge
          bot, pick your Realm and the bot relays proximity voice for you.
        </p>
      </section>

      {REALM_BRIDGE_ENABLED ? (
        <RealmLinkPanel networkId={network.id} />
      ) : (
        <section className="border border-border bg-card p-8">
          <div className="border border-dashed border-border py-16 text-center">
            <h3 className="text-lg font-semibold text-foreground">Realm support is turned off</h3>

            <p className="mt-3 text-muted-foreground">
              Set REALM_BRIDGE_ENABLED=true on the server and restart it to link a Realm.
            </p>
          </div>
        </section>
      )}
    </div>
  )
}
