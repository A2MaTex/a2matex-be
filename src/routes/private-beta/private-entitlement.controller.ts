import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
  BetaPackageDownloadOutputDTO,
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

  // Separate from the public package download: that route is the purchase path, and the
  // current beta is the only release a tester may reach, so no releaseId is accepted.
  @Get(':productId/beta/package-download')
  @Header('Cache-Control', 'no-store')
  @ZodResponse({ type: BetaPackageDownloadOutputDTO })
  betaPackageDownload(
    @Param('productId') productId: string,
    @ActiveUser('userId') userId: string,
  ) {
    return this.privateBetaService.getBetaPackageDownload({ productId, userId });
  }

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
