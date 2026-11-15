# Realm support inside the Sculwave server

Copy these files over your server repo (same paths), then:

1. `npm install`            (adds bedrock-protocol, prismarine-auth, prismarine-realms; updates package-lock.json - commit it, the Dockerfile uses `npm ci`)
2. `npx prisma migrate deploy && npx prisma generate`   (adds the RealmLink table; `npm run build` also runs generate)
3. Self-hosted Docker: `mkdir -p data/realm-auth` then `docker compose -f docker-compose.selfhost.yml up -d --build`
   (the compose file now mounts data/realm-auth: it holds the bot's Microsoft tokens, keep it private).
   Not self-hosted? set `REALM_BRIDGE_ENABLED=true`. It runs in the server process, so use a single node.
4. Dashboard -> your network -> **Realm Setup**:
   1. Sign in the bot's Microsoft account (device code shown on the page).
   2. Pick the Realm (or paste an invite code). Make the bot an operator on the Realm.
   3. Copy the shown commands into the Realm: `/scriptevent sculwave:bridge <gamertag>` and `/scriptevent sculwave:activation <key>`.

How the bot joins: the dashboard stores the Realm id in the RealmLink table and the account tokens in
data/realm-auth/<networkId>. On every server start the bot re-joins each linked Realm by itself.
The bridge connects back to this same server on 127.0.0.1 as a normal /backend client.
