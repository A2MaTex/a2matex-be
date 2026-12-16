import {
  HttpException,
  Inject,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID, type KeyObject } from 'node:crypto';
import { ReleaseChannel } from '../../shared/constants/release-channel.constant.ts';
import canonicalize from 'canonicalize';
import envConfig from '../../shared/config.ts';
import {
  AuthorizationOperation,
  AuthorizationRequestState,
  EXECUTION_AUTHORIZATION_BODY_MAX_BYTES,
  EXECUTION_AUTHORIZATION_MILLISECONDS_PER_SECOND as SECOND,
  EXECUTION_AUTHORIZATION_LIFETIME_DIVISOR,
  EXECUTION_LEASE_MIN_SECONDS,
  EXECUTION_LEASE_INITIAL_SEQUENCE,
  EXECUTION_LEASE_MAX_SEQUENCE,
  EXECUTION_KEY_ENVELOPE_ALGORITHM,
} from '../../shared/constants/execution-authorization.constant.ts';
import { TransactionContext } from '../../shared/infrastructure/database/transaction/transaction-context.ts';
import { ProductLockRepository } from '../../shared/repositories/product-lock.repo.ts';
import { ProductReleaseRepository } from '../../shared/repositories/product-release.repo.ts';
import { SharedUserRepository } from '../../shared/repositories/shared-user.repo.ts';
import { TransactionService } from '../../shared/services/transaction.service.ts';
import { KeyService } from '../../shared/services/key.service.ts';
import {
  WRAPPED_CONTENT_KEY_BYTES,
  AES_GCM_NONCE_BYTES,
} from '../../shared/constants/key.constant.ts';
import { isUniqueConstraintPrismaError } from '../../shared/utils/prisma.ts';
import { EntitlementService } from '../entitlement/entitlement.service.ts';
import { ProductPackageUnavailableException } from '../product/product.error.ts';
import {
  PRODUCT_RELEASE_ENCRYPTION_ALGORITHM,
  ProductReleaseStatus,
} from '../../shared/constants/product-release.constant.ts';
import {
  AuthorizationRequestConflictException,
  ExecutionAuthorizationDeniedException,
  ExecutionAuthorizationExpiredException,
  ExecutionAuthorizationUnavailableException,
} from './execution-authorization.error.ts';
import {
  AuthorizationId,
  InitialAuthorizationRequest,
  ReauthorizationRequest,
  RenewalAuthorizationRequest,
  type InitialAuthorizationRequestType,
  type InitialLeaseResult,
  type ReauthorizationRequestType,
  type KeyEnvelopeType,
  type LeaseGrant,
  type RenewalAuthorizationRequestType,
  type RenewalLeaseResult,
} from './execution-authorization.model.ts';
import {
  ExecutionAuthorizationRepo,
  type LeaseRow,
  type ReceiptRow,
} from './execution-authorization.repo.ts';
import { claimsForGrant, ExecutionAuthorizationSigner } from './execution-authorization.signer.ts';

type ReleaseKey = { wrappedKey: Buffer; contentKeyNonce: Buffer; algorithm: string };
type Prepared = { grant: LeaseGrant; receiptId: string; replayed: boolean };
type Access = NonNullable<Awaited<ReturnType<EntitlementService['lockForAuthorization']>>>;
type PackageBinding = Pick<
  InitialAuthorizationRequestType,
  'productId' | 'releaseId' | 'packageHash'
>;
type SessionBinding = PackageBinding &
  Pick<InitialAuthorizationRequestType, 'runtimeSessionId' | 'runtimeKeyThumbprint'>;
type PreparedRenewal = Prepared & { base: LeaseRow };
type PreparedReauthorization = PreparedRenewal & { releaseKey: ReleaseKey };
type ReauthorizationOperation = {
  userId: string;
  request: ReauthorizationRequestType;
  fingerprint: string;
  owner: string;
  stage: string;
};
type RenewalOperation = {
  userId: string;
  binding: SessionBinding;
  discovered: LeaseRow;
  request: RenewalAuthorizationRequestType;
  fingerprint: string;
  owner: string;
  stage: string;
};

