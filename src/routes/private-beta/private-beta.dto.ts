import { createZodDto } from 'nestjs-zod';
import {
  CreatePrivateBuildInput,
  CreatePrivateBuildOutput,
  PrivateBetaStateOutput,
} from './private-beta.model.ts';

export class CreatePrivateBuildInputDTO extends createZodDto(CreatePrivateBuildInput) {}
export class CreatePrivateBuildOutputDTO extends createZodDto(CreatePrivateBuildOutput) {}
export class PrivateBetaStateOutputDTO extends createZodDto(PrivateBetaStateOutput) {}
