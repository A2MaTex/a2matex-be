-- Private beta channel: a second distribution channel reusing the existing build pipeline.
--
-- TWO PROPERTIES THIS FILE DELIBERATELY HAS:
--
-- 1. ORDERING. The column a new key needs is added BEFORE the old key is dropped, so the
--    table is never left without duplicate protection. Prisma generates DropIndex first;
--    that order is not safe here.
--
-- 2. IDEMPOTENCE. `migrate deploy` does not wrap this in a transaction: a failure halfway
--    leaves everything before it committed. The documented recovery is
--    `migrate resolve --rolled-back` followed by a re-run, which only works if every
--    statement tolerates already being applied. Verified by an actual partial failure.

-- CreateEnum
DO $$ BEGIN
    CREATE TYPE "ReleaseChannel" AS ENUM ('PUBLIC', 'PRIVATE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AlterTable: add the discriminators first. The DEFAULT backfills every existing row in
-- the same statement, so no window exists where the column is null. A null in a unique key
-- is distinct from every other null, which would silently disable the key below.
ALTER TABLE "Entitlement"      ADD COLUMN IF NOT EXISTS "channel"       "ReleaseChannel" NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "WorkflowRevision" ADD COLUMN IF NOT EXISTS "type"          "ReleaseChannel" NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "Submission"       ADD COLUMN IF NOT EXISTS "type"          "ReleaseChannel" NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "ProductRelease"   ADD COLUMN IF NOT EXISTS "type"          "ReleaseChannel" NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "Product"          ADD COLUMN IF NOT EXISTS "betaReleaseId" UUID;

-- Swap the Entitlement key. A plain unique index, so DROP INDEX is correct here.
DROP INDEX IF EXISTS "Entitlement_customerId_productId_key";
CREATE UNIQUE INDEX IF NOT EXISTS "Entitlement_customerId_productId_channel_key"
    ON "Entitlement"("customerId", "productId", "channel");

-- Swap the WorkflowRevision key. The public rule is unchanged, only scoped: one revision
-- per draft version within the public channel. A private build no longer consumes the slot.
--
-- DROP CONSTRAINT, not DROP INDEX: this one is a unique CONSTRAINT backed by an index, so
-- the index cannot be dropped on its own. The Entitlement key above is a plain index and
-- does need DROP INDEX. The two are not symmetric.
ALTER TABLE "WorkflowRevision" DROP CONSTRAINT IF EXISTS "WorkflowRevision_project_draftVersion_key";
CREATE UNIQUE INDEX IF NOT EXISTS "WorkflowRevision_public_draft_key"
    ON "WorkflowRevision"("projectId", "sourceDraftVersion")
    WHERE (type = 'PUBLIC'::"ReleaseChannel");

-- CreateTable
CREATE TABLE IF NOT EXISTS "Invitation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "senderId" UUID NOT NULL,
    "receiverId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "startsAt" TIMESTAMPTZ(6) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(6),
    "cancelledAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6),

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- A validated request is already rejected by Zod; this catches a programming error.
DO $$ BEGIN
    ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_period_check" CHECK ("expiresAt" > "startsAt");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Invitation_receiverId_status_idx" ON "Invitation"("receiverId", "status");
CREATE INDEX IF NOT EXISTS "Invitation_productId_status_idx" ON "Invitation"("productId", "status");

-- Turns "invite the same person twice" from an application-level race into a key violation.
CREATE UNIQUE INDEX IF NOT EXISTS "Invitation_pending_receiver_product_key"
    ON "Invitation"("receiverId", "productId")
    WHERE (status = 'PENDING'::"InvitationStatus");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "Product" ADD CONSTRAINT "Product_betaReleaseId_fkey"
        FOREIGN KEY ("betaReleaseId") REFERENCES "ProductRelease"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_senderId_fkey"
        FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_receiverId_fkey"
        FOREIGN KEY ("receiverId") REFERENCES "User"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_productId_fkey"
        FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
