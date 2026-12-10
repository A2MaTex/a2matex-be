import { Module } from '@nestjs/common';
import { ReportController, ReportInboxController } from './report.controller.ts';
import { ReportCoreModule } from './report-core.module.ts';
import { ReportService } from './report.service.ts';

@Module({
  imports: [ReportCoreModule],
  controllers: [ReportController, ReportInboxController],
  providers: [ReportService],
})
export class ReportModule {}
