import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.ts';
import { RoleName } from '../../shared/constants/role.constant.ts';
import { PrismaService } from '../../shared/services/prisma.service.ts';
import type { AnswerReportInput, CreateReportInput, ReportListQuery } from './report.dto.ts';

const reportSummary = { id: true, status: true, createdAt: true, expiresAt: true } as const;
const reportTimezone = 'Asia/Ho_Chi_Minh';
const participant = { id: true, username: true } as const;
const listFields = {
  ...reportSummary,
  resolvedAt: true,
  content: true,
  reporter: { select: participant },
  receiver: { select: participant },
  product: { select: { id: true, name: true } },
} satisfies Prisma.ReportSelect;
const detailFields = {
  ...listFields,
  imageIds: true,
  answer: true,
  answerImageIds: true,
  cancelledAt: true,
  respondedAt: true,
  responseBy: { select: participant },
} satisfies Prisma.ReportSelect;

@Injectable()
export class ReportRepo {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  async useUtcTimestamps() {
    // Prisma's PostgreSQL adapter expects DateTime parameters and results in UTC.
    await this.prisma.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
  }

  async lockReporter(reporterId: string) {
    // Serialize quota checks and inserts across API instances for this reporter.
    await this.prisma.$queryRaw`
      SELECT pg_advisory_xact_lock(hashtextextended('report:' || ${reporterId}::uuid::text, 0))::text
    `;
  }

  async getDailyWindow() {
    const [window] = await this.prisma.$queryRaw<{ now: Date; start: Date; reset: Date }[]>`
      WITH instant AS (SELECT clock_timestamp() AS "now")
      SELECT "now",
        day AT TIME ZONE ${reportTimezone} AS start,
        (day + interval '1 day') AT TIME ZONE ${reportTimezone} AS reset
      FROM instant, LATERAL (SELECT date_trunc('day', "now" AT TIME ZONE ${reportTimezone}) AS day) AS local_day
    `;
    return window!;
  }

  async getNow() {
    const [result] = await this.prisma.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS "now"`;
    return result!.now;
  }

  async activeRoles(userId: string) {
    const rows = await this.prisma.userRole.findMany({
      where: {
        userId,
        deletedAt: null,
        user: { status: 'ACTIVE', deletedAt: null },
        role: { status: 'ACTIVE', deletedAt: null },
      },
      select: { role: { select: { name: true } } },
    });
    return new Set(rows.map(({ role }) => role.name));
  }

  list(where: Prisma.ReportWhereInput, { page, limit }: ReportListQuery) {
    return this.prisma.report.findMany({
      where,
      select: listFields,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    });
  }

  count(where: Prisma.ReportWhereInput) {
    return this.prisma.report.count({ where });
  }

  detail(where: Prisma.ReportWhereInput) {
    return this.prisma.report.findFirst({ where, select: detailFields });
  }

  state(where: Prisma.ReportWhereInput) {
    return this.prisma.report.findFirst({
      where,
      select: { id: true, status: true, expiresAt: true, cancelledAt: true, resolvedAt: true },
    });
  }

  async lockReport(id: string) {
    await this.prisma.$queryRaw`SELECT id FROM reports WHERE id = ${id}::uuid FOR UPDATE`;
  }

  async cancel(where: Prisma.ReportWhereInput, now: Date) {
    const { count } = await this.prisma.report.updateMany({
      where: { AND: [where, { status: 'PENDING', expiresAt: { gt: now } }] },
      data: { status: 'CANCELLED', cancelledAt: now, resolvedAt: now },
    });
    return count === 1;
  }

  async answer(
    where: Prisma.ReportWhereInput,
    userId: string,
    input: AnswerReportInput,
    now: Date,
  ) {
    const [answered] = await this.prisma.report.updateManyAndReturn({
      where: { AND: [where, { status: 'PENDING', expiresAt: { gt: now } }] },
      data: {
        status: 'ANSWERED',
        answer: input.content,
        answerImageIds: input.imageIds,
        responseById: userId,
        respondedAt: now,
        resolvedAt: now,
      },
      select: { id: true },
    });
    if (answered) {
      await this.prisma.reportNotification.create({
        data: {
          reportId: answered.id,
          eventType: 'REPORT_ANSWERED',
        },
      });
    }
    return answered !== undefined;
  }

  async overdueBatch(now: Date, limit: number) {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM reports
      WHERE status = 'PENDING' AND "expiresAt" <= ${now}::timestamptz
      ORDER BY "expiresAt", id
      LIMIT ${limit} FOR UPDATE SKIP LOCKED
    `;
    return rows.map(({ id }) => id);
  }

  findReplay(reporterId: string, idempotencyKey: string) {
    return this.prisma.report.findUnique({
      where: { reporterId_idempotencyKey: { reporterId, idempotencyKey } },
      select: { ...reportSummary, requestHash: true },
    });
  }

  findProduct(productId: string) {
    return this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: {
        PublisherAccount: {
          select: {
            userId: true,
            status: true,
            deletedAt: true,
            user: {
              select: {
                status: true,
                deletedAt: true,
                userRoles: {
                  where: {
                    deletedAt: null,
                    role: { name: RoleName.Publisher, status: 'ACTIVE', deletedAt: null },
                  },
                  take: 1,
                  select: { id: true },
                },
              },
            },
          },
        },
      },
    });
  }

  async hasPaidOrder(customerId: string, productId: string) {
    return (
      (await this.prisma.order.findFirst({
        where: { customerId, productId, status: 'PAID' },
        select: { id: true },
      })) !== null
    );
  }

  countReports(reporterId: string, start: Date, reset: Date) {
    return this.prisma.report.count({
      where: { reporterId, createdAt: { gte: start, lt: reset } },
    });
  }

  findPendingProductReport(reporterId: string, productId: string, now: Date) {
    return this.prisma.report.findFirst({
      where: { reporterId, productId, status: 'PENDING', expiresAt: { gt: now } },
      select: { id: true },
    });
  }

  async expirePendingReports(scope: Prisma.ReportWhereInput, now: Date) {
    // The caller's transaction commits both the conditional transition and its notification.
    const expired = await this.prisma.report.updateManyAndReturn({
      where: { AND: [scope, { status: 'PENDING', expiresAt: { lte: now } }] },
      data: { status: 'REJECTED', resolvedAt: now },
      select: { id: true },
    });
    if (expired.length > 0) {
      await this.prisma.reportNotification.createMany({
        data: expired.map(({ id }) => ({ reportId: id, eventType: 'REPORT_EXPIRED' })),
      });
    }
    return expired.length;
  }

  create(
    input: Omit<CreateReportInput, 'receiverType'> & {
      receiverId: string | null;
      reporterId: string;
      idempotencyKey: string;
      requestHash: string;
      createdAt: Date;
      expiresAt: Date;
    },
  ) {
    return this.prisma.report.create({
      data: { ...input, notifications: { create: { eventType: 'REPORT_CREATED' } } },
      select: reportSummary,
    });
  }
}
