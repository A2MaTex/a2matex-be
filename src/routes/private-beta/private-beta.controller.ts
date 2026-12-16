import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ActiveUser } from '../../shared/decorators/active-user.decorator.ts';
import {
  CreatePrivateBuildInputDTO,
  CreatePrivateBuildOutputDTO,
  PrivateBetaStateOutputDTO,
} from './private-beta.dto.ts';
import { PrivateBetaService } from './private-beta.service.ts';

@ApiTags('Private Beta')
@ApiBearerAuth('access-token')
@Controller('projects')
export class PrivateBetaController {
  constructor(@Inject(PrivateBetaService) private readonly privateBetaService: PrivateBetaService) {}

  // 202: the build runs on the queue, so the response only names the submission to poll.
  @Post(':projectId/beta/build')
  @HttpCode(HttpStatus.ACCEPTED)
  @ZodResponse({ type: CreatePrivateBuildOutputDTO })
  build(
    @Param('projectId') projectId: string,
    @Body() body: Omit<CreatePrivateBuildInputDTO, 'projectId'>,
    @ActiveUser('userId') userId: string,
  ) {
    return this.privateBetaService.createBuild({
      data: { ...body, projectId } as CreatePrivateBuildInputDTO,
      userId,
    });
  }

  @Get(':projectId/beta')
  @ZodResponse({ type: PrivateBetaStateOutputDTO })
  getState(@Param('projectId') projectId: string, @ActiveUser('userId') userId: string) {
    return this.privateBetaService.getState({ projectId, userId });
  }
}
