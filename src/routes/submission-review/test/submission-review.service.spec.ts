import { readFileSync } from 'node:fs';
import { SubmissionReviewService } from '../submission-review.service.ts';
import { SubmissionReviewDecision } from '../submission-review.constant.ts';
import {
  SubmissionScanIncompleteException,
  SubmissionScanFailedException,
  SubmissionReviewConflictException,
  SubmissionSelfReviewForbiddenException,
} from '../submission-review.error.ts';
import { SubmissionAccessDeniedException } from '../../submission/submission.error.ts';
import { WorkflowCompilerService } from '../../workflow-compiler/workflow-compiler.service.ts';
import { BASIC_NODE_DEFINITIONS } from '../../node-catalog/definitions/basic-node-definitions.ts';

vi.mock('../submission-review.repo.ts', () => ({
  SubmissionReviewRepo: class SubmissionReviewRepo {},
}));
vi.mock('../../../shared/services/email.service.tsx', () => ({
  EmailService: class EmailService {},
}));
vi.mock('../../../shared/services/transaction.service.ts', () => ({
  TransactionService: class TransactionService {},
}));
vi.mock('../../workflow-compiler/workflow-compiler.repo.ts', () => ({
  WorkflowCompilerRepo: class WorkflowCompilerRepo {},
}));
vi.mock('../../../shared/constants/system.constant.ts', () => ({
  SUCCESS_RESPONSE_MESSAGE: 'Success',
}));

const fixture = JSON.parse(
  readFileSync(
    new URL('../../workflow-validation/test/fixtures/call-api-parity.json', import.meta.url),
    'utf8',
  ),
);
const SUBMISSION_ID = '11111111-1111-4111-8111-111111111111';
const PUBLISHER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';

function setup() {
  const compiled = new WorkflowCompilerService({} as never).compileWorkflow(
    fixture.editorGraph,
    fixture.inputSchema,
    BASIC_NODE_DEFINITIONS,
  );
  if (!compiled.success) throw new Error('Call API fixture must compile');
  const identity = {
    id: SUBMISSION_ID,
    productId: SUBMISSION_ID,
    createdById: PUBLISHER_ID,
    status: 'READY_FOR_REVIEW',
  };
  const target = {
    ...identity,
    scanStatus: 'PASSED',
    hasScanResult: true,
    hasFinalizedRevision: true,
    reviewedAt: null as Date | null,
    reviewFeedback: null as unknown,
    runtimeIr: compiled.runtimeIr,
    capabilityManifest: {
      capabilities: compiled.runtimeIr.requiredCapabilities,
      networkRequirements: compiled.runtimeIr.networkRequirements,
    },
  };
  let committed = false;
  let callbacks: Array<() => Promise<unknown>> = [];
  const repo = {
    getIdentity: vi.fn(async () => identity),
    lockProductForApproval: vi.fn(async () => ({
      productStatus: 'DRAFT',
      publisherStatus: 'ACTIVE',
      publisherDeletedAt: null,
    })),
    lockSubmissionForReview: vi.fn(async () => target),
    applyDecision: vi.fn(async (data: { status: string; reviewedAt: Date; feedback: unknown }) => {
      target.status = identity.status = data.status;
      target.reviewedAt = data.reviewedAt;
      target.reviewFeedback = data.feedback;
      return 1;
    }),
    getNotificationTarget: vi.fn(async () => ({
      email: 'publisher@example.com',
      productName: 'Test',
      submissionNumber: 1,
    })),
  };
  const queue = {
    publish: vi.fn(async () => {
      expect(committed).toBe(true);
    }),
  };
  const transaction = {
    runInTransaction: vi.fn(async (work: () => Promise<unknown>) => {
      callbacks = [];
      committed = false;
      const value = await work();
      committed = true;
      for (const callback of callbacks) await callback();
      return value;
    }),
    afterCommit: vi.fn(async (callback: () => Promise<unknown>) => {
      callbacks.push(callback);
    }),
  };
  const email = { sendSubmissionReviewResult: vi.fn(async () => ({})) };
  const service = new SubmissionReviewService(
    repo as never,
    queue as never,
    email as never,
    { current: undefined } as never,
    transaction as never,
  );
  const approve = () =>
    service.decide({
      submissionId: SUBMISSION_ID,
      data: { decision: 'APPROVE' },
      userId: ADMIN_ID,
      scopes: [null],
    });
  const invalidate = () => {
    target.capabilityManifest.networkRequirements = {
      schemaVersion: 1,
      destinations: [{ origin: 'https://changed.example.com', uploadsArtifacts: true }],
    };
  };
  return { service, repo, queue, target, identity, transaction, approve, invalidate };
}

