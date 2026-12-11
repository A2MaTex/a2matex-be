import { Controller, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ActivePermissionScopes } from '../../shared/decorators/active-permission-scopes.decorator.ts';
import type { ActivePermissionScope } from '../../shared/decorators/active-permission-scopes.decorator.ts';
import { ActiveUser } from '../../shared/decorators/active-user.decorator.ts';
import CustomZodValidationPipe from '../../shared/pipes/custom-zod-validation.pipe.ts';
import { ProjectIdParamDTO } from '../project/project.dto.ts';
import { CompileProjectDraftOutputDTO } from './workflow-compiler.dto.ts';
import { WorkflowCompilerService } from './workflow-compiler.service.ts';

@ApiTags('Workflow Compiler')
@ApiBearerAuth('access-token')
@Controller('projects/:projectId/draft/compile')
export class WorkflowCompilerController {
  constructor(
    @Inject(WorkflowCompilerService)
    private readonly workflowCompilerService: WorkflowCompilerService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ type: CompileProjectDraftOutputDTO })
  compile(
    @Param(new CustomZodValidationPipe(ProjectIdParamDTO)) params: ProjectIdParamDTO,
    @ActiveUser('userId') userId: string,
    @ActivePermissionScopes() scopes: ActivePermissionScope[],
  ) {
    return this.workflowCompilerService.compileProjectDraft({
      projectId: params.projectId,
      userId,
      scopes,
    });
  }
}
