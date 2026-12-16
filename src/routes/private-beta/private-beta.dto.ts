import { createZodDto } from 'nestjs-zod';
import {
  AcceptInvitationOutput,
  CreateInvitationInput,
  InvitationOutput,
  PendingInvitationListOutput,
  CreatePrivateBuildInput,
  CreatePrivateBuildBody,
  CreatePrivateBuildOutput,
  PrivateBetaStateOutput,
  RevokePrivateEntitlementInput,
  PrivateEntitlementListOutput,
  BetaPackageDownloadOutput
} from './private-beta.model.ts';

export class CreatePrivateBuildInputDTO extends createZodDto(CreatePrivateBuildInput) {}
export class CreatePrivateBuildBodyDTO extends createZodDto(CreatePrivateBuildBody) {}
export class CreatePrivateBuildOutputDTO extends createZodDto(CreatePrivateBuildOutput) {}
export class PrivateBetaStateOutputDTO extends createZodDto(PrivateBetaStateOutput) {}

export class CreateInvitationInputDTO extends createZodDto(CreateInvitationInput) {}
export class InvitationOutputDTO extends createZodDto(InvitationOutput) {}
export class PendingInvitationListOutputDTO extends createZodDto(PendingInvitationListOutput) {}
export class AcceptInvitationOutputDTO extends createZodDto(AcceptInvitationOutput) {}

export class RevokePrivateEntitlementInputDTO extends createZodDto(RevokePrivateEntitlementInput) {}
export class PrivateEntitlementListOutputDTO extends createZodDto(PrivateEntitlementListOutput) {}
export class BetaPackageDownloadOutputDTO extends createZodDto(BetaPackageDownloadOutput) {}
