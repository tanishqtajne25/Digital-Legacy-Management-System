import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresAuditLogger } from '../src/lib/audit/audit-logger.js';
import { SystemClock } from '../src/lib/clock.js';
import { runSeed } from './seed.js';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

const runtimeUrl =
  process.env['TEST_DATABASE_URL'] ??
  process.env['DATABASE_URL'] ??
  'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test?schema=public';

const migratorUrl =
  process.env['TEST_MIGRATION_DATABASE_URL'] ??
  process.env['MIGRATION_DATABASE_URL'] ??
  'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test?schema=public';

const createdUserIds: string[] = [];
const createdClaimIds: string[] = [];

async function createSyntheticUser(prisma: PrismaClient, tag: string): Promise<string> {
  const id = randomUUID();
  await prisma.user.create({
    data: {
      id,
      email: `${tag}-${id}@test.example`,
      passwordHash: '$dev-scrypt$synthetic$hash',
      fullName: `Synthetic ${tag}`,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    },
  });
  createdUserIds.push(id);
  return id;
}

describe('Phase 1 database schema constraints and least-privilege roles', () => {
  let runtimePrisma: PrismaClient;
  let migratorClient: Client;
  let runtimeClient: Client;

  beforeAll(async () => {
    runtimePrisma = new PrismaClient({ datasources: { db: { url: runtimeUrl } } });
    await runtimePrisma.$connect();

    migratorClient = new Client({ connectionString: migratorUrl });
    await migratorClient.connect();

    runtimeClient = new Client({ connectionString: runtimeUrl });
    await runtimeClient.connect();

    await runSeed(runtimePrisma);
  });

  afterAll(async () => {
    if (createdClaimIds.length > 0) {
      await runtimePrisma.claimDocument.deleteMany({
        where: { claimId: { in: createdClaimIds } },
      });
      await runtimePrisma.claim.deleteMany({
        where: { id: { in: createdClaimIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await runtimePrisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await runtimePrisma.$disconnect();
    await migratorClient.end();
    await runtimeClient.end();
  });

  it('rejects cross-owner asset_grants via trg_asset_grants_same_owner', async () => {
    const ownerA = await createSyntheticUser(runtimePrisma, 'owner-a');
    const ownerB = await createSyntheticUser(runtimePrisma, 'owner-b');

    const asset = await runtimePrisma.asset.create({
      data: { ownerId: ownerA, categoryId: 1, name: `Asset-${randomUUID()}` },
    });
    const contact = await runtimePrisma.contact.create({
      data: {
        ownerId: ownerB,
        fullName: 'Foreign Contact',
        email: `foreign-${randomUUID()}@test.example`,
        relationship: 'FRIEND',
      },
    });

    await expect(
      runtimePrisma.assetGrant.create({
        data: {
          assetId: asset.id,
          contactId: contact.id,
          trigger: 'DEATH',
          delayDays: 0,
        },
      }),
    ).rejects.toThrow(/cross-owner violation/);
  });

  it('allows same-owner asset_grants and enforces INCAPACITY access_days check', async () => {
    const ownerId = await createSyntheticUser(runtimePrisma, 'owner-grant');
    const asset = await runtimePrisma.asset.create({
      data: { ownerId, categoryId: 6, name: `Cloud-${randomUUID()}` },
    });
    const contact = await runtimePrisma.contact.create({
      data: {
        ownerId,
        fullName: 'Guardian Contact',
        email: `guardian-${randomUUID()}@test.example`,
        relationship: 'LEGAL_REP',
      },
    });

    await expect(
      runtimePrisma.assetGrant.create({
        data: {
          assetId: asset.id,
          contactId: contact.id,
          trigger: 'INCAPACITY',
          delayDays: 0,
          accessDays: null,
        },
      }),
    ).rejects.toThrow();

    const validGrant = await runtimePrisma.assetGrant.create({
      data: {
        assetId: asset.id,
        contactId: contact.id,
        trigger: 'INCAPACITY',
        delayDays: 0,
        accessDays: 14,
      },
    });
    expect(validGrant.accessDays).toBe(14);
  });

  it('enforces at most one open claim per (contact_id, trigger) and allows new claim after terminal status', async () => {
    const ownerId = await createSyntheticUser(runtimePrisma, 'owner-claim');
    const contact = await runtimePrisma.contact.create({
      data: {
        ownerId,
        fullName: 'Claimant Contact',
        email: `claimant-${randomUUID()}@test.example`,
        relationship: 'SPOUSE',
      },
    });

    const firstClaim = await runtimePrisma.claim.create({
      data: { contactId: contact.id, trigger: 'DEATH', status: 'DRAFT' },
    });
    createdClaimIds.push(firstClaim.id);

    await expect(
      runtimePrisma.claim.create({
        data: { contactId: contact.id, trigger: 'DEATH', status: 'SUBMITTED' },
      }),
    ).rejects.toThrow(/uq_claims_one_open|Unique constraint/);

    await runtimePrisma.claim.update({
      where: { id: firstClaim.id },
      data: { status: 'REJECTED', decisionNote: 'Synthetic terminal transition test' },
    });

    const secondClaim = await runtimePrisma.claim.create({
      data: { contactId: contact.id, trigger: 'DEATH', status: 'DRAFT' },
    });
    createdClaimIds.push(secondClaim.id);
    expect(secondClaim.id).not.toBe(firstClaim.id);
  });

  it('enforces MANUAL verification requires verified_by and non-MANUAL forbids verified_by', async () => {
    const ownerId = await createSyntheticUser(runtimePrisma, 'owner-verif');
    const verifierId = await createSyntheticUser(runtimePrisma, 'verifier');
    const contact = await runtimePrisma.contact.create({
      data: {
        ownerId,
        fullName: 'Doc Claimant',
        email: `doc-claimant-${randomUUID()}@test.example`,
        relationship: 'CHILD',
      },
    });
    const claim = await runtimePrisma.claim.create({
      data: { contactId: contact.id, trigger: 'DEATH', status: 'DRAFT' },
    });
    createdClaimIds.push(claim.id);

    const doc = await runtimePrisma.claimDocument.create({
      data: {
        claimId: claim.id,
        docType: 'DEATH_CERTIFICATE',
        originalName: 'synthetic-cert.pdf',
        mimeType: 'application/pdf',
        sizeBytes: BigInt(1024),
        storageKey: `key-${randomUUID()}`,
        contentSha256: Buffer.alloc(32, 7),
        wrappedDek: Buffer.alloc(48, 3),
        cryptoVersion: 1,
      },
    });

    await expect(
      runtimePrisma.documentVerification.create({
        data: {
          claimDocumentId: doc.id,
          method: 'MANUAL',
          result: 'PASS',
          verifiedBy: null,
        },
      }),
    ).rejects.toThrow();

    await expect(
      runtimePrisma.documentVerification.create({
        data: {
          claimDocumentId: doc.id,
          method: 'OCR',
          result: 'PASS',
          verifiedBy: verifierId,
        },
      }),
    ).rejects.toThrow();

    const validManual = await runtimePrisma.documentVerification.create({
      data: {
        claimDocumentId: doc.id,
        method: 'MANUAL',
        result: 'PASS',
        verifiedBy: verifierId,
      },
    });
    expect(validManual.verifiedBy).toBe(verifierId);
  });

  it('enforces audit_log is append-only (rejects UPDATE, DELETE, TRUNCATE)', async () => {
    const auditLogger = new PostgresAuditLogger(new SystemClock());
    await runtimePrisma.$transaction(async (tx) => {
      await auditLogger.record(tx, {
        action: 'test.audit.append_only',
        entityType: 'system',
        metadata: { test: true },
      });
    });

    const inserted = await runtimePrisma.auditLog.findFirstOrThrow({
      where: { action: 'test.audit.append_only' },
      orderBy: { id: 'desc' },
    });

    await expect(
      migratorClient.query('UPDATE audit_log SET action = $1 WHERE id = $2', [
        'tampered.action',
        inserted.id.toString(),
      ]),
    ).rejects.toThrow(/append-only/);

    await expect(
      migratorClient.query('DELETE FROM audit_log WHERE id = $1', [inserted.id.toString()]),
    ).rejects.toThrow(/append-only/);

    await expect(migratorClient.query('TRUNCATE TABLE audit_log')).rejects.toThrow(/append-only/);
  });

  it('enforces least-privilege DB role app_runtime (SEC-CONFIG-04)', async () => {
    await expect(runtimeClient.query('CREATE TABLE should_fail_ddl (id int)')).rejects.toThrow(
      /permission denied/,
    );

    await expect(runtimeClient.query('SELECT * FROM _prisma_migrations')).rejects.toThrow(
      /permission denied/,
    );

    await expect(
      runtimeClient.query("UPDATE audit_log SET action = 'tamper' WHERE id = -1"),
    ).rejects.toThrow(/permission denied|append-only/);

    await expect(runtimeClient.query('DELETE FROM audit_log WHERE id = -1')).rejects.toThrow(
      /permission denied|append-only/,
    );
  });

  it('enforces email lowercase and waiting_period_days bounds on users', async () => {
    await expect(
      runtimePrisma.user.create({
        data: {
          email: `UpperCase-${randomUUID()}@test.example`,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: 'Bad Email Case',
        },
      }),
    ).rejects.toThrow();

    await expect(
      runtimePrisma.user.create({
        data: {
          email: `bad-wait-${randomUUID()}@test.example`,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: 'Bad Wait Period',
          waitingPeriodDays: 2,
        },
      }),
    ).rejects.toThrow();
  });

  it('runs seed idempotently without duplicating reference rows', async () => {
    await runSeed(runtimePrisma);
    const roleCount = await runtimePrisma.role.count();
    const categoryCount = await runtimePrisma.assetCategory.count();
    expect(roleCount).toBe(3);
    expect(categoryCount).toBe(10);
  });
});
