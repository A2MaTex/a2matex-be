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
import { PrivateBetaBuildNotifier } from './build-notification.service.ts';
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
    @Inject(PrivateBetaBuildNotifier) private readonly notifier: PrivateBetaBuildNotifier,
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
      // A redelivery of an already-rejected build still goes through the notifier: the
      // first delivery may have died between the write and the send. The idempotency key
      // makes the second attempt a no-op at Resend rather than a second email.
      await this.notifier.notifyWorkflowInvalid(submission.id);
      return PostScanOutcome.REJECTED;
    }

    switch (submission.scanStatus) {
      case SubmissionScanStatus.PASSED:
        return this.approveAndDispatch(submission.id, submission.createdById);

      case SubmissionScanStatus.FAILED_VALIDATION:
      case SubmissionScanStatus.FAILED_COMPILATION:
        // A business result. Retrying would produce the same findings.
        await this.privateBetaRepo.rejectScannedPrivate(submission.id, submission.createdById);
        await this.notifier.notifyWorkflowInvalid(submission.id);
        return PostScanOutcome.REJECTED;

      default:
        // QUEUED, RUNNING or ERROR: no result yet, so nothing to decide.
        //
        // ERROR sends no email on purpose (FR-051), not an oversight: a mail here would mean
        // "the scan gave up", but `ConsumedMessage` carries no attempt number, so nothing can
        // tell delivery 1 from delivery 5. The state is readable through the progress route.
        return PostScanOutcome.PENDING;
    }
  }

  private async approveAndDispatch(
    submissionId: string,
    createdById: string,
  ): Promise<PostScanOutcomeType> {
    // The update is conditional on `type=PRIVATE AND deletedAt IS NULL AND scanStatus=PASSED
    // AND status IN (PENDING_SCAN, READY_FOR_REVIEW)`. Zero rows has two very different
    // meanings, so the row is re-read instead of assuming the harmless one.
    const applied = await this.privateBetaRepo.approveScannedPrivate(submissionId, createdById);
    if (!applied) {
      const current = await this.privateBetaRepo.findForPostScan(submissionId);
      // Already APPROVED means a previous delivery got this far but may have died before
      // publishing. Publishing again is safe: the build is keyed by submission id.
      if (current?.status !== SubmissionStatus.APPROVED) {
        // Soft-deleted or superseded between the scan committing and this redelivery.
        // Dispatching anyway would build a release for a submission that no longer exists.
        this.logger.warn(
          `Private beta approval no longer applicable submissionId=${submissionId} ` +
            `status=${current?.status ?? 'missing'}`,
        );
        return PostScanOutcome.NOT_PRIVATE;
      }
    }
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
