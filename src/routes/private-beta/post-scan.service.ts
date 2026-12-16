import { Inject, Injectable, Logger } from '@nestjs/common';
import { KAFKA_TOPICS } from '../../shared/constants/kafka.constant.ts';
import { ReleaseChannel } from '../../shared/constants/release-channel.constant.ts';
import {
  PRODUCT_RELEASE_BUILD_MESSAGE_ID_PREFIX,
  PRODUCT_RELEASE_BUILD_MESSAGE_TYPE,
  SubmissionScanStatus,
  SubmissionStatus,
} from '../../shared/constants/submission.constant.ts';
import {
  QUEUE_PROVIDER,
  type MessageProvider,
} from '../../shared/infrastructure/queue/queue.interface.ts';
import { PrivateBetaRepo } from './private-beta.repo.ts';

// What the handler should do with the message after the private channel had its turn.
export const PostScanOutcome = {
  NOT_PRIVATE: 'NOT_PRIVATE',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  PENDING: 'PENDING',
  RETRY: 'RETRY',
} as const;

export type PostScanOutcomeType = (typeof PostScanOutcome)[keyof typeof PostScanOutcome];

@Injectable()
export class PrivateBetaPostScanService {
  private readonly logger = new Logger(PrivateBetaPostScanService.name);

  constructor(
    @Inject(PrivateBetaRepo) private readonly privateBetaRepo: PrivateBetaRepo,
    @Inject(QUEUE_PROVIDER) private readonly queue: MessageProvider,
  ) {}

  // Reads the persisted scan result rather than trusting what the scan call returned:
  // a redelivered message reports ALREADY_DONE whether the scan passed, failed, or was
  // merely claimed by someone else.
  async handle(submissionId: string): Promise<PostScanOutcomeType> {
    const submission = await this.privateBetaRepo.findForPostScan(submissionId);
    if (!submission || submission.type !== ReleaseChannel.PRIVATE) {
      return PostScanOutcome.NOT_PRIVATE;
    }

    if (submission.status === SubmissionStatus.REJECTED) {
      return PostScanOutcome.REJECTED;
    }

    switch (submission.scanStatus) {
      case SubmissionScanStatus.PASSED:
        return this.approveAndDispatch(submission.id, submission.createdById);

      case SubmissionScanStatus.FAILED_VALIDATION:
      case SubmissionScanStatus.FAILED_COMPILATION:
        // A business result. Retrying would produce the same findings.
        await this.privateBetaRepo.rejectScannedPrivate(submission.id, submission.createdById);
        return PostScanOutcome.REJECTED;

      default:
        // QUEUED, RUNNING or ERROR: no result yet, so nothing to decide.
        return PostScanOutcome.PENDING;
    }
  }

  private async approveAndDispatch(
    submissionId: string,
    createdById: string,
  ): Promise<PostScanOutcomeType> {
    // Already APPROVED means a previous delivery got this far but may have died before
    // publishing. Publishing again is safe: the build is keyed by submission id.
    await this.privateBetaRepo.approveScannedPrivate(submissionId, createdById);
    try {
      await this.queue.publish({
        topic: KAFKA_TOPICS.PRODUCT_RELEASE_BUILD_REQUESTED,
        key: submissionId,
        message: {
          id: `${PRODUCT_RELEASE_BUILD_MESSAGE_ID_PREFIX}:${submissionId}`,
          type: PRODUCT_RELEASE_BUILD_MESSAGE_TYPE,
          occurredAt: new Date().toISOString(),
          payload: { submissionId, createdById },
        },
      });
    } catch (error) {
      this.logger.error(
        `Private beta build dispatch failed submissionId=${submissionId}: ` +
          `${error instanceof Error ? error.message : 'unknown'}`,
      );
      return PostScanOutcome.RETRY;
    }
    return PostScanOutcome.APPROVED;
  }
}