@Injectable()
export class ExecutionAuthorizationService {
  private readonly logger = new Logger(ExecutionAuthorizationService.name);
  constructor(
    @Inject(ExecutionAuthorizationRepo) private readonly repo: ExecutionAuthorizationRepo,
    @Inject(ExecutionAuthorizationSigner) private readonly signer: ExecutionAuthorizationSigner,
    @Inject(TransactionService) private readonly transactionService: TransactionService,
    @Inject(TransactionContext) private readonly transactionContext: TransactionContext,
    @Inject(SharedUserRepository) private readonly users: SharedUserRepository,
    @Inject(ProductLockRepository) private readonly products: ProductLockRepository,
    @Inject(ProductReleaseRepository) private readonly releases: ProductReleaseRepository,
    @Inject(EntitlementService) private readonly entitlements: EntitlementService,
    @Inject(KeyService) private readonly keys: KeyService,
  ) {}

  async issueInitial(input: { userId: string; data: unknown }): Promise<InitialLeaseResult> {
    const started = performance.now();
    const owner = randomUUID();
    let pending: Prepared | undefined;
    let requestId: string | undefined;
    let operation = 'validate_authorization_request';
    try {
      if (this.transactionContext.hasTransaction())
        throw ExecutionAuthorizationUnavailableException;
      this.signer.activeKeyId();
      const parsed = InitialAuthorizationRequest.safeParse(input.data);
      if (!parsed.success || !AuthorizationId.safeParse(input.userId).success) {
        throw new UnprocessableEntityException(
          parsed.success
            ? [{ path: 'userId', message: 'Invalid authenticated identity' }]
            : parsed.error.issues.map((issue) => ({
                message: issue.message,
                path: issue.path.join('.'),
              })),
        );
      }
      const request = parsed.data;
      requestId = request.requestId;
      const normalized = canonicalize(request)!;
      if (Buffer.byteLength(normalized) > EXECUTION_AUTHORIZATION_BODY_MAX_BYTES)
        throw new UnprocessableEntityException('Error.InvalidExecutionAuthorization');
      const fingerprint = createHash('sha256').update(normalized).digest('hex');
      // Classify changed retained requests before a new body can select another resource.
      const remembered = await this.repo.findReceipt(input.userId, request.requestId);
      if (remembered) this.matchReceipt(remembered, fingerprint);
      operation = 'validate_runtime_key';
      const runtimeKey = this.signer.validateRuntimeKey(request);
      operation = 'reserve_authorization';
      const prepared = await this.transactionService.runInTransaction(async () => {
        const access = await this.eligibility(input.userId, request);
        const family = await this.repo.lockLease(request.executionId);
        const { receipt, now, inserted } = await this.reserveReceipt({
          userId: input.userId,
          requestId: request.requestId,
          fingerprint,
          owner,
          operation: AuthorizationOperation.START,
        });
        // A replay is resolved before START's family-absence guard.
        if (receipt.state === AuthorizationRequestState.COMMITTED) {
          this.replay(receipt, family, input.userId, request, access, now);
          return {
            grant: family!,
            receiptId: receipt.id,
            replayed: true,
            releaseKey: access.releaseKey,
          };
        }
        if (family) throw AuthorizationRequestConflictException;
        if (
          !inserted &&
          (!receipt.reservedUntil ||
            receipt.reservedUntil > now ||
            !(await this.repo.reclaim(receipt, owner, now)))
        ) {
          throw ExecutionAuthorizationUnavailableException;
        }
        return {
          grant: this.newGrant(input.userId, request, access, now),
          receiptId: receipt.id,
          replayed: false,
          releaseKey: access.releaseKey,
        };
      });
      if (!prepared.replayed) pending = prepared;
      operation = 'sign_execution_lease';
      const lease = this.signer.sign(claimsForGrant(prepared.grant), prepared.grant.signingKeyId);
      operation = 'wrap_release_key';
      const keyEnvelope = await this.wrapReleaseKey(
        prepared.grant,
        prepared.releaseKey,
        runtimeKey,
      );
      // Signing and key wrapping complete without holding any database transaction.
      operation = 'commit_authorization';
      const serverTime = await this.transactionService.runInTransaction(async () => {
        const access = await this.eligibility(input.userId, request);
        this.checkReleaseKey(prepared.releaseKey, access.releaseKey);
        const family = await this.repo.lockLease(request.executionId);
        const receipt = await this.repo.lockReceipt(input.userId, request.requestId);
        const now = await this.repo.now();
        this.matchReceipt(receipt, fingerprint);
        if (prepared.replayed) {
          this.replay(receipt, family, input.userId, request, access, now);
          if (
            canonicalize(claimsForGrant(family!)) !==
              canonicalize(claimsForGrant(prepared.grant)) ||
            family!.signingKeyId !== prepared.grant.signingKeyId
          )
            throw AuthorizationRequestConflictException;
        } else {
          if (family) throw AuthorizationRequestConflictException;
          if (
            receipt.state !== AuthorizationRequestState.RESERVED ||
            receipt.ownerToken !== owner ||
            !receipt.reservedUntil ||
            receipt.reservedUntil <= now
          )
            throw ExecutionAuthorizationUnavailableException;
          this.checkTime(prepared.grant, access, now, true);
          if (prepared.grant.entitlementId !== access.entitlementId)
            throw ExecutionAuthorizationDeniedException;
          await this.repo.insertFamily(prepared.grant);
          if (
            !(await this.repo.commit({ receiptId: receipt.id, owner, grant: prepared.grant, now }))
          )
            throw ExecutionAuthorizationUnavailableException;
        }
        return now.toISOString();
      });
      pending = undefined;
      return {
        requestId,
        executionId: request.executionId,
        leaseFamilyId: prepared.grant.id,
        leaseId: prepared.grant.currentLeaseId,
        sequence: prepared.grant.sequence,
        lease,
        keyEnvelope,
        serverTime,
        replayed: prepared.replayed,
      };
    } catch (error) {
      throw await this.failure(error, { pending, owner, operation, requestId, started });
    }
  }

