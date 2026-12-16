import { Inject, Injectable, Logger } from '@nestjs/common';
import { StaticService } from '../../shared/services/static.service.ts';
import { EntitlementService } from '../entitlement/entitlement.service.ts';
import { SharedUserRepository } from '../../shared/repositories/shared-user.repo.ts';
import { KAFKA_TOPICS } from '../../shared/constants/kafka.constant.ts';
import { ProductStatus } from '../../shared/constants/product.constant.ts';
import { ReleaseChannel } from '../../shared/constants/release-channel.constant.ts';
import {
  SUBMISSION_CREATE_TX_MAX_WAIT_MS,
  SUBMISSION_CREATE_TX_TIMEOUT_MS,
  SUBMISSION_SCAN_MESSAGE_ID_PREFIX,
  SUBMISSION_SCAN_MESSAGE_TYPE,
} from '../../shared/constants/submission.constant.ts';
import { Transactional } from '../../shared/decorators/transactional.decorator.ts';
import {
  QUEUE_PROVIDER,
  type MessageProvider,
} from '../../shared/infrastructure/queue/queue.interface.ts';
import { RequestLogContextService } from '../../shared/infrastructure/logging/request-log-context.service.ts';
import { TransactionService } from '../../shared/services/transaction.service.ts';
import { PublisherAccessPolicy } from '../publisher/publisher-access.policy.ts';
import {
  ProductArchivedException,
  ProductNotFoundException,
  ProductSuspendedException,
} from '../product/product.error.ts';
import {
  EntitlementAuditAction,
  EntitlementStatus,
} from '../../shared/constants/entitlement.constant.ts';
import { getPagination } from '../../shared/utils/pagination.ts';
import {
  BetaPackageUnavailableException,
  PrivateBetaAccessDeniedException,
  PrivateEntitlementAlreadyRevokedException,
  PrivateEntitlementNotFoundException,
} from './private-beta.error.ts';
import type {
  BetaPackageDownloadOutputType,
  PrivateEntitlementListOutputType,
} from './private-beta.model.ts';
import { ProjectNotFoundException } from '../project/project.error.ts';
import { WorkflowRevisionService } from '../workflow-revision/workflow-revision.service.ts';
import { SubmissionRepo } from '../submission/submission.repo.ts';
import {
  PrivateBuildAlreadyRunningException,
  SubmissionScanPublishFailedException,
} from '../submission/submission.error.ts';
import {
  buildPrivateProductSnapshot,
  buildPrivateReleaseRequestSnapshot,
  buildReviewContextSnapshot,
} from '../submission/submission.util.ts';
import {
  PRIVATE_BETA_MIN_LAUNCHER_VERSION,
  PRIVATE_BETA_MIN_RUNTIME_VERSION,
  PRIVATE_BETA_REVIEW_CONTEXT,
  PRIVATE_BETA_VERSION_PREFIX,
} from './private-beta.constant.ts';
import type {
  CreatePrivateBuildInputType,
  CreatePrivateBuildOutputType,
  PrivateBetaStateOutputType,
} from './private-beta.model.ts';
import { PrivateBetaRepo } from './private-beta.repo.ts';

@Injectable()
export class PrivateBetaService {
  private readonly logger = new Logger(PrivateBetaService.name);

  constructor(
    @Inject(PrivateBetaRepo) private readonly privateBetaRepo: PrivateBetaRepo,
    @Inject(SubmissionRepo) private readonly submissionRepo: SubmissionRepo,
    @Inject(PublisherAccessPolicy) private readonly publisherAccessPolicy: PublisherAccessPolicy,
    @Inject(WorkflowRevisionService)
    private readonly workflowRevisionService: WorkflowRevisionService,
    @Inject(QUEUE_PROVIDER) private readonly queue: MessageProvider,
    @Inject(RequestLogContextService) private readonly requestLogContext: RequestLogContextService,
    // Not `private`: the @Transactional decorator reads it off the instance, and a missing
    // injection here fails at runtime with a green build.
    @Inject(StaticService) private readonly staticService: StaticService,
    @Inject(EntitlementService) private readonly entitlementService: EntitlementService,
    @Inject(SharedUserRepository) private readonly sharedUserRepo: SharedUserRepository,
    @Inject(TransactionService) readonly transactionService: TransactionService,
  ) {}

  async createBuild({
    data,
    userId,
  }: {
    data: CreatePrivateBuildInputType;
    userId: string;
  }): Promise<CreatePrivateBuildOutputType> {
    const { publisherAccountId } = await this.publisherAccessPolicy.assertActivePublisher(userId);
    return this.commitBuild({ data, publisherAccountId, userId });
  }

