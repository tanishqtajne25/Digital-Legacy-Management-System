import { Queue, Worker } from 'bullmq';
import { loadConfig } from './config/env.js';
import { createContainer } from './container.js';
import { processCleanupExpiredRecords, processVerifyAuditChain } from './jobs/maintenance.job.js';
import { processPendingNotifications } from './jobs/send-notifications.job.js';
import {
  processExpireReleases,
  processWaitingPeriodReleases,
} from './jobs/release-lifecycle.job.js';
import { processVerifyDocumentJob } from './jobs/verify-document.job.js';

export const LEGACY_QUEUE_NAME = 'legacy-jobs';
const SEND_NOTIFICATIONS_JOB = 'send-notifications';
export const VERIFY_DOCUMENT_JOB = 'verify-document';
const WAITING_PERIOD_JOB = 'waiting-period';
const EXPIRE_RELEASES_JOB = 'expire-releases';
const VERIFY_AUDIT_CHAIN_JOB = 'verify-audit-chain';
const CLEANUP_JOB = 'cleanup';

async function startWorker(): Promise<void> {
  const config = loadConfig();
  const container = createContainer(config);

  const connection = { url: config.REDIS_URL };
  const queue = new Queue(LEGACY_QUEUE_NAME, { connection });

  await queue.upsertJobScheduler(
    SEND_NOTIFICATIONS_JOB,
    { every: 15_000 },
    { name: SEND_NOTIFICATIONS_JOB },
  );
  await queue.upsertJobScheduler(
    WAITING_PERIOD_JOB,
    { every: 60_000 },
    { name: WAITING_PERIOD_JOB },
  );
  await queue.upsertJobScheduler(
    EXPIRE_RELEASES_JOB,
    { every: 300_000 },
    { name: EXPIRE_RELEASES_JOB },
  );
  await queue.upsertJobScheduler(
    VERIFY_AUDIT_CHAIN_JOB,
    { every: 86_400_000 },
    { name: VERIFY_AUDIT_CHAIN_JOB },
  );
  await queue.upsertJobScheduler(CLEANUP_JOB, { every: 86_400_000 }, { name: CLEANUP_JOB });

  const worker = new Worker(
    LEGACY_QUEUE_NAME,
    async (job) => {
      if (job.name === SEND_NOTIFICATIONS_JOB) {
        const sent = await processPendingNotifications({
          prisma: container.prisma,
          mailSender: container.mailSender,
          clock: container.clock,
          logger: container.logger,
          webOrigin: config.WEB_ORIGIN,
        });
        if (sent > 0) {
          container.logger.info({ sent }, 'Processed notification outbox batch');
        }
        return;
      }

      if (job.name === WAITING_PERIOD_JOB) {
        const released = await processWaitingPeriodReleases({
          prisma: container.prisma,
          storage: container.storageService,
          audit: container.auditLogger,
          clock: container.clock,
          logger: container.logger,
        });
        if (released > 0) {
          container.logger.info({ released }, 'Processed waiting-period releases');
        }
        return;
      }

      if (job.name === EXPIRE_RELEASES_JOB) {
        const expired = await processExpireReleases({
          prisma: container.prisma,
          storage: container.storageService,
          audit: container.auditLogger,
          clock: container.clock,
          logger: container.logger,
        });
        if (expired > 0) {
          container.logger.info({ expired }, 'Processed expired incapacity releases');
        }
        return;
      }

      if (job.name === VERIFY_AUDIT_CHAIN_JOB) {
        const res = await processVerifyAuditChain({
          prisma: container.prisma,
          clock: container.clock,
          logger: container.logger,
        });
        container.logger.info(
          { valid: res.valid, checkedCount: res.checkedCount },
          'Daily audit chain verification finished',
        );
        return;
      }

      if (job.name === CLEANUP_JOB) {
        const summary = await processCleanupExpiredRecords({
          prisma: container.prisma,
          clock: container.clock,
          logger: container.logger,
        });
        container.logger.info(summary, 'Daily expired tokens/sessions cleanup finished');
        return;
      }

      if (job.name === VERIFY_DOCUMENT_JOB) {
        const payload = job.data as { claimId?: unknown } | undefined;
        if (typeof payload?.claimId === 'string') {
          await processVerifyDocumentJob({
            claimId: payload.claimId,
            prisma: container.prisma,
            storage: container.storageService,
            keyWrapper: container.keyWrapper,
            verifiers: container.documentVerifiers,
            audit: container.auditLogger,
            clock: container.clock,
            logger: container.logger,
          });
        }
      }
    },
    { connection, concurrency: 2 },
  );

  worker.on('failed', (job, err) => {
    container.logger.error({ jobId: job?.id, jobName: job?.name, err }, 'Background job failed');
  });

  container.logger.info('Background worker started');

  const shutdown = (signal: string): void => {
    container.logger.info({ signal }, 'Shutting down background worker');
    Promise.all([worker.close(), queue.close()])
      .then(() => container.close())
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        container.logger.error({ err }, 'Error shutting down worker');
        process.exit(1);
      });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const isEntrypoint =
  process.argv[1]?.endsWith('worker.ts') || process.argv[1]?.endsWith('worker.js');
if (isEntrypoint) {
  startWorker().catch((err: unknown) => {
    console.error('Worker startup failed:', err);
    process.exit(1);
  });
}
