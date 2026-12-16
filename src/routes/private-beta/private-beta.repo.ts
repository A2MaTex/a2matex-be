import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.ts';
import { ProductStatus } from '../../shared/constants/product.constant.ts';
import {
  EntitlementGrantSource,
  EntitlementStatus,
} from '../../shared/constants/entitlement.constant.ts';
import {
  InvitationStatus,
  ReleaseChannel,
} from '../../shared/constants/release-channel.constant.ts';
import { ProductReleaseStatus } from '../../shared/constants/product-release.constant.ts';
import {
  SubmissionScanStatus,
  SubmissionStatus,
} from '../../shared/constants/submission.constant.ts';
import { PrismaService } from '../../shared/services/prisma.service.ts';
import type { LockedSubmissionProduct } from '../submission/submission.repo.ts';

const INVITATION_SUMMARY_SELECT = {
  id: true,
  status: true,
  senderId: true,
  receiverId: true,
  productId: true,
  startsAt: true,
  expiresAt: true,
  createdAt: true,
} as const;

export type PrivateBuildProject = {
  id: string;
  name: string;
  publisherAccountId: string;
  status: string;
};

@Injectable()
export class PrivateBetaRepo {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  // First lock of the documented order. The Project row is what a private build owns;
  // the Product may not exist yet.
  async lockOwnedProject({
    projectId,
    publisherAccountId,
  }: {
    projectId: string;
    publisherAccountId: string;
  }): Promise<PrivateBuildProject | null> {
    const rows = await this.prisma.$queryRaw<PrivateBuildProject[]>`
      SELECT id, name, "publisherAccountId", status
      FROM "Project"
      WHERE id = ${projectId}::uuid
        AND "publisherAccountId" = ${publisherAccountId}::uuid
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  // The current beta and its package, with the owner, in one read. Everything the download
  // gate needs to decide is here, so the decision is made from one consistent snapshot.
  async findBetaDownloadTarget(productId: string) {
    const rows = await this.prisma.$queryRaw<
      {
        releaseId: string;
        version: string;
        packageHash: string | null;
        staticId: string;
        objectKey: string;
        originalFileName: string;
        size: bigint;
        ownerUserId: string;
      }[]
    >`
      SELECT pr.id AS "releaseId", pr.version, pr."packageHash",
             st.id AS "staticId", st."objectKey", st."originalFileName", st.size,
             pa."userId" AS "ownerUserId"
      FROM "Product" p
      JOIN "ProductRelease" pr ON pr.id = p."betaReleaseId"
       AND pr."productId" = p.id
       AND pr.type = ${ReleaseChannel.PRIVATE}::"ReleaseChannel"
       AND pr.status = ${ProductReleaseStatus.PUBLISHED}::"ProductReleaseStatus"
       AND pr."disabledAt" IS NULL
       AND pr."packageHash" IS NOT NULL
      JOIN "Static" st ON st.id = pr."packageStaticId" AND st."deletedAt" IS NULL
      JOIN "PublisherAccount" pa ON pa.id = p."publisherAccountId"
      WHERE p.id = ${productId}::uuid AND p."deletedAt" IS NULL
    `;
    return rows[0] ?? null;
  }

  // Unlocked twin for the read-only state route; see findProductOwner.
  async findProductByProject(projectId: string) {
    const rows = await this.prisma.$queryRaw<{ id: string; publisherAccountId: string }[]>`
      SELECT id, "publisherAccountId"
      FROM "Product"
      WHERE "projectId" = ${projectId}::uuid AND "deletedAt" IS NULL
    `;
    return rows[0] ?? null;
  }

  async lockProductByProject(projectId: string): Promise<LockedSubmissionProduct | null> {
    const rows = await this.prisma.$queryRaw<LockedSubmissionProduct[]>`
      SELECT id, "publisherAccountId", "projectId", status, name, slug,
             "shortDescription", description, "usageInstructions"
      FROM "Product"
      WHERE "projectId" = ${projectId}::uuid
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  // Created DRAFT so it never reaches a marketplace listing. Upsert rather than
  // catch-and-reload: `Product.projectId` is unique, and this runs inside the build
  // transaction where a raised violation aborts every statement after it with 25P02.
  createDraftProduct(input: {
    projectId: string;
    publisherAccountId: string;
    name: string;
    createdById: string;
  }): Promise<LockedSubmissionProduct> {
    return this.prisma.product.upsert({
      where: { projectId: input.projectId },
      update: {},
      create: {
        projectId: input.projectId,
        publisherAccountId: input.publisherAccountId,
        status: ProductStatus.DRAFT,
        name: input.name,
        createdById: input.createdById,
      },
      select: {
        id: true,
        publisherAccountId: true,
        projectId: true,
        status: true,
        name: true,
        slug: true,
        shortDescription: true,
        description: true,
        usageInstructions: true,
      },
    });
  }

  // The current private release and the newest private build, in one round trip. Both may
  // be absent: a project that has never been built has neither.
  async getState(productId: string): Promise<{
    betaReleaseId: string | null;
    betaVersion: string | null;
    betaPackageHash: string | null;
    betaPublishedAt: Date | null;
  } | null> {
    const rows = await this.prisma.$queryRaw<
      {
        betaReleaseId: string | null;
        betaVersion: string | null;
        betaPackageHash: string | null;
        betaPublishedAt: Date | null;
      }[]
    >`
      SELECT p."betaReleaseId",
             pr.version        AS "betaVersion",
             pr."packageHash"  AS "betaPackageHash",
             pr."publishedAt"  AS "betaPublishedAt"
      FROM "Product" p
      LEFT JOIN "ProductRelease" pr
        ON pr.id = p."betaReleaseId"
       AND pr.type = ${ReleaseChannel.PRIVATE}::"ReleaseChannel"
       AND pr.status = ${ProductReleaseStatus.PUBLISHED}::"ProductReleaseStatus"
      WHERE p.id = ${productId}::uuid
        AND p."deletedAt" IS NULL
    `;
    return rows[0] ?? null;
  }

  findLatestPrivateSubmission(productId: string) {
    return this.prisma.submission.findFirst({
      where: { productId, type: ReleaseChannel.PRIVATE, deletedAt: null },
      orderBy: { number: 'desc' },
      select: {
        id: true,
        status: true,
        scanStatus: true,
        scanResult: true,
        createdAt: true,
        // Without this, APPROVED + PASSED is indistinguishable from "still packaging":
        // both are terminal for the Submission, and only the release says what happened
        // next.
        productRelease: { select: { status: true, buildFailureCode: true } },
      },
    });
  }

  // Conditional on the row still being the private PENDING_SCAN it was: an Admin cannot
  // reach a private row, but a superseding build or a soft delete can.
  async approveScannedPrivate(submissionId: string, userId: string): Promise<boolean> {
    const { count } = await this.prisma.submission.updateMany({
      where: {
        id: submissionId,
        type: ReleaseChannel.PRIVATE,
        deletedAt: null,
        scanStatus: SubmissionScanStatus.PASSED,
        status: { in: [SubmissionStatus.PENDING_SCAN, SubmissionStatus.READY_FOR_REVIEW] },
      },
      data: {
        status: SubmissionStatus.APPROVED,
        reviewedAt: new Date(),
        updatedAt: new Date(),
        updatedById: userId,
      },
    });
    return count > 0;
  }

  async rejectScannedPrivate(submissionId: string, userId: string): Promise<boolean> {
    const { count } = await this.prisma.submission.updateMany({
      where: {
        id: submissionId,
        type: ReleaseChannel.PRIVATE,
        deletedAt: null,
        status: { in: [SubmissionStatus.PENDING_SCAN, SubmissionStatus.READY_FOR_REVIEW] },
      },
      data: {
        status: SubmissionStatus.REJECTED,
        reviewedAt: new Date(),
        updatedAt: new Date(),
        updatedById: userId,
      },
    });
    return count > 0;
  }

  findForPostScan(submissionId: string) {
    return this.prisma.submission.findFirst({
      where: { id: submissionId, deletedAt: null },
      select: {
        id: true,
        type: true,
        status: true,
        scanStatus: true,
        productId: true,
        createdById: true,
        scanAttempt: true,
        scanResult: true,
      },
    });
  }

  // Everything one build-result email needs, in one read: who to write to, what to call the
  // product, which version, and the channel — because a public build must produce no mail
  // at all (FR-056) and that is decided here, from the Submission's own `type`.
  async findBuildNotifyTarget(submissionId: string) {
    const rows = await this.prisma.$queryRaw<
      {
        type: string;
        scanAttempt: number;
        version: string;
        productName: string | null;
        email: string;
        scanResult: unknown;
      }[]
    >`
      SELECT
        s.type,
        s."scanAttempt",
        s."releaseRequest" ->> 'version' AS version,
        p.name  AS "productName",
        u.email AS email,
        s."scanResult"
      FROM "Submission" s
      JOIN "Product" p ON p.id = s."productId"
      JOIN "User" u ON u.id = s."createdById"
      WHERE s.id = ${submissionId}::uuid
        AND s."deletedAt" IS NULL
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  // ---- Invitations ----

  // Resolved by exact email, and the Customer role is part of the same read: a receiver
  // who cannot use the Launcher is rejected at invite time, not at acceptance.
  async findReceiverByEmail(email: string) {
    const rows = await this.prisma.$queryRaw<
      { id: string; username: string; isActiveCustomer: boolean }[]
    >`
      SELECT u.id,
             u.username,
             EXISTS (
               SELECT 1 FROM "UserRole" ur
               JOIN "Role" r ON r.id = ur."roleId"
               WHERE ur."userId" = u.id
                 AND ur."deletedAt" IS NULL
                 AND r.name = 'CUSTOMER'
                 AND r.status = 'ACTIVE'
                 AND r."deletedAt" IS NULL
             ) AS "isActiveCustomer"
      FROM "User" u
      WHERE lower(u.email) = lower(${email})
        AND u.status = 'ACTIVE'
        AND u."deletedAt" IS NULL
    `;
    return rows[0] ?? null;
  }

  // Locked because the beta pointer is read from it and the invitation is written against
  // that read.
  // The unlocked twin of lockProductById, for routes that only read. A GET has no business
  // taking FOR UPDATE on a Product: it would block a concurrent build or publication for as
  // long as the listing runs.
  async findProductOwner(productId: string) {
    const rows = await this.prisma.$queryRaw<{ id: string; publisherAccountId: string }[]>`
      SELECT id, "publisherAccountId"
      FROM "Product"
      WHERE id = ${productId}::uuid AND "deletedAt" IS NULL
    `;
    return rows[0] ?? null;
  }

  async lockProductById(productId: string) {
    const rows = await this.prisma.$queryRaw<
      { id: string; publisherAccountId: string; betaReleaseId: string | null }[]
    >`
      SELECT id, "publisherAccountId", "betaReleaseId"
      FROM "Product"
      WHERE id = ${productId}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  async findReceiverById(userId: string) {
    const rows = await this.prisma.$queryRaw<{ id: string; isActiveCustomer: boolean }[]>`
      SELECT u.id,
             EXISTS (
               SELECT 1 FROM "UserRole" ur
               JOIN "Role" r ON r.id = ur."roleId"
               WHERE ur."userId" = u.id AND ur."deletedAt" IS NULL
                 AND r.name = 'CUSTOMER' AND r.status = 'ACTIVE' AND r."deletedAt" IS NULL
             ) AS "isActiveCustomer"
      FROM "User" u
      WHERE u.id = ${userId}::uuid AND u.status = 'ACTIVE' AND u."deletedAt" IS NULL
    `;
    return rows[0] ?? null;
  }

  async findSenderDisplay(userId: string): Promise<string | null> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, profile: { select: { fullName: true } } },
    });
    return row ? (row.profile?.fullName ?? row.username) : null;
  }

  async findProductName(productId: string): Promise<string | null> {
    const row = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { name: true },
    });
    return row?.name ?? null;
  }

  countRecentInvitations(senderId: string, since: Date): Promise<number> {
    return this.prisma.invitation.count({ where: { senderId, createdAt: { gte: since } } });
  }

  findPendingInvitation(receiverId: string, productId: string) {
    return this.prisma.invitation.findFirst({
      where: { receiverId, productId, status: InvitationStatus.PENDING },
      select: INVITATION_SUMMARY_SELECT,
    });
  }

  createInvitation(input: {
    senderId: string;
    receiverId: string;
    productId: string;
    startsAt: Date;
    expiresAt: Date;
  }) {
    return this.prisma.invitation.create({
      data: { ...input, status: InvitationStatus.PENDING },
      select: INVITATION_SUMMARY_SELECT,
    });
  }

  // Locked before its status is read: two acceptances of the same invitation must not
  // both see PENDING and both write a grant.
  async lockInvitationForAccept(invitationId: string) {
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        senderId: string;
        receiverId: string;
        productId: string;
        status: string;
        startsAt: Date;
        expiresAt: Date;
      }[]
    >`
      SELECT id, "senderId", "receiverId", "productId", status, "startsAt", "expiresAt"
      FROM "Invitation"
      WHERE id = ${invitationId}::uuid
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  async listPendingForReceiver(receiverId: string, skip: number, take: number) {
    const where = { receiverId, status: InvitationStatus.PENDING } as const;
    const [totalItems, items] = await Promise.all([
      this.prisma.invitation.count({ where }),
      this.prisma.invitation.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          startsAt: true,
          expiresAt: true,
          createdAt: true,
          sender: { select: { username: true, profile: { select: { fullName: true } } } },
          Product: { select: { id: true, name: true } },
        },
      }),
    ]);
    return { totalItems, items };
  }

  markAccepted(invitationId: string, acceptedAt: Date) {
    return this.prisma.invitation.updateMany({
      where: { id: invitationId, status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.ACCEPTED, acceptedAt, updatedAt: acceptedAt },
    });
  }

  // ---- Cancel / revoke ----

  async lockInvitationForCancel(invitationId: string) {
    const rows = await this.prisma.$queryRaw<
      { id: string; productId: string; senderId: string; status: string }[]
    >`
      SELECT id, "productId", "senderId", status
      FROM "Invitation"
      WHERE id = ${invitationId}::uuid
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  // Conditional on PENDING so a cancel can never overwrite an acceptance that landed
  // between the lock being read and this running.
  markCancelled(invitationId: string, cancelledAt: Date) {
    return this.prisma.invitation.updateMany({
      where: { id: invitationId, status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.CANCELLED, updatedAt: cancelledAt },
    });
  }

  async listPrivateEntitlements(productId: string, skip: number, take: number) {
    const [rows, totalItems] = await Promise.all([
      this.prisma.$queryRaw<
        {
          entitlementId: string;
          username: string;
          status: string;
          startsAt: Date;
          expiresAt: Date | null;
        }[]
      >`
        SELECT e.id AS "entitlementId", u.username, e.status, e."startsAt", e."expiresAt"
        FROM "Entitlement" e
        JOIN "User" u ON u.id = e."customerId"
        WHERE e."productId" = ${productId}::uuid
          AND e.channel = ${ReleaseChannel.PRIVATE}::"ReleaseChannel"
          AND e."grantSource" = ${EntitlementGrantSource.PRIVATE_SHARE}::"EntitlementGrantSource"
        ORDER BY e."createdAt" DESC, e.id ASC
        LIMIT ${take} OFFSET ${skip}
      `,
      this.prisma.entitlement.count({
        where: {
          productId,
          channel: ReleaseChannel.PRIVATE,
          grantSource: EntitlementGrantSource.PRIVATE_SHARE,
        },
      }),
    ]);
    return { rows, totalItems };
  }

  // Three load-bearing conditions, none failing at compile time if dropped: productId (not
  // their product), channel (a grant the customer PAID for, FR-042), grantSource (their own
  // OWNER_ACCESS row, locking themselves out).
  async lockPrivateEntitlementForRevoke(input: { entitlementId: string; productId: string }) {
    const rows = await this.prisma.$queryRaw<
      { id: string; status: string; revokedAt: Date | null }[]
    >`
      SELECT id, status, "revokedAt"
      FROM "Entitlement"
      WHERE id = ${input.entitlementId}::uuid
        AND "productId" = ${input.productId}::uuid
        AND channel = ${ReleaseChannel.PRIVATE}::"ReleaseChannel"
        AND "grantSource" = ${EntitlementGrantSource.PRIVATE_SHARE}::"EntitlementGrantSource"
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  async revokePrivateEntitlement(input: {
    entitlementId: string;
    revokedAt: Date;
    revokedById: string;
    reason: string;
    auditEntry: Prisma.InputJsonObject;
  }): Promise<number> {
    // Conditional on ACTIVE as well as the row lock: a second revoke must report 409 from
    // the read above, never silently rewrite the first one's reason and timestamp.
    return this.prisma.$executeRaw`
      UPDATE "Entitlement"
      SET status = ${EntitlementStatus.REVOKED}::"EntitlementStatus",
          "revokedAt" = ${input.revokedAt}::timestamptz,
          "revokedById" = ${input.revokedById}::uuid,
          "revokedReason" = ${input.reason},
          "auditHistory" = COALESCE("auditHistory", '[]'::jsonb) || jsonb_build_array(${input.auditEntry}::jsonb),
          "updatedAt" = now()
      WHERE id = ${input.entitlementId}::uuid
        AND status = ${EntitlementStatus.ACTIVE}::"EntitlementStatus"
    `;
  }

  // Written here rather than through EntitlementService.grant(): that method refuses a
  // Product that is not ACTIVE, and a private-only Product never leaves DRAFT.
  // `grantedById` stays null — "Entitlement_granted_by_check" ties a non-null value to
  // ADMIN_GRANT in both directions.
  async insertPrivateGrant(input: {
    customerId: string;
    productId: string;
    senderId: string;
    invitationId: string;
    startsAt: Date;
    expiresAt: Date;
    acceptedAt: Date;
  }): Promise<string> {
    const snapshot: Prisma.InputJsonObject = {
      schemaVersion: '1.0',
      invitationId: input.invitationId,
      senderId: input.senderId,
      productId: input.productId,
      acceptedAt: input.acceptedAt.toISOString(),
    };
    const row = await this.prisma.entitlement.create({
      data: {
        customerId: input.customerId,
        productId: input.productId,
        channel: ReleaseChannel.PRIVATE,
        status: EntitlementStatus.ACTIVE,
        grantSource: EntitlementGrantSource.PRIVATE_SHARE,
        grantedById: null,
        startsAt: input.startsAt,
        expiresAt: input.expiresAt,
        grantSnapshot: snapshot,
      },
      select: { id: true },
    });
    return row.id;
  }

  // Re-opens a revoked grant for a fresh invitation. An INSERT would hit the unique key, and
  // `Entitlement_revoke_fields_check` is biconditional — status and all three revoke columns
  // must move in one statement.
  // Post-race reload on a fresh connection; keyed by email because the caller lost its
  // transaction before it had a receiver id.
  async findPendingInvitationWithReceiver(productId: string, email: string) {
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        status: string;
        startsAt: Date;
        expiresAt: Date;
        createdAt: Date;
        username: string;
      }[]
    >`
      SELECT i.id, i.status, i."startsAt", i."expiresAt", i."createdAt", u.username
      FROM "Invitation" i
      JOIN "User" u ON u.id = i."receiverId"
      WHERE i."productId" = ${productId}::uuid
        AND lower(u.email) = lower(${email})
        AND i.status = ${InvitationStatus.PENDING}::"InvitationStatus"
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async revivePrivateGrant(input: {
    entitlementId: string;
    senderId: string;
    invitationId: string;
    startsAt: Date;
    expiresAt: Date;
    acceptedAt: Date;
  }): Promise<number> {
    const snapshot: Prisma.InputJsonObject = {
      schemaVersion: '1.0',
      invitationId: input.invitationId,
      senderId: input.senderId,
      acceptedAt: input.acceptedAt.toISOString(),
      revived: true,
    };
    return this.prisma.$executeRaw`
      UPDATE "Entitlement"
      SET status = ${EntitlementStatus.ACTIVE}::"EntitlementStatus",
          "revokedAt" = NULL,
          "revokedById" = NULL,
          "revokedReason" = NULL,
          "startsAt" = ${input.startsAt}::timestamptz,
          "expiresAt" = ${input.expiresAt}::timestamptz,
          "grantSnapshot" = ${snapshot}::jsonb,
          "auditHistory" = COALESCE("auditHistory", '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object('action','GRANT','reason','Re-invited after revoke',
              'actedAt', ${input.acceptedAt.toISOString()}::text, 'actedById', ${input.senderId}::text)),
          "updatedAt" = now()
      WHERE id = ${input.entitlementId}::uuid
        AND channel = ${ReleaseChannel.PRIVATE}::"ReleaseChannel"
        AND "grantSource" = ${EntitlementGrantSource.PRIVATE_SHARE}::"EntitlementGrantSource"
    `;
  }

  findPrivateEntitlement(customerId: string, productId: string) {
    return this.prisma.entitlement.findUnique({
      where: {
        customerId_productId_channel: {
          customerId,
          productId,
          channel: ReleaseChannel.PRIVATE,
        },
      },
      select: { id: true, status: true, startsAt: true, expiresAt: true, revokedAt: true },
    });
  }

}
