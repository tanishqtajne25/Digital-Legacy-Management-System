import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

const require = createRequire(import.meta.url);

function runPrismaWithMigrator(): void {
  const migrationUrl = process.env['MIGRATION_DATABASE_URL'];
  if (!migrationUrl) {
    throw new Error('MIGRATION_DATABASE_URL is required to run database migrations.');
  }

  const prismaEntry = require.resolve('prisma/build/index.js');
  const args = process.argv.slice(2);
  if (args.length === 0) {
    throw new Error('Usage: prisma-migrator <prisma-args...>');
  }

  const result = spawnSync(process.execPath, [prismaEntry, ...args], {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: migrationUrl,
    },
  });

  if (result.error) {
    throw result.error;
  }
  process.exit(result.status ?? 1);
}

runPrismaWithMigrator();
