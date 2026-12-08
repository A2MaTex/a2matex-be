import { Inject, Injectable } from '@nestjs/common';
import { COMMISSION_RATE_SCALE } from '../order/order-split.ts';
import { getPagination } from '../../shared/utils/pagination.ts';
import { AnalyticsRangeTooWideException } from './admin-analytics.error.ts';
import type {
  GetRevenueSummaryInputType,
  GetRevenueTimeseriesInputType,
  GetRevenueTimeseriesOutputType,
  TimeseriesBucket,
  GetTopProductsInputType,
  GetTopProductsOutputType,
  RevenueSummaryOutputType,
} from './admin-analytics.model.ts';
import {
  ANALYTICS_TIMEZONE,
  AdminAnalyticsRepo,
  MAX_TIMESERIES_BUCKETS,
} from './admin-analytics.repo.ts';

@Injectable()
export class AdminAnalyticsService {
  constructor(@Inject(AdminAnalyticsRepo) private readonly repo: AdminAnalyticsRepo) {}

  async summariseRevenue(
    query: GetRevenueSummaryInputType,
  ): Promise<RevenueSummaryOutputType> {
    const totals = await this.repo.summariseRevenue({ from: query.from, to: query.to });

    return {
      range: { from: query.from ?? null, to: query.to ?? null },
      ...totals,
      // Hệ thống chưa có đơn nào là trạng thái bình thường, không phải lỗi — nhưng chia cho
      // 0 thì BigInt ném RangeError, nên hai phép dẫn xuất này phải tự chặn.
      avgOrderValue:
        totals.orderCount > 0 ? totals.grossAmount / BigInt(totals.orderCount) : 0n,
      effectiveCommissionRateBps:
        totals.grossAmount > 0n
          ? Number((totals.commissionAmount * COMMISSION_RATE_SCALE) / totals.grossAmount)
          : 0,
    };
  }

  async listTopProducts(
    query: GetTopProductsInputType,
  ): Promise<GetTopProductsOutputType> {
    const { page, pageSize, skip, take } = getPagination(query);
    const filters = {
      from: query.from,
      to: query.to,
      status: query.status,
      publisherUserId: query.publisherUserId,
    };
    const [rows, totals] = await Promise.all([
      this.repo.findTopProducts({
        ...filters,
        sortBy: query.sortBy,
        order: query.order,
        skip,
        take,
      }),
      this.repo.summariseTopProducts(filters),
    ]);

    return {
      // Truy vấn thô ép ::text nên mọi số tiền về đây là chuỗi; đổi lại thành BigInt vì
      // zBigIntAsString() nhận bigint rồi tự in ra chuỗi thập phân.
      items: rows.map((row) => ({
        productId: row.productId,
        productName: row.productName,
        slug: row.slug,
        productStatus: row.productStatus,
        publisher: { userId: row.publisherUserId, username: row.publisherUsername },
        orderCount: row.orderCount,
        distinctBuyers: row.distinctBuyers,
        grossAmount: BigInt(row.grossAmount),
        commissionAmount: BigInt(row.commissionAmount),
        publisherAmount: BigInt(row.publisherAmount),
        firstPaidAt: row.firstPaidAt,
        lastPaidAt: row.lastPaidAt,
      })),
      totals: {
        orderCount: totals.orderCount,
        distinctBuyers: totals.distinctBuyers,
        grossAmount: BigInt(totals.grossAmount),
        commissionAmount: BigInt(totals.commissionAmount),
        publisherAmount: BigInt(totals.publisherAmount),
      },
      totalItems: totals.productCount,
      page,
      pageSize,
      totalPages: Math.ceil(totals.productCount / pageSize),
    };
  }

  // Đếm số ô từ hai mốc ĐÃ CẮT theo giờ địa phương, nên con số là chính xác chứ không phải
  // ước lượng: đếm bằng khoảng cách UTC thô thì 23:59 → 00:01 hai ngày sau ra 2 ô trong khi
  // thực tế là 3, và một khoảng vượt trần lọt qua được.
  private static bucketCount(lo: Date, hi: Date, bucket: TimeseriesBucket): number {
    if (bucket === 'month') {
      const months =
        (hi.getUTCFullYear() - lo.getUTCFullYear()) * 12 +
        (hi.getUTCMonth() - lo.getUTCMonth());
      return months + 1;
    }
    const step = bucket === 'week' ? 604_800_000 : 86_400_000;
    return Math.round((hi.getTime() - lo.getTime()) / step) + 1;
  }

  async getRevenueTimeseries(
    query: GetRevenueTimeseriesInputType,
  ): Promise<GetRevenueTimeseriesOutputType> {
    const bounds = await this.repo.findTimeseriesBounds({
      from: query.from,
      to: query.to,
      bucket: query.bucket,
    });

    // Chưa có đơn nào thì không có khung thời gian nào để dựng. Trả chuỗi rỗng, không phải
    // lỗi: sàn chưa bán gì là trạng thái bình thường.
    if (!bounds) {
      return { bucket: query.bucket, timezone: ANALYTICS_TIMEZONE, items: [] };
    }

    const buckets = AdminAnalyticsService.bucketCount(
      bounds.loBucket,
      bounds.hiBucket,
      query.bucket,
    );
    if (buckets > MAX_TIMESERIES_BUCKETS) {
      throw AnalyticsRangeTooWideException;
    }

    const rows = await this.repo.findRevenueTimeseries({
      from: query.from,
      to: query.to,
      bucket: query.bucket,
      lo: bounds.lo,
      hi: bounds.hi,
    });

    return {
      bucket: query.bucket,
      timezone: ANALYTICS_TIMEZONE,
      // Truy vấn ép ::text nên tiền về đây là chuỗi; zBigIntAsString() nhận bigint.
      items: rows.map((row) => ({
        bucketStart: row.bucketStart,
        orderCount: row.orderCount,
        grossAmount: BigInt(row.grossAmount),
        commissionAmount: BigInt(row.commissionAmount),
        publisherAmount: BigInt(row.publisherAmount),
      })),
    };
  }
}