  async getState({
    projectId,
    userId,
  }: {
    projectId: string;
    userId: string;
  }): Promise<PrivateBetaStateOutputType> {
    const { publisherAccountId } = await this.publisherAccessPolicy.assertActivePublisher(userId);
    // Unlocked: a polling GET must not hold FOR UPDATE on a Product that a build or a
    // publication is trying to write.
    const product = await this.privateBetaRepo.findProductByProject(projectId);
    if (!product || product.publisherAccountId !== publisherAccountId) {
      // Absent and "not yours" answer identically. Returning empty state for one and 404
      // for the other turns this route into an ownership oracle: walk project ids, and a
      // 404 means "a Product exists here that is not yours".
      throw ProjectNotFoundException;
    }

    const [state, latest] = await Promise.all([
      this.privateBetaRepo.getState(product.id),
      this.privateBetaRepo.findLatestPrivateSubmission(product.id),
    ]);

    return {
      currentBeta:
        state?.betaReleaseId && state.betaVersion
          ? {
              releaseId: state.betaReleaseId,
              version: state.betaVersion,
              packageHash: state.betaPackageHash,
              publishedAt: state.betaPublishedAt,
            }
          : null,
      activeBuild: latest && isRunning(latest.status, latest.scanStatus, latest.productRelease)
        ? {
            submissionId: latest.id,
            status: latest.status as PrivateBetaStateOutputType['activeBuild'] extends null
              ? never
              : NonNullable<PrivateBetaStateOutputType['activeBuild']>['status'],
            scanStatus: latest.scanStatus as NonNullable<
              PrivateBetaStateOutputType['activeBuild']
            >['scanStatus'],
            createdAt: latest.createdAt,
          }
        : null,
      // Packaging failure is a different kind from a scan failure and never touches
      // scanStatus, so it gets its own field rather than being squeezed into the scan enum.
      buildFailure:
        latest?.productRelease &&
        (latest.productRelease.status === 'BUILD_FAILED' || latest.productRelease.buildFailureCode)
          ? { submissionId: latest.id, code: latest.productRelease.buildFailureCode }
          : null,
      lastFailure:
        latest && isFailure(latest.scanStatus)
          ? {
              submissionId: latest.id,
              scanStatus: latest.scanStatus as NonNullable<
                PrivateBetaStateOutputType['lastFailure']
              >['scanStatus'],
              findings: readFindings(latest.scanResult),
            }
          : null,
    };
  }

  async listPrivateEntitlements({
    productId,
    userId,
    query,
  }: {
    productId: string;
    userId: string;
    query: { page?: number; limit?: number; pageSize?: number };
  }): Promise<PrivateEntitlementListOutputType> {
    const { publisherAccountId } = await this.publisherAccessPolicy.assertActivePublisher(userId);
    const product = await this.privateBetaRepo.findProductOwner(productId);
    if (!product || product.publisherAccountId !== publisherAccountId) {
      throw ProductNotFoundException;
    }

    const { page, limit, skip } = getPagination(query);
    const { rows, totalItems } = await this.privateBetaRepo.listPrivateEntitlements(
      productId,
      skip,
      limit,
    );
    return {
      items: rows.map((row) => ({
        entitlementId: row.entitlementId,
        customer: { username: row.username },
        status: row.status as 'ACTIVE' | 'REVOKED',
        startsAt: row.startsAt,
        expiresAt: row.expiresAt,
      })),
      totalItems,
      page,
      limit,
      totalPages: Math.ceil(totalItems / limit),
    };
  }

