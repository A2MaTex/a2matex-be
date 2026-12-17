import { readFileSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { ProjectReleaseService } from '../services/product-release-build.service.ts';
import {
  BuildFailureCode,
  BuildOutcome,
} from '../../../shared/constants/product-release.constant.ts';
import { WorkflowCompilerService } from '../../workflow-compiler/workflow-compiler.service.ts';
import { BASIC_NODE_DEFINITIONS } from '../../node-catalog/definitions/basic-node-definitions.ts';
import type { ProductReleaseRepository } from '../../../shared/repositories/product-release.repo.ts';

vi.mock('../../private-beta/build-notification.service.ts', () => ({
  PrivateBetaBuildNotifier: class PrivateBetaBuildNotifier {},
}));
vi.mock('../services/product-release-package.service.ts', () => ({
  ProductReleasePackageService: class ProductReleasePackageService {},
}));
vi.mock('../../../shared/repositories/submission.repo.ts', () => ({
  SubmissionRepository: class SubmissionRepository {},
}));
vi.mock('../../../shared/repositories/product-release.repo.ts', () => ({
  ProductReleaseRepository: class ProductReleaseRepository {},
}));
vi.mock('../../../shared/services/static.service.ts', () => ({
  StaticService: class StaticService {},
}));
vi.mock('../../../shared/services/transaction.service.ts', () => ({
  TransactionService: class TransactionService {},
}));
vi.mock('../../workflow-compiler/workflow-compiler.repo.ts', () => ({
  WorkflowCompilerRepo: class WorkflowCompilerRepo {},
}));

const fixture = JSON.parse(
  readFileSync(
    new URL('../../workflow-validation/test/fixtures/call-api-parity.json', import.meta.url),
    'utf8',
  ),
);
const SUBMISSION_ID = '11111111-1111-4111-8111-111111111111';
const RELEASE_ID = '22222222-2222-4222-8222-222222222222';
const STATIC_ID = '33333333-3333-4333-8333-333333333333';

function setup() {
  const compiled = new WorkflowCompilerService({} as never).compileWorkflow(
    fixture.editorGraph,
    fixture.inputSchema,
    BASIC_NODE_DEFINITIONS,
  );
  if (!compiled.success) throw new Error('Call API fixture must compile');
  const submission = {
    id: SUBMISSION_ID,
    productId: SUBMISSION_ID,
    status: 'APPROVED',
    scanStatus: 'PASSED',
    contentHash: 'a'.repeat(64),
    runtimeIr: compiled.runtimeIr,
    capabilityManifest: {
      capabilities: compiled.runtimeIr.requiredCapabilities,
      networkRequirements: compiled.runtimeIr.networkRequirements,
    },
    productSnapshot: { slug: 'test' },
    inputSchema: fixture.inputSchema,
    releaseRequest: {
      version: '1.0.0',
      minimumLauncherVersion: '0.1.0',
      minimumRuntimeVersion: '0.4.0',
    },
  };
  const release = {
    id: RELEASE_ID,
    status: 'BUILDING',
    packageStaticId: null as string | null,
    publishedAt: null as Date | null,
  };
  const packageBuffer = Buffer.from('controlled-test-package');
  const packages = {
    buildPackage: vi.fn(async () => ({
      packageBuffer,
      packageHash: 'b'.repeat(64),
      packageSize: packageBuffer.length,
      contentNonce: Buffer.alloc(12),
      wrappedKey: Buffer.alloc(48),
      contentKeyNonce: Buffer.alloc(12),
    })),
  };
  const submissions = { findById: vi.fn(async () => submission) };
  const releases = {
    findBySubmissionId: vi.fn(async () => null as typeof release | null),
    create: vi.fn(async () => ({ id: RELEASE_ID })),
    lockForReservation: vi.fn(async () => release),
    update: vi.fn(async (data: { packageStaticId?: string }) => {
      Object.assign(release, data);
    }),
    lockProductForPublication: vi.fn(async () => ({
      productStatus: 'DRAFT',
      publisherStatus: 'ACTIVE',
      publisherDeletedAt: null,
    })),
    lockBuildingForPublication: vi.fn(async () => release),
    markPublished: vi.fn(async () => {
      release.status = 'PUBLISHED';
      return 1;
    }),
  } satisfies Partial<Record<keyof ProductReleaseRepository, unknown>>;
  const statics = {
    reserveFile: vi.fn(async () => ({
      id: STATIC_ID,
      objectKey: 'product-releases/controlled.a2m',
    })),
    uploadReservedFile: vi.fn(async () => {}),
    verifyUploadedObject: vi.fn(async () => {}),
    getReservedFile: vi.fn(async () => ({
      id: STATIC_ID,
      objectKey: 'product-releases/controlled.a2m',
      contentType: 'application/zip',
      size: BigInt(packageBuffer.length),
    })),
    removeReservedFile: vi.fn(async () => {}),
    deleteReservedObject: vi.fn(async () => {}),
  };
  const transactions = { runInTransaction: vi.fn(async (work: () => Promise<unknown>) => work()) };
  const service = new ProjectReleaseService(
    packages as never,
    submissions as never,
    releases as never,
    statics as never,
    transactions as never,
    {
      notifyReady: vi.fn().mockResolvedValue(undefined),
      notifyBuildFailed: vi.fn().mockResolvedValue(undefined),
    } as never,
  );
  const build = () => service.build({ submissionId: SUBMISSION_ID, createdById: SUBMISSION_ID });
  return { build, submission, release, releases, packages, statics, transactions };
}

describe('T40 pre-build network guard', () => {
  it('publishes consistent evidence and keeps the already-published fast path without another upload', async () => {
    const test = setup();
    await expect(test.build()).resolves.toBe(BuildOutcome.COMPLETED);
    expect(test.packages.buildPackage).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeIr: test.submission.runtimeIr }),
    );
    expect(test.releases.markPublished).toHaveBeenCalledTimes(1);
    test.releases.findBySubmissionId.mockResolvedValue(test.release);
    test.submission.capabilityManifest.networkRequirements = undefined;
    await expect(test.build()).resolves.toBe(BuildOutcome.COMPLETED);
    expect(test.packages.buildPackage).toHaveBeenCalledTimes(1);
    expect(test.statics.uploadReservedFile).toHaveBeenCalledTimes(1);
  });

  it('rejects mismatched new/retried builds before candidate creation, encryption or storage work, logging only fixed context', async () => {
    const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    try {
      for (const retry of [false, true]) {
        const test = setup();
        test.submission.capabilityManifest.networkRequirements = {
          schemaVersion: 1,
          destinations: [
            { origin: 'https://private-disclosure.example.com', uploadsArtifacts: true },
          ],
        };
        if (retry) {
          test.release.status = 'BUILD_FAILED';
          test.releases.findBySubmissionId.mockResolvedValue(test.release);
        }
        await expect(test.build()).resolves.toBe(BuildOutcome.INVALID);
        expect(test.releases.create).not.toHaveBeenCalled();
        expect(test.releases.update).not.toHaveBeenCalled();
        expect(test.packages.buildPackage).not.toHaveBeenCalled();
        expect(test.statics.reserveFile).not.toHaveBeenCalled();
        expect(test.statics.uploadReservedFile).not.toHaveBeenCalled();
        expect(test.transactions.runInTransaction).not.toHaveBeenCalled();
      }
      expect(JSON.stringify(logger.mock.calls)).toContain(
        BuildFailureCode.NETWORK_REQUIREMENTS_INVALID,
      );
      expect(JSON.stringify(logger.mock.calls)).not.toContain(
        'https://private-disclosure.example.com',
      );
    } finally {
      logger.mockRestore();
    }
  });

  it('preserves non-network builds and blocks an unpassed scan before side effects', async () => {
    const legacy = setup();
    Object.assign(legacy.submission, {
      capabilityManifest: { capabilities: [] },
      runtimeIr: { nodes: [] },
    });
    await expect(legacy.build()).resolves.toBe(BuildOutcome.COMPLETED);
    const invalid = setup();
    invalid.submission.scanStatus = 'FAILED_COMPILATION';
    await expect(invalid.build()).resolves.toBe(BuildOutcome.INVALID);
    expect(invalid.packages.buildPackage).not.toHaveBeenCalled();
    expect(invalid.releases.create).not.toHaveBeenCalled();
  });
});
