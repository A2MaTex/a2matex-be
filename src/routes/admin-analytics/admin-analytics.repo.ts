import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.ts';
import type { ProductStatusType } from '../../shared/constants/product.constant.ts';
import { PrismaService } from '../../shared/services/prisma.service.ts';
import type { TimeseriesBucket, TopProductSortField } from './admin-analytics.model.ts';

type DateRange = { from?: Date; to?: Date };

// Ô ngày cắt theo giờ Việt Nam, đóng cứng chứ không nhận từ query: một tham số timezone từ
// client là thêm một đường phải kiểm, mà chưa ai cần hai múi giờ.
export const ANALYTICS_TIMEZONE = 'Asia/Ho_Chi_Minh';

// 400 ô: đủ ~13 tháng theo ngày, 7 năm theo tuần, 33 năm theo tháng. Vượt thì từ chối chứ
// không cắt bớt — đồ thị bị cắt là đồ thị nói sai.
export const MAX_TIMESERIES_BUCKETS = 400;

export type RevenueTotals = {
  orderCount: number;
  grossAmount: bigint;
  commissionAmount: bigint;
  publisherAmount: bigint;
};

export type RevenueCardinality = {
  distinctBuyers: number;
  distinctProducts: number;
  distinctPublishers: number;
};

export type TopProductRow = {
  productId: string;
  productName: string | null;
  slug: string | null;
  productStatus: ProductStatusType;
  publisherUserId: string;
  publisherUsername: string | null;
  orderCount: number;
  distinctBuyers: number;
  grossAmount: string;
  commissionAmount: string;
  publisherAmount: string;
  firstPaidAt: Date;
  lastPaidAt: Date;
};

export type TopProductTotalsRow = {
  orderCount: number;
  distinctBuyers: number;
  productCount: number;
  grossAmount: string;
  commissionAmount: string;
  publisherAmount: string;
};

// Cột sắp xếp lấy từ bảng tra, không bao giờ nội suy chuỗi từ query: `sortBy` đã qua z.enum
// nhưng ORDER BY không nhận tham số nên đây là chỗ duy nhất chặn được injection.
//
// Sắp xếp trên cột NUMERIC của CTE chứ không trên cột ::text ở ngoài: so sánh chuỗi thì
// "9" lớn hơn "10", tức bảng xếp hạng tiền sẽ sai ngay khi có app vượt một chữ số.
const SORT_COLUMNS: Record<TopProductSortField, Prisma.Sql> = {
  gross: Prisma.sql`s.gross`,
  commission: Prisma.sql`s.commission`,
  net: Prisma.sql`s.net`,
  orders: Prisma.sql`s."orderCount"`,
  buyers: Prisma.sql`s."distinctBuyers"`,
};

// NULLS LAST cho cả hai chiều: DESC của Postgres mặc định NULLS FIRST, nên thiếu nó là một
// app không có số liệu leo lên đầu bảng xếp hạng.
const SORT_DIRECTIONS = {
  desc: Prisma.sql`DESC NULLS LAST`,
  asc: Prisma.sql`ASC NULLS LAST`,
} as const;

const BUCKET_UNITS: Record<TimeseriesBucket, Prisma.Sql> = {
  day: Prisma.sql`'day'`,
  week: Prisma.sql`'week'`,
  month: Prisma.sql`'month'`,
};

const BUCKET_STEPS: Record<TimeseriesBucket, Prisma.Sql> = {
  day: Prisma.sql`'1 day'::interval`,
  week: Prisma.sql`'1 week'::interval`,
  month: Prisma.sql`'1 month'::interval`,
};

export type TimeseriesPointRow = {
  bucketStart: string;
  orderCount: number;
  grossAmount: string;
  commissionAmount: string;
  publisherAmount: string;
};

@Injectable()
export class AdminAnalyticsRepo {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  // `to` là `lt`, không `lte` — client truyền đầu ngày hôm sau để lấy trọn ngày.
  private paidAtWhere({ from, to }: DateRange): Prisma.OrderWhereInput {
    if (!from && !to) {
      return {};
    }
    return {
      paidAt: {
        ...(from ? { gte: from } : {}),
        ...(to ? { lt: to } : {}),
      },
    };
  }

