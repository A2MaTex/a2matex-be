import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ReportStatus } from '../../generated/prisma/enums.ts';
import { zDate } from '../../shared/utils/zod.ts';
import { reportError } from './report.error.ts';

export const REPORT_MAX_IMAGES = 5;
export const REPORT_MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const uuid = z.uuid().toLowerCase();
const eligibilityQuery = z.strictObject({ productId: uuid.optional() });
const receiverType = z.enum(['ADMIN', 'PUBLISHER']);
const answerReport = z.strictObject({
  content: z.string().max(200_000).trim(),
  imageIds: z
    .array(uuid)
    .max(REPORT_MAX_IMAGES)
    .refine((ids) => new Set(ids).size === ids.length)
    .default([]),
});
const createReport = answerReport.extend({
  receiverType,
  productId: uuid.nullable(),
});

export type CreateReportInput = z.output<typeof createReport>;
export class CreateReportInputDTO extends createZodDto(createReport) {}

const eligibilityDecision = z.object({ allowed: z.boolean(), reason: z.string().nullable() });

export class ReportEligibilityDTO extends createZodDto(
  z.object({
    productId: uuid.nullable(),
    hasEntitlement: z.boolean().nullable(),
    isOwnProduct: z.boolean().nullable(),
    dailyLimit: z.number().int(),
    reportsCreatedToday: z.number().int(),
    remainingReportsToday: z.number().int(),
    dailyLimitResetsAt: zDate(),
    pendingReportId: uuid.nullable(),
    receivers: z.object({ ADMIN: eligibilityDecision, PUBLISHER: eligibilityDecision }),
  }),
) {}

export class CreateReportOutputDTO extends createZodDto(
  z.object({
    id: uuid,
    status: z.enum(ReportStatus),
    createdAt: zDate(),
    expiresAt: zDate(),
  }),
) {}

export class ReportAttachmentDTO extends createZodDto(z.object({ staticId: uuid })) {}

export type ReportInbox = 'customer' | 'publisher' | 'admin';
const inboxQuery = z.strictObject({
  page: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().max(2_147_483_647))
    .default(1),
  limit: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.int().max(100))
    .default(10),
  status: z.enum(ReportStatus).optional(),
  productId: uuid.optional(),
  receiverType: receiverType.optional(),
  scope: z.enum(['ALL', 'SYSTEM', 'PRODUCT']).optional(),
});
export type ReportListQuery = z.output<typeof inboxQuery>;
export type AnswerReportInput = z.output<typeof answerReport>;
export class AnswerReportInputDTO extends createZodDto(answerReport) {}

const participant = z.object({ id: uuid, username: z.string() });
const reportFields = z.object({
  id: uuid,
  reporter: participant,
  receiver: z.object({ type: receiverType, id: uuid.nullable(), username: z.string().nullable() }),
  product: z.object({ id: uuid, name: z.string().nullable() }).nullable(),
  status: z.enum(ReportStatus),
  createdAt: zDate(),
  expiresAt: zDate(),
  resolvedAt: zDate().nullable(),
});
const image = z.object({ staticId: uuid, url: z.url(), expiresAt: zDate() });

export class ReportListDTO extends createZodDto(
  z.object({
    items: z.array(reportFields.extend({ contentPreview: z.string() })),
    pagination: z.object({
      page: z.int(),
      limit: z.int(),
      totalItems: z.int(),
      totalPages: z.int(),
    }),
  }),
) {}

export class ReportDetailDTO extends createZodDto(
  reportFields.extend({
    content: z.string(),
    images: z.array(image),
    response: z
      .object({
        content: z.string(),
        images: z.array(image),
        respondedBy: participant,
        respondedAt: zDate(),
      })
      .nullable(),
    cancelledAt: zDate().nullable(),
    permissions: z.object({ canCancel: z.boolean(), canAnswer: z.boolean() }),
  }),
) {}

export class CancelReportOutputDTO extends createZodDto(
  z.object({ id: uuid, status: z.literal('CANCELLED'), cancelledAt: zDate(), resolvedAt: zDate() }),
) {}
export class AnswerReportOutputDTO extends createZodDto(
  z.object({ id: uuid, status: z.literal('ANSWERED'), respondedAt: zDate(), resolvedAt: zDate() }),
) {}

export function parseReportId(value: unknown) {
  const result = uuid.safeParse(value);
  if (!result.success) throw reportError('REPORT_NOT_FOUND');
  return result.data;
}

export function parseReportList(query: unknown, inbox: ReportInbox) {
  const result = inboxQuery.safeParse(query);
  if (!result.success) throw reportError('INVALID_REQUEST');
  const { page, limit, receiverType: receiver, scope } = result.data;
  if (
    (page - 1) * limit > 2_147_483_647 ||
    (receiver && inbox !== 'customer') ||
    (scope && inbox === 'publisher')
  )
    throw reportError('INVALID_REQUEST');
  return result.data;
}

export function parseReportEligibility(query: unknown) {
  const parsed = eligibilityQuery.safeParse(query);
  if (!parsed.success) throw reportError('INVALID_REQUEST');
  return parsed.data;
}

export function parseCreateReport(body: unknown) {
  const parsed = createReport.safeParse(body);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path[0];
  if (field === 'content') throw reportError('INVALID_REPORT_CONTENT');
  if (field === 'imageIds') throw reportError('INVALID_REPORT_IMAGES');
  throw reportError('INVALID_REQUEST');
}

export function parseAnswerReport(body: unknown) {
  const parsed = answerReport.safeParse(body);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path[0];
  if (field === 'content') throw reportError('INVALID_REPORT_CONTENT');
  if (field === 'imageIds') throw reportError('INVALID_REPORT_IMAGES');
  throw reportError('INVALID_REQUEST');
}

export function parseReportIdempotencyKey(header: string | undefined) {
  const parsed = uuid.safeParse(typeof header === 'string' ? header.trim() : header);
  if (!parsed.success) throw reportError('IDEMPOTENCY_KEY_REQUIRED');
  return parsed.data;
}
