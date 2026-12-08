import { AdminAnalyticsService } from '../admin-analytics.service.ts';
import type { AdminAnalyticsRepo } from '../admin-analytics.repo.ts';

vi.mock('../admin-analytics.repo.ts', () => ({
  AdminAnalyticsRepo: class AdminAnalyticsRepo {},
  ANALYTICS_TIMEZONE: 'Asia/Ho_Chi_Minh',
  MAX_TIMESERIES_BUCKETS: 400,
}));

const EMPTY_TOTALS = {
  orderCount: 0,
  distinctBuyers: 0,
  distinctProducts: 0,
  distinctPublishers: 0,
  grossAmount: 0n,
  commissionAmount: 0n,
  publisherAmount: 0n,
};

// Mốc ô là timestamp KHÔNG múi giờ do Postgres trả về sau AT TIME ZONE, nên dựng bằng
// Date.UTC mới đúng cách service đọc chúng.
const bucketAt = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day));

function makeService(repo: Partial<Record<keyof AdminAnalyticsRepo, unknown>>) {
  return new AdminAnalyticsService(repo as unknown as AdminAnalyticsRepo);
}

describe('AdminAnalyticsService.summariseRevenue', () => {
  it('trả 0 thay vì ném khi chưa có đơn nào', async () => {
    const service = makeService({ summariseRevenue: vi.fn().mockResolvedValue(EMPTY_TOTALS) });

    const result = await service.summariseRevenue({});

    // Chia cho 0 trong BigInt ném RangeError, nên hai field dẫn xuất phải tự chặn.
    expect(result.avgOrderValue).toBe(0n);
    expect(result.effectiveCommissionRateBps).toBe(0);
  });

  it('cắt phần lẻ của đơn trung bình và tỉ lệ hoa hồng thay vì làm tròn', async () => {
    const service = makeService({
      summariseRevenue: vi.fn().mockResolvedValue({
        ...EMPTY_TOTALS,
        orderCount: 7,
        grossAmount: 1_010_000n,
        commissionAmount: 253_000n,
      }),
    });

    const result = await service.summariseRevenue({});

    expect(result.avgOrderValue).toBe(144_285n); // 144285.71…
    expect(result.effectiveCommissionRateBps).toBe(2504); // 2504.95…
  });

  it('dội lại khoảng ngày đã nhận, null khi bỏ trống', async () => {
    const service = makeService({ summariseRevenue: vi.fn().mockResolvedValue(EMPTY_TOTALS) });
    const from = new Date('2026-12-01T00:00:00+07:00');

    expect((await service.summariseRevenue({ from })).range).toEqual({ from, to: null });
  });
});

