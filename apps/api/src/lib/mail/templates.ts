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
    case 'CLAIM_SUBMITTED_OWNER': {
      const trigger = typeof payload['trigger'] === 'string' ? payload['trigger'] : 'LEGACY';
      const claimId = typeof payload['claimId'] === 'string' ? payload['claimId'] : '';
      return {
        to: recipientEmail,
        subject: `Urgent: A ${trigger} claim was submitted on your account`,
        text: `A ${trigger} claim (reference ${claimId}) has been submitted for verification against your account.\nIf this claim is unauthorized, sign in immediately or prepare to contest it.\n`,
      };
    }
    case 'CLAIM_UPDATE_CLAIMANT': {
      const status = typeof payload['status'] === 'string' ? payload['status'] : 'UPDATED';
      const note = typeof payload['note'] === 'string' ? payload['note'] : '';
      return {
        to: recipientEmail,
        subject: `Update on your legacy claim (${status})`,
        text: `Your claim status has changed to ${status}.${note ? `\nReviewer note: ${note}` : ''}\nSign in to view details.\n`,
      };
    }
    case 'WAITING_PERIOD_STARTED_OWNER': {
      const endsAt =
        typeof payload['waitingPeriodEndsAt'] === 'string' ? payload['waitingPeriodEndsAt'] : '';
      return {
        to: recipientEmail,
        subject: 'Important: Claim approved — mandatory waiting period started',
        text: `A claim against your account was approved by a verifier and entered the mandatory waiting period ending at ${endsAt}.\nSign in with MFA or use the contest action before that time to block release.\n`,
      };
    }
    case 'CLAIM_CONTESTED': {
      const claimId = typeof payload['claimId'] === 'string' ? payload['claimId'] : '';
      const reason =
        typeof payload['reason'] === 'string' ? payload['reason'] : 'Contested by owner';
      return {
        to: recipientEmail,
        subject: 'Alert: Legacy claim has been contested and frozen',
        text: `Claim ${claimId} has entered terminal CONTESTED status (${reason}). All pending releases are cancelled and administrators have been alerted.\n`,
      };
    }
    case 'RELEASE_AVAILABLE': {
      const claimId = typeof payload['claimId'] === 'string' ? payload['claimId'] : '';
      const count =
        typeof payload['releaseCount'] === 'number' ? String(payload['releaseCount']) : '0';
      return {
        to: recipientEmail,
        subject: 'Digital legacy access is now available',
        text: `Your approved claim (${claimId}) has completed the waiting period. ${count} designated asset release(s) are now available in your Releases view.\n`,
      };
    }
    case 'RELEASE_REVOKED': {
      const claimId = typeof payload['claimId'] === 'string' ? payload['claimId'] : '';
      const reason =
        typeof payload['reason'] === 'string' ? payload['reason'] : 'Revoked or expired';
      return {
        to: recipientEmail,
        subject: 'Notice: Legacy release access has been revoked or ended',
        text: `Access tied to claim ${claimId} is no longer active (${reason}).\n`,
      };
    }
    default: {
      const _exhaustive: never = template;
      const name = String(_exhaustive);
      return {
        to: recipientEmail,
        subject: `Notification: ${name}`,
        text: `You have a new notification (${name}). Sign in to view details.`,
      };
    }
  }
}