describe('T40 review approval guard', () => {
  it('approves valid disclosure, publishes only after commit and replays the identical message without another write', async () => {
    const test = setup();
    await expect(test.approve()).resolves.toEqual({ message: 'Success' });
    await test.approve();
    expect(test.repo.applyDecision).toHaveBeenCalledTimes(1);
    expect(test.queue.publish).toHaveBeenCalledTimes(2);
    expect(test.queue.publish.mock.calls[0]).toEqual(test.queue.publish.mock.calls[1]);
  });

  it('blocks invalid initial approval and approval replay before mutations or publication', async () => {
    for (const replay of [false, true]) {
      const test = setup();
      test.invalidate();
      if (replay) {
        test.target.status = test.identity.status = 'APPROVED';
        test.target.reviewedAt = new Date();
      }
      await expect(test.approve()).rejects.toBe(SubmissionScanIncompleteException);
      expect(test.repo.applyDecision).not.toHaveBeenCalled();
      expect(test.transaction.afterCommit).not.toHaveBeenCalled();
      expect(test.queue.publish).not.toHaveBeenCalled();
    }
  });

  it('preserves legacy no-network approvals and failed-scan rejection/change decisions', async () => {
    const legacy = setup();
    Object.assign(legacy.target, {
      capabilityManifest: { capabilities: [] },
      runtimeIr: { nodes: [] },
    });
    await expect(legacy.approve()).resolves.toBeDefined();
    for (const decision of [
      SubmissionReviewDecision.REJECT,
      SubmissionReviewDecision.REQUEST_CHANGES,
    ]) {
      const test = setup();
      test.invalidate();
      test.target.scanStatus = 'FAILED_COMPILATION';
      await expect(test.approve()).rejects.toBe(SubmissionScanFailedException);
      await expect(
        test.service.decide({
          submissionId: SUBMISSION_ID,
          data: { decision, feedback: { summary: 'Please correct the workflow' } },
          userId: ADMIN_ID,
          scopes: [null],
        }),
      ).resolves.toBeDefined();
      expect(test.queue.publish).not.toHaveBeenCalled();
    }
  });

  it('keeps permission, self-review and conflicting-feedback guards', async () => {
    const test = setup();
    await expect(
      test.service.decide({
        submissionId: SUBMISSION_ID,
        data: { decision: 'APPROVE' },
        userId: ADMIN_ID,
        scopes: [],
      }),
    ).rejects.toBe(SubmissionAccessDeniedException);
    await expect(
      test.service.decide({
        submissionId: SUBMISSION_ID,
        data: { decision: 'APPROVE' },
        userId: PUBLISHER_ID,
        scopes: [null],
      }),
    ).rejects.toBe(SubmissionSelfReviewForbiddenException);
    await test.approve();
    await expect(
      test.service.decide({
        submissionId: SUBMISSION_ID,
        data: { decision: 'APPROVE', feedback: { summary: 'Changed feedback' } },
        userId: ADMIN_ID,
        scopes: [null],
      }),
    ).rejects.toBe(SubmissionReviewConflictException);
    expect(test.repo.applyDecision).toHaveBeenCalledTimes(1);
  });
});
