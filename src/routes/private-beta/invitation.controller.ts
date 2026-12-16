import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ActiveUser } from '../../shared/decorators/active-user.decorator.ts';
import { PaginationQueryDTO } from '../../shared/dtos/request.dto.ts';
import {
  AcceptInvitationOutputDTO,
  CreateInvitationInputDTO,
  InvitationOutputDTO,
  PendingInvitationListOutputDTO,
} from './private-beta.dto.ts';
import { InvitationService } from './invitation.service.ts';

@ApiTags('Private Beta Invitations')
@ApiBearerAuth('access-token')
@Controller()
export class InvitationController {
  constructor(@Inject(InvitationService) private readonly invitationService: InvitationService) {}

  // 200 rather than 201 when an identical invitation is already pending: nothing was made.
  @Post('products/:productId/invitations')
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ type: InvitationOutputDTO })
  async invite(
    @Param('productId') productId: string,
    @Body() body: CreateInvitationInputDTO,
    @ActiveUser('userId') userId: string,
  ) {
    const { invitation } = await this.invitationService.invite({ productId, data: body, userId });
    return invitation;
  }

  @Get('invitations/me')
  @ZodResponse({ type: PendingInvitationListOutputDTO })
  listPending(@Query() query: PaginationQueryDTO, @ActiveUser('userId') userId: string) {
    return this.invitationService.listPending({ userId, query });
  }

  // 204 with no body: there is nothing left to describe. Cancelling one already cancelled
  // answers 204 too, so a retried click is not an error.
  @Delete('invitations/:invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancel(@Param('invitationId') invitationId: string, @ActiveUser('userId') userId: string) {
    return this.invitationService.cancel({ invitationId, userId });
  }

  @Post('invitations/:invitationId/accept')
  @HttpCode(HttpStatus.OK)
  @ZodResponse({ type: AcceptInvitationOutputDTO })
  accept(@Param('invitationId') invitationId: string, @ActiveUser('userId') userId: string) {
    return this.invitationService.accept({ invitationId, userId });
  }
}