  private orderFilters(input: DateRange & { publisherUserId?: string }): Prisma.Sql {
    const parts: Prisma.Sql[] = [];
    if (input.from) {
      parts.push(Prisma.sql`AND o."paidAt" >= ${input.from}`);
    }
    if (input.to) {
      parts.push(Prisma.sql`AND o."paidAt" < ${input.to}`);
    }
    if (input.publisherUserId) {
      parts.push(Prisma.sql`AND o."publisherUserId" = ${input.publisherUserId}::uuid`);
    }
    return parts.length > 0 ? Prisma.join(parts, ' ') : Prisma.empty;
  }

  private statusFilter(status?: ProductStatusType): Prisma.Sql {
    return status ? Prisma.sql`AND p.status = ${status}::"ProductStatus"` : Prisma.empty;
  }

  // Một lần quét cho cả tiền lẫn lượng: hai truy vấn cũ đọc đúng cùng một tập dòng với
  // cùng một WHERE, nên tách ra là trả giá hai lần cho một việc.
  //
  // Đánh đổi: SUM(bigint) trong raw trả về numeric nên phải ::text rồi đổi lại ở service,
  // chứ aggregate của Prisma thì giữ nguyên bigint. Đổi một phép chuyển kiểu lấy một lần
  // quét toàn bảng là đáng.
  async summariseRevenue(range: DateRange): Promise<RevenueTotals & RevenueCardinality> {
    const rows = await this.prisma.$queryRaw<
      {
        orderCount: number;
        distinctBuyers: number;
        distinctProducts: number;
        distinctPublishers: number;
        grossAmount: string;
        commissionAmount: string;
        publisherAmount: string;
      }[]
    >`
      SELECT count(*)::int                                AS "orderCount",
             count(DISTINCT o."customerId")::int          AS "distinctBuyers",
             count(DISTINCT o."productId")::int           AS "distinctProducts",
             count(DISTINCT o."publisherUserId")::int     AS "distinctPublishers",
             COALESCE(SUM(o."totalAmount"), 0)::text      AS "grossAmount",
             COALESCE(SUM(o."commissionAmount"), 0)::text AS "commissionAmount",
             COALESCE(SUM(o."publisherAmount"), 0)::text  AS "publisherAmount"
      FROM "Order" o
      WHERE TRUE ${this.orderFilters(range)}
    `;
    const row = rows[0];
    return {
      orderCount: row?.orderCount ?? 0,
      distinctBuyers: row?.distinctBuyers ?? 0,
      distinctProducts: row?.distinctProducts ?? 0,
      distinctPublishers: row?.distinctPublishers ?? 0,
      grossAmount: BigInt(row?.grossAmount ?? '0'),
      commissionAmount: BigInt(row?.commissionAmount ?? '0'),
      publisherAmount: BigInt(row?.publisherAmount ?? '0'),
    };
  }

  async findTopProducts(input: {
    from?: Date;
    to?: Date;
    status?: ProductStatusType;
    publisherUserId?: string;
    sortBy: TopProductSortField;
    order: 'desc' | 'asc';
    skip: number;
    take: number;
  }): Promise<TopProductRow[]> {
    const orderFilters = this.orderFilters(input);
    // publisherUserId của ĐƠN GẦN NHẤT. o.id phá hoà để kết quả không đổi giữa hai lần gọi
    // khi hai đơn trùng mốc paidAt.
    return this.prisma.$queryRaw<TopProductRow[]>`
      WITH scoped AS (
        SELECT o."productId"                                 AS "productId",
               count(*)::int                                 AS "orderCount",
               count(DISTINCT o."customerId")::int            AS "distinctBuyers",
               SUM(o."totalAmount")                           AS gross,
               SUM(o."commissionAmount")                      AS commission,
               SUM(o."publisherAmount")                       AS net,
               MIN(o."paidAt")                                AS "firstPaidAt",
               MAX(o."paidAt")                                AS "lastPaidAt",
               (array_agg(o."publisherUserId" ORDER BY o."paidAt" DESC, o.id DESC))[1]
                                                              AS "publisherUserId"
        FROM "Order" o
        WHERE TRUE ${orderFilters}
        GROUP BY o."productId"
      )
      SELECT s."productId"::text        AS "productId",
             p.name                     AS "productName",
             p.slug                     AS "slug",
             p.status::text             AS "productStatus",
             s."publisherUserId"::text  AS "publisherUserId",
             u.username                 AS "publisherUsername",
             s."orderCount"             AS "orderCount",
             s."distinctBuyers"         AS "distinctBuyers",
             s.gross::text              AS "grossAmount",
             s.commission::text         AS "commissionAmount",
             s.net::text                AS "publisherAmount",
             s."firstPaidAt"            AS "firstPaidAt",
             s."lastPaidAt"             AS "lastPaidAt"
      FROM scoped s
      JOIN "Product" p ON p.id = s."productId"
      JOIN "User" u ON u.id = s."publisherUserId"
      WHERE TRUE ${this.statusFilter(input.status)}
      ORDER BY ${SORT_COLUMNS[input.sortBy]} ${SORT_DIRECTIONS[input.order]},
               s."productId" ASC
      LIMIT ${input.take} OFFSET ${input.skip}
    `;
  }

