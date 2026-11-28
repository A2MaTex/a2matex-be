import { Body, Controller, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ActiveUser } from '../../shared/decorators/active-user.decorator.ts';
import { IsPublic, SkipPermissionCheck } from '../../shared/decorators/auth.decorator.ts';
import {
  CreateTopUpRequestInputDTO,
  CreateTopUpRequestOutputDTO,
  SepayWebhookPayloadDTO,
} from './topup.dto.ts';
import { SepayWebhookGuard } from './sepay-webhook.guard.ts';
import { TopUpService } from './topup.service.ts';

@ApiTags('Top-ups')
@Controller('topups')
export class TopUpController {
  constructor(@Inject(TopUpService) private readonly topUpService: TopUpService) {}

  // create-permissions.ts chỉ cấp quyền cho ADMIN, nên gác quyền ở đây là trả 403 cho mọi
  // khách. userId lấy từ token, không có tham số nào chạm sang ví người khác.
  @Post()
  @ApiBearerAuth('access-token')
  @SkipPermissionCheck()
  @ZodResponse({ type: CreateTopUpRequestOutputDTO })
  createTopUpRequest(
    @Body() body: CreateTopUpRequestInputDTO,
    @ActiveUser('userId') userId: string,
  ) {
    return this.topUpService.createTopUpRequest({ userId, amount: body.amount });
  }

  @Post('sepay/webhook')
  @IsPublic()
  @UseGuards(SepayWebhookGuard)
  @HttpCode(200)
  async handleSepayWebhook(@Body() body: SepayWebhookPayloadDTO) {
    await this.topUpService.handleIncomingTransaction(body);
    return { success: true };
  }
}
