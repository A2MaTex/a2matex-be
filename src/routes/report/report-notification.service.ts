import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma, ReportNotificationType } from '../../generated/prisma/client.ts';
import envConfig from '../../shared/config.ts';
import { EmailService } from '../../shared/services/email.service.tsx';
import { PrismaService } from '../../shared/services/prisma.service.ts';

type Notification = {
  reportId: string;
  eventType: ReportNotificationType;
  attempts: number;
  payload: Prisma.JsonValue;
};
const messageSchema = z.object({
  from: z.string().min(1),
  to: z.email(),
  subject: z.string().min(1),
  text: z.string().min(1),
});
const eventCopy = {
  REPORT_CREATED: { subject: 'New report received', status: 'Pending' },
  REPORT_ANSWERED: { subject: 'Your report has been answered', status: 'Answered' },
  REPORT_EXPIRED: { subject: 'Your report has expired', status: 'Rejected' },
} satisfies Record<ReportNotificationType, { subject: string; status: string }>;

@Injectable()
export class ReportNotificationService {
  private readonly logger = new Logger(ReportNotificationService.name);
  private warnedAboutUrl = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EmailService) private readonly email: EmailService,
  ) {}

  async dispatchBatch() {
    const webUrl = envConfig.REPORT_WEB_URL;
    if (
      !webUrl ||
      !URL.canParse(webUrl) ||
      !['https:', 'http:'].includes(new URL(webUrl).protocol)
    ) {
      if (!this.warnedAboutUrl) {
        this.warnedAboutUrl = true;
        this.logger.warn('Set REPORT_WEB_URL to enable report email delivery');
      }
      return;
    }

    for (let index = 0; index < 10; index += 1) {
      const event = await this.claim();
      if (!event) return;
      await this.deliver(event, webUrl);
    }
  }

  private async claim() {
    // The lease expires if a worker exits before updating the event. The attempt number fences
    // updates by workers whose leases have expired.
    const [event] = await this.prisma.$queryRaw<Notification[]>`
      WITH candidate AS (
        SELECT "reportId", "eventType" FROM report_notifications
        WHERE "deliveredAt" IS NULL AND "availableAt" <= clock_timestamp()
        ORDER BY "availableAt", "reportId", "eventType"
        LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE report_notifications AS event
      SET "availableAt" = clock_timestamp() + interval '5 minutes', attempts = event.attempts + 1
      FROM candidate
      WHERE event."reportId" = candidate."reportId" AND event."eventType" = candidate."eventType"
      RETURNING event."reportId", event."eventType"::text, event.attempts, event.payload
    `;
    return event;
  }

  private async deliver(event: Notification, webUrl: string) {
    const where = {
      reportId: event.reportId,
      eventType: event.eventType,
      attempts: event.attempts,
      deliveredAt: null,
    };
    try {
      const message =
        event.payload === null
          ? await this.buildMessage(event, webUrl)
          : messageSchema.parse(event.payload);
      if (event.payload === null) {
        const saved = await this.prisma.reportNotification.updateMany({
          where,
          data: { payload: message },
        });
        if (saved.count === 0) return;
      }
      await this.email.sendReportNotification(
        message,
        `report/${event.reportId}/${event.eventType}`,
      );
      await this.prisma.$executeRaw`
        UPDATE report_notifications SET "deliveredAt" = clock_timestamp(), payload = NULL
        WHERE "reportId" = ${event.reportId}::uuid
          AND "eventType" = ${event.eventType}::"ReportNotificationType"
          AND attempts = ${event.attempts} AND "deliveredAt" IS NULL
      `;
    } catch {
      // Keep the payload and provider idempotency key stable across retries.
      const delayMinutes = Math.min(60, 2 ** Math.min(event.attempts - 1, 6));
      await this.prisma.$executeRaw`
        UPDATE report_notifications SET "availableAt" = clock_timestamp() + ${delayMinutes}::int * interval '1 minute'
        WHERE "reportId" = ${event.reportId}::uuid
          AND "eventType" = ${event.eventType}::"ReportNotificationType"
          AND attempts = ${event.attempts} AND "deliveredAt" IS NULL
      `;
      this.logger.warn(
        `Report email scheduled for retry reportId=${event.reportId} event=${event.eventType}`,
      );
    }
  }

  private async buildMessage(event: Notification, webUrl: string) {
    const report = await this.prisma.report.findUniqueOrThrow({
      where: { id: event.reportId },
      select: {
        reporter: { select: { email: true } },
        receiver: { select: { email: true } },
        product: { select: { id: true, name: true } },
      },
    });
    const created = event.eventType === 'REPORT_CREATED';
    const to = created
      ? (report.receiver?.email ?? envConfig.REPORT_ADMIN_EMAIL ?? envConfig.ADMIN_EMAIL)
      : report.reporter.email;
    const path = created ? (report.receiver ? '/publisher/reports' : '/admin/reports') : '/reports';
    const link = new URL(path, webUrl);
    link.searchParams.set('reportId', event.reportId);
    const { subject, status } = eventCopy[event.eventType];
    const lines = [
      `Report ID: ${event.reportId}`,
      report.product ? `Product: ${report.product.name ?? report.product.id}` : 'System report',
      `Status: ${status}`,
    ];
    if (event.eventType === 'REPORT_EXPIRED') {
      lines.push(
        'The report was automatically rejected because the recipient did not respond within five days.',
      );
    }
    lines.push('', `Sign in to view the report: ${link.href}`);
    return messageSchema.parse({ from: envConfig.EMAIL_FROM, to, subject, text: lines.join('\n') });
  }
}
