import type { NotificationTemplate } from '@prisma/client';
import type { MailMessage } from './mail-sender.js';

/**
 * Renders notification outbox payloads into plain-text emails without leaking secrets (§7.2).
 */
export function renderNotificationEmail(input: {
  readonly recipientEmail: string;
  readonly template: NotificationTemplate;
  readonly payload: Record<string, unknown>;
  readonly webOrigin: string;
}): MailMessage {
  const { recipientEmail, template, payload, webOrigin } = input;

  switch (template) {
    case 'EMAIL_VERIFY': {
      const token = typeof payload['token'] === 'string' ? payload['token'] : '';
      return {
        to: recipientEmail,
        subject: 'Verify your email address',
        text: `Welcome to the Digital Legacy Platform.\n\nVerify your email using this link (expires in 24 hours):\n${webOrigin}/verify-email?token=${encodeURIComponent(token)}\n`,
      };
    }
    case 'PASSWORD_RESET': {
      const token = typeof payload['token'] === 'string' ? payload['token'] : '';
      return {
        to: recipientEmail,
        subject: 'Password reset request',
        text: `A password reset was requested for your account.\n\nReset your password using this link (expires in 30 minutes):\n${webOrigin}/reset-password?token=${encodeURIComponent(token)}\n\nIf you did not request this, you can safely ignore this message.\n`,
      };
    }
    case 'NEW_LOGIN': {
      const ip = typeof payload['ip'] === 'string' ? payload['ip'] : 'unknown IP';
      return {
        to: recipientEmail,
        subject: 'New login to your account',
        text: `A new MFA-verified login occurred on your account from ${ip}.\nIf this was not you, revoke your sessions immediately.\n`,
      };
    }
    case 'SECURITY_ALERT': {
      const reason =
        typeof payload['reason'] === 'string' ? payload['reason'] : 'Account security event';
      return {
        to: recipientEmail,
        subject: 'Security alert on your account',
        text: `Security alert: ${reason}.\nReview your account security settings if you did not initiate this action.\n`,
      };
    }
    case 'CONTACT_DESIGNATED': {
      const ownerName =
        typeof payload['ownerName'] === 'string' ? payload['ownerName'] : 'An account owner';
      const relationship =
        typeof payload['relationship'] === 'string' ? payload['relationship'] : 'contact';
      return {
        to: recipientEmail,
        subject: 'You were designated as a digital legacy contact',
        text: `${ownerName} has designated you (${relationship}) as a trusted contact on the Digital Legacy Platform.\nSign in with this verified email address to view your designations.\n`,
      };
    }
    default: {
      return {
        to: recipientEmail,
        subject: `Notification: ${template}`,
        text: `You have a new notification (${template}). Sign in to view details.`,
      };
    }
  }
}
