import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.ts';
import { ProductStatus } from '../../shared/constants/product.constant.ts';
import { ReleaseChannel } from '../../shared/constants/release-channel.constant.ts';
import { ProductReleaseStatus } from '../../shared/constants/product-release.constant.ts';
import {
  SubmissionScanStatus,
  SubmissionStatus,
} from '../../shared/constants/submission.constant.ts';
import { PrismaService } from '../../shared/services/prisma.service.ts';
import type { LockedSubmissionProduct } from '../submission/submission.repo.ts';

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

  // Created DRAFT so it never reaches a marketplace listing. `Product.projectId` is unique,
  // so a concurrent build loses here; the caller re-reads the winner rather than failing.
  createDraftProduct(input: {
    projectId: string;
    publisherAccountId: string;
    name: string;
    createdById: string;
  }): Promise<LockedSubmissionProduct> {
    return this.prisma.product.create({
      data: {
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
        scanResult: true,
      },
    });
  }

  isUniqueViolation(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError && (error as { code: string }).code === 'P2002'
    );
  }
}