  // Tổng của cả tập, tính lại từ "Order" chứ không cộng các dòng: distinctBuyers của toàn
  // tập nhỏ hơn tổng distinctBuyers từng app, vì một người mua nhiều app chỉ là một người.
  // productCount cũng là totalItems của phân trang.
  async summariseTopProducts(input: {
    from?: Date;
    to?: Date;
    status?: ProductStatusType;
    publisherUserId?: string;
  }): Promise<TopProductTotalsRow> {
    const rows = await this.prisma.$queryRaw<TopProductTotalsRow[]>`
      SELECT count(*)::int                                   AS "orderCount",
             count(DISTINCT o."customerId")::int             AS "distinctBuyers",
             count(DISTINCT o."productId")::int              AS "productCount",
             COALESCE(SUM(o."totalAmount"), 0)::text         AS "grossAmount",
             COALESCE(SUM(o."commissionAmount"), 0)::text    AS "commissionAmount",
             COALESCE(SUM(o."publisherAmount"), 0)::text     AS "publisherAmount"
      FROM "Order" o
      JOIN "Product" p ON p.id = o."productId"
      WHERE TRUE ${this.orderFilters(input)} ${this.statusFilter(input.status)}
    `;
    return (
      rows[0] ?? {
        orderCount: 0,
        distinctBuyers: 0,
        productCount: 0,
        grossAmount: '0',
        commissionAmount: '0',
        publisherAmount: '0',
      }
    );
  }

  // Mốc thật của chuỗi thời gian. Bỏ trống `from` thì lấy đơn đầu tiên trong hệ thống, nên
  // đồ thị không bắt đầu từ một ngày trống rỗng tuỳ ý.
  //
  // `to` lùi một micro giây trước khi cắt ô: nó là mốc LOẠI TRỪ, nên dùng thẳng sẽ sinh thêm
  // một ô cuối mà bộ lọc `< to` đảm bảo không bao giờ có đơn — một ngày rỗng giả ở mép phải
  // mọi đồ thị có khoảng ngày.
  //
  // Trả về cả mốc ô ĐÃ CẮT để đếm số ô cho đúng: đếm theo khoảng cách UTC thì một khoảng
  // 23:59 → 00:01 giờ địa phương ra 1 ngày trong khi thực tế là 3 ô.
  async findTimeseriesBounds(
    range: DateRange & { bucket: TimeseriesBucket },
  ): Promise<{ lo: Date; hi: Date; loBucket: Date; hiBucket: Date } | null> {
    const unit = BUCKET_UNITS[range.bucket];

    // Truyền đủ hai mốc thì không cần đọc bảng: COALESCE KHÔNG bỏ qua được min()/max() ở
    // tầng kế hoạch, nên nhánh chung vẫn quét toàn bảng dù hai mốc đã biết sẵn. Việc cắt ô
    // vẫn để Postgres làm — tự cắt theo giờ địa phương bằng JavaScript là mở ra một họ lỗi
    // mới đúng chỗ vừa sửa xong.
    if (range.from && range.to) {
      const bounded = await this.prisma.$queryRaw<
        { lo: Date; hi: Date; loBucket: Date; hiBucket: Date }[]
      >`
        SELECT ${range.from}::timestamptz                          AS lo,
               ${range.to}::timestamptz - interval '1 microsecond' AS hi,
               date_trunc(${unit}, ${range.from}::timestamptz AT TIME ZONE ${ANALYTICS_TIMEZONE})
                 AS "loBucket",
               date_trunc(
                 ${unit},
                 (${range.to}::timestamptz - interval '1 microsecond') AT TIME ZONE ${ANALYTICS_TIMEZONE}
               ) AS "hiBucket"
      `;
      return bounded[0] ?? null;
    }

    const rows = await this.prisma.$queryRaw<
      { lo: Date | null; hi: Date | null; loBucket: Date | null; hiBucket: Date | null }[]
    >`
      WITH bounds AS (
        SELECT COALESCE(${range.from ?? null}::timestamptz, min(o."paidAt")) AS lo,
               COALESCE(
                 ${range.to ?? null}::timestamptz - interval '1 microsecond',
                 max(o."paidAt")
               ) AS hi
        FROM "Order" o
        WHERE TRUE ${this.orderFilters(range)}
      )
      SELECT lo, hi,
             date_trunc(${unit}, lo AT TIME ZONE ${ANALYTICS_TIMEZONE}) AS "loBucket",
             date_trunc(${unit}, hi AT TIME ZONE ${ANALYTICS_TIMEZONE}) AS "hiBucket"
      FROM bounds
    `;
    const row = rows[0];
    return row?.lo && row?.hi && row.loBucket && row.hiBucket
      ? { lo: row.lo, hi: row.hi, loBucket: row.loBucket, hiBucket: row.hiBucket }
      : null;
  }