  async reauthorize(input: { userId: string; data: unknown }): Promise<InitialLeaseResult> {
    const started = performance.now();
    const owner = randomUUID();
    let pending: PreparedReauthorization | undefined;
    let operation: ReauthorizationOperation | undefined;
    try {
      if (this.transactionContext.hasTransaction())
        throw ExecutionAuthorizationUnavailableException;
      this.signer.activeKeyId();
      const parsed = ReauthorizationRequest.safeParse(input.data);
      if (!parsed.success || !AuthorizationId.safeParse(input.userId).success)
        throw new UnprocessableEntityException('Error.InvalidExecutionAuthorization');
      const request = parsed.data;
      const normalized = canonicalize(request)!;
      if (Buffer.byteLength(normalized) > EXECUTION_AUTHORIZATION_BODY_MAX_BYTES)
        throw new UnprocessableEntityException('Error.InvalidExecutionAuthorization');
      operation = {
        userId: input.userId,
        request,
        fingerprint: createHash('sha256').update(normalized).digest('hex'),
        owner,
        stage: 'validate_reauthorization_request',
      };
      const remembered = await this.repo.findReceipt(input.userId, request.requestId);
      if (remembered)
        this.matchReceipt(remembered, operation.fingerprint, AuthorizationOperation.REAUTHORIZE);
      operation.stage = 'validate_reauthorization_key';
      const runtimeKey = this.signer.validateRuntimeKey(request);
      operation.stage = 'lookup_reauthorization_family';
      const discovered = await this.repo.findOwnedLease(
        input.userId,
        request.previousLeaseFamilyId,
      );
      this.reauthorizationIdentity(discovered, input.userId, request);
      operation.stage = 'reserve_reauthorization';
      const prepared = await this.prepareReauthorization(operation);
      if (!prepared.replayed) pending = prepared;
      operation.stage = 'sign_reauthorization';
      const lease = this.signer.sign(claimsForGrant(prepared.grant), prepared.grant.signingKeyId);
      operation.stage = 'wrap_reauthorization_key';
      const keyEnvelope = await this.wrapReleaseKey(
        prepared.grant,
        prepared.releaseKey,
        runtimeKey,
      );
      operation.stage = 'commit_reauthorization';
      const serverTime = await this.commitReauthorization(operation, prepared);
      pending = undefined;
      return {
        requestId: request.requestId,
        executionId: prepared.grant.executionId,
        leaseFamilyId: prepared.grant.id,
        leaseId: prepared.grant.currentLeaseId,
        sequence: prepared.grant.sequence,
        lease,
        keyEnvelope,
        serverTime,
        replayed: prepared.replayed,
      };
    } catch (error) {
      throw await this.failure(error, {
        pending,
        owner,
        operation: operation?.stage ?? 'validate_reauthorization_request',
        requestId: operation?.request.requestId,
        executionId: operation?.request.executionId,
        leaseFamilyId: operation?.request.previousLeaseFamilyId,
        sequence: pending?.base.sequence,
        started,
      });
    }
  }

