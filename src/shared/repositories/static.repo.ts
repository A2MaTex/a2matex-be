import { Inject, Injectable } from '@nestjs/common';
import type { ReleaseChannelValue } from '../constants/release-channel.constant.ts';
import { Prisma } from '../../generated/prisma/client.ts';
import type { StaticEntityType } from '../../entities/static.model.ts';
import { REPORT_ATTACHMENT_PREFIX } from '../constants/storage.constant.ts';
import { PrismaService } from '../services/prisma.service.ts';

const nonReportObjects = { not: { startsWith: `${REPORT_ATTACHMENT_PREFIX}/` } };

export type CreateStaticInput = {
  id: string;
  objectKey: string;
  originalFileName: string;
  contentType: string;
  size: bigint;
};

export type CreateStaticOutput = {
  id: string;
  originalFileName: string;
  size: bigint;
  contentType: string;
};

export type StaticImageVariantRecord = {
  objectKey: string;
  contentType: string;
  size: bigint;
  width: number;
  height: number;
};

export type CreateStaticImageVariantInput = StaticImageVariantRecord & {
  id: string;
  variant: 'SMALL' | 'MEDIUM';
};

export type StaticDeletionRecord = {
  objectKeys: string[];
};

@Injectable()
export class StaticRepository {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  create(input: CreateStaticInput): Promise<CreateStaticOutput> {
    return this.prisma.static.create({
      data: input,
      select: {
        id: true,
        originalFileName: true,
        size: true,
        contentType: true,
      },
    });
  }

  // Update reserved metadata before a package is (re)uploaded. Used by Product Release
  // when a rebuilt unpublished package differs in size, content type, or file name.
  async updateMetadata(
    id: string,
    patch: { size?: bigint; contentType?: string; originalFileName?: string },
  ): Promise<void> {
    const data: Record<string, unknown> = {};
    if (patch.size !== undefined) {
      data.size = patch.size;
    }
    if (patch.contentType !== undefined) {
      data.contentType = patch.contentType;
    }
    if (patch.originalFileName !== undefined) {
      data.originalFileName = patch.originalFileName;
    }
    if (Object.keys(data).length === 0) {
      return;
    }
    data.updatedAt = new Date();
    await this.prisma.static.update({ where: { id, AND: { objectKey: nonReportObjects } }, data });
  }

  async createImage({
    staticRecord,
    variants,
  }: {
    staticRecord: CreateStaticInput;
    variants: CreateStaticImageVariantInput[];
  }): Promise<CreateStaticOutput> {
    const createdStatic = await this.create(staticRecord);
    const values = variants.map((variant) => {
      return Prisma.sql`(
        ${variant.id}::uuid,
        ${staticRecord.id}::uuid,
        ${variant.variant}::"StaticImageVariantType",
        ${variant.objectKey},
        ${variant.contentType},
        ${variant.size},
        ${variant.width},
        ${variant.height}
      )`;
    });

    await this.prisma.$executeRaw(Prisma.sql`
      INSERT INTO "StaticImageVariant" (
        "id",
        "staticId",
        "variant",
        "objectKey",
        "contentType",
        "size",
        "width",
        "height"
      )
      VALUES ${Prisma.join(values)}
    `);

    return createdStatic;
  }

  findById(id: string): Promise<StaticEntityType | null> {
    return this.prisma.static.findFirst({
      where: {
        id,
        deletedAt: null,
        objectKey: nonReportObjects,
      },
      select: {
        id: true,
        objectKey: true,
        originalFileName: true,
        contentType: true,
        size: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
      },
    });
  }

  findByFileKey(filekey: string): Promise<StaticEntityType | null> {
    return this.prisma.static.findFirst({
      where: {
        objectKey: filekey,
        deletedAt: null,
        NOT: { objectKey: { startsWith: `${REPORT_ATTACHMENT_PREFIX}/` } },
      },
      select: {
        id: true,
        objectKey: true,
        originalFileName: true,
        contentType: true,
        size: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
      },
    });
  }

  async findForDeletion(id: string): Promise<StaticDeletionRecord | null> {
    const staticRecord = await this.prisma.static.findFirst({
      where: {
        id,
        deletedAt: null,
        objectKey: nonReportObjects,
      },
      select: {
        objectKey: true,
        StaticImageVariant: {
          select: {
            objectKey: true,
          },
        },
      },
    });
    if (!staticRecord) {
      return null;
    }

    return {
      objectKeys: [
        staticRecord.objectKey,
        ...staticRecord.StaticImageVariant.map(({ objectKey }) => objectKey),
      ],
    };
  }

  async softDelete(id: string): Promise<void> {
    const now = new Date();
    await this.prisma.static.updateMany({
      where: {
        id,
        deletedAt: null,
        objectKey: nonReportObjects,
      },
      data: {
        deletedAt: now,
        updatedAt: now,
      },
    });
  }

  async findImageVariant(
    staticId: string,
    variant: 'SMALL' | 'MEDIUM',
  ): Promise<StaticImageVariantRecord | null> {
    const records = await this.prisma.$queryRaw<StaticImageVariantRecord[]>(Prisma.sql`
      SELECT
        "objectKey",
        "contentType",
        "size",
        "width",
        "height"
      FROM "StaticImageVariant"
      WHERE "staticId" = ${staticId}::uuid
        AND "variant" = ${variant}::"StaticImageVariantType"
      LIMIT 1
    `);
    return records[0] ?? null;
  }


  // Release, channel, beta pointer and owner in one read, so the gate decides consistently.
  async findPackageReleaseContext(staticId: string): Promise<PackageReleaseContext | null> {
    const rows = await this.prisma.$queryRaw<PackageReleaseContext[]>`
      SELECT
        pr.id            AS "releaseId",
        pr.type          AS "releaseType",
        pr."productId",
        p."betaReleaseId",
        pa."userId"      AS "ownerUserId"
      FROM "ProductRelease" pr
      JOIN "Product" p ON p.id = pr."productId"
      JOIN "PublisherAccount" pa ON pa.id = p."publisherAccountId"
      WHERE pr."packageStaticId" = ${staticId}::uuid
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  // Asked on every file download, so it stays single-table: only a private answer is worth
  // the three-way join above.
  async findPackageReleaseChannel(
    staticId: string,
  ): Promise<{ productId: string; releaseType: ReleaseChannelValue } | null> {
    const rows = await this.prisma.$queryRaw<
      { productId: string; releaseType: ReleaseChannelValue }[]
    >`
      SELECT "productId", type AS "releaseType"
      FROM "ProductRelease"
      WHERE "packageStaticId" = ${staticId}::uuid
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async hardDelete(id: string): Promise<void> {
    await this.prisma.static.deleteMany({
      where: {
        id,
        objectKey: nonReportObjects,
      },
    });
  }
}

export type PackageReleaseContext = {
  releaseId: string;
  releaseType: ReleaseChannelValue;
  productId: string;
  betaReleaseId: string | null;
  ownerUserId: string;
};
