import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.ts';
import type {
  SubmissionScanStatusType,
  SubmissionScanOutcomeStatus,
  SubmissionStatusType,
} from '../../shared/constants/submission.constant.ts';
import {
  SubmissionScanStatus,
  SubmissionStatus,
} from '../../shared/constants/submission.constant.ts';
import type { ProductStatusType } from '../../shared/constants/product.constant.ts';
import { ReleaseChannel } from '../../shared/constants/release-channel.constant.ts';
import type { ReleaseChannelValue } from '../../shared/constants/release-channel.constant.ts';
import { PrismaService } from '../../shared/services/prisma.service.ts';
import { getPagination } from '../../shared/utils/pagination.ts';
import type { SubmissionAccess, SubmissionScopeFilter } from './submission-access.model.ts';
import type { SubmissionScanResultType } from '../../entities/submission.model.ts';
import { AdminSubmissionListItem } from './submission.model.ts';
import type {
  AdminSubmissionListItemType,
  GetSubmissionListInputType,
  SubmissionListItemType,
} from './submission.model.ts';

export type LockedSubmissionProduct = {
  id: string;
  publisherAccountId: string;
  projectId: string;
  status: ProductStatusType;
  name: string | null;
  slug: string | null;
  shortDescription: string | null;
  description: string | null;
  usageInstructions: string | null;
};

export type SubmissionProductMedia = {
  id: string;
  staticId: string;
  type: 'ICON' | 'COVER' | 'GALLERY';
  sortOrder: number;
  altText: string | null;
};

export type ExistingIdempotentSubmission = {
  id: string;
  requestHash: string;
  scanAttempt: number;
  scanStatus: SubmissionScanStatusType;
  createdAt: Date;
  updatedAt: Date | null;
};

export type ScanRetryTarget = {
  id: string;
  status: SubmissionStatusType;
  scanStatus: SubmissionScanStatusType;
  scanAttempt: number;
  createdAt: Date;
  updatedAt: Date | null;
};

export type CreatedSubmission = {
  id: string;
  scanAttempt: number;
  createdAt: Date;
};

export type CreateSubmissionRecord = {
  productId: string;
  workflowRevisionId: string;
  number: number;
  type: ReleaseChannelValue;
  productSnapshot: Prisma.InputJsonValue;
  releaseRequest: Prisma.InputJsonValue;
  reviewContext: Prisma.InputJsonValue;
  idempotencyKey: string;
  requestHash: string;
  createdById: string;
};

// A Submission is open while it still expects a decision; only one may exist per Product.
const OPEN_SUBMISSION_STATUSES: SubmissionStatusType[] = [
  SubmissionStatus.PENDING_SCAN,
  SubmissionStatus.READY_FOR_REVIEW,
];

// A scan still capable of producing a result. ERROR is absent on purpose: it is terminal
// without an Admin, and the private channel has none.
const LIVE_SCAN_STATUSES: SubmissionScanStatusType[] = [
  SubmissionScanStatus.QUEUED,
  SubmissionScanStatus.RUNNING,
];

type ListRow = {
  id: string;
  productId: string;
  workflowRevisionId: string;
  number: number;
  status: SubmissionStatusType;
  productName: string;
  productSlug: string;
  iconStaticId: string | null;
  requestedVersion: string;
  createdAt: Date;
  updatedAt: Date | null;
  createdById: string;
};

type AdminListRow = ListRow & {
  scanAttempt: number;
  scanStatus: SubmissionScanStatusType;
  scannerVersion: string | null;
  scanSummary: unknown;
};

// Only the four presentation values are pulled out of the snapshot. Selecting the
// whole JSONB would drag an unbounded Product description through every list row.
const LIST_COLUMNS = Prisma.sql`
  s.id,
  s."productId",
  s."workflowRevisionId",
  s.number,
  s.status,
  s."productSnapshot" ->> 'name' AS "productName",
  s."productSnapshot" ->> 'slug' AS "productSlug",
  (
    SELECT media ->> 'staticId'
    FROM jsonb_array_elements(s."productSnapshot" -> 'media') AS media
    WHERE media ->> 'type' = 'ICON'
    LIMIT 1
  ) AS "iconStaticId",
  s."releaseRequest" ->> 'version' AS "requestedVersion",
  s."createdAt",
  s."updatedAt",
  s."createdById"
`;