  private prepareReauthorization(
    operation: ReauthorizationOperation,
  ): Promise<PreparedReauthorization> {
    const { userId, request, fingerprint, owner } = operation;
    return this.transactionService.runInTransaction(async () => {
      const access = await this.eligibility(userId, request);
      const family = await this.repo.lockLease(request.executionId);
      this.reauthorizationIdentity(family, userId, request);
      if (family.entitlementId !== access.entitlementId)
        throw ExecutionAuthorizationDeniedException;
      const { receipt, now, inserted } = await this.reserveReceipt({
        userId,
        requestId: request.requestId,
        fingerprint,
        owner,
        operation: AuthorizationOperation.REAUTHORIZE,
      });
      // Successful replay already rotated the session and made the grant active.
      if (receipt.state === AuthorizationRequestState.COMMITTED) {
        this.replay(receipt, family, userId, request, access, now);
        return {
          grant: family,
          base: family,
          receiptId: receipt.id,
          replayed: true,
          releaseKey: access.releaseKey,
        };
      }
      operation.stage = 'validate_reauthorization_base';
      this.reauthorizationBase(family, operation, now);
      if (
        !inserted &&
        (!receipt.reservedUntil ||
          receipt.reservedUntil > now ||
          !(await this.repo.reclaim(receipt, owner, now)))
      )
        throw ExecutionAuthorizationUnavailableException;
      const grant: LeaseGrant = {
        ...family,
        currentLeaseId: randomUUID(),
        sequence: family.sequence + 1,
        runtimeSessionId: request.runtimeSessionId,
        runtimeKeyThumbprint: request.runtimeKeyThumbprint,
        signingKeyId: this.signer.activeKeyId(),
        ...this.grantTime(access, now),
      };
      this.renewalTimes(family, grant);
      return {
        grant,
        base: family,
        receiptId: receipt.id,
        replayed: false,
        releaseKey: access.releaseKey,
      };
    });
  }

  private commitReauthorization(
    operation: ReauthorizationOperation,
    prepared: PreparedReauthorization,
  ): Promise<string> {
    const { userId, request, fingerprint, owner } = operation;
    return this.transactionService.runInTransaction(async () => {
      const access = await this.eligibility(userId, request);
      this.checkReleaseKey(prepared.releaseKey, access.releaseKey);
      const family = await this.repo.lockLease(request.executionId);
      this.reauthorizationIdentity(family, userId, request);
      if (
        family.entitlementId !== access.entitlementId ||
        prepared.grant.entitlementId !== access.entitlementId
      )
        throw ExecutionAuthorizationDeniedException;
      const receipt = await this.repo.lockReceipt(userId, request.requestId);
      const now = await this.repo.now();
      this.matchReceipt(receipt, fingerprint, AuthorizationOperation.REAUTHORIZE);
      if (prepared.replayed) {
        this.replay(receipt, family, userId, request, access, now);
        if (
          canonicalize(claimsForGrant(family)) !== canonicalize(claimsForGrant(prepared.grant)) ||
          family.signingKeyId !== prepared.grant.signingKeyId
        )
          throw AuthorizationRequestConflictException;
      } else {
        this.reauthorizationBase(family, operation, now);
        if (
          receipt.state !== AuthorizationRequestState.RESERVED ||
          receipt.ownerToken !== owner ||
          !receipt.reservedUntil ||
          receipt.reservedUntil <= now
        )
          throw ExecutionAuthorizationUnavailableException;
        this.checkTime(prepared.grant, access, now, true);
        this.renewalTimes(family, prepared.grant);
        if (!(await this.repo.advanceFamily(prepared.base, prepared.grant, now)))
          throw AuthorizationRequestConflictException;
        if (!(await this.repo.commit({ receiptId: receipt.id, owner, grant: prepared.grant, now })))
          throw ExecutionAuthorizationUnavailableException;
      }
      return now.toISOString();
    });
  }

  private reauthorizationIdentity(
    family: LeaseRow | null,
    userId: string,
    request: ReauthorizationRequestType,
  ): asserts family is LeaseRow {
    if (
      !family ||
      family.deletedAt ||
      family.id !== request.previousLeaseFamilyId ||
      family.executionId !== request.executionId ||
      family.userId !== userId ||
      family.productId !== request.productId ||
      family.productReleaseId !== request.releaseId ||
      family.packageHash !== request.packageHash
    )
      throw AuthorizationRequestConflictException;
  }

  private reauthorizationBase(
    family: LeaseRow,
    operation: ReauthorizationOperation,
    now: Date,
  ): void {
    if (family.expiresAt > now) {
      operation.stage = 'reauthorization_base_not_expired';
      throw AuthorizationRequestConflictException;
    }
    if (family.sequence >= EXECUTION_LEASE_MAX_SEQUENCE) {
      operation.stage = 'reauthorization_sequence_exhausted';
      throw AuthorizationRequestConflictException;
    }
    if (
      family.runtimeSessionId === operation.request.runtimeSessionId ||
      family.runtimeKeyThumbprint === operation.request.runtimeKeyThumbprint
    ) {
      operation.stage = 'reauthorization_binding_reused';
      throw AuthorizationRequestConflictException;
    }
  }

