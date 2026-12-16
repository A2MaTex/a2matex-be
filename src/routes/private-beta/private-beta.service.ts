import { Inject, Injectable, Logger } from '@nestjs/common';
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
  ProductSuspendedException,
} from '../product/product.error.ts';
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
    const product = await this.privateBetaRepo.lockProductByProject(projectId);
    if (!product || product.publisherAccountId !== publisherAccountId) {
      // A project with no Product has simply never been built; an unowned one answers the
      // same way so an OWN caller cannot probe for ids it may not see.
      if (product) throw ProjectNotFoundException;
      return { currentBeta: null, activeBuild: null, lastFailure: null };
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
      activeBuild: latest && isRunning(latest.status, latest.scanStatus)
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
    try {
      return await this.privateBetaRepo.createDraftProduct({
        projectId: project.id,
        publisherAccountId,
        name: project.name,
        createdById: userId,
      });
    } catch (error) {
      if (!this.privateBetaRepo.isUniqueViolation(error)) {
        throw error;
      }
      const winner = await this.privateBetaRepo.lockProductByProject(project.id);
      if (!winner) {
        throw error;
      }
      return winner;
    }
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

function isRunning(status: string, scanStatus: string): boolean {
  return (
    (status === 'PENDING_SCAN' || status === 'READY_FOR_REVIEW' || status === 'APPROVED') &&
    (scanStatus === 'QUEUED' || scanStatus === 'RUNNING' || scanStatus === 'PASSED')
  );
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
