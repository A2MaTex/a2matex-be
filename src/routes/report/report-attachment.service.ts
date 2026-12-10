import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  REPORT_ATTACHMENT_PREFIX,
  STATIC_IMAGE_MAX_INPUT_PIXELS,
} from '../../shared/constants/storage.constant.ts';
import {
  OBJECT_STORAGE_PROVIDER,
  type ObjectStorageProvider,
} from '../../shared/infrastructure/storage/object-storage.interface.ts';
import { StaticRepository } from '../../shared/repositories/static.repo.ts';
import { PrismaService } from '../../shared/services/prisma.service.ts';
import { buildStaticObjectKey } from '../../shared/utils/utils.ts';
import { REPORT_MAX_IMAGE_BYTES } from './report.dto.ts';
import { reportError } from './report.error.ts';

const allowedContentTypes = ['image/jpeg', 'image/png', 'image/webp'];
const SIGNED_IMAGE_TTL_SECONDS = 300;

@Injectable()
export class ReportAttachmentService {
  constructor(
    @Inject(OBJECT_STORAGE_PROVIDER) private readonly storage: ObjectStorageProvider,
    @Inject(StaticRepository) private readonly staticRepo: StaticRepository,
    @Inject(PrismaService) private readonly prismaService: PrismaService,
  ) {}

  async upload(uploaderId: string, file: { buffer: Buffer; mimetype: string } | undefined) {
    const size = file?.buffer.length ?? 0;
    const contentType = file?.mimetype.toLowerCase();
    if (
      !file ||
      !contentType ||
      !allowedContentTypes.includes(contentType) ||
      size < 1 ||
      size > REPORT_MAX_IMAGE_BYTES
    ) {
      throw reportError('INVALID_REPORT_IMAGES');
    }

    const metadata = await sharp(file.buffer)
      .metadata()
      .catch(() => undefined);
    if (
      !metadata?.width ||
      !metadata.height ||
      metadata.width * metadata.height > STATIC_IMAGE_MAX_INPUT_PIXELS ||
      `image/${metadata.format}` !== contentType
    ) {
      throw reportError('INVALID_REPORT_IMAGES');
    }

    const id = randomUUID();
    const objectKey = this.objectKey(uploaderId, id);
    await this.storage.uploadFile({ objectKey, contentType, body: file.buffer, size });
    // A report image becomes attachable only after its object upload succeeds.
    await this.staticRepo.create({
      id,
      objectKey,
      contentType,
      size: BigInt(size),
      originalFileName: `report-image.${metadata.format}`,
    });
    return { staticId: id };
  }

  async assertOwnedImages(uploaderId: string, imageIds: string[]) {
    if (imageIds.length === 0) return;
    const matched = await this.prismaService.getClient().static.count({
      where: {
        id: { in: imageIds },
        objectKey: { in: imageIds.map((id) => this.objectKey(uploaderId, id)) },
        deletedAt: null,
        contentType: { in: allowedContentTypes },
        size: { gt: 0, lte: REPORT_MAX_IMAGE_BYTES },
      },
    });
    if (matched !== imageIds.length) throw reportError('INVALID_REPORT_IMAGES');
  }

  // The caller authorizes the report before supplying its uploader and stored image IDs.
  async signImages(uploaderId: string, imageIds: string[]) {
    if (imageIds.length === 0) return [];
    const keys = new Map(imageIds.map((id) => [id, this.objectKey(uploaderId, id)]));
    const files = await this.prismaService.getClient().static.findMany({
      where: { id: { in: imageIds }, objectKey: { in: [...keys.values()] }, deletedAt: null },
      select: { id: true, objectKey: true, originalFileName: true },
    });
    const byId = new Map(files.map((file) => [file.id, file]));
    const expiresAt = new Date(Date.now() + SIGNED_IMAGE_TTL_SECONDS * 1000);
    return Promise.all(
      imageIds.flatMap((staticId) => {
        const file = byId.get(staticId);
        if (!file || keys.get(staticId) !== file.objectKey) return [];
        return [
          this.storage
            .getDownloadUrl(file.objectKey, file.originalFileName, {
              inline: true,
              expiresIn: SIGNED_IMAGE_TTL_SECONDS,
            })
            .then((url) => ({ staticId, url, expiresAt })),
        ];
      }),
    );
  }

  private objectKey(uploaderId: string, staticId: string) {
    return buildStaticObjectKey(
      staticId,
      `${REPORT_ATTACHMENT_PREFIX}/${uploaderId.toLowerCase()}`,
    );
  }
}
