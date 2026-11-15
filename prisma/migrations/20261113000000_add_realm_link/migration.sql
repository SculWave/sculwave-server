-- CreateTable
CREATE TABLE "RealmLink" (
    "id" TEXT NOT NULL,
    "networkId" TEXT NOT NULL,
    "realmId" TEXT,
    "realmName" TEXT,
    "accountGamertag" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RealmLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RealmLink_networkId_key" ON "RealmLink"("networkId");

-- AddForeignKey
ALTER TABLE "RealmLink" ADD CONSTRAINT "RealmLink_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network"("id") ON DELETE CASCADE ON UPDATE CASCADE;
