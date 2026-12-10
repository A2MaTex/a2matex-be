import { CleanExecutionAuthorizationRequestsJob } from './jobs/execution-authorization.job.ts';
import { ExecutionAuthorizationRepo } from '../routes/execution-authorization/execution-authorization.repo.ts';
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TopUpCoreModule } from '../routes/topup/topup-core.module.ts';
import { SharedModule } from '../shared/shared.module.ts';
import { CRON_JOBS, type CronJobDefinition } from './cron-job.interface.ts';
import { CronRunner } from './cron-runner.service.ts';
import { TopUpReconcileJob } from './jobs/topup-reconcile.job.ts';
import { CleanExpiredUploadSessionsJob } from './jobs/static.job.ts';
import { DispatchReportNotificationsJob, ExpirePendingReportsJob } from './jobs/report.job.ts';
import { ReportCoreModule } from '../routes/report/report-core.module.ts';
import { ReportNotificationService } from '../routes/report/report-notification.service.ts';

// No controllers here, and only import modules without controllers (TopUpCoreModule,
// not TopUpModule): anything imported would expose its routes on the cron port.
@Module({
  imports: [ScheduleModule.forRoot(), SharedModule, TopUpCoreModule, ReportCoreModule],
  providers: [
    CronRunner,
    TopUpReconcileJob,
    CleanExpiredUploadSessionsJob,
    ExecutionAuthorizationRepo,
    CleanExecutionAuthorizationRequestsJob,
    ExpirePendingReportsJob,
    DispatchReportNotificationsJob,
    ReportNotificationService,
    // The single job list: a new job goes into `providers` above and `inject` below.
    {
      provide: CRON_JOBS,
      useFactory: (...jobs: CronJobDefinition[]) => jobs,
      inject: [
        TopUpReconcileJob,
        CleanExpiredUploadSessionsJob,
        CleanExecutionAuthorizationRequestsJob,
        ExpirePendingReportsJob,
        DispatchReportNotificationsJob,
      ],
    },
  ],
})
export class CronModule {}
