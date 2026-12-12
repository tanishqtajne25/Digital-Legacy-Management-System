import { Queue, Worker } from 'bullmq';
import { loadConfig } from './config/env.js';
import { createContainer } from './container.js';
import { processPendingNotifications } from './jobs/send-notifications.job.js';

const QUEUE_NAME = 'legacy-jobs';
const SEND_NOTIFICATIONS_JOB = 'send-notifications';

async function startWorker(): Promise<void> {
  const config = loadConfig();
  const container = createContainer(config);

  const connection = { url: config.REDIS_URL };
  const queue = new Queue(QUEUE_NAME, { connection });

  await queue.upsertJobScheduler(
    SEND_NOTIFICATIONS_JOB,
    { every: 15_000 },
    { name: SEND_NOTIFICATIONS_JOB },
  );

  const worker = new Worker(
    QUEUE_NAME,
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

startWorker().catch((err: unknown) => {
  console.error('Worker startup failed:', err);
  process.exit(1);
});
