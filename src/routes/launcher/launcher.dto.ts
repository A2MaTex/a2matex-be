import { createZodDto } from 'nestjs-zod';
import { LauncherBetaListOutput, LauncherProductListOutput } from './launcher.model.ts';

export class LauncherProductListOutputDTO extends createZodDto(LauncherProductListOutput) {}

export class LauncherBetaListOutputDTO extends createZodDto(LauncherBetaListOutput) {}