  async renew(input: {
    userId: string;
    leaseFamilyId: string;
    data: unknown;
  }): Promise<RenewalLeaseResult> {
    const started = performance.now();
    const owner = randomUUID();
    let pending: Prepared | undefined;
    let requestId: string | undefined;
    let executionId: string | undefined;
    let sequence: number | undefined;
    let operation = 'validate_renewal_request';
    let renewal: RenewalOperation | undefined;
    try {
      if (this.transactionContext.hasTransaction())
        throw ExecutionAuthorizationUnavailableException;
      this.signer.activeKeyId();
      const parsed = RenewalAuthorizationRequest.safeParse(input.data);
      if (
        !parsed.success ||
        !AuthorizationId.safeParse(input.userId).success ||
        !AuthorizationId.safeParse(input.leaseFamilyId).success
      )
        throw new UnprocessableEntityException('Error.InvalidExecutionAuthorization');
      const request = parsed.data;
      requestId = request.requestId;
      executionId = request.executionId;
      sequence = request.sequence;
      const fingerprint = createHash('sha256')
        .update(
          canonicalize({
            operation: AuthorizationOperation.RENEW,
            leaseFamilyId: input.leaseFamilyId,
            ...request,
          })!,
        )
        .digest('hex');
      const remembered = await this.repo.findReceipt(input.userId, requestId);
      if (remembered) this.matchReceipt(remembered, fingerprint, AuthorizationOperation.RENEW);
      operation = 'lookup_renewal_family';
      const discovered = await this.repo.findOwnedLease(input.userId, input.leaseFamilyId);
      if (!discovered) throw AuthorizationRequestConflictException;
      const binding: SessionBinding = {
        productId: discovered.productId,
        releaseId: discovered.productReleaseId,
        packageHash: discovered.packageHash,
        runtimeSessionId: request.runtimeSessionId,
        runtimeKeyThumbprint: discovered.runtimeKeyThumbprint,
      };
      renewal = {
        userId: input.userId,
        binding,
        discovered,
        request,
        fingerprint,
        owner,
        stage: 'reserve_renewal',
      };
      const prepared = await this.prepareRenewal(renewal);
      if (!prepared.replayed) pending = prepared;
      renewal.stage = 'sign_renewal';
      const lease = this.signer.sign(claimsForGrant(prepared.grant), prepared.grant.signingKeyId);
      renewal.stage = 'commit_renewal';
      const serverTime = await this.commitRenewal(renewal, prepared);
      pending = undefined;
      return {
        requestId,
        executionId: prepared.grant.executionId,
        leaseFamilyId: prepared.grant.id,
        leaseId: prepared.grant.currentLeaseId,
        sequence: prepared.grant.sequence,
        lease,
        serverTime,
        replayed: prepared.replayed,
      };
    } catch (error) {
      throw await this.failure(error, {
        pending,
        owner,
        operation: renewal?.stage ?? operation,
        requestId,
        started,
        executionId,
        sequence,
        leaseFamilyId: requestId ? input.leaseFamilyId : undefined,
      });
    }
  }

  private prepareRenewal(renewal: RenewalOperation): Promise<PreparedRenewal> {
    const { userId, binding, discovered, request, fingerprint, owner } = renewal;
    return this.transactionService.runInTransaction(async () => {
      const access = await this.resourceEligibility(userId, binding);
      const family = await this.repo.lockLease(discovered.executionId);
      this.renewalIdentity(family, discovered, userId, request);
      const { receipt, now, inserted } = await this.reserveReceipt({
        userId,
        requestId: request.requestId,
        fingerprint,
        owner,
        operation: AuthorizationOperation.RENEW,
      });
      if (receipt.state === AuthorizationRequestState.COMMITTED) {
        this.replay(receipt, family, userId, binding, access, now);
        return { grant: family, base: family, receiptId: receipt.id, replayed: true };
      }
      renewal.stage = 'validate_renewal_base';
      this.renewalBase(family, request, access, now);
      if (
        !inserted &&
        (!receipt.reservedUntil ||
          receipt.reservedUntil > now ||
          !(await this.repo.reclaim(receipt, owner, now)))
      )
        throw ExecutionAuthorizationUnavailableException;
      renewal.stage = 'calculate_renewal_time';
      const grant: LeaseGrant = {
        ...family,
        currentLeaseId: randomUUID(),
        sequence: family.sequence + 1,
        signingKeyId: this.signer.activeKeyId(),
        ...this.grantTime(access, now),
      };
      this.renewalTimes(family, grant);
      return { grant, base: family, receiptId: receipt.id, replayed: false };
    });
  }