  /**
   * The Launcher's download path for a private beta.
   *
   * Its own route rather than a branch inside the public package download: that one is the
   * marketplace purchase path, and widening it to a second channel would put the private
   * rules inside the statement every paid download runs through.
   *
   * No `releaseId` parameter. The current beta is the only one a tester may have, and taking
   * an id from the caller would mean re-deriving the FR-022 pointer check here.
   */
  async getBetaPackageDownload({
    productId,
    userId,
  }: {
    productId: string;
    userId: string;
  }): Promise<BetaPackageDownloadOutputType> {
    const target = await this.privateBetaRepo.findBetaDownloadTarget(productId);
    if (!target) {
      throw BetaPackageUnavailableException;
    }

    // Ownership reaches the beta without any grant (FR-049b); everyone else needs a live
    // PRIVATE entitlement. A banned or deleted account is refused on both paths.
    if (!(await this.sharedUserRepo.isActiveUser(userId))) {
      throw PrivateBetaAccessDeniedException;
    }
    if (target.ownerUserId !== userId) {
      const usage = await this.entitlementService.checkUsage({
        customerId: userId,
        productId,
        channel: ReleaseChannel.PRIVATE,
      });
      if (!usage.usable) {
        throw PrivateBetaAccessDeniedException;
      }
    }

    const signed = await this.staticService.getDownloadUrl(target.staticId);
    return {
      package: {
        productId,
        releaseId: target.releaseId,
        version: target.version,
        packageHash: target.packageHash as string,
      },
      fileName: signed.fileName,
      packageSizeBytes: target.size.toString(),
      downloadUrl: signed.downloadUrl,
      expiresAt: new Date(Date.now() + signed.expiresIn * 1000),
    };
  }

  revokePrivateEntitlement(input: {
    productId: string;
    entitlementId: string;
    userId: string;
    reason: string;
  }): Promise<void> {
    return this.commitRevoke(input);
  }

  @Transactional()
  private async commitRevoke({
    productId,
    entitlementId,
    userId,
    reason,
  }: {
    productId: string;
    entitlementId: string;
    userId: string;
    reason: string;
  }): Promise<void> {
    const { publisherAccountId } = await this.publisherAccessPolicy.assertActivePublisher(userId);
    const product = await this.privateBetaRepo.lockProductById(productId);
    if (!product || product.publisherAccountId !== publisherAccountId) {
      throw PrivateEntitlementNotFoundException;
    }

    // The repo query carries the channel and grant-source conditions. They are not repeated
    // here on purpose: one place to get right, and it is the place holding the row lock.
    const grant = await this.privateBetaRepo.lockPrivateEntitlementForRevoke({
      entitlementId,
      productId,
    });
    if (!grant) {
      throw PrivateEntitlementNotFoundException;
    }
    if (grant.status === EntitlementStatus.REVOKED || grant.revokedAt !== null) {
      throw PrivateEntitlementAlreadyRevokedException;
    }

    const revokedAt = new Date();
    const updated = await this.privateBetaRepo.revokePrivateEntitlement({
      entitlementId,
      revokedAt,
      revokedById: userId,
      reason,
      auditEntry: {
        action: EntitlementAuditAction.REVOKE,
        reason,
        actedAt: revokedAt.toISOString(),
        actedById: userId,
        before: { status: grant.status, revokedAt: null },
        after: { status: EntitlementStatus.REVOKED, revokedAt: revokedAt.toISOString() },
      },
    });
    if (updated !== 1) {
      // The row lock should make this impossible. Failing loudly beats reporting a revoke
      // that did not happen.
      throw PrivateEntitlementAlreadyRevokedException;
    }
  }

  @Transactional({
    timeout: SUBMISSION_CREATE_TX_TIMEOUT_MS,
    maxWait: SUBMISSION_CREATE_TX_MAX_WAIT_MS,
  })
  private async commitBuild({
    data,
    publisherAccountId,
    userId,
  }: {
    data: CreatePrivateBuildInputType;
    publisherAccountId: string;
    userId: string;
  }): Promise<CreatePrivateBuildOutputType> {
    const project = await this.privateBetaRepo.lockOwnedProject({
      projectId: data.projectId,
      publisherAccountId,
    });
    if (!project) {
      throw ProjectNotFoundException;
    }

    const product = await this.resolveProduct({ project, publisherAccountId, userId });
    if (product.status === ProductStatus.SUSPENDED) {
      throw ProductSuspendedException;
    }
    if (product.status === ProductStatus.ARCHIVED) {
      throw ProductArchivedException;
    }

    if (await this.submissionRepo.findOpenSubmission(product.id, ReleaseChannel.PRIVATE)) {
      throw PrivateBuildAlreadyRunningException;
    }

    const media = await this.submissionRepo.getProductMedia(product.id);
    const productSnapshot = buildPrivateProductSnapshot({
      product,
      media,
      projectName: project.name,
    });

    const revision = await this.workflowRevisionService.createFromDraft({
      projectId: project.id,
      sourceDraftVersion: data.sourceDraftVersion,
      createdById: userId,
      access: { unrestricted: false, publisherAccountId },
      channel: ReleaseChannel.PRIVATE,
    });

    // Allocated inside this transaction under the Product lock, so two concurrent builds
    // cannot derive the same version. Counting releases instead would race: releases are
    // created later, in the consumer, outside any lock.
    const number = await this.submissionRepo.getNextSubmissionNumber(product.id);

    const created = await this.submissionRepo.create({
      productId: product.id,
      workflowRevisionId: revision.id,
      number,
      type: ReleaseChannel.PRIVATE,
      productSnapshot,
      releaseRequest: buildPrivateReleaseRequestSnapshot({
        version: `${PRIVATE_BETA_VERSION_PREFIX}${number}`,
        changelog: data.changelog,
        minimumLauncherVersion: PRIVATE_BETA_MIN_LAUNCHER_VERSION,
        minimumRuntimeVersion: PRIVATE_BETA_MIN_RUNTIME_VERSION,
      }),
      reviewContext: buildReviewContextSnapshot(PRIVATE_BETA_REVIEW_CONTEXT),
      // Private builds are deliberate clicks, not retried API calls: the per-build key is
      // the submission itself. A reused value here would collide across projects.
      idempotencyKey: `private-build:${revision.id}`,
      requestHash: revision.sourceDraftContentHash,
      createdById: userId,
    });

    await this.transactionService.afterCommit(() =>
      this.publishScanRequest({ submissionId: created.id, scanAttempt: created.scanAttempt, occurredAt: created.createdAt }),
    );

    return { id: created.id };
  }

