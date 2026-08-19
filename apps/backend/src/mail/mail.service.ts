import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

/**
 * Sends transactional email (onboarding invites, password-reset OTPs, notifications).
 * - If SMTP/Gmail credentials are configured, sends real email.
 * - Otherwise runs in DEV mode: logs the message to the console (nothing is lost),
 *   so the flows are fully testable without a mail provider. Add credentials to go live.
 */
/**
 * A file to attach to an outbound email. Buffer-only on purpose — no `path` or
 * `href` variant — so a caller cannot make the mail transport read from the
 * local filesystem or fetch a remote URL on its behalf.
 */
export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: nodemailer.Transporter | null = null;
  private readonly from: string;
  readonly live: boolean;

  constructor(private readonly config: ConfigService) {
    const host = config.get<string>('SMTP_HOST');
    const user =
      config.get<string>('SMTP_USER') || config.get<string>('GMAIL_USER');
    const pass =
      config.get<string>('SMTP_PASS') ||
      config.get<string>('GMAIL_APP_PASSWORD');
    this.from = config.get<string>('MAIL_FROM') || user || 'no-reply@hrms.app';

    if (user && pass) {
      // Pooled connections: reuse a small set of SMTP sockets instead of opening a
      // fresh one per email — cuts per-send latency and avoids bursting many
      // concurrent connections at the provider when several recipients are notified
      // for one event (applicant + every approver).
      const pool = { pool: true, maxConnections: 3, maxMessages: 100 };
      this.transporter = host
        ? nodemailer.createTransport({
            host,
            port: config.get<number>('SMTP_PORT', 587),
            secure: false,
            auth: { user, pass },
            ...pool,
          })
        : nodemailer.createTransport({
            service: 'gmail',
            auth: { user, pass },
            ...pool,
          }); // Gmail App Password
      this.live = true;
      this.logger.log(`Mail configured (${host || 'gmail'})`);
    } else {
      this.live = false;
      this.logger.warn(
        'Mail not configured — running in DEV mode (emails are logged, not sent)',
      );
    }
  }

  async send(
    to: string,
    subject: string,
    body: string,
    attachments?: MailAttachment[],
  ): Promise<{ delivered: boolean }> {
    if (!this.transporter) {
      if (attachments?.length) {
        this.logger.warn(
          `DEV EMAIL attachments: ${attachments.map((a) => a.filename).join(', ')}`,
        );
      }
      this.logger.warn(
        `\n────── DEV EMAIL ──────\nTo: ${to}\nSubject: ${subject}\n${body}\n───────────────────────`,
      );
      return { delivered: false };
    }
    try {
      await this.transporter.sendMail({
        from: this.from,
        to,
        subject,
        text: body,
        // Spread rather than always passed: nodemailer turns a present-but-empty
        // `attachments` array into a multipart message, which would restructure
        // every existing plain-text email in the app for no reason.
        ...(attachments?.length ? { attachments } : {}),
      });
      return { delivered: true };
    } catch (e: any) {
      this.logger.error(`Email to ${to} failed: ${e.message}`);
      return { delivered: false };
    }
  }
}
