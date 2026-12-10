import { Inject, Injectable } from '@nestjs/common';
import { ReportLifecycleService } from '../../routes/report/report-lifecycle.service.ts';
import { ReportNotificationService } from '../../routes/report/report-notification.service.ts';
import envConfig from '../../shared/config.ts';
import {
  resolveCronSchedule,
  type CronJobDefinition,
  type CronScheduleSource,
} from '../cron-job.interface.ts';

@Injectable()
export class ExpirePendingReportsJob implements CronJobDefinition {
  readonly name = 'expire-pending-reports';
  readonly envKey = 'CRON_REPORT_EXPIRY';
  readonly schedule: string;
  readonly scheduleSource: CronScheduleSource;

  constructor(@Inject(ReportLifecycleService) private readonly reports: ReportLifecycleService) {
    ({ schedule: this.schedule, scheduleSource: this.scheduleSource } = resolveCronSchedule(
      envConfig.CRON_REPORT_EXPIRY,
      '*/5 * * * *',
    ));
  }

  run() {
    return this.reports.expireBatch();
  }
}

@Injectable()
export class DispatchReportNotificationsJob implements CronJobDefinition {
  readonly name = 'dispatch-report-notifications';
  readonly envKey = 'CRON_REPORT_NOTIFICATIONS';
  readonly schedule: string;
  readonly scheduleSource: CronScheduleSource;

  constructor(
    @Inject(ReportNotificationService) private readonly reports: ReportNotificationService,
  ) {
    ({ schedule: this.schedule, scheduleSource: this.scheduleSource } = resolveCronSchedule(
      envConfig.CRON_REPORT_NOTIFICATIONS,
      '* * * * *',
    ));
  }

  run() {
    return this.reports.dispatchBatch();
  }
}
