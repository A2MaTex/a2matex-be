import { Inject, Injectable, Logger } from '@nestjs/common';
import { isUniqueConstraintPrismaError } from '../../shared/utils/prisma.ts';
import { InvitationStatus } from '../../shared/constants/release-channel.constant.ts';
import { EntitlementStatus } from '../../shared/constants/entitlement.constant.ts';
import { Transactional } from '../../shared/decorators/transactional.decorator.ts';
import { getPagination } from '../../shared/utils/pagination.ts';
import { TransactionService } from '../../shared/services/transaction.service.ts';
import { EmailService } from '../../shared/services/email.service.tsx';
import { PublisherAccessPolicy } from '../publisher/publisher-access.policy.ts';
import { ProductNotFoundException } from '../product/product.error.ts';
import {
  InvitationAlreadyAcceptedException,
  InvitationCancelledException,
  InvitationExpiredException,
  InvitationNoBetaReleaseException,
  InvitationNotFoundException,
  InvitationPeriodInvalidException,
  InvitationReceiverNotCustomerException,
  InvitationRateLimitExceededException,
  InvitationReceiverNotFoundException,
  InvitationSelfNotAllowedException,
} from './private-beta.error.ts';
import {
  INVITATION_RATE_LIMIT,
  INVITATION_RATE_WINDOW_MS,
} from './private-beta.constant.ts';
import type {
  AcceptInvitationOutputType,
  CreateInvitationInputType,
  InvitationOutputType,
  PendingInvitationListOutputType,
} from './private-beta.model.ts';
import { PrivateBetaRepo } from './private-beta.repo.ts';

@Injectable()
export class InvitationService {
  private readonly logger = new Logger(InvitationService.name);

  constructor(
    @Inject(PrivateBetaRepo) private readonly privateBetaRepo: PrivateBetaRepo,
    @Inject(PublisherAccessPolicy) private readonly publisherAccessPolicy: PublisherAccessPolicy,
    @Inject(EmailService) private readonly emailService: EmailService,
    // Read off the instance by @Transactional; a missing injection fails at runtime only.
    @Inject(TransactionService) readonly transactionService: TransactionService,
  ) {}

  async invite({
    productId,
    data,
    userId,
  }: {
    productId: string;
    data: CreateInvitationInputType;
    userId: string;
  }): Promise<{ invitation: InvitationOutputType; created: boolean }> {
    const { publisherAccountId } = await this.publisherAccessPolicy.assertActivePublisher(userId);

    const startsAt = new Date(data.startsAt);
    const expiresAt = new Date(data.expiresAt);
    if (expiresAt <= startsAt || expiresAt <= new Date()) {
      throw InvitationPeriodInvalidException;
    }

    const args = {
      productId,
      publisherAccountId,
      senderId: userId,
      email: data.email,
      startsAt,
      expiresAt,
    };
    // The unique-violation recovery lives HERE, outside the transaction. Postgres aborts the
    // whole transaction on a constraint violation, so a reload attempted inside it would
    // fail with 25P02 and the caller would get a 500 instead of the pending invitation.
    let result: { invitation: InvitationOutputType; created: boolean };
    try {
      result = await this.commitInvite(args);
    } catch (error) {
      if (!isUniqueConstraintPrismaError(error)) {
        throw error;
      }
      const winner = await this.privateBetaRepo.findPendingInvitationWithReceiver(
        productId,
        data.email,
      );
      if (!winner) {
        throw error;
      }
      result = { invitation: toOutput(winner, winner.username), created: false };
    }

    // Sent on a resend too: a Publisher who clicks again expects the receiver to be
    // reminded. Resend's idempotency key keeps that to one email per invitation.
    await this.sendInvitationEmail({
      email: data.email,
      invitation: result.invitation,
      senderId: userId,
      productId,
    });
    return result;
  }