describe('AdminAnalyticsService.getRevenueTimeseries', () => {
  const rows = [
    {
      bucketStart: '2026-12-01',
      orderCount: 2,
      grossAmount: '110000',
      commissionAmount: '33000',
      publisherAmount: '77000',
    },
  ];

  it('trả chuỗi rỗng khi chưa có đơn nào, không phải lỗi', async () => {
    const service = makeService({ findTimeseriesBounds: vi.fn().mockResolvedValue(null) });

    const result = await service.getRevenueTimeseries({ bucket: 'day' });

    expect(result.items).toEqual([]);
    expect(result.timezone).toBe('Asia/Ho_Chi_Minh');
  });

  it('đổi tiền dạng chuỗi của truy vấn thô về BigInt', async () => {
    const service = makeService({
      findTimeseriesBounds: vi.fn().mockResolvedValue({
        lo: bucketAt(2026, 12, 1),
        hi: bucketAt(2026, 12, 1),
        loBucket: bucketAt(2026, 12, 1),
        hiBucket: bucketAt(2026, 12, 1),
      }),
      findRevenueTimeseries: vi.fn().mockResolvedValue(rows),
    });

    const [point] = (await service.getRevenueTimeseries({ bucket: 'day' })).items;

    expect(point.grossAmount).toBe(110_000n);
    expect(point.commissionAmount).toBe(33_000n);
  });

  // Số ô không lộ ra ngoài, nhưng NGƯỠNG thì có: đúng 400 ô phải qua, 401 ô phải ném. Thử ở
  // biên là cách duy nhất kiểm được phép đếm mà không phá vỏ bọc của service.
  //
  // Đếm bằng khoảng cách UTC thô từng sai ở đây: nó cho 401 ô lọt qua.
  it.each([
    ['day', 399, true],
    ['day', 400, false],
    ['week', 399 * 7, true],
    ['week', 400 * 7, false],
  ] as const)('bucket %s cách %i ngày: qua được = %s', async (bucket, days, shouldPass) => {
    const loBucket = bucketAt(2020, 1, 1);
    const hiBucket = new Date(loBucket.getTime() + days * 86_400_000);
    const findRevenueTimeseries = vi.fn().mockResolvedValue([]);
    const service = makeService({
      findTimeseriesBounds: vi
        .fn()
        .mockResolvedValue({ lo: loBucket, hi: hiBucket, loBucket, hiBucket }),
      findRevenueTimeseries,
    });

    const call = service.getRevenueTimeseries({ bucket });

    if (shouldPass) {
      await call;
      expect(findRevenueTimeseries).toHaveBeenCalledOnce();
    } else {
      await expect(call).rejects.toThrow();
      expect(findRevenueTimeseries).not.toHaveBeenCalled();
    }
  });

  it.each([
    [399, true],
    [400, false],
  ])('bucket month cách %i tháng: qua được = %s', async (months, shouldPass) => {
    const loBucket = bucketAt(2000, 1, 1);
    const hiBucket = bucketAt(2000 + Math.floor(months / 12), (months % 12) + 1, 1);
    const findRevenueTimeseries = vi.fn().mockResolvedValue([]);
    const service = makeService({
      findTimeseriesBounds: vi
        .fn()
        .mockResolvedValue({ lo: loBucket, hi: hiBucket, loBucket, hiBucket }),
      findRevenueTimeseries,
    });

    const call = service.getRevenueTimeseries({ bucket: 'month' });

    if (shouldPass) {
      await call;
      expect(findRevenueTimeseries).toHaveBeenCalledOnce();
    } else {
      await expect(call).rejects.toThrow();
    }
  });

  it('từ chối khoảng rộng hơn trần thay vì cắt bớt chuỗi', async () => {
    const findRevenueTimeseries = vi.fn();
    const service = makeService({
      findTimeseriesBounds: vi.fn().mockResolvedValue({
        lo: bucketAt(2020, 1, 1),
        hi: bucketAt(2026, 1, 1),
        loBucket: bucketAt(2020, 1, 1),
        hiBucket: bucketAt(2026, 1, 1),
      }),
      findRevenueTimeseries,
    });

    // Đồ thị bị cắt bớt là đồ thị nói sai mà không ai biết, nên phải ném chứ không trả thiếu.
    await expect(service.getRevenueTimeseries({ bucket: 'day' })).rejects.toThrow();
    expect(findRevenueTimeseries).not.toHaveBeenCalled();
  });

  it('cho qua cùng khoảng đó khi gom theo tháng', async () => {
    const findRevenueTimeseries = vi.fn().mockResolvedValue([]);
    const service = makeService({
      findTimeseriesBounds: vi.fn().mockResolvedValue({
        lo: bucketAt(2020, 1, 1),
        hi: bucketAt(2026, 1, 1),
        loBucket: bucketAt(2020, 1, 1),
        hiBucket: bucketAt(2026, 1, 1),
      }),
      findRevenueTimeseries,
    });

    await service.getRevenueTimeseries({ bucket: 'month' });

    expect(findRevenueTimeseries).toHaveBeenCalledOnce();
  });
});

describe('AdminAnalyticsService.listTopProducts', () => {
  it('giữ tổng của CẢ TẬP, không cộng lại từ các dòng của trang', async () => {
    const service = makeService({
      findTopProducts: vi.fn().mockResolvedValue([
        {
          productId: 'p1',
          productName: 'Alpha',
          slug: 'alpha',
          productStatus: 'ACTIVE',
          publisherUserId: 'u1',
          publisherUsername: 'pub',
          orderCount: 4,
          distinctBuyers: 2,
          grossAmount: '410000',
          commissionAmount: '123000',
          publisherAmount: '287000',
          firstPaidAt: new Date(),
          lastPaidAt: new Date(),
        },
      ]),
      // Một người mua hai app chỉ là MỘT người ở tổng, nhưng được đếm ở cả hai dòng — nên
      // tổng không bao giờ được suy ra bằng cách cộng các dòng lại.
      summariseTopProducts: vi.fn().mockResolvedValue({
        orderCount: 7,
        distinctBuyers: 2,
        productCount: 3,
        grossAmount: '1010000',
        commissionAmount: '253000',
        publisherAmount: '757000',
      }),
    });

    const result = await service.listTopProducts({
      page: 1,
      limit: 10,
      sortBy: 'gross',
      order: 'desc',
    });

    expect(result.totals.distinctBuyers).toBe(2);
    expect(result.totals.grossAmount).toBe(1_010_000n);
    expect(result.items[0].grossAmount).toBe(410_000n);
    expect(result.totalItems).toBe(3);
    expect(result.totalPages).toBe(1);
  });
});
