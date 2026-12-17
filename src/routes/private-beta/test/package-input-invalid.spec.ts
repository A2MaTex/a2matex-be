/**
 * The live failure of 2026-12-17, and the two things that made it silent.
 *
 * A private beta declared minimumRuntimeVersion 0.0.0 while its compiled Runtime IR needed
 * 0.4.0, so the packager refused it. The refusal was thrown, the build service treats a
 * thrown error as transient, and the release sat at BUILDING with no email until someone
 * went looking.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../shared/constants/system.constant.ts', () => ({
  SUCCESS_RESPONSE_MESSAGE: 'ok', DEFAULT_PAGE: 1, DEFAULT_LIMIT: 10, MAX_LIMIT: 100,
}));
// The build service reaches the email service and, through it, config.ts — which calls
// process.exit(1) when the environment is not set. CI has no .env.
vi.mock('../../../shared/config.ts', () => ({
  default: { EMAIL_FROM: 'test@a2matex.test', RESEND_API_KEY: 'test', API_PREFIX: 'api/v1' },
}));

import { BuildFailureCode, BuildOutcome } from '../../../shared/constants/product-release.constant.ts';
import {
  PRIVATE_BETA_MIN_LAUNCHER_VERSION,
  PRIVATE_BETA_MIN_RUNTIME_VERSION,
} from '../private-beta.constant.ts';
import { PackageInputInvalidError } from '../../product-release/services/package-input-invalid.error.ts';
import { ProjectReleaseService } from '../../product-release/services/product-release-build.service.ts';
import { isRuntimeVersionCompatible } from '../../node-catalog/node-catalog.util.ts';

const notifyBuildFailed = vi.fn();
const notifyReady = vi.fn();
const findById = vi.fn();
const findBySubmissionId = vi.fn();
const create = vi.fn();
const update = vi.fn();
const buildPackage = vi.fn();

function service() {
  return new ProjectReleaseService(
    { buildPackage } as never,
    { findById } as never,
    { findBySubmissionId, create, update } as never,
    {} as never,
    {} as never,
    { notifyReady, notifyBuildFailed } as never,
  );
}

const SUB = '44444444-4444-4444-8444-444444444444';
const REL = '55555555-5555-4555-8555-555555555555';
const body = { submissionId: SUB, createdById: 'u' } as never;

describe('đầu vào không thể đóng gói', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    notifyBuildFailed.mockResolvedValue(undefined);
    notifyReady.mockResolvedValue(undefined);
    update.mockResolvedValue(undefined);
    findBySubmissionId.mockResolvedValue(null);
    create.mockResolvedValue({ id: REL });
    findById.mockResolvedValue({
      id: SUB, status: 'APPROVED', scanStatus: 'PASSED', runtimeIr: {}, contentHash: 'x',
      productId: 'p', type: 'PRIVATE',
      releaseRequest: { version: '0.0.1-beta.2', minimumLauncherVersion: '1.0.0', minimumRuntimeVersion: '1.0.0' },
      productSnapshot: { slug: 'call-external-api' },
    });
  });

  // Trước bản vá: RETRY, không thư, release kẹt BUILDING.
  it('trả INVALID chứ không RETRY, và gửi thư "đóng gói hỏng"', async () => {
    buildPackage.mockRejectedValue(new PackageInputInvalidError('Invalid network-enabled Runtime IR metadata'));
    await expect(service().build(body)).resolves.toBe(BuildOutcome.INVALID);
    expect(notifyBuildFailed).toHaveBeenCalledWith(SUB);
    expect(notifyReady).not.toHaveBeenCalled();
  });

  it('đẩy bản phát hành sang BUILD_FAILED để Studio thôi quay vòng', async () => {
    buildPackage.mockRejectedValue(new PackageInputInvalidError('x'));
    await service().build(body);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'BUILD_FAILED',
        buildFailureCode: BuildFailureCode.PACKAGE_INPUT_INVALID,
      }),
      REL,
    );
  });

  // Lỗi hạ tầng vẫn phải đi đường cũ: thử lại là có ích.
  it('lỗi KHÁC vẫn là RETRY, không thư, không đổi trạng thái', async () => {
    buildPackage.mockRejectedValue(new Error('kho lưu trữ sập'));
    await expect(service().build(body)).resolves.toBe(BuildOutcome.RETRY);
    expect(notifyBuildFailed).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

describe('mặc định phiên bản tối thiểu của bản dùng thử', () => {
  // 0.0.0 là giá trị đã làm hỏng bản dựng ngày 17/12 trên môi trường thật.
  it('không còn là 0.0.0', () => {
    expect(PRIVATE_BETA_MIN_RUNTIME_VERSION).not.toBe('0.0.0');
    expect(PRIVATE_BETA_MIN_LAUNCHER_VERSION).not.toBe('0.0.0');
  });

  it('đủ cao cho yêu cầu runtime của node mạng (0.4.0 thật trên live)', () => {
    expect(isRuntimeVersionCompatible(PRIVATE_BETA_MIN_RUNTIME_VERSION, '0.4.0')).toBe(true);
  });

  it('và 0.0.0 thì KHÔNG đủ — đây chính là lỗi đã xảy ra', () => {
    expect(isRuntimeVersionCompatible('0.0.0', '0.4.0')).toBe(false);
  });
});
