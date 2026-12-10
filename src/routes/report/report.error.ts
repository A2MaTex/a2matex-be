import { HttpException } from '@nestjs/common';

const errors = {
  INVALID_REPORT_CONTENT: [
    400,
    'Report content must contain between 1 and 10,000 visible characters.',
  ],
  INVALID_REPORT_IMAGES: [
    400,
    'Provide up to five distinct completed report images that belong to you.',
  ],
  IDEMPOTENCY_KEY_REQUIRED: [400, 'Provide a valid UUID in the Idempotency-Key header.'],
  PRODUCT_REQUIRED: [400, 'A product is required to report to a Publisher.'],
  INVALID_REQUEST: [400, 'Invalid report request.'],
  ENTITLEMENT_REQUIRED: [403, 'You must have purchased this product to report it.'],
  CANNOT_REPORT_OWN_PRODUCT: [403, 'You cannot report a product to yourself as its Publisher.'],
  PRODUCT_NOT_FOUND: [404, 'Product not found.'],
  REPORT_NOT_FOUND: [404, 'Report not found.'],
  FORBIDDEN: [403, 'You cannot perform this report action.'],
  REPORT_ALREADY_RESOLVED: [409, 'This report has already been resolved.'],
  REPORT_EXPIRED: [409, 'The report deadline has passed.'],
  PENDING_PRODUCT_REPORT_EXISTS: [409, 'You already have a pending report for this product.'],
  IDEMPOTENCY_KEY_CONFLICT: [409, 'This idempotency key was used with a different report.'],
  RECEIVER_UNAVAILABLE: [409, 'The Publisher is currently unavailable.'],
  REPORT_DAILY_LIMIT_REACHED: [429, 'You have reached the daily report limit.'],
} as const;

export type ReportErrorCode = keyof typeof errors;

export function reportError(code: ReportErrorCode) {
  const [status, message] = errors[code];
  return new HttpException({ code, message }, status);
}
