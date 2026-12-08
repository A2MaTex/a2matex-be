import { z } from 'zod';
import { ORDER_PAGE_SIZE_MAX } from '../../shared/constants/order.constant.ts';
import { ProductStatus } from '../../shared/constants/product.constant.ts';
import { zBigIntAsString, zCoerceDate, zDate } from '../../shared/utils/zod.ts';

const DATE_RANGE_INVALID = 'Error.AnalyticsDateRangeInvalid';

// `from` so bằng `gte`, `to` so bằng `lt` — cùng công ước với sổ cái (wallet.repo.ts), nên
// client muốn lấy trọn một ngày thì truyền đầu ngày hôm sau. Không đoán múi giờ ở đây:
// mốc đi vào phải là ISO đầy đủ có offset.
const DateRangeInput = {
  from: zCoerceDate().optional(),
  to: zCoerceDate().optional(),
};

const refineDateRange = (
  { from, to }: { from?: Date; to?: Date },
  ctx: z.RefinementCtx,
) => {
  if (from && to && from > to) {
    ctx.addIssue({ code: 'custom', message: DATE_RANGE_INVALID, path: ['from'] });
  }
};

// ---- Tổng doanh thu và hoa hồng ----

export const GetRevenueSummaryInput = z.object(DateRangeInput).strict().superRefine(refineDateRange);

export type GetRevenueSummaryInputType = z.infer<typeof GetRevenueSummaryInput>;

// Mọi số tiền là chuỗi thập phân: trần giá đã vượt Number.MAX_SAFE_INTEGER.
//
// grossAmount là DOANH THU GHI NHẬN, không phải tiền mặt đã vào ngân hàng — phần lớn số dư
// trong hệ thống là credit tự phát hành. Đối soát tiền thật nằm ở
// GET /admin/wallet-transactions/reconciliation.
export const RevenueSummaryOutput = z.object({
  range: z.object({ from: zDate().nullable(), to: zDate().nullable() }),
  orderCount: z.number().int().nonnegative(),
  distinctBuyers: z.number().int().nonnegative(),
  distinctProducts: z.number().int().nonnegative(),
  distinctPublishers: z.number().int().nonnegative(),
  grossAmount: zBigIntAsString(),
  commissionAmount: zBigIntAsString(),
  publisherAmount: zBigIntAsString(),
  avgOrderValue: zBigIntAsString(),
  // Tỉ lệ THỰC TẾ trên tập đơn đã bán, không phải COMMISSION_RATE_BPS đang cấu hình: mỗi
  // đơn đóng cứng tỉ lệ lúc trả tiền, nên hai số lệch nhau là bình thường.
  effectiveCommissionRateBps: z.number().int().min(0).max(10000),
});

export type RevenueSummaryOutputType = z.input<typeof RevenueSummaryOutput>;

// ---- Doanh thu theo thời gian ----

export const TIMESERIES_BUCKETS = ['day', 'week', 'month'] as const;

export type TimeseriesBucket = (typeof TIMESERIES_BUCKETS)[number];

export const GetRevenueTimeseriesInput = z
  .object({
    ...DateRangeInput,
    bucket: z.enum(TIMESERIES_BUCKETS).default('day'),
  })
  .strict()
  .superRefine(refineDateRange);

export type GetRevenueTimeseriesInputType = z.infer<typeof GetRevenueTimeseriesInput>;

// Một ô của đồ thị. `bucketStart` là NGÀY LỊCH theo giờ Việt Nam dưới dạng YYYY-MM-DD, cố ý
// không phải timestamp: trả timestamptz về thì trục X sẽ bị client đổi vùng lần nữa và ô
// "hôm nay" lệch bảy tiếng — đúng cái mà việc gom theo giờ VN sinh ra để tránh.
export const RevenueTimeseriesPointOutput = z.object({
  bucketStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  orderCount: z.number().int().nonnegative(),
  grossAmount: zBigIntAsString(),
  commissionAmount: zBigIntAsString(),
  publisherAmount: zBigIntAsString(),
});

