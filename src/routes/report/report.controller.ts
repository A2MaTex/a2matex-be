import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiHeader,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { ZodResponse } from 'nestjs-zod';
import { ActiveUser } from '../../shared/decorators/active-user.decorator.ts';
import { SkipPermissionCheck } from '../../shared/decorators/auth.decorator.ts';
import { IDEMPOTENCY_KEY_HEADER } from '../../shared/decorators/idempotency-key.decorator.ts';
import { ReportAttachmentService } from './report-attachment.service.ts';
import {
  AnswerReportInputDTO,
  AnswerReportOutputDTO,
  CancelReportOutputDTO,
  CreateReportInputDTO,
  CreateReportOutputDTO,
  parseAnswerReport,
  parseCreateReport,
  parseReportEligibility,
  parseReportIdempotencyKey,
  parseReportId,
  parseReportList,
  REPORT_MAX_IMAGE_BYTES,
  ReportAttachmentDTO,
  ReportEligibilityDTO,
  ReportDetailDTO,
  ReportListDTO,
  type ReportInbox,
} from './report.dto.ts';
import { ReportLifecycleService } from './report-lifecycle.service.ts';
import { ReportService } from './report.service.ts';

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@Controller('reports')
export class ReportController {
  constructor(
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(ReportAttachmentService) private readonly attachments: ReportAttachmentService,
    @Inject(ReportLifecycleService) private readonly lifecycle: ReportLifecycleService,
  ) {}

  @Get('eligibility')
  @SkipPermissionCheck()
  @ApiQuery({ name: 'productId', required: false, schema: { type: 'string', format: 'uuid' } })
  @ZodResponse({ type: ReportEligibilityDTO })
  eligibility(@ActiveUser('userId') reporterId: string, @Query() query: unknown) {
    const { productId } = parseReportEligibility(query);
    return this.reports.getEligibility(reporterId, productId ?? null);
  }

  @Post()
  @SkipPermissionCheck()
  @ApiHeader({ name: IDEMPOTENCY_KEY_HEADER, required: true, description: 'UUID' })
  @ApiBody({ type: CreateReportInputDTO })
  @ApiOkResponse({ type: CreateReportOutputDTO, description: 'Identical idempotent replay' })
  @ZodResponse({ status: HttpStatus.CREATED, type: CreateReportOutputDTO })
  async create(
    @ActiveUser('userId') reporterId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) header: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const key = parseReportIdempotencyKey(header);
    const result = await this.reports.create(reporterId, key, parseCreateReport(body));
    if (result.replayed) response.status(HttpStatus.OK);
    return result.report;
  }

  @Post('attachments')
  @SkipPermissionCheck()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['image'],
      properties: { image: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('image', {
      limits: { files: 1, fields: 0, fileSize: REPORT_MAX_IMAGE_BYTES + 1 },
    }),
  )
  @ZodResponse({ status: HttpStatus.CREATED, type: ReportAttachmentDTO })
  uploadImage(
    @ActiveUser('userId') uploaderId: string,
    @UploadedFile() image: { buffer: Buffer; mimetype: string } | undefined,
  ) {
    return this.attachments.upload(uploaderId, image);
  }

  @Get(':reportId')
  @SkipPermissionCheck()
  @Header('Cache-Control', 'private, no-store')
  @ZodResponse({ type: ReportDetailDTO })
  detail(@ActiveUser('userId') userId: string, @Param('reportId') id: string) {
    return this.lifecycle.detail(userId, parseReportId(id));
  }

  @Put(':reportId/cancel')
  @SkipPermissionCheck()
  @ZodResponse({ type: CancelReportOutputDTO })
  cancel(@ActiveUser('userId') userId: string, @Param('reportId') id: string) {
    return this.lifecycle.cancel(userId, parseReportId(id));
  }

  @Post(':reportId/answer')
  @SkipPermissionCheck()
  @ApiBody({ type: AnswerReportInputDTO })
  @ZodResponse({ status: HttpStatus.OK, type: AnswerReportOutputDTO })
  answer(
    @ActiveUser('userId') userId: string,
    @Param('reportId') id: string,
    @Body() body: unknown,
  ) {
    return this.lifecycle.answer(userId, parseReportId(id), parseAnswerReport(body));
  }
}

function ReportInboxRoute(inbox: ReportInbox) {
  const decorators = [
    Get(`${inbox}/reports`),
    SkipPermissionCheck(),
    ApiQuery({ name: 'page', required: false, type: Number }),
    ApiQuery({ name: 'limit', required: false, type: Number }),
    ApiQuery({
      name: 'status',
      required: false,
      enum: ['PENDING', 'ANSWERED', 'CANCELLED', 'REJECTED'],
    }),
    ApiQuery({ name: 'productId', required: false, schema: { type: 'string', format: 'uuid' } }),
    ZodResponse({ type: ReportListDTO }),
  ];
  if (inbox !== 'publisher')
    decorators.push(
      ApiQuery({ name: 'scope', required: false, enum: ['ALL', 'SYSTEM', 'PRODUCT'] }),
    );
  if (inbox === 'customer')
    decorators.push(
      ApiQuery({ name: 'receiverType', required: false, enum: ['ADMIN', 'PUBLISHER'] }),
    );
  return applyDecorators(...decorators);
}

@ApiTags('Reports')
@ApiBearerAuth('access-token')
@Controller()
export class ReportInboxController {
  constructor(@Inject(ReportLifecycleService) private readonly lifecycle: ReportLifecycleService) {}

  @ReportInboxRoute('customer')
  customer(@ActiveUser('userId') userId: string, @Query() query: unknown) {
    return this.lifecycle.list(userId, 'customer', parseReportList(query, 'customer'));
  }

  @ReportInboxRoute('publisher')
  publisher(@ActiveUser('userId') userId: string, @Query() query: unknown) {
    return this.lifecycle.list(userId, 'publisher', parseReportList(query, 'publisher'));
  }

  @ReportInboxRoute('admin')
  admin(@ActiveUser('userId') userId: string, @Query() query: unknown) {
    return this.lifecycle.list(userId, 'admin', parseReportList(query, 'admin'));
  }
}