  private commitRenewal(renewal: RenewalOperation, prepared: PreparedRenewal): Promise<string> {
    const { userId, binding, discovered, request, fingerprint, owner } = renewal;
    return this.transactionService.runInTransaction(async () => {
      const access = await this.resourceEligibility(userId, binding);
      const family = await this.repo.lockLease(discovered.executionId);
      this.renewalIdentity(family, discovered, userId, request);
      const receipt = await this.repo.lockReceipt(userId, request.requestId);
      const now = await this.repo.now();
      this.matchReceipt(receipt, fingerprint, AuthorizationOperation.RENEW);
      if (prepared.replayed) {
        this.replay(receipt, family, userId, binding, access, now);
        if (
          canonicalize(claimsForGrant(family)) !== canonicalize(claimsForGrant(prepared.grant)) ||
          family.signingKeyId !== prepared.grant.signingKeyId
        )
          throw AuthorizationRequestConflictException;
      } else {
        this.renewalBase(family, request, access, now);
        if (
          receipt.state !== AuthorizationRequestState.RESERVED ||
          receipt.ownerToken !== owner ||
          !receipt.reservedUntil ||
          receipt.reservedUntil <= now
        )
          throw ExecutionAuthorizationUnavailableException;
        this.checkTime(prepared.grant, access, now, true);
        if (prepared.grant.entitlementId !== access.entitlementId)
          throw ExecutionAuthorizationDeniedException;
        this.renewalTimes(family, prepared.grant);
        if (!(await this.repo.advanceFamily(prepared.base, prepared.grant, now)))
          throw AuthorizationRequestConflictException;
        if (!(await this.repo.commit({ receiptId: receipt.id, owner, grant: prepared.grant, now })))
          throw ExecutionAuthorizationUnavailableException;
      }
      return now.toISOString();
    });
  }

  private renewalIdentity(
    family: LeaseRow | null,
    discovered: LeaseRow,
    userId: string,
    request: RenewalAuthorizationRequestType,
  ): asserts family is LeaseRow {
    if (
      !family ||
      family.deletedAt ||
      family.id !== discovered.id ||
      family.userId !== userId ||
      family.executionId !== request.executionId ||
      family.runtimeSessionId !== request.runtimeSessionId ||
      family.productId !== discovered.productId ||
      family.productReleaseId !== discovered.productReleaseId ||
      family.entitlementId !== discovered.entitlementId ||
      family.packageHash !== discovered.packageHash ||
      family.runtimeKeyThumbprint !== discovered.runtimeKeyThumbprint
    )
      throw AuthorizationRequestConflictException;
  }

  private renewalBase(
    family: LeaseRow,
    request: RenewalAuthorizationRequestType,
    access: Access,
    now: Date,
  ): void {
    if (
      family.currentLeaseId !== request.currentLeaseId ||
      family.sequence !== request.sequence ||
      family.sequence >= EXECUTION_LEASE_MAX_SEQUENCE
    )
      throw AuthorizationRequestConflictException;
    if (family.entitlementId !== access.entitlementId) throw ExecutionAuthorizationDeniedException;
    this.checkTime(family, access, now, false);
  }

  private renewalTimes(base: LeaseGrant, grant: LeaseGrant): void {
    if (
      grant.issuedAt < base.issuedAt ||
      grant.refreshAfter <= base.refreshAfter ||
      grant.expiresAt <= base.expiresAt
    )
      throw ExecutionAuthorizationExpiredException;
  }

  private async reserveReceipt(input: {
    userId: string;
    requestId: string;
    fingerprint: string;
    owner: string;
    operation: ReceiptRow['operation'];
  }) {
    let receipt = await this.repo.lockReceipt(input.userId, input.requestId);
    let now = await this.repo.now();
    let inserted = false;
    if (!receipt) {
      inserted = await this.repo.reserve({ ...input, now });
      receipt = await this.repo.lockReceipt(input.userId, input.requestId);
      now = await this.repo.now();
    }
    this.matchReceipt(receipt, input.fingerprint, input.operation);
    return { receipt, now, inserted };
  }

