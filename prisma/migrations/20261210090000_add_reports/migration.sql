BEGIN;

CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'ANSWERED', 'REJECTED', 'CANCELLED');

CREATE TABLE "reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "idempotencyKey" UUID NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "reporterId" UUID NOT NULL,
    "receiverId" UUID,
    "productId" UUID,
    "content" TEXT NOT NULL,
    "imageIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "answer" TEXT,
    "answerImageIds" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "responseById" UUID,
    "respondedAt" TIMESTAMPTZ(6),
    "cancelledAt" TIMESTAMPTZ(6),
    "resolvedAt" TIMESTAMPTZ(6),
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chk_report_image_count" CHECK (cardinality("imageIds") <= 5),
    CONSTRAINT "chk_report_answer_image_count" CHECK (cardinality("answerImageIds") <= 5),
    CONSTRAINT "chk_report_receiver_product" CHECK ("receiverId" IS NULL OR "productId" IS NOT NULL),
    CONSTRAINT "chk_report_receiver_not_reporter" CHECK ("receiverId" IS NULL OR "receiverId" <> "reporterId"),
    CONSTRAINT "chk_report_lifecycle" CHECK (
        ("resolvedAt" IS NOT NULL) = ("status" <> 'PENDING')
        AND ("cancelledAt" IS NOT NULL) = ("status" = 'CANCELLED')
        AND ("answer" IS NOT NULL) = ("status" = 'ANSWERED')
        AND ("responseById" IS NOT NULL) = ("status" = 'ANSWERED')
        AND ("respondedAt" IS NOT NULL) = ("status" = 'ANSWERED')
        AND ("status" = 'ANSWERED' OR cardinality("answerImageIds") = 0)
    )
);

CREATE UNIQUE INDEX "reports_reporterId_idempotencyKey_key" ON "reports" ("reporterId", "idempotencyKey");

CREATE UNIQUE INDEX "uq_report_pending_product" ON "reports" ("reporterId", "productId")
    WHERE ("status" = 'PENDING'::"ReportStatus" AND "productId" IS NOT NULL);

CREATE INDEX "reports_reporterId_createdAt_idx" ON "reports" ("reporterId", "createdAt");
CREATE INDEX "reports_receiverId_status_createdAt_idx" ON "reports" ("receiverId", "status", "createdAt");
CREATE INDEX "reports_productId_status_idx" ON "reports" ("productId", "status");
CREATE INDEX "reports_status_expiresAt_idx" ON "reports" ("status", "expiresAt");

ALTER TABLE "reports" ADD CONSTRAINT "reports_reporterId_fkey"
    FOREIGN KEY ("reporterId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "reports" ADD CONSTRAINT "reports_receiverId_fkey"
    FOREIGN KEY ("receiverId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "reports" ADD CONSTRAINT "reports_responseById_fkey"
    FOREIGN KEY ("responseById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "reports" ADD CONSTRAINT "reports_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

COMMIT;
