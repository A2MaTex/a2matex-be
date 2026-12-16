import { Inject, Injectable } from '@nestjs/common';
import type { ReleaseChannelValue } from '../constants/release-channel.constant.ts';
import { Prisma } from '../../generated/prisma/client.ts';
import {
  ProductReleaseStatus,
  type ProductReleaseStatusType,
} from '../constants/product-release.constant.ts';
import type { ProductStatusType } from '../constants/product.constant.ts';
import type { PublisherAccountStatusType } from '../constants/publisher.constant.ts';
import { PrismaService } from '../services/prisma.service.ts';

export type CreateProductReleaseInput = {
  id: string;
  productId: string;
  submissionId: string;
  version: string;
  createdById: string;
  type: ReleaseChannelValue;
};
export type CreateProductReleaseOutput = {
  id: string;
};

export type UpdateProductReleaseInput = {
  status?: string;
  packageStaticId?: string;
  packageHash?: string;
  wrappedKey?: string;
  nonce?: string;
  contentKeyNonce?: string;
  algorithm?: string;
  buildFailureCode?: string;
};

export type FindProductReleaseOutput = {
  id: string;
  status: ProductReleaseStatusType;
};

export type LockForReservationOutput = {
  id: string;
  status: ProductReleaseStatusType;
  packageStaticId: string | null;
  publishedAt: Date | null;
};

// Product + Publisher eligibility read under the Product lock during publication.
export type PublicationProductRow = {
  productStatus: ProductStatusType;
  currentReleaseId: string | null;
  publisherStatus: PublisherAccountStatusType;
  publisherDeletedAt: Date | null;
  betaReleaseId: string | null;
};

// The release being published, read under its row lock together with its Submission
// number (the immutable same-Product ordering source for the stale-release guard).
export type PublicationReleaseRow = {
  id: string;
  status: ProductReleaseStatusType;
  packageStaticId: string | null;
  submissionId: string;
  createdById: string;
  submissionNumber: number;
};

export type MarkPublishedInput = {
  packageHash: string;
  wrappedKey: Buffer;
  nonce: Buffer;
  contentKeyNonce: Buffer;
  algorithm: string;
  packageStaticId: string;
  publishedAt: Date;
};

@Injectable()
export class ProductReleaseRepository {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  create(input: CreateProductReleaseInput): Promise<CreateProductReleaseOutput> {
    return this.prisma.productRelease.create({
      data: input,
      select: {
        id: true,
      },
    });
  }

  // One release per Submission (`submissionId` is unique), whatever its status.
  findBySubmissionId(submissionId: string): Promise<FindProductReleaseOutput | null> {
    return this.prisma.productRelease.findUnique({
      where: { submissionId },
      select: {
        id: true,
        status: true,
      },
    });
  }

  // Locks the ProductRelease row for the reservation transaction. Reading the status
  // under the lock means a build cannot race a concurrent publication or Admin disable.
  async lockForReservation(id: string): Promise<LockForReservationOutput | null> {
    const rows = await this.prisma.$queryRaw<LockForReservationOutput[]>`
      SELECT id, status, "packageStaticId", "publishedAt"
      FROM "ProductRelease"
      WHERE id = ${id}::uuid
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  async lockForAuthorization(id: string) {
    await this.prisma.$queryRaw`SELECT id FROM "ProductRelease" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.prisma.productRelease.findUnique({
      where: { id },
      select: {
        id: true,
        productId: true,
        type: true,
        status: true,
        disabledAt: true,
        publishedAt: true,
        packageStaticId: true,
        packageHash: true,
        wrappedKey: true,
        contentKeyNonce: true,
        algorithm: true,
      },
    });
  }

  // Step 9.1: lock the Product first (shared Product-first lock order). Reads the
  // mutable status/deletion/current-release pointer and the Publisher eligibility so the
  // publication transaction can recheck them before committing. `OF p` keeps the
  // Publisher row out of the lock: it is read, never mutated.
  async lockProductForPublication(productId: string): Promise<PublicationProductRow | null> {
    const rows = await this.prisma.$queryRaw<PublicationProductRow[]>`
      SELECT
        p.status AS "productStatus",
        p."currentReleaseId",
        p."betaReleaseId",
        pa.status AS "publisherStatus",
        pa."deletedAt" AS "publisherDeletedAt"
      FROM "Product" p
      JOIN "PublisherAccount" pa ON pa.id = p."publisherAccountId"
      WHERE p.id = ${productId}::uuid
        AND p."deletedAt" IS NULL
      FOR UPDATE OF p
    `;
    return rows[0] ?? null;
  }