  private async failure(
    error: unknown,
    context: {
      pending?: Prepared;
      owner: string;
      operation: string;
      requestId?: string;
      started: number;
      executionId?: string;
      leaseFamilyId?: string;
      sequence?: number;
    },
  ): Promise<HttpException> {
    if (context.pending) {
      try {
        await this.repo.release(context.pending.receiptId, context.owner);
      } catch {
        this.logger.error(
          'Execution authorization cleanup failed operation=release_reservation reason=database_unavailable',
        );
      }
    }
    const mapped = isUniqueConstraintPrismaError(error)
      ? AuthorizationRequestConflictException
      : error instanceof HttpException
        ? error
        : ExecutionAuthorizationUnavailableException;
    const binding = context.leaseFamilyId
      ? ` executionId=${context.executionId} leaseFamilyId=${context.leaseFamilyId} baseSequence=${context.sequence ?? 'unknown'}`
      : '';
    this.logger.error(
      `Execution authorization failed operation=${context.operation} requestId=${context.requestId ?? 'invalid'}${binding} reason=${mapped.message} durationMs=${Math.round(performance.now() - context.started)}`,
    );
    return mapped;
  }

  private async eligibility(
    userId: string,
    request: PackageBinding,
  ): Promise<Access & { releaseKey: ReleaseKey }> {
    const { release, ...access } = await this.resourceEligibility(userId, request);
    if (
      !(release.wrappedKey instanceof Uint8Array) ||
      release.wrappedKey.length !== WRAPPED_CONTENT_KEY_BYTES ||
      !(release.contentKeyNonce instanceof Uint8Array) ||
      release.contentKeyNonce.length !== AES_GCM_NONCE_BYTES ||
      release.algorithm !== PRODUCT_RELEASE_ENCRYPTION_ALGORITHM
    )
      throw ExecutionAuthorizationUnavailableException;
    return {
      ...access,
      releaseKey: {
        wrappedKey: Buffer.from(release.wrappedKey),
        contentKeyNonce: Buffer.from(release.contentKeyNonce),
        algorithm: release.algorithm,
      },
    };
  }

  private wrapReleaseKey(
    grant: LeaseGrant,
    releaseKey: ReleaseKey,
    runtimeKey: KeyObject,
  ): Promise<KeyEnvelopeType> {
    return this.keys.withKey(
      grant.productReleaseId,
      releaseKey.wrappedKey,
      releaseKey.contentKeyNonce,
      async (contentKey) => ({
        releaseId: grant.productReleaseId,
        algorithm: EXECUTION_KEY_ENVELOPE_ALGORITHM,
        runtimeSessionId: grant.runtimeSessionId,
        runtimeKeyThumbprint: grant.runtimeKeyThumbprint,
        encryptedKey: this.signer.encryptContentKey(contentKey, runtimeKey),
      }),
    );
  }

  private checkReleaseKey(expected: ReleaseKey, actual: ReleaseKey): void {
    if (
      actual.algorithm !== expected.algorithm ||
      !actual.wrappedKey.equals(expected.wrappedKey) ||
      !actual.contentKeyNonce.equals(expected.contentKeyNonce)
    )
      throw ExecutionAuthorizationUnavailableException;
  }

  private async resourceEligibility(userId: string, request: PackageBinding) {
    const product = await this.products.lockProduct(request.productId);
    if (!product) throw ExecutionAuthorizationDeniedException;
    // Ownership is read here but NOT yet acted on: whether it excuses the Customer gate
    // depends on the release's channel, and the release has not been read yet.
    const isOwner = product.publisherUserId === userId;
    const release = await this.releases.lockForAuthorization(request.releaseId);
    if (
      !release ||
      release.productId !== request.productId ||
      release.status !== ProductReleaseStatus.PUBLISHED ||
      release.disabledAt ||
      !release.publishedAt ||
      !release.packageStaticId ||
      release.packageHash !== request.packageHash
    )
      throw ProductPackageUnavailableException;
    // A retired beta stays PUBLISHED and enabled, so only the pointer rules it out (FR-022).
    // Reported as unavailable rather than denied: it is a fact about the release, and saying
    // "denied" here would leak whether the caller holds a grant.
    if (release.type === ReleaseChannel.PRIVATE && release.id !== product.betaReleaseId)
      throw ProductPackageUnavailableException;
    // The Customer gate is excused ONLY for an owner reaching their own PRIVATE release
    // (FR-049b). A Publisher buying their own public release is an ordinary customer. And
    // the excuse covers the CUSTOMER role, never the person: a banned or soft-deleted user
    // is refused on both paths.
    const ownerPath = isOwner && release.type === ReleaseChannel.PRIVATE;
    const eligible = ownerPath
      ? await this.users.isActiveUser(userId)
      : await this.users.hasActiveCustomer(userId);
    if (!eligible) throw ExecutionAuthorizationDeniedException;
    // Ownership is the grant, but a lease needs an Entitlement row to point at, so the
    // owner's row is created on first use and then read back through the same path as
    // everyone else's. Ownership only reaches the private channel: a Publisher buys their
    // own public release like anyone else.
    if (ownerPath)
      await this.entitlements.ensureOwnerAccess({ ownerId: userId, productId: request.productId });
    // The entitlement is looked up by the release's own channel, which is what keeps a
    // private grant from unlocking a public release and the reverse (FR-023). Passing a
    // fixed PUBLIC here would make the two channels interchangeable.
    const access = await this.entitlements.lockForAuthorization({
      userId,
      productId: request.productId,
      productStatus: product.status,
      channel: release.type,
    });
    if (!access) throw ExecutionAuthorizationDeniedException;
    return { ...access, release };
  }

