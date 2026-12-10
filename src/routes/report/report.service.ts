import { Inject, Injectable } from '@nestjs/common';
import canonicalize from 'canonicalize';
import { createHash } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.ts';
import { TransactionService } from '../../shared/services/transaction.service.ts';
import { ReportAttachmentService } from './report-attachment.service.ts';
import { sanitizeReportContent } from './report-content.ts';
import type { CreateReportInput } from './report.dto.ts';
import { reportError, type ReportErrorCode } from './report.error.ts';
import { ReportRepo } from './report.repo.ts';

const DAILY_LIMIT = 5;
const REPORT_LIFETIME_MS = 120 * 60 * 60 * 1000;
const decision = (reason: ReportErrorCode | null) => ({ allowed: reason === null, reason });

@Injectable()
export class ReportService {
  constructor(
    @Inject(ReportRepo) private readonly reports: ReportRepo,
    @Inject(TransactionService) private readonly transactions: TransactionService,
    @Inject(ReportAttachmentService) private readonly attachments: ReportAttachmentService,
  ) {}

  getEligibility(reporterId: string, productId: string | null) {
    return this.transactions.runInTransaction(async () => {
      await this.reports.useUtcTimestamps();
      const window = await this.reports.getDailyWindow();
      const { publisherId: _publisherId, ...eligibility } = await this.collectEligibility(
        reporterId,
        productId,
        window,
      );
      return eligibility;
    });
  }

  async create(reporterId: string, idempotencyKey: string, input: CreateReportInput) {
    const requestHash = createHash('sha256').update(canonicalize(input)!).digest('hex');

    try {
      return await this.transactions.runInTransaction(
        async () => {
          await this.reports.useUtcTimestamps();
          const replay = await this.findReplay(reporterId, idempotencyKey, requestHash);
          if (replay) return replay;
          if (input.receiverType === 'PUBLISHER' && input.productId === null) {
            throw reportError('PRODUCT_REQUIRED');
          }

          await this.reports.lockReporter(reporterId);
          const retry = await this.findReplay(reporterId, idempotencyKey, requestHash);
          if (retry) return retry;

          const window = await this.reports.getDailyWindow();
          const eligibility = await this.collectEligibility(reporterId, input.productId, window);
          const { reason } = eligibility.receivers[input.receiverType];
          if (reason) throw reportError(reason);

          const content = sanitizeReportContent(input.content);
          await this.attachments.assertOwnedImages(reporterId, input.imageIds);
          const report = await this.reports.create({
            reporterId,
            idempotencyKey,
            requestHash,
            receiverId: input.receiverType === 'PUBLISHER' ? eligibility.publisherId : null,
            productId: input.productId,
            content,
            imageIds: input.imageIds,
            createdAt: window.now,
            expiresAt: new Date(window.now.getTime() + REPORT_LIFETIME_MS),
          });
          return { report, replayed: false };
        },
        { isolationLevel: 'ReadCommitted' },
      );
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
        throw error;
      }
      return this.transactions.runInTransaction(async () => {
        await this.reports.useUtcTimestamps();
        const retry = await this.findReplay(reporterId, idempotencyKey, requestHash);
        if (retry) return retry;
        if (
          input.productId !== null &&
          (await this.reports.findPendingProductReport(
            reporterId,
            input.productId,
            (await this.reports.getDailyWindow()).now,
          ))
        ) {
          throw reportError('PENDING_PRODUCT_REPORT_EXISTS');
        }
        throw error;
      });
    }
  }

  private async findReplay(reporterId: string, key: string, hash: string) {
    const existing = await this.reports.findReplay(reporterId, key);
    if (!existing) return null;
    const { requestHash, ...report } = existing;
    if (requestHash !== hash) throw reportError('IDEMPOTENCY_KEY_CONFLICT');
    return { report, replayed: true };
  }

  private async collectEligibility(
    reporterId: string,
    productId: string | null,
    window: Awaited<ReturnType<ReportRepo['getDailyWindow']>>,
  ) {
    const product = productId === null ? null : await this.reports.findProduct(productId);
    if (productId !== null && !product) throw reportError('PRODUCT_NOT_FOUND');

    const publisher = product?.PublisherAccount;
    const isOwnProduct = publisher ? publisher.userId === reporterId : null;
    const hasEntitlement =
      productId === null ? null : await this.reports.hasPaidOrder(reporterId, productId);
    const reportsCreatedToday = await this.reports.countReports(
      reporterId,
      window.start,
      window.reset,
    );

    let pendingReportId: string | null = null;
    if (productId !== null) {
      await this.reports.expirePendingReports({ reporterId, productId }, window.now);
      pendingReportId =
        (await this.reports.findPendingProductReport(reporterId, productId, window.now))?.id ??
        null;
    }

    const adminReason: ReportErrorCode | null =
      hasEntitlement === false
        ? 'ENTITLEMENT_REQUIRED'
        : reportsCreatedToday >= DAILY_LIMIT
          ? 'REPORT_DAILY_LIMIT_REACHED'
          : pendingReportId
            ? 'PENDING_PRODUCT_REPORT_EXISTS'
            : null;
    const publisherAvailable =
      publisher?.status === 'ACTIVE' &&
      publisher.deletedAt === null &&
      publisher.user.status === 'ACTIVE' &&
      publisher.user.deletedAt === null &&
      publisher.user.userRoles.length > 0;
    const publisherReason: ReportErrorCode | null = !publisher
      ? 'PRODUCT_REQUIRED'
      : (adminReason ??
        (isOwnProduct
          ? 'CANNOT_REPORT_OWN_PRODUCT'
          : publisherAvailable
            ? null
            : 'RECEIVER_UNAVAILABLE'));

    return {
      publisherId: publisher?.userId ?? null,
      productId,
      hasEntitlement,
      isOwnProduct,
      dailyLimit: DAILY_LIMIT,
      reportsCreatedToday,
      remainingReportsToday: Math.max(0, DAILY_LIMIT - reportsCreatedToday),
      dailyLimitResetsAt: window.reset,
      pendingReportId,
      receivers: { ADMIN: decision(adminReason), PUBLISHER: decision(publisherReason) },
    };
  }
}