  // One Product per Project is a database rule, so a concurrent first build loses the
  // insert rather than creating a second one. The loser re-reads the winner.
  private async resolveProduct({
    project,
    publisherAccountId,
    userId,
  }: {
    project: { id: string; name: string };
    publisherAccountId: string;
    userId: string;
  }) {
    const existing = await this.privateBetaRepo.lockProductByProject(project.id);
    if (existing) {
      return existing;
    }
    // No catch-and-reload: that reload would run inside an aborted transaction. The upsert
    // returns the winner without ever raising.
    return this.privateBetaRepo.createDraftProduct({
      projectId: project.id,
      publisherAccountId,
      name: project.name,
      createdById: userId,
    });
  }

  private async publishScanRequest({
    submissionId,
    scanAttempt,
    occurredAt,
  }: {
    submissionId: string;
    scanAttempt: number;
    occurredAt: Date;
  }): Promise<void> {
    const traceId = this.requestLogContext.current?.traceId;
    try {
      await this.queue.publish({
        topic: KAFKA_TOPICS.SUBMISSION_SCAN_REQUESTED,
        key: submissionId,
        message: {
          id: `${SUBMISSION_SCAN_MESSAGE_ID_PREFIX}:${submissionId}:${scanAttempt}`,
          type: SUBMISSION_SCAN_MESSAGE_TYPE,
          occurredAt: occurredAt.toISOString(),
          ...(traceId ? { traceId } : {}),
          payload: { submissionId, scanAttempt },
        },
      });
    } catch (error) {
      this.logger.error(
        `Private beta scan publication failed submissionId=${submissionId}`,
        error,
      );
      throw SubmissionScanPublishFailedException;
    }
  }
}

// APPROVED and PASSED are both terminal for their own column, so the pair alone cannot say
// whether packaging is still running — left at that, every product that ever built a beta
// reports a build in progress forever. The release is what moves afterwards.
function isRunning(
  status: string,
  scanStatus: string,
  release: { status: string; buildFailureCode: string | null } | null,
): boolean {
  const inPipeline =
    (status === 'PENDING_SCAN' || status === 'READY_FOR_REVIEW' || status === 'APPROVED') &&
    (scanStatus === 'QUEUED' || scanStatus === 'RUNNING' || scanStatus === 'PASSED');
  if (!inPipeline) {
    return false;
  }
  // No release row yet: the build message is still in flight. BUILDING: packaging. Anything
  // else — PUBLISHED, BUILD_FAILED, DISABLED — is a result, not a build in progress.
  return !release || release.status === 'BUILDING';
}

function isFailure(scanStatus: string): boolean {
  return (
    scanStatus === 'FAILED_VALIDATION' ||
    scanStatus === 'FAILED_COMPILATION' ||
    scanStatus === 'ERROR'
  );
}

function readFindings(scanResult: unknown): NonNullable<
  PrivateBetaStateOutputType['lastFailure']
>['findings'] {
  if (!scanResult || typeof scanResult !== 'object') return [];
  const findings = (scanResult as { findings?: unknown }).findings;
  return Array.isArray(findings)
    ? (findings as NonNullable<PrivateBetaStateOutputType['lastFailure']>['findings'])
    : [];
}
