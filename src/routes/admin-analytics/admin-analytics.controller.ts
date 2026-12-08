import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import {
  GetRevenueSummaryInputDTO,
  GetRevenueTimeseriesInputDTO,
  GetRevenueTimeseriesOutputDTO,
  GetTopProductsInputDTO,
  GetTopProductsOutputDTO,
  RevenueSummaryOutputDTO,
} from './admin-analytics.dto.ts';
import { AdminAnalyticsService } from './admin-analytics.service.ts';

// Không @SkipPermissionCheck. Lý do KHÔNG phải tiền tố "admin": syncAdminPermissions
// (create-permissions.ts) cấp cho vai ADMIN mọi permission có scope NULL, bất kể đường dẫn —
// tiền tố chỉ quyết định nhãn "module". Khác publisher-earnings ở chỗ route đó phục vụ
// PUBLISHER, vai chưa có seed grant nào nên gác quyền là 403 cho mọi nhà phát hành.
@ApiTags('Admin Analytics')
@ApiBearerAuth('access-token')
@Controller('admin/analytics')
export class AdminAnalyticsController {
  constructor(
    @Inject(AdminAnalyticsService) private readonly service: AdminAnalyticsService,
  ) {}

  @Get('revenue/summary')
  @ZodResponse({ type: RevenueSummaryOutputDTO })
  summariseRevenue(@Query() query: GetRevenueSummaryInputDTO) {
    return this.service.summariseRevenue(query);
  }

  @Get('revenue/timeseries')
  @ZodResponse({ type: GetRevenueTimeseriesOutputDTO })
  getRevenueTimeseries(@Query() query: GetRevenueTimeseriesInputDTO) {
    return this.service.getRevenueTimeseries(query);
  }

  @Get('top-products')
  @ZodResponse({ type: GetTopProductsOutputDTO })
  listTopProducts(@Query() query: GetTopProductsInputDTO) {
    return this.service.listTopProducts(query);
  }
}