const ADMIN_SCAN_COLUMNS = Prisma.sql`
  s."scanAttempt",
  s."scanStatus",
  s."scannerVersion",
  s."scanResult" -> 'summary' AS "scanSummary"
`;

// Detail is the one place the complete immutable revision is returned. Unlike list,
// every JSONB column here is wanted, so there is nothing to project away.
const DETAIL_SELECT = {
  id: true,
  productId: true,
  workflowRevisionId: true,
  number: true,
  status: true,
  productSnapshot: true,
  releaseRequest: true,
  reviewContext: true,
  reviewedAt: true,
  reviewFeedback: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  WorkflowRevision: {
    select: {
      id: true,
      projectId: true,
      sourceDraftVersion: true,
      sourceDraftContentHash: true,
      contentHash: true,
      editorGraph: true,
      runtimeIr: true,
      inputSchema: true,
      nodeDefinitionManifest: true,
      capabilityManifest: true,
      validationSummary: true,
      createdAt: true,
    },
  },
} satisfies Prisma.SubmissionSelect;

// idempotencyKey, requestHash and the soft-delete columns are absent from both: spec
// section 6.3 keeps them off the wire entirely.
const ADMIN_DETAIL_SELECT = {
  ...DETAIL_SELECT,
  scanAttempt: true,
  scanStatus: true,
  scannerVersion: true,
  scanResult: true,
  updatedById: true,
} satisfies Prisma.SubmissionSelect;

// Everything a scan reads: the frozen revision plus the snapshots it must verify.
const SCAN_TARGET_SELECT = {
  id: true,
  productId: true,
  number: true,
  type: true,
  status: true,
  scanAttempt: true,
  scanStatus: true,
  productSnapshot: true,
  releaseRequest: true,
  reviewContext: true,
  WorkflowRevision: {
    select: {
      id: true,
      projectId: true,
      sourceDraftVersion: true,
      sourceDraftContentHash: true,
      contentHash: true,
      editorGraph: true,
      runtimeIr: true,
      inputSchema: true,
      nodeDefinitionManifest: true,
      capabilityManifest: true,
      validationSummary: true,
    },
  },
} satisfies Prisma.SubmissionSelect;

export type ScanTarget = Prisma.SubmissionGetPayload<{ select: typeof SCAN_TARGET_SELECT }>;

export type SubmissionDetailRow = Prisma.SubmissionGetPayload<{ select: typeof DETAIL_SELECT }>;
export type AdminSubmissionDetailRow = Prisma.SubmissionGetPayload<{
  select: typeof ADMIN_DETAIL_SELECT;
}>;

