import type { PrismaClient } from '@prisma/client';
import type { Logger } from 'pino';
import type { Clock } from '../lib/clock.js';
import type { MailSender } from '../lib/mail/mail-sender.js';
import { renderNotificationEmail } from '../lib/mail/templates.js';

const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 50;

export interface NotificationProcessorDeps {
  readonly prisma: PrismaClient;
  readonly mailSender: MailSender;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly webOrigin: string;
}

/**
 * Drains PENDING outbox notifications idempotently via MailSender (§10.2).
 */
export async function processPendingNotifications(
  deps: NotificationProcessorDeps,
): Promise<number> {
  const pending = await deps.prisma.notification.findMany({
    where: { status: 'PENDING', attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: 'asc' },
    take: BATCH_SIZE,
  });

  let sentCount = 0;
  for (const row of pending) {
    const now = deps.clock.now();
    try {
      const message = renderNotificationEmail({
        recipientEmail: row.recipientEmail,
        template: row.template,
        payload:
          row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
            ? Object.fromEntries(Object.entries(row.payload))
            : {},
        webOrigin: deps.webOrigin,
      });
      await deps.mailSender.send(message);

      await deps.prisma.notification.update({
        where: { id: row.id },
        data: {
          status: 'SENT',
          sentAt: now,
          attempts: row.attempts + 1,
          lastError: null,
        },
      });
      sentCount += 1;
    } catch (err: unknown) {
      const nextAttempts = row.attempts + 1;
      const errMsg = err instanceof Error ? err.message : 'Unknown mail send error';
      deps.logger.error({ notificationId: row.id, err }, 'Failed sending notification email');

      await deps.prisma.notification.update({
        where: { id: row.id },
        data: {
          attempts: nextAttempts,
          lastError: errMsg.slice(0, 500),
          status: nextAttempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING',
        },
      });
    }
  }

  return sentCount;
}
