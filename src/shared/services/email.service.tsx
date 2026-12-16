import { Injectable } from '@nestjs/common';
import { Resend } from 'resend';
import envConfig from '../config.ts';
import * as React from 'react';
import OTPEmail from '../notification-templates/otp.email.tsx';
import UserBannedEmail from '../notification-templates/user-banned.email.tsx';
import UserUnbannedEmail from '../notification-templates/user-unbanned.email.tsx';
import SubmissionReviewEmail from '../notification-templates/submission-review.email.tsx';
import PrivateBetaInvitationEmail from '../notification-templates/private-beta-invitation.email.tsx';
import PrivateBetaInvalidEmail from '../notification-templates/private-beta-invalid.email.tsx';
import PrivateBetaBuildFailedEmail from '../notification-templates/private-beta-build-failed.email.tsx';
import PrivateBetaReadyEmail from '../notification-templates/private-beta-ready.email.tsx';

@Injectable()
export class EmailService {
  private resend: Resend;
  constructor() {
    this.resend = new Resend(envConfig.RESEND_API_KEY);
  }

  async sendReportNotification(
    message: { from: string; to: string; subject: string; text: string },
    idempotencyKey: string,
  ) {
    return this.sendOrThrow('report', this.resend.emails.send(message, { idempotencyKey }));
  }
  // Keyed by the invitation so a resend of the same pending invitation, or a redelivered
  // request, produces one email rather than several.
  async sendPrivateBetaInvitation(payload: {
    email: string;
    invitationId: string;
    senderName: string;
    productName: string;
    startsAt: string;
    expiresAt: string;
  }) {
    return this.sendOrThrow(
      'private-beta-invitation',
      this.resend.emails.send(
        {
          from: envConfig.EMAIL_FROM,
          to: [payload.email],
          subject: `Lời mời dùng thử ${payload.productName}`,
          react: (
            <PrivateBetaInvitationEmail
              senderName={payload.senderName}
              productName={payload.productName}
              startsAt={payload.startsAt}
              expiresAt={payload.expiresAt}
            />
          ),
        },
        { idempotencyKey: `private-beta-invite:${payload.invitationId}` },
      ),
    );
  }

  // Resend reports a refusal in `result.error` rather than by throwing, so a send that never
  // left the building is indistinguishable from a delivered one unless it is checked here.
  private async sendOrThrow(
    kind: string,
    send: Promise<{ error?: unknown; data?: unknown }>,
  ): Promise<void> {
    const result = await send;
    if (result.error || !result.data) {
      throw new Error(
        `${kind} email was not accepted by Resend: ${JSON.stringify(result.error ?? 'no data')}`,
      );
    }
  }

  // The three build-result emails below share one key shape:
  //   private-beta:<submissionId>:<scanAttempt>:<kind>
  // `scanAttempt` is only moved by an Admin rescan, never by a queue redelivery, so the key
  // is stable across every redelivery of one build and FR-054 holds without any state here.
  async sendPrivateBetaInvalid(payload: {
    email: string;
    submissionId: string;
    scanAttempt: number;
    productName: string;
    version: string;
    findings: { code: string; message: string }[];
    omittedCount: number;
  }) {
    return this.sendOrThrow(
      'private-beta-invalid',
      this.resend.emails.send(
        {
          from: envConfig.EMAIL_FROM,
          to: [payload.email],
          subject: `Bản dùng thử ${payload.productName} không dựng được`,
          react: (
            <PrivateBetaInvalidEmail
              productName={payload.productName}
              version={payload.version}
              findings={payload.findings}
              omittedCount={payload.omittedCount}
            />
          ),
        },
        { idempotencyKey: `private-beta:${payload.submissionId}:${payload.scanAttempt}:invalid` },
      ),
    );
  }

  async sendPrivateBetaBuildFailed(payload: {
    email: string;
    submissionId: string;
    scanAttempt: number;
    productName: string;
    version: string;
  }) {
    return this.sendOrThrow(
      'private-beta-build-failed',
      this.resend.emails.send(
        {
          from: envConfig.EMAIL_FROM,
          to: [payload.email],
          subject: `Đóng gói bản dùng thử ${payload.productName} thất bại`,
          react: (
            <PrivateBetaBuildFailedEmail
              productName={payload.productName}
              version={payload.version}
            />
          ),
        },
        {
          idempotencyKey: `private-beta:${payload.submissionId}:${payload.scanAttempt}:build-failed`,
        },
      ),
    );
  }

  async sendPrivateBetaReady(payload: {
    email: string;
    submissionId: string;
    scanAttempt: number;
    productName: string;
    version: string;
  }) {
    return this.sendOrThrow(
      'private-beta-ready',
      this.resend.emails.send(
        {
          from: envConfig.EMAIL_FROM,
          to: [payload.email],
          subject: `Bản dùng thử ${payload.productName} ${payload.version} đã sẵn sàng`,
          react: (
            <PrivateBetaReadyEmail productName={payload.productName} version={payload.version} />
          ),
        },
        { idempotencyKey: `private-beta:${payload.submissionId}:${payload.scanAttempt}:ready` },
      ),
    );
  }

  async sendOTP(payload: { email: string; code: string; subject: string }) {
    // if (envConfig.NODE_ENV !== 'production') {
    //   console.log(`OTP Email: ${payload.email}, Code: ${payload.code}`);
    // }
    return this.resend.emails.send({
      from: envConfig.EMAIL_FROM,
      to: [payload.email],
      subject: payload.subject,
      react: <OTPEmail otpCode={payload.code} title={payload.subject} />,
    });
  }

  async sendUserBanned(payload: {
    email: string;
    username: string;
    reason: string;
    changedAt: string;
  }) {
    return this.resend.emails.send({
      from: envConfig.EMAIL_FROM,
      to: [payload.email],
      subject: 'Tài khoản A2MaTex của bạn đã bị cấm',
      react: (
        <UserBannedEmail
          username={payload.username}
          reason={payload.reason}
          changedAt={payload.changedAt}
        />
      ),
    });
  }

  async sendUserUnbanned(payload: {
    email: string;
    username: string;
    status: 'ACTIVE' | 'INACTIVE';
    reason: string;
    changedAt: string;
  }) {
    return this.resend.emails.send({
      from: envConfig.EMAIL_FROM,
      to: [payload.email],
      subject: 'Lệnh cấm tài khoản A2MaTeX của bạn đã được gỡ',
      react: (
        <UserUnbannedEmail
          username={payload.username}
          status={payload.status}
          reason={payload.reason}
          changedAt={payload.changedAt}
        />
      ),
    });
  }

  sendSubmissionReviewResult(payload: {
    email: string;
    subject: string;
    productName: string;
    submissionNumber: number;
    nextStep: string;
  }) {
    return this.resend.emails.send({
      from: envConfig.EMAIL_FROM,
      to: [payload.email],
      subject: payload.subject,
      react: (
        <SubmissionReviewEmail
          title={payload.subject}
          productName={payload.productName}
          submissionNumber={payload.submissionNumber}
          nextStep={payload.nextStep}
        />
      ),
    });
  }
}
