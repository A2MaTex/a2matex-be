import { UnprocessableEntityException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { StaticService } from '../static.service.ts';
import type { ObjectStorageProvider } from '../../infrastructure/storage/object-storage.interface.ts';
import type { StaticRepository } from '../../repositories/static.repo.ts';
import type { TransactionService } from '../transaction.service.ts';
import type { UploadSessionRepository } from '../../repositories/upload-session.repo.ts';

const MiB = 1024 * 1024;

// A 6 MiB installer uploaded in two parts: 5 MiB + 1 MiB.
const STORED_PARTS = [
  { PartNumber: 1, ETag: '"etag-1"', Size: 5 * MiB },
  { PartNumber: 2, ETag: '"etag-2"', Size: 1 * MiB },
];
const CLIENT_PARTS = [
  { partNumber: 1, etag: '"etag-1"' },
  { partNumber: 2, etag: '"etag-2"' },
];

function setup(storedParts: typeof STORED_PARTS) {
  const storage = {
    listParts: vi.fn().mockResolvedValue(storedParts),
    completeMultipartUpload: vi.fn().mockResolvedValue(undefined),
    abortMultipartUpload: vi.fn().mockResolvedValue(undefined),
  };
  const statics = {
    create: vi.fn(async (row: { id: string; originalFileName: string; size: bigint }) => row),
  };
  const sessions = {
    getById: vi.fn().mockResolvedValue({
      id: 'session-1',
      fileKey: 'launcher/releases/setup.exe',
      uploadId: 'upload-1',
      originalName: 'Setup.exe',
      contentType: 'application/x-msdownload',
      size: 6 * MiB,
    }),
    endSession: vi.fn().mockResolvedValue(undefined),
    abortSession: vi.fn().mockResolvedValue(undefined),
  };
  const service = new StaticService(
    storage as unknown as ObjectStorageProvider,
    statics as unknown as StaticRepository,
    {} as TransactionService,
    sessions as unknown as UploadSessionRepository,
  );
  return { service, storage, statics, sessions };
}

describe('StaticService.completeMultipartUpload (DEF-024)', () => {
  it('completes when every part is stored and the sizes add up to the session size', async () => {
    const { service, storage, sessions } = setup(STORED_PARTS);
    await expect(
      service.completeMultipartUpload({ sessionId: 'session-1', parts: CLIENT_PARTS }),
    ).resolves.toMatchObject({ originalFileName: 'Setup.exe', size: 6 * MiB });
    expect(storage.completeMultipartUpload).toHaveBeenCalledTimes(1);
    expect(sessions.endSession).toHaveBeenCalledWith('session-1');
  });

  it('rejects with 422 when a part is missing, even if the client lists only the stored parts', async () => {
    const { service, storage, statics, sessions } = setup([STORED_PARTS[0]]);
    await expect(
      service.completeMultipartUpload({ sessionId: 'session-1', parts: [CLIENT_PARTS[0]] }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
    expect(statics.create).not.toHaveBeenCalled();
    // The session stays open so the missing part can still be uploaded.
    expect(sessions.abortSession).not.toHaveBeenCalled();
  });

  it('rejects with 422 when the client part list does not match storage', async () => {
    const { service, storage } = setup(STORED_PARTS);
    await expect(
      service.completeMultipartUpload({
        sessionId: 'session-1',
        parts: [CLIENT_PARTS[0], { partNumber: 2, etag: '"other"' }],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      service.completeMultipartUpload({ sessionId: 'session-1', parts: [CLIENT_PARTS[0]] }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
  });
});
