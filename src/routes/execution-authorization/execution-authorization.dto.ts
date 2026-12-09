import { createZodDto } from 'nestjs-zod';
import {
  AuthorizationRequest,
  ExecutionAuthorizationOutput,
  RenewalAuthorizationRequest,
  RenewalAuthorizationParams,
  RenewalAuthorizationQuery,
  RenewalAuthorizationOutput,
} from './execution-authorization.model.ts';

// TypeScript cannot extend a constructor whose result is a discriminated union.
export const ExecutionAuthorizationInputDTO = createZodDto(AuthorizationRequest);
export type ExecutionAuthorizationInputDTO = InstanceType<typeof ExecutionAuthorizationInputDTO>;
export class ExecutionAuthorizationOutputDTO extends createZodDto(ExecutionAuthorizationOutput) {}
export class RenewalAuthorizationInputDTO extends createZodDto(RenewalAuthorizationRequest) {}
export class RenewalAuthorizationParamsDTO extends createZodDto(RenewalAuthorizationParams) {}
export class RenewalAuthorizationQueryDTO extends createZodDto(RenewalAuthorizationQuery) {}
export class RenewalAuthorizationOutputDTO extends createZodDto(RenewalAuthorizationOutput) {}
