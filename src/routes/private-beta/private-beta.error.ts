import { ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';

// Four distinct codes rather than one: the Publisher has to know what to change.
export const InvitationReceiverNotFoundException = new UnprocessableEntityException(
  'Error.InvitationReceiverNotFound',
);
export const InvitationReceiverNotCustomerException = new UnprocessableEntityException(
  'Error.InvitationReceiverNotCustomer',
);
export const InvitationSelfNotAllowedException = new UnprocessableEntityException(
  'Error.InvitationSelfNotAllowed',
);
export const InvitationNoBetaReleaseException = new UnprocessableEntityException(
  'Error.InvitationNoBetaRelease',
);
export const InvitationPeriodInvalidException = new UnprocessableEntityException(
  'Error.InvitationPeriodInvalid',
);

// 404 for "not yours" as well as "absent": 403 would confirm the row exists.
export const InvitationRateLimitExceededException = new ConflictException(
  'Error.InvitationRateLimitExceeded',
);

export const InvitationNotFoundException = new NotFoundException('Error.InvitationNotFound');
export const InvitationAlreadyAcceptedException = new ConflictException(
  'Error.InvitationAlreadyAccepted',
);
export const InvitationCancelledException = new ConflictException('Error.InvitationCancelled');
export const PrivateBetaAccessDeniedException = new ForbiddenException(
  'Error.PrivateBetaAccessDenied',
);

// A revoke target that is absent, someone else's, or not a private grant answers the same
// way. Telling the three apart would let a Publisher probe who bought their product.
export const PrivateEntitlementNotFoundException = new NotFoundException(
  'Error.PrivateEntitlementNotFound',
);
export const PrivateEntitlementAlreadyRevokedException = new ConflictException(
  'Error.PrivateEntitlementAlreadyRevoked',
);

// Separate from "cancelled": nobody withdrew it, the window simply closed.
export const InvitationExpiredException = new ConflictException('Error.InvitationExpired');

export const BetaPackageUnavailableException = new NotFoundException(
  'Error.BetaPackageUnavailable',
);