// A summary written by anything that skipped the entity schema must not take the
// whole Admin page down with a serialization failure.
function toScanSummary(value: unknown): AdminSubmissionListItemType['scanSummary'] {
  if (value === null || value === undefined) {
    return null;
  }
  const parsed = AdminSubmissionListItem.shape.scanSummary.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function toListItem(row: ListRow): SubmissionListItemType {
  return {
    id: row.id,
    productId: row.productId,
    workflowRevisionId: row.workflowRevisionId,
    number: row.number,
    status: row.status,
    product: {
      name: row.productName,
      slug: row.productSlug,
      iconStaticId: row.iconStaticId,
    },
    requestedVersion: row.requestedVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdById: row.createdById,
  };
}

@Injectable()
export class SubmissionRepo {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  getPublisherAccount(userId: string) {
    return this.prisma.publisherAccount.findFirst({
      where: {
        userId,
        deletedAt: null,
      },
      select: {
        id: true,
        status: true,
      },
    });
  }

  // Claimed before any snapshot work so a replayed key never rebuilds a revision.
  findByIdempotencyKey({
    createdById,
    idempotencyKey,
  }: {
    createdById: string;
    idempotencyKey: string;
  }): Promise<ExistingIdempotentSubmission | null> {
    return this.prisma.submission.findFirst({
      where: {
        createdById,
        idempotencyKey,
      },
      select: {
        id: true,
        requestHash: true,
        scanAttempt: true,
        scanStatus: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  // First lock of the documented order Product -> Project -> ProjectDraft -> latest
  // Submission. It serialises per-Product number allocation and the open-Submission
  // check, so neither needs its own database constraint.
  async lockOwnedProduct({
    productId,
    publisherAccountId,
  }: {
    productId: string;
    publisherAccountId: string;
  }): Promise<LockedSubmissionProduct | null> {
    const products = await this.prisma.$queryRaw<LockedSubmissionProduct[]>`
      SELECT
        id,
        "publisherAccountId",
        "projectId",
        status,
        name,
        slug,
        "shortDescription",
        description,
        "usageInstructions"
      FROM "Product"
      WHERE id = ${productId}::uuid
        AND "publisherAccountId" = ${publisherAccountId}::uuid
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    return products[0] ?? null;
  }

  // Ordering matches the Product contract so the frozen snapshot and the mutable
  // Product read present media in the same sequence.
  getProductMedia(productId: string): Promise<SubmissionProductMedia[]> {
    return this.prisma.productMedia.findMany({
      where: {
        productId,
        deletedAt: null,
      },
      select: {
        id: true,
        staticId: true,
        type: true,
        sortOrder: true,
        altText: true,
      },
      orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
    });
  }

  // Soft-deleted rows stay in scope because UNIQUE("productId", number) has no
  // deletedAt predicate: skipping them would re-allocate a number the index holds.
  async getNextSubmissionNumber(productId: string): Promise<number> {
    const latest = await this.prisma.submission.findFirst({
      where: { productId },
      select: { number: true },
      orderBy: { number: 'desc' },
    });
    return (latest?.number ?? 0) + 1;
  }

  // Asked over every live row rather than only the newest one. Reading just the
  // highest number would miss an older open Submission once anything soft-deletes a
  // newer row, and no database constraint backs this rule.
  // "Open" differs by channel. Public keeps its existing rule. Private is narrower: a scan
  // that ended in a technical error leaves the row in PENDING_SCAN forever, because only
  // the Admin retry route can move it — and nobody watches the private channel. Counting
  // that row as open would lock the Publisher out of building after one transient outage.
  findOpenSubmission(
    productId: string,
    channel: ReleaseChannelValue,
  ): Promise<{ id: string } | null> {
    return this.prisma.submission.findFirst({
      where: {
        productId,
        type: channel,
        deletedAt: null,
        ...(channel === ReleaseChannel.PRIVATE
          ? {
              status: SubmissionStatus.PENDING_SCAN,
              scanStatus: { in: LIVE_SCAN_STATUSES },
            }
          : { status: { in: OPEN_SUBMISSION_STATUSES } }),
      },
      select: { id: true },
    });
  }

  // Two statements rather than one projection: an OWN caller's query must never put
  // a scan column in its SELECT list, not merely drop it before responding.
  async getOwnerList({
    query,
    access,
  }: {
    query: GetSubmissionListInputType;
    access: SubmissionAccess;
  }) {
    const { page, limit, skip, take } = getPagination(query);
    const where = buildScopeWhere(access, query);
    const [totalItems, rows] = await Promise.all([
      this.countList(where),
      this.prisma.$queryRaw<ListRow[]>`
        SELECT ${LIST_COLUMNS}
        FROM "Submission" s
        JOIN "Product" p ON p.id = s."productId"
        WHERE ${where}
        ORDER BY s."createdAt" DESC, s.id DESC
        LIMIT ${take} OFFSET ${skip}
      `,
    ]);
    return { items: rows.map(toListItem), totalItems, page, limit };
  }

  async getAdminList({
    query,
    access,
  }: {
    query: GetSubmissionListInputType;
    access: SubmissionAccess;
  }) {
    const { page, limit, skip, take } = getPagination(query);
    const where = buildScopeWhere(access, query);
    const [totalItems, rows] = await Promise.all([
      this.countList(where),
      this.prisma.$queryRaw<AdminListRow[]>`
        SELECT ${LIST_COLUMNS}, ${ADMIN_SCAN_COLUMNS}
        FROM "Submission" s
        JOIN "Product" p ON p.id = s."productId"
        WHERE ${where}
        ORDER BY s."createdAt" DESC, s.id DESC
        LIMIT ${take} OFFSET ${skip}
      `,
    ]);
    const items: AdminSubmissionListItemType[] = rows.map((row) => ({
      ...toListItem(row),
      scanAttempt: row.scanAttempt,
      scanStatus: row.scanStatus,
      scannerVersion: row.scannerVersion,
      scanSummary: toScanSummary(row.scanSummary),
    }));
    return { items, totalItems, page, limit };
  }

  private async countList(where: Prisma.Sql): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count
      FROM "Submission" s
      JOIN "Product" p ON p.id = s."productId"
      WHERE ${where}
    `;
    return Number(rows[0]?.count ?? 0);
  }

  // Ownership travels with the read itself. A repo method that returns a full
  // Submission for any id would be safe only while every caller remembers to
  // authorise first, and would still return a row soft-deleted since that check.
  getOwnerDetail(input: {
    submissionId: string;
    access: SubmissionAccess;
  }): Promise<SubmissionDetailRow | null> {
    return this.prisma.submission.findFirst({
      where: buildScopeWhereInput(input.access, input.submissionId),
      select: DETAIL_SELECT,
    });
  }

  getAdminDetail(input: {
    submissionId: string;
    access: SubmissionAccess;
  }): Promise<AdminSubmissionDetailRow | null> {
    return this.prisma.submission.findFirst({
      where: buildScopeWhereInput(input.access, input.submissionId),
      select: ADMIN_DETAIL_SELECT,
    });
  }

  // The scan runs without a caller, so identity comes from the message alone. Loaded
  // before any claim so a stale or impossible attempt is rejected without a write.
  loadForScan(submissionId: string): Promise<ScanTarget | null> {
    return this.prisma.submission.findFirst({
      where: { id: submissionId, deletedAt: null },
      select: SCAN_TARGET_SELECT,
    });
  }

  // Conditional on the attempt and on a status that may still be claimed. RUNNING is
  // included on purpose (spec section 8.3: a redelivery may safely recompute from
  // immutable content), so this does NOT make the claim exclusive — two concurrent
  // deliveries of one attempt can both scan. That is wasteful rather than wrong: the
  // rules are deterministic, so both write the same result for the same attempt.
  async claimScan({
    submissionId,
    scanAttempt,
  }: {
    submissionId: string;
    scanAttempt: number;
  }): Promise<boolean> {
    const { count } = await this.prisma.submission.updateMany({
      where: {
        id: submissionId,
        scanAttempt,
        scanStatus: {
          in: [
            SubmissionScanStatus.QUEUED,
            SubmissionScanStatus.ERROR,
            // A redelivered claim is safe to recompute: the scan reads immutable
            // content and writes one bounded result.
            SubmissionScanStatus.RUNNING,
          ],
        },
      },
      data: { scanStatus: SubmissionScanStatus.RUNNING },
    });
    return count > 0;
  }

  // Both writes are keyed on the attempt. An Admin retry that moved the counter while
  // this attempt was scanning makes its result unwanted, and a result nobody wants
  // must not promote the Submission either. The caller holds the transaction.
  async persistScanOutcome({
    submissionId,
    scanAttempt,
    scanStatus,
    scanResult,
    scannerVersion,
  }: {
    submissionId: string;
    scanAttempt: number;
    scanStatus: SubmissionScanOutcomeStatus;
    scanResult: SubmissionScanResultType;
    scannerVersion: string;
  }): Promise<boolean> {
    const { count } = await this.prisma.submission.updateMany({
      where: { id: submissionId, scanAttempt },
      data: {
        scanStatus,
        scannerVersion,
        // Prisma's InputJsonValue rejects `unknown`, which a finding's `details` is.
        // The value already satisfies SubmissionScanResult, so the cast only bridges
        // that typing limitation at the ORM boundary.
        scanResult: scanResult as Prisma.InputJsonValue,
      },
    });
    // The attempt was superseded. The caller must not write the compiled revision either.
    if (count === 0) {
      return false;
    }

    // Conditional on PENDING_SCAN so a decision an Admin made meanwhile is never
    // overwritten, and on the attempt so a superseded scan cannot promote the row.
    await this.prisma.submission.updateMany({
      where: { id: submissionId, scanAttempt, status: SubmissionStatus.PENDING_SCAN },
      data: { status: SubmissionStatus.READY_FOR_REVIEW },
    });
    return true;
  }

  // A technical failure keeps the Submission PENDING_SCAN: no business result exists,
  // so the durable scan request stays available for the Admin retry route. Guarded on
  // unfinished work, because a failure raised after a result was already written must
  // not relabel that result as an error.
  async recordScanError({
    submissionId,
    scanAttempt,
  }: {
    submissionId: string;
    scanAttempt: number;
  }): Promise<void> {
    await this.prisma.submission.updateMany({
      where: {
        id: submissionId,
        scanAttempt,
        scanStatus: { in: [SubmissionScanStatus.QUEUED, SubmissionScanStatus.RUNNING] },
      },
      data: { scanStatus: SubmissionScanStatus.ERROR },
    });
  }

  // Retry is Admin-only and unrestricted, so no ownership predicate applies. The lock
  // serialises two Admins clicking retry on the same Submission.
  async lockForScanRetry(submissionId: string): Promise<ScanRetryTarget | null> {
    const rows = await this.prisma.$queryRaw<ScanRetryTarget[]>`
      SELECT id, status, "scanStatus", "scanAttempt", "createdAt", "updatedAt"
      FROM "Submission"
      WHERE id = ${submissionId}::uuid
        AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  // One new generation: the counter moves, the previous scanner output is cleared, and
  // the Admin who asked is recorded. Submission status stays PENDING_SCAN throughout.
  startNextScanAttempt({
    submissionId,
    userId,
  }: {
    submissionId: string;
    userId: string;
  }): Promise<{ scanAttempt: number; createdAt: Date; updatedAt: Date | null }> {
    return this.prisma.submission.update({
      where: { id: submissionId },
      data: {
        scanAttempt: { increment: 1 },
        scanStatus: SubmissionScanStatus.QUEUED,
        scannerVersion: null,
        scanResult: Prisma.DbNull,
        updatedAt: new Date(),
        updatedById: userId,
      },
      select: { scanAttempt: true, createdAt: true, updatedAt: true },
    });
  }

  // createdAt and scanAttempt feed the queue envelope; only `id` reaches the client.
  create(data: CreateSubmissionRecord): Promise<CreatedSubmission> {
    return this.prisma.submission.create({
      data,
      select: { id: true, scanAttempt: true, createdAt: true },
    });
  }
}

// The single ownership predicate. List narrows it with filters, detail narrows it to
// one id, and nothing else is allowed to express this rule.
// Both listings are the marketplace review surface, so both stay public-only. A private
// row has no reviewer and carries no slug or descriptions for the Admin columns to read.
function buildScopeWhere(access: SubmissionAccess, filter: SubmissionScopeFilter): Prisma.Sql {
  const conditions: Prisma.Sql[] = [
    Prisma.sql`s."deletedAt" IS NULL`,
    Prisma.sql`p."deletedAt" IS NULL`,
    Prisma.sql`s.type = ${ReleaseChannel.PUBLIC}::"ReleaseChannel"`,
  ];
  if (!access.unrestricted) {
    conditions.push(Prisma.sql`p."publisherAccountId" = ${access.publisherAccountId}::uuid`);
  }
  if (filter.status) {
    conditions.push(Prisma.sql`s.status = ${filter.status}::"SubmissionStatus"`);
  }
  if (filter.productId) {
    conditions.push(Prisma.sql`s."productId" = ${filter.productId}::uuid`);
  }
  return Prisma.join(conditions, ' AND ');
}

// The same rule for the reads that go through Prisma rather than raw SQL. List needs
// raw SQL to project out of JSONB and detail needs Prisma to pull the relation, so
// the two forms live side by side deliberately; change one and change the other.
function buildScopeWhereInput(
  access: SubmissionAccess,
  submissionId: string,
): Prisma.SubmissionWhereInput {
  return {
    id: submissionId,
    deletedAt: null,
    type: ReleaseChannel.PUBLIC,
    Product: {
      deletedAt: null,
      ...(access.unrestricted ? {} : { publisherAccountId: access.publisherAccountId }),
    },
  };
}