export const GetRevenueTimeseriesOutput = z.object({
  bucket: z.enum(TIMESERIES_BUCKETS),
  // Ghi thẳng ra để người đọc đồ thị biết ô ngày được cắt theo múi giờ nào.
  timezone: z.string(),
  // Ô không có đơn vẫn có mặt với số 0: thiếu nó thì đồ thị tự nối liền hai ngày cách nhau
  // một tuần và đường biểu diễn nói sai.
  items: z.array(RevenueTimeseriesPointOutput),
});

export type GetRevenueTimeseriesOutputType = z.input<typeof GetRevenueTimeseriesOutput>;

// ---- App thu được nhiều nhất / được mua nhiều nhất ----

export const TOP_PRODUCT_SORT_FIELDS = [
  'gross',
  'commission',
  'net',
  'orders',
  'buyers',
] as const;

export type TopProductSortField = (typeof TOP_PRODUCT_SORT_FIELDS)[number];

export const GetTopProductsInput = z
  .object({
    ...DateRangeInput,
    page: z.coerce.number().int().positive().safe().default(1),
    limit: z.coerce.number().int().positive().safe().max(ORDER_PAGE_SIZE_MAX).default(10),
    sortBy: z.enum(TOP_PRODUCT_SORT_FIELDS).default('gross'),
    order: z.enum(['desc', 'asc']).default('desc'),
    // Trạng thái HIỆN TẠI của app. DRAFT không với tới được: chỉ app ACTIVE mới mua được
    // (order.service.ts), nên app đã có đơn chỉ còn ba trạng thái.
    status: z
      .enum([
        ProductStatus.DRAFT,
        ProductStatus.ACTIVE,
        ProductStatus.SUSPENDED,
        ProductStatus.ARCHIVED,
      ])
      .optional(),
    publisherUserId: z.uuid().optional(),
  })
  .strict()
  .superRefine(refineDateRange);

export type GetTopProductsInputType = z.infer<typeof GetTopProductsInput>;

export const TopProductOutput = z.object({
  productId: z.uuid(),
  // Nullable vì cột trong database là nullable, không phải vì sẽ gặp: app phải ACTIVE mới
  // bán được, mà app ACTIVE luôn có tên.
  productName: z.string().nullable(),
  slug: z.string().nullable(),
  productStatus: z.enum([
    ProductStatus.DRAFT,
    ProductStatus.ACTIVE,
    ProductStatus.SUSPENDED,
    ProductStatus.ARCHIVED,
  ]),
  // Người NHẬN TIỀN ở đơn gần nhất, không phải chủ app hiện tại: quyền sở hữu đổi được,
  // còn một lần bán đã xảy ra thì không đổi chủ.
  publisher: z.object({ userId: z.uuid(), username: z.string().nullable() }),
  orderCount: z.number().int().nonnegative(),
  distinctBuyers: z.number().int().nonnegative(),
  grossAmount: zBigIntAsString(),
  commissionAmount: zBigIntAsString(),
  publisherAmount: zBigIntAsString(),
  firstPaidAt: zDate(),
  lastPaidAt: zDate(),
});

export type TopProductOutputType = z.input<typeof TopProductOutput>;

// Tổng của CẢ TẬP đã lọc, không phải của trang đang xem — để dòng "Tổng" dưới bảng luôn
// khớp bộ lọc đang áp. distinctBuyers ở đây không bằng tổng các dòng: một người mua hai app
// được đếm một lần ở đây và hai lần ở các dòng.
export const TopProductTotalsOutput = z.object({
  orderCount: z.number().int().nonnegative(),
  distinctBuyers: z.number().int().nonnegative(),
  grossAmount: zBigIntAsString(),
  commissionAmount: zBigIntAsString(),
  publisherAmount: zBigIntAsString(),
});

export const GetTopProductsOutput = z.object({
  items: z.array(TopProductOutput),
  totals: TopProductTotalsOutput,
  totalItems: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
});

export type GetTopProductsOutputType = z.input<typeof GetTopProductsOutput>;
