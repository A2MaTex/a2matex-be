import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ActiveUser } from '../../shared/decorators/active-user.decorator.ts';
import { PaginationQueryDTO } from '../../shared/dtos/request.dto.ts';
import {
  PrivateEntitlementListOutputDTO,
  RevokePrivateEntitlementInputDTO,
} from './private-beta.dto.ts';
import { PrivateBetaService } from './private-beta.service.ts';

// Its own controller rather than a third set of paths on PrivateBetaController, which is
// mounted at `projects`. These hang off `products`.
@ApiTags('Private Beta Entitlements')
@ApiBearerAuth('access-token')
@Controller('products')
export class PrivateEntitlementController {
  constructor(@Inject(PrivateBetaService) private readonly privateBetaService: PrivateBetaService) {}

  @Get(':productId/private-entitlements')
  @ZodResponse({ type: PrivateEntitlementListOutputDTO })
  list(
    @Param('productId') productId: string,
    @Query() query: PaginationQueryDTO,
    @ActiveUser('userId') userId: string,
  ) {
    return this.privateBetaService.listPrivateEntitlements({ productId, userId, query });
  }

  @Delete(':productId/private-entitlements/:entitlementId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @Param('productId') productId: string,
    @Param('entitlementId') entitlementId: string,
    @Body() body: RevokePrivateEntitlementInputDTO,
    @ActiveUser('userId') userId: string,
  ) {
    return this.privateBetaService.revokePrivateEntitlement({
      productId,
      entitlementId,
      userId,
      reason: body.reason,
    });
  }
}