  // generate_series dựng khung ô TRƯỚC rồi LEFT JOIN số liệu vào: gom trực tiếp từ "Order"
  // thì ngày không có đơn biến mất khỏi kết quả.
  //
  // AT TIME ZONE đổi timestamptz thành giờ địa phương rồi mới date_trunc — đảo thứ tự hai
  // phép này là ô ngày cắt theo UTC và lệch bảy tiếng.
  async findRevenueTimeseries(input: {
    from?: Date;
    to?: Date;
    bucket: TimeseriesBucket;
    lo: Date;
    hi: Date;
  }): Promise<TimeseriesPointRow[]> {
    const unit = BUCKET_UNITS[input.bucket];
    const step = BUCKET_STEPS[input.bucket];
    return this.prisma.$queryRaw<TimeseriesPointRow[]>`
      WITH series AS (
        SELECT generate_series(
                 date_trunc(${unit}, ${input.lo}::timestamptz AT TIME ZONE ${ANALYTICS_TIMEZONE}),
                 date_trunc(${unit}, ${input.hi}::timestamptz AT TIME ZONE ${ANALYTICS_TIMEZONE}),
                 ${step}
               ) AS bucket_start
      ),
      grouped AS (
        SELECT date_trunc(${unit}, o."paidAt" AT TIME ZONE ${ANALYTICS_TIMEZONE}) AS bucket_start,
               count(*)::int            AS "orderCount",
               SUM(o."totalAmount")      AS gross,
               SUM(o."commissionAmount") AS commission,
               SUM(o."publisherAmount")  AS net
        FROM "Order" o
        WHERE TRUE ${this.orderFilters(input)}
          -- Kẹp theo đúng mốc đã dựng khung: thiếu nó, một đơn ghi vào GIỮA hai truy vấn rơi
          -- vào ô mà series không có, rồi LEFT JOIN nuốt mất không một tiếng động.
          AND o."paidAt" >= ${input.lo}
          AND o."paidAt" <= ${input.hi}
        GROUP BY 1
      )
      SELECT to_char(s.bucket_start, 'YYYY-MM-DD')     AS "bucketStart",
             COALESCE(g."orderCount", 0)               AS "orderCount",
             COALESCE(g.gross, 0)::text                AS "grossAmount",
             COALESCE(g.commission, 0)::text           AS "commissionAmount",
             COALESCE(g.net, 0)::text                  AS "publisherAmount"
      FROM series s
      LEFT JOIN grouped g ON g.bucket_start = s.bucket_start
      ORDER BY s.bucket_start ASC
    `;
  }
}
