import { Inject, Injectable, Logger } from '@nestjs/common';
import { ReleaseChannel } from '../../shared/constants/release-channel.constant.ts';
import { EmailService } from '../../shared/services/email.service.tsx';
import { PRIVATE_BETA_EMAIL_MAX_FINDINGS } from './private-beta.constant.ts';
import { PrivateBetaRepo } from './private-beta.repo.ts';

// Which email a build result deserves, in one place. The two callers — the post-scan step
// and the packaging step — report what happened and nothing else; neither decides whether
// mail goes out, nor whether the build was private.
@Injectable()
export class PrivateBetaBuildNotifier {
  private readonly logger = new Logger(PrivateBetaBuildNotifier.name);

  constructor(
    @Inject(PrivateBetaRepo) private readonly privateBetaRepo: PrivateBetaRepo,
    @Inject(EmailService) private readonly emailService: EmailService,
  ) {}

  // The scan found something wrong with the workflow. A business result: retrying produces
  // the same findings, so this is the final word on that build.
  notifyWorkflowInvalid(submissionId: string): Promise<void> {
    return this.send(submissionId, 'invalid');
  }

  // The package was built and published.
  notifyReady(submissionId: string): Promise<void> {
    return this.send(submissionId, 'ready');
  }

  // Packaging or publication failed in a way that cannot be retried into success.
  notifyBuildFailed(submissionId: string): Promise<void> {
    return this.send(submissionId, 'build-failed');
  }

  private async send(
    submissionId: string,
    kind: 'invalid' | 'ready' | 'build-failed',
  ): Promise<void> {
    try {
      const target = await this.privateBetaRepo.findBuildNotifyTarget(submissionId);
      // A public build reaches these call sites too. It must produce no new mail (FR-056).
      if (!target || target.type !== ReleaseChannel.PRIVATE) {
        return;
      }

      const common = {
        email: target.email,
        submissionId,
        scanAttempt: target.scanAttempt,
        productName: target.productName ?? 'A2MaTeX',
        version: target.version ?? '',
      };

      if (kind === 'invalid') {
        const all = readFindings(target.scanResult);
        await this.emailService.sendPrivateBetaInvalid({
          ...common,
          findings: all.slice(0, PRIVATE_BETA_EMAIL_MAX_FINDINGS),
          omittedCount: Math.max(0, all.length - PRIVATE_BETA_EMAIL_MAX_FINDINGS),
        });
        return;
      }
      await (kind === 'ready'
        ? this.emailService.sendPrivateBetaReady(common)
        : this.emailService.sendPrivateBetaBuildFailed(common));
    } catch (error) {
      // The build result is already committed and readable through the progress route. A
      // mail failure must not undo it or turn a finished build into a retry.
      this.logger.error(
        `Private beta ${kind} email failed submissionId=${submissionId}: ` +
          `${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }
}

// Only `code` and `message` cross into email. `details` is scanner output shaped by the
// workflow itself, which FR-055 keeps out.
function readFindings(scanResult: unknown): { code: string; message: string }[] {
  if (!scanResult || typeof scanResult !== 'object') {
    return [];
  }
  const findings = (scanResult as { findings?: unknown }).findings;
  if (!Array.isArray(findings)) {
    return [];
  }
  return findings.flatMap((finding) => {
    if (!finding || typeof finding !== 'object') {
      return [];
    }
    const { code, message } = finding as { code?: unknown; message?: unknown };
    return typeof code === 'string' && typeof message === 'string' ? [{ code, message }] : [];
  });
}
