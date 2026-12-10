import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.ts';
import { RoleName } from '../../shared/constants/role.constant.ts';
import { TransactionService } from '../../shared/services/transaction.service.ts';
import { ReportAttachmentService } from './report-attachment.service.ts';
import { reportPreview, sanitizeReportContent } from './report-content.ts';
import type { AnswerReportInput, ReportInbox, ReportListQuery } from './report.dto.ts';
import { reportError } from './report.error.ts';
import { ReportRepo } from './report.repo.ts';

type Scope = Prisma.ReportWhereInput;

function recipientScopes(userId: string, roles: Set<string>) {
  const admin: Scope | null = roles.has(RoleName.Admin) ? { receiverId: null } : null;
  const publisher: Scope | null = roles.has(RoleName.Publisher)
    ? {
        receiverId: userId,
        product: { PublisherAccount: { userId, status: 'ACTIVE', deletedAt: null } },
      }
    : null;
  return { admin, publisher, receivers: [admin, publisher].filter((scope) => scope !== null) };
}

function receiver(receiver: { id: string; username: string } | null) {
  return receiver
    ? { type: 'PUBLISHER' as const, ...receiver }
    : { type: 'ADMIN' as const, id: null, username: null };
}

@Injectable()
export class ReportLifecycleService {
  constructor(
    @Inject(ReportRepo) private readonly reports: ReportRepo,
    @Inject(TransactionService) private readonly transactions: TransactionService,
    @Inject(ReportAttachmentService) private readonly attachments: ReportAttachmentService,
  ) {}

  list(userId: string, inbox: ReportInbox, query: ReportListQuery) {
    return this.inTransaction(async () => {
      const scopes =
        inbox === 'customer'
          ? null
          : recipientScopes(userId, await this.reports.activeRoles(userId));
      const access = inbox === 'customer' ? { reporterId: userId } : scopes?.[inbox];
      if (!access) throw reportError('FORBIDDEN');
      const filters: Scope[] = [access];
      if (query.productId) filters.push({ productId: query.productId });
      if (query.scope === 'SYSTEM') filters.push({ productId: null });
      if (query.scope === 'PRODUCT') filters.push({ productId: { not: null } });
      if (query.receiverType === 'ADMIN') filters.push({ receiverId: null });
      if (query.receiverType === 'PUBLISHER') filters.push({ receiverId: { not: null } });
      await this.reports.expirePendingReports({ AND: filters }, await this.reports.getNow());
      if (query.status) filters.push({ status: query.status });
      const where = { AND: filters };
      const totalItems = await this.reports.count(where);
      const rows = await this.reports.list(where, query);
      return {
        items: rows.map(({ content, receiver: recipient, ...row }) => ({
          ...row,
          receiver: receiver(recipient),
          contentPreview: reportPreview(content),
        })),
        pagination: {
          page: query.page,
          limit: query.limit,
          totalItems,
          totalPages: Math.ceil(totalItems / query.limit),
        },
      };
    });
  }

  async detail(userId: string, id: string) {
    const result = await this.inTransaction(async () => {
      const { receivers } = recipientScopes(userId, await this.reports.activeRoles(userId));
      const where: Scope = { id, OR: [{ reporterId: userId }, ...receivers] };
      const now = await this.reports.getNow();
      await this.reports.expirePendingReports(where, now);
      const detail = await this.reports.detail(where);
      if (!detail) throw reportError('REPORT_NOT_FOUND');
      const actionable = detail.status === 'PENDING' && detail.expiresAt > now;
      const own = detail.reporter.id === userId;
      return {
        detail,
        permissions: { canCancel: actionable && own, canAnswer: actionable && !own },
      };
    });
    const {
      receiver: recipient,
      imageIds,
      answer,
      answerImageIds,
      responseBy,
      respondedAt,
      ...report
    } = result.detail;
    const [images, responseImages] = await Promise.all([
      this.attachments.signImages(report.reporter.id, imageIds),
      responseBy ? this.attachments.signImages(responseBy.id, answerImageIds) : [],
    ]);
    return {
      ...report,
      receiver: receiver(recipient),
      images,
      permissions: result.permissions,
      response:
        answer !== null && responseBy && respondedAt
          ? { content: answer, images: responseImages, respondedBy: responseBy, respondedAt }
          : null,
    };
  }

  cancel(userId: string, id: string) {
    return this.inTransaction(async () => {
      const where = { id, reporterId: userId };
      const { state, now } = await this.lockForAction(where);
      if (state.status === 'CANCELLED') {
        return {
          id,
          status: 'CANCELLED' as const,
          cancelledAt: state.cancelledAt!,
          resolvedAt: state.resolvedAt!,
        };
      }
      this.assertPending(state, now);
      if (!(await this.reports.cancel(where, now))) throw reportError('REPORT_ALREADY_RESOLVED');
      return { id, status: 'CANCELLED' as const, cancelledAt: now, resolvedAt: now };
    });
  }

  answer(userId: string, id: string, input: AnswerReportInput) {
    return this.inTransaction(async () => {
      const { receivers } = recipientScopes(userId, await this.reports.activeRoles(userId));
      const where = { id, reporterId: { not: userId }, OR: receivers };
      const { state, now } = await this.lockForAction(where);
      this.assertPending(state, now);
      const content = sanitizeReportContent(input.content);
      await this.attachments.assertOwnedImages(userId, input.imageIds);
      // Validation can take time. Recheck the deadline while still holding the row lock.
      const respondedAt = await this.reports.getNow();
      this.assertPending(state, respondedAt);
      if (!(await this.reports.answer(where, userId, { ...input, content }, respondedAt))) {
        throw reportError('REPORT_NOT_FOUND');
      }
      return { id, status: 'ANSWERED' as const, respondedAt, resolvedAt: respondedAt };
    });
  }

  async expireBatch() {
    return this.inTransaction(async () => {
      const now = await this.reports.getNow();
      const ids = await this.reports.overdueBatch(now, 100);
      if (ids.length > 0) {
        await this.reports.expirePendingReports({ id: { in: ids } }, await this.reports.getNow());
      }
    });
  }

  private async lockForAction(where: Scope & { id: string }) {
    if (!(await this.reports.state(where))) throw reportError('REPORT_NOT_FOUND');
    await this.reports.lockReport(where.id);
    const state = await this.reports.state(where);
    if (!state) throw reportError('REPORT_NOT_FOUND');
    return { state, now: await this.reports.getNow() };
  }

  private assertPending(state: NonNullable<Awaited<ReturnType<ReportRepo['state']>>>, now: Date) {
    if (state.status === 'REJECTED' || (state.status === 'PENDING' && state.expiresAt <= now)) {
      throw reportError('REPORT_EXPIRED');
    }
    if (state.status !== 'PENDING') throw reportError('REPORT_ALREADY_RESOLVED');
  }

  private inTransaction<T>(run: () => Promise<T>) {
    return this.transactions.runInTransaction(
      async () => {
        await this.reports.useUtcTimestamps();
        return run();
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