  private async sendInvitationEmail({
    email,
    invitation,
    senderId,
    productId,
  }: {
    email: string;
    invitation: InvitationOutputType;
    senderId: string;
    productId: string;
  }): Promise<void> {
    try {
      const [sender, product] = await Promise.all([
        this.privateBetaRepo.findSenderDisplay(senderId),
        this.privateBetaRepo.findProductName(productId),
      ]);
      await this.emailService.sendPrivateBetaInvitation({
        email,
        invitationId: invitation.id,
        senderName: sender ?? 'A2MaTeX',
        productName: product ?? 'A2MaTeX',
        startsAt: invitation.startsAt.toISOString(),
        expiresAt: invitation.expiresAt.toISOString(),
      });
    } catch (error) {
      // The invitation is committed and visible in the receiver's pending list, so a mail
      // failure must not undo it or fail the request.
      this.logger.error(
        `Private beta invitation email failed invitationId=${invitation.id}: ` +
          `${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  async listPending({
    userId,
    query,
  }: {
    userId: string;
    query: { page?: number; limit?: number; pageSize?: number };
  }): Promise<PendingInvitationListOutputType> {
    const { page, limit, skip } = getPagination(query);
    const { totalItems, items } = await this.privateBetaRepo.listPendingForReceiver(
      userId,
      skip,
      limit,
    );
    return {
      items: items.map((row) => ({
        id: row.id,
        sender: {
          username: row.sender.username,
          displayName: row.sender.profile?.fullName ?? row.sender.username,
        },
        product: { id: row.Product.id, name: row.Product.name },
        startsAt: row.startsAt,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
      })),
      totalItems,
      page,
      limit,
      totalPages: Math.ceil(totalItems / limit),
    };
  }

  accept({
    invitationId,
    userId,
  }: {
    invitationId: string;
    userId: string;
  }): Promise<AcceptInvitationOutputType> {
    return this.commitAccept({ invitationId, userId });
  }

  cancel({ invitationId, userId }: { invitationId: string; userId: string }): Promise<void> {
    return this.commitCancel({ invitationId, userId });
  }

  @Transactional()
  private async commitCancel({
    invitationId,
    userId,
  }: {
    invitationId: string;
    userId: string;
  }): Promise<void> {
    const { publisherAccountId } = await this.publisherAccessPolicy.assertActivePublisher(userId);
    const invitation = await this.privateBetaRepo.lockInvitationForCancel(invitationId);
    if (!invitation) {
      throw InvitationNotFoundException;
    }

    // Ownership is checked against the Product, not against `senderId`: a Publisher account
    // can have more than one person behind it, and the one who cancels need not be the one
    // who invited. Absent and "not yours" answer identically (FR-044).
    const product = await this.privateBetaRepo.lockProductById(invitation.productId);
    if (!product || product.publisherAccountId !== publisherAccountId) {
      throw InvitationNotFoundException;
    }

    if (invitation.status === InvitationStatus.ACCEPTED) {
      // The grant already exists; taking it back is the revoke route's job.
      throw InvitationAlreadyAcceptedException;
    }
    if (invitation.status === InvitationStatus.CANCELLED) {
      // Already where the caller wanted it. Saying 204 again keeps the route idempotent.
      return;
    }

    await this.privateBetaRepo.markCancelled(invitation.id, new Date());
  }

  @Transactional()
  private async commitInvite({
    productId,
    publisherAccountId,
    senderId,
    email,
    startsAt,
    expiresAt,
  }: {
    productId: string;
    publisherAccountId: string;
    senderId: string;
    email: string;
    startsAt: Date;
    expiresAt: Date;
  }): Promise<{ invitation: InvitationOutputType; created: boolean }> {
    // Ownership first, email second. The four distinct 422 codes tell a Publisher what to
    // fix, but they also say whether an address has an account here — so only the owner of
    // the Product being shared ever gets far enough to read them.
    const product = await this.privateBetaRepo.lockProductById(productId);
    if (!product || product.publisherAccountId !== publisherAccountId) {
      throw ProductNotFoundException;
    }
    if (!product.betaReleaseId) {
      // Nothing to share yet: accepting would hand the receiver an empty library.
      throw InvitationNoBetaReleaseException;
    }

    const recent = await this.privateBetaRepo.countRecentInvitations(
      senderId,
      new Date(Date.now() - INVITATION_RATE_WINDOW_MS),
    );
    if (recent >= INVITATION_RATE_LIMIT) {
      throw InvitationRateLimitExceededException;
    }

    const receiver = await this.privateBetaRepo.findReceiverByEmail(email);
    if (!receiver) {
      throw InvitationReceiverNotFoundException;
    }
    if (!receiver.isActiveCustomer) {
      throw InvitationReceiverNotCustomerException;
    }
    if (receiver.id === senderId) {
      // The owner already reaches their own beta through ownership.
      throw InvitationSelfNotAllowedException;
    }

    const existing = await this.privateBetaRepo.findPendingInvitation(receiver.id, productId);
    if (existing) {
      return { invitation: toOutput(existing, receiver.username), created: false };
    }

    // No catch here on purpose: a unique violation aborts this transaction, so it has to
    // surface to `invite()` and be reloaded on a fresh connection.
    const created = await this.privateBetaRepo.createInvitation({
      senderId,
      receiverId: receiver.id,
      productId,
      startsAt,
      expiresAt,
    });
    return { invitation: toOutput(created, receiver.username), created: true };
  }

  @Transactional()
  private async commitAccept({
    invitationId,
    userId,
  }: {
    invitationId: string;
    userId: string;
  }): Promise<AcceptInvitationOutputType> {
    const invitation = await this.privateBetaRepo.lockInvitationForAccept(invitationId);
    // Absent and "not yours" answer identically: a 403 would confirm it exists.
    if (!invitation || invitation.receiverId !== userId) {
      throw InvitationNotFoundException;
    }
    if (invitation.status === InvitationStatus.CANCELLED) {
      throw InvitationCancelledException;
    }
    // Accepting after the window closed would write a grant that `evaluateUsage` reports as
    // EXPIRED the moment it exists, and would burn the pending slot so the Publisher cannot
    // re-invite without noticing. Refuse instead of succeeding into nothing.
    if (invitation.status !== InvitationStatus.ACCEPTED && invitation.expiresAt <= new Date()) {
      throw InvitationExpiredException;
    }

    const grant = await this.privateBetaRepo.findPrivateEntitlement(userId, invitation.productId);

    if (invitation.status === InvitationStatus.ACCEPTED) {
      // A replay returns what the first acceptance produced, never a second grant.
      if (!grant) {
        throw InvitationAlreadyAcceptedException;
      }
      return {
        entitlementId: grant.id,
        productId: invitation.productId,
        channel: 'PRIVATE',
        startsAt: grant.startsAt,
        expiresAt: grant.expiresAt as Date,
      };
    }

    const stillCustomer = await this.privateBetaRepo.findReceiverById(userId);
    if (!stillCustomer?.isActiveCustomer) {
      throw InvitationReceiverNotCustomerException;
    }

    const acceptedAt = new Date();
    let entitlementId: string;
    if (!grant) {
      entitlementId = await this.privateBetaRepo.insertPrivateGrant({
        customerId: userId,
        productId: invitation.productId,
        senderId: invitation.senderId,
        invitationId: invitation.id,
        startsAt: invitation.startsAt,
        expiresAt: invitation.expiresAt,
        acceptedAt,
      });
    } else if (grant.status === EntitlementStatus.ACTIVE && grant.revokedAt === null) {
      entitlementId = grant.id;
    } else {
      // A row the Publisher revoked earlier. Inserting beside it is impossible — the
      // (customer, product, channel) key is unique — so the revoked row is re-opened with
      // this invitation's window.
      const revived = await this.privateBetaRepo.revivePrivateGrant({
        entitlementId: grant.id,
        senderId: invitation.senderId,
        invitationId: invitation.id,
        startsAt: invitation.startsAt,
        expiresAt: invitation.expiresAt,
        acceptedAt,
      });
      if (revived !== 1) {
        throw InvitationAlreadyAcceptedException;
      }
      entitlementId = grant.id;
    }

    const { count } = await this.privateBetaRepo.markAccepted(invitation.id, acceptedAt);
    if (count !== 1) {
      // Another transaction accepted it between the lock and here, which the row lock
      // should make impossible. Failing loudly beats writing a second grant.
      throw InvitationAlreadyAcceptedException;
    }

    return {
      entitlementId,
      productId: invitation.productId,
      channel: 'PRIVATE',
      startsAt: invitation.startsAt,
      expiresAt: invitation.expiresAt,
    };
  }
}

function toOutput(
  row: {
    id: string;
    status: string;
    startsAt: Date;
    expiresAt: Date;
    createdAt: Date;
  },
  username: string,
): InvitationOutputType {
  return {
    id: row.id,
    status: row.status as InvitationOutputType['status'],
    receiver: { username },
    startsAt: row.startsAt,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
}
