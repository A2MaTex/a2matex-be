import { Module } from '@nestjs/common';
import { ReportAttachmentService } from './report-attachment.service.ts';
import { ReportLifecycleService } from './report-lifecycle.service.ts';
import { ReportRepo } from './report.repo.ts';

@Module({
  providers: [ReportAttachmentService, ReportLifecycleService, ReportRepo],
  exports: [ReportAttachmentService, ReportLifecycleService, ReportRepo],
})
export class ReportCoreModule {}
