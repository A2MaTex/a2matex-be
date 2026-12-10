BEGIN;

CREATE TYPE "ReportNotificationType" AS ENUM ('REPORT_CREATED', 'REPORT_ANSWERED', 'REPORT_EXPIRED');

CREATE TABLE "report_notifications" (
    "reportId" UUID NOT NULL,
    "eventType" "ReportNotificationType" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "report_notifications_pkey" PRIMARY KEY ("reportId", "eventType"),
    CONSTRAINT "report_notifications_reportId_fkey"
        FOREIGN KEY ("reportId") REFERENCES "reports" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "report_notifications_ready_idx" ON "report_notifications" ("availableAt")
    WHERE ("deliveredAt" IS NULL);

COMMIT;