  // Step 9.2: lock the ProductRelease and require BUILDING. Joins the Submission so the
  // caller has the new release's number for the stale-release guard without a second query.
  async lockBuildingForPublication(
    releaseId: string,
    productId: string,
  ): Promise<PublicationReleaseRow | null> {
    const rows = await this.prisma.$queryRaw<PublicationReleaseRow[]>`
      SELECT
        pr.id,
        pr.status,
        pr."packageStaticId",
        pr."submissionId",
        pr."createdById",
        s.number AS "submissionNumber"
      FROM "ProductRelease" pr
      JOIN "Submission" s ON s.id = pr."submissionId"
      WHERE pr.id = ${releaseId}::uuid
        AND pr."productId" = ${productId}::uuid
      FOR UPDATE OF pr
    `;
    return rows[0] ?? null;
  }

  // Only moves the pointer forward. Two private builds can be alive at once — APPROVED is
  // not an "open" submission — so the slower, older one must not replace the newer result.
  async setBetaReleaseIfNewer(input: {
    productId: string;
    releaseId: string;
    submissionNumber: number;
  }): Promise<boolean> {
    const affected = await this.prisma.$executeRaw`
      UPDATE "Product" p
      SET "betaReleaseId" = ${input.releaseId}::uuid,
          "updatedAt" = now()
      WHERE p.id = ${input.productId}::uuid
        AND (
          p."betaReleaseId" IS NULL
          OR ${input.submissionNumber} > (
            SELECT s.number
            FROM "ProductRelease" pr
            JOIN "Submission" s ON s.id = pr."submissionId"
            WHERE pr.id = p."betaReleaseId"
          )
        )
    `;
    // False means a newer build already owns the pointer. The release stays PUBLISHED:
    // it is a valid build, just no longer the current one.
    return affected > 0;
  }

  // Detaches a retired private package from its release. Conditional on the release being
  // the private, published one that still owns this Static and is pointed at by nothing:
  // between the pointer moving and this running, an Admin or a newer build may have acted.
  async retireBetaPackage(input: { releaseId: string; staticId: string }): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE "ProductRelease" pr
      SET "packageStaticId" = NULL,
          "disabledAt" = now(),
          "disabledReason" = 'Superseded by a newer private beta',
          "updatedAt" = now()
      WHERE pr.id = ${input.releaseId}::uuid
        AND pr."packageStaticId" = ${input.staticId}::uuid
        AND pr.type = 'PRIVATE'::"ReleaseChannel"
        AND pr.status = 'PUBLISHED'::"ProductReleaseStatus"
        AND pr."disabledAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "Product" p
          WHERE p.id = pr."productId"
            AND (p."betaReleaseId" = pr.id OR p."currentReleaseId" = pr.id)
        )
    `;
  }

  // Step 9.7: read the current release's Submission number while the Product lock keeps
  // `currentReleaseId` stable. No row lock is needed beyond the Product lock.
  async getCurrentReleaseNumber(currentReleaseId: string): Promise<number | null> {
    const rows = await this.prisma.$queryRaw<{ submissionNumber: number }[]>`
      SELECT s.number AS "submissionNumber"
      FROM "ProductRelease" pr
      JOIN "Submission" s ON s.id = pr."submissionId"
      WHERE pr.id = ${currentReleaseId}::uuid
    `;
    return rows[0]?.submissionNumber ?? null;
  }

  // Step 9.8: publish the release. Conditional on BUILDING so a concurrent terminal
  // transition can never be overwritten. Clears the failure code on success.
  async markPublished(releaseId: string, input: MarkPublishedInput): Promise<number> {
    const { count } = await this.prisma.productRelease.updateMany({
      where: {
        id: releaseId,
        status: ProductReleaseStatus.BUILDING,
        packageStaticId: input.packageStaticId,
      },
      data: {
        status: ProductReleaseStatus.PUBLISHED,
        packageHash: input.packageHash,
        wrappedKey: input.wrappedKey,
        nonce: input.nonce,
        contentKeyNonce: input.contentKeyNonce,
        algorithm: input.algorithm,
        packageStaticId: input.packageStaticId,
        publishedAt: input.publishedAt,
        buildFailureCode: null,
        updatedAt: input.publishedAt,
      } as Prisma.ProductReleaseUncheckedUpdateManyInput,
    });
    return count;
  }

  // Caller holds the Release row lock. Never detach a winner or another candidate.
  async clearPackageStatic({
    releaseId,
    staticId,
    status,
    buildFailureCode,
  }: {
    releaseId: string;
    staticId: string;
    status?: ProductReleaseStatusType;
    buildFailureCode?: string;
  }): Promise<number> {
    const { count } = await this.prisma.productRelease.updateMany({
      where: {
        id: releaseId,
        packageStaticId: staticId,
        status: { not: ProductReleaseStatus.PUBLISHED },
        publishedAt: null,
      },
      data: {
        packageStaticId: null,
        status,
        buildFailureCode,
        updatedAt: new Date(),
      },
    });
    return count;
  }

  update(input: Object, id: string) {
    return this.prisma.productRelease.update({ data: input, where: { id } });
  }
}
