import { z } from 'zod';
import { SubmissionScanStatus, SubmissionStatus } from '../../shared/constants/submission.constant.ts';
import { SubmissionScanFinding } from '../../entities/submission.model.ts';
import { zDate } from '../../shared/utils/zod.ts';
import {
  PRIVATE_BETA_CHANGELOG_MAX_LENGTH,
  PRIVATE_BETA_DEFAULT_CHANGELOG,
} from './private-beta.constant.ts';

// Everything else the public submission demands — version, both minimum versions, the
// review block — is filled by the server. Sending one is an error rather than a silent
// drop, because a field quietly ignored is a field the Publisher thinks they set.
export const CreatePrivateBuildInput = z
  .object({
    projectId: z.uuid(),
    sourceDraftVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    changelog: z
      .string()
      .trim()
      .min(1)
      .max(PRIVATE_BETA_CHANGELOG_MAX_LENGTH)
      .default(PRIVATE_BETA_DEFAULT_CHANGELOG),
  })
  .strict();

export const CreatePrivateBuildOutput = z.object({ id: z.uuid() }).strict();

export const PrivateBetaStateOutput = z
  .object({
    currentBeta: z
      .object({
        releaseId: z.uuid(),
        version: z.string(),
        packageHash: z.string().nullable(),
        publishedAt: zDate().nullable(),
      })
      .nullable(),
    activeBuild: z
      .object({
        submissionId: z.uuid(),
        status: z.enum([
          SubmissionStatus.PENDING_SCAN,
          SubmissionStatus.READY_FOR_REVIEW,
          SubmissionStatus.APPROVED,
        ]),
        scanStatus: z.enum([
          SubmissionScanStatus.QUEUED,
          SubmissionScanStatus.RUNNING,
          SubmissionScanStatus.PASSED,
        ]),
        createdAt: zDate(),
      })
      .nullable(),
    // Findings are echoed exactly as the scanner wrote them: the Publisher matches them
    // against what Studio shows, so any rewording here would break that comparison.
    lastFailure: z
      .object({
        submissionId: z.uuid(),
        scanStatus: z.enum([
          SubmissionScanStatus.FAILED_VALIDATION,
          SubmissionScanStatus.FAILED_COMPILATION,
          SubmissionScanStatus.ERROR,
        ]),
        findings: z.array(SubmissionScanFinding),
      })
      .nullable(),
  })
  .strict();

export type CreatePrivateBuildInputType = z.infer<typeof CreatePrivateBuildInput>;
export type CreatePrivateBuildOutputType = z.infer<typeof CreatePrivateBuildOutput>;
export type PrivateBetaStateOutputType = z.infer<typeof PrivateBetaStateOutput>;