  private matchReceipt(
    receipt: ReceiptRow | null,
    fingerprint: string,
    operation: ReceiptRow['operation'] = AuthorizationOperation.START,
  ): asserts receipt is ReceiptRow {
    if (
      !receipt ||
      receipt.deletedAt ||
      receipt.operation !== operation ||
      receipt.requestFingerprint !== fingerprint
    )
      throw AuthorizationRequestConflictException;
  }

  private replay(
    receipt: ReceiptRow,
    family: LeaseRow | null,
    userId: string,
    request: SessionBinding,
    access: Access,
    now: Date,
  ): void {
    if (
      !family ||
      family.deletedAt ||
      family.userId !== userId ||
      receipt.state !== AuthorizationRequestState.COMMITTED ||
      receipt.leaseFamilyId !== family.id ||
      receipt.leaseId !== family.currentLeaseId ||
      family.entitlementId !== access.entitlementId ||
      family.productId !== request.productId ||
      family.productReleaseId !== request.releaseId ||
      family.packageHash !== request.packageHash ||
      family.runtimeSessionId !== request.runtimeSessionId ||
      family.runtimeKeyThumbprint !== request.runtimeKeyThumbprint
    )
      throw AuthorizationRequestConflictException;
    this.checkTime(family, access, now, false);
  }

  private newGrant(
    userId: string,
    request: InitialAuthorizationRequestType,
    access: Access,
    now: Date,
  ): LeaseGrant {
    return {
      id: randomUUID(),
      currentLeaseId: randomUUID(),
      executionId: request.executionId,
      userId,
      productId: request.productId,
      productReleaseId: request.releaseId,
      entitlementId: access.entitlementId,
      packageHash: request.packageHash,
      runtimeSessionId: request.runtimeSessionId,
      runtimeKeyThumbprint: request.runtimeKeyThumbprint,
      sequence: EXECUTION_LEASE_INITIAL_SEQUENCE,
      signingKeyId: this.signer.activeKeyId(),
      ...this.grantTime(access, now),
    };
  }

  private grantTime(access: Access, now: Date) {
    const issued = Math.floor(now.getTime() / SECOND);
    const expiry = Math.min(
      issued + envConfig.EXECUTION_LEASE_DURATION_SECONDS,
      access.expiresAt ? Math.floor(access.expiresAt.getTime() / SECOND) : Infinity,
    );
    const lifetime = expiry - issued;
    if (lifetime < EXECUTION_LEASE_MIN_SECONDS) throw ExecutionAuthorizationExpiredException;
    const lead = Math.min(
      envConfig.EXECUTION_LEASE_RENEWAL_LEAD_SECONDS,
      Math.floor(lifetime / EXECUTION_AUTHORIZATION_LIFETIME_DIVISOR),
    );
    return {
      issuedAt: new Date(issued * SECOND),
      refreshAfter: new Date((expiry - lead) * SECOND),
      expiresAt: new Date(expiry * SECOND),
    };
  }

  private checkTime(grant: LeaseGrant, access: Access, now: Date, initial: boolean): void {
    const remaining = grant.expiresAt.getTime() - now.getTime();
    const cap = access.expiresAt
      ? Math.floor(access.expiresAt.getTime() / SECOND) * SECOND
      : Infinity;
    if (
      remaining <= 0 ||
      (initial &&
        Math.floor(grant.expiresAt.getTime() / SECOND) - Math.floor(now.getTime() / SECOND) <
          EXECUTION_LEASE_MIN_SECONDS) ||
      grant.expiresAt.getTime() > cap ||
      grant.issuedAt > now
    )
      throw ExecutionAuthorizationExpiredException;
  }
}
