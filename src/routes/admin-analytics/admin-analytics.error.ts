import { UnprocessableEntityException } from '@nestjs/common';

// 422 chứ không phải cắt bớt dữ liệu: một chuỗi thời gian bị truncate sẽ vẽ thành đồ thị
// nói sai mà không ai biết. Người gọi đổi `bucket` sang tuần hoặc tháng là xong.
//
// Error.AnalyticsDateRangeInvalid không nằm ở đây: superRefine của các input đã chặn khoảng
// ngày lộn ngược ngay tầng xác thực với đúng mã đó.
export const AnalyticsRangeTooWideException = new UnprocessableEntityException(
  'Error.AnalyticsRangeTooWide',
);
