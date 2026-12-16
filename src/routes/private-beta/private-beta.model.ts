import { z } from 'zod';
import { SubmissionScanStatus, SubmissionStatus } from '../../shared/constants/submission.constant.ts';
import { SubmissionScanFinding } from '../../entities/submission.model.ts';
import { zDate } from '../../shared/utils/zod.ts';
import {
  InvitationStatus,
  ReleaseChannel,
} from '../../shared/constants/release-channel.constant.ts';
import {
  PRIVATE_BETA_CHANGELOG_MAX_LENGTH,
  PRIVATE_BETA_DEFAULT_CHANGELOG,
  PRIVATE_BETA_REVOKE_REASON_MAX_LENGTH,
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

// The body actually sent: `projectId` comes from the path. Declared as its own schema
// rather than `Omit<CreatePrivateBuildInputDTO, 'projectId'>` on the parameter — a mapped
// type is not a class, so `emitDecoratorMetadata` writes `Object` and the validation pipe
// silently stops recognising the DTO.
export const CreatePrivateBuildBody = CreatePrivateBuildInput.omit({ projectId: true });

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
    // Separate from lastFailure: packaging can fail after a clean scan, and the two say
    // different things to the Publisher — one means "fix the workflow", the other "try again".
    buildFailure: z
      .object({ submissionId: z.uuid(), code: z.string().nullable() })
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

export const CreateInvitationInput = z
  .object({
    email: z.email().max(255),
    startsAt: z.iso.datetime({ offset: true }),
    // Absolute, chosen when the invitation is sent. Accepting late costs the receiver the
    // time already elapsed, which is the trade for the Publisher seeing the exact end date.
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .strict();

// No email in the response. The Publisher typed it, so echoing it back adds nothing and
// turns this route into a way to test whether an address exists.
export const InvitationOutput = z
  .object({
    id: z.uuid(),
    status: z.enum([InvitationStatus.PENDING, InvitationStatus.ACCEPTED, InvitationStatus.CANCELLED]),
    receiver: z.object({ username: z.string() }),
    startsAt: zDate(),
    expiresAt: zDate(),
    createdAt: zDate(),
  })
  .strict();

export const PendingInvitationListOutput = z
  .object({
    items: z.array(
      z.object({
        id: z.uuid(),
        sender: z.object({ username: z.string(), displayName: z.string() }),
        product: z.object({ id: z.uuid(), name: z.string().nullable() }),
        startsAt: zDate(),
        expiresAt: zDate(),
        createdAt: zDate(),
      }),
    ),
    totalItems: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    totalPages: z.number().int().nonnegative(),
  })
  .strict();

export const AcceptInvitationOutput = z
  .object({
    entitlementId: z.uuid(),
    productId: z.uuid(),
    channel: z.literal(ReleaseChannel.PRIVATE),
    startsAt: zDate(),
    expiresAt: zDate(),
  })
  .strict();

export const RevokePrivateEntitlementInput = z
  .object({
    reason: z.string().trim().min(1).max(PRIVATE_BETA_REVOKE_REASON_MAX_LENGTH),
  })
  .strict();

// No email, same as the invitation response: the Publisher invited by address and does not
// need it echoed back from a listing.
export const PrivateEntitlementListOutput = z
  .object({
    items: z.array(
      z.object({
        entitlementId: z.uuid(),
        customer: z.object({ username: z.string() }),
        status: z.enum(['ACTIVE', 'REVOKED']),
        startsAt: zDate(),
        expiresAt: zDate().nullable(),
      }),
    ),
    totalItems: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    totalPages: z.number().int().nonnegative(),
  })
  .strict();

// Same shape as the public package download so a client can share one handler.
export const BetaPackageDownloadOutput = z
  .object({
    package: z
      .object({
        productId: z.uuid(),
        releaseId: z.uuid(),
        version: z.string(),
        packageHash: z.string(),
      })
      .strict(),
    fileName: z.string(),
    packageSizeBytes: z.string(),
    downloadUrl: z.url(),
    expiresAt: zDate(),
  })
  .strict();

export type BetaPackageDownloadOutputType = z.infer<typeof BetaPackageDownloadOutput>;

export type RevokePrivateEntitlementInputType = z.infer<typeof RevokePrivateEntitlementInput>;
export type PrivateEntitlementListOutputType = z.infer<typeof PrivateEntitlementListOutput>;

export type CreateInvitationInputType = z.infer<typeof CreateInvitationInput>;
export type InvitationOutputType = z.infer<typeof InvitationOutput>;
export type PendingInvitationListOutputType = z.infer<typeof PendingInvitationListOutput>;
export type AcceptInvitationOutputType = z.infer<typeof AcceptInvitationOutput>;

export type CreatePrivateBuildBodyType = z.infer<typeof CreatePrivateBuildBody>;
export type CreatePrivateBuildInputType = z.infer<typeof CreatePrivateBuildInput>;
export type CreatePrivateBuildOutputType = z.infer<typeof CreatePrivateBuildOutput>;
export type PrivateBetaStateOutputType = z.infer<typeof PrivateBetaStateOutput>;
