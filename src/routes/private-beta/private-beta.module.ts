import { Module } from '@nestjs/common';
import { PublisherModule } from '../publisher/publisher.module.ts';
import { EntitlementModule } from '../entitlement/entitlement.module.ts';
import { SubmissionRepo } from '../submission/submission.repo.ts';
import { WorkflowRevisionModule } from '../workflow-revision/workflow-revision.module.ts';
import { InvitationController } from './invitation.controller.ts';
import { InvitationService } from './invitation.service.ts';
import { PrivateBetaController } from './private-beta.controller.ts';
import { PrivateEntitlementController } from './private-entitlement.controller.ts';
import { PrivateBetaRepo } from './private-beta.repo.ts';
import { PrivateBetaService } from './private-beta.service.ts';
import { PrivateBetaPostScanService } from './post-scan.service.ts';
import { PrivateBetaBuildNotifier } from './build-notification.service.ts';

// The post-scan service is exported on its own so the consumer process can take it
// without the HTTP controller: PrivateBetaPostScanModule exists for exactly that.
@Module({
  imports: [PublisherModule, WorkflowRevisionModule, EntitlementModule],
  controllers: [PrivateBetaController, InvitationController, PrivateEntitlementController],
  providers: [
    PrivateBetaService,
    InvitationService,
    PrivateBetaRepo,
    PrivateBetaPostScanService,
    PrivateBetaBuildNotifier,
    SubmissionRepo,
  ],
  exports: [PrivateBetaPostScanService],
})
export class PrivateBetaModule {}

// Declared rather than imported by the consumer: importing PrivateBetaModule would
// register its HTTP controller in the consumer process, which has no HTTP layer.
@Module({
  providers: [PrivateBetaPostScanService, PrivateBetaBuildNotifier, PrivateBetaRepo],
  exports: [PrivateBetaPostScanService, PrivateBetaBuildNotifier],
})
export class PrivateBetaPostScanModule {}
