import {
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import QRCode from 'qrcode';
import { parseEnv } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { processWaitingPeriodReleases } from '../src/jobs/release-lifecycle.job.js';
import { processVerifyDocumentJob } from '../src/jobs/verify-document.job.js';
import { FakeClock } from '../src/lib/clock.js';
import { FakeMailSender } from '../src/lib/mail/mail-sender.js';
import {
  OcrDocumentVerifier,
  QrDocumentVerifier,
  SignatureDocumentVerifier,
  buildSignedQrCanonicalPayload,
} from '../src/lib/verification/verifiers.js';
import { ClaimsRepository } from '../src/modules/claims/claims.repository.js';
import { ClaimsService } from '../src/modules/claims/claims.service.js';
import { VerifierClaimsService } from '../src/modules/claims/verifier-claims.service.js';
import { ReleasesRepository } from '../src/modules/releases/releases.repository.js';
import { ReleasesService } from '../src/modules/releases/releases.service.js';
import { VaultRepository } from '../src/modules/vault/vault.repository.js';
import { VaultService } from '../src/modules/vault/vault.service.js';

interface Stats {
  readonly count: number;
  readonly meanMs: number;
  readonly sdMs: number;
  readonly minMs: number;
  readonly maxMs: number;
}

function summarizeSamples(samples: readonly number[]): Stats {
  const n = samples.length;
  const meanMs = samples.reduce((acc, v) => acc + v, 0) / n;
  const variance = samples.reduce((acc, v) => acc + (v - meanMs) ** 2, 0) / n;
  return {
    count: n,
    meanMs,
    sdMs: Math.sqrt(variance),
    minMs: Math.min(...samples),
    maxMs: Math.max(...samples),
  };
}

function formatStats(stats: Stats): string {
  return `${stats.meanMs.toFixed(3)} ± ${stats.sdMs.toFixed(3)} ms (n=${String(stats.count)}, min=${stats.minMs.toFixed(3)}, max=${stats.maxMs.toFixed(3)})`;
}

function benchmarkCipherSuite(
  algorithm: 'aes-256-gcm' | 'chacha20-poly1305',
  payloadBytes: number,
  warmup: number,
  runs: number,
): { readonly encrypt: Stats; readonly decrypt: Stats } {
  const key = randomBytes(32);
  const aad = Buffer.from('asset_secret|owner-bench|entity-bench', 'utf8');
  const plaintext = randomBytes(payloadBytes);

  const encryptSamples: number[] = [];
  const decryptSamples: number[] = [];

  for (let i = 0; i < warmup + runs; i += 1) {
    const iv = randomBytes(12);
    const t0 = performance.now();
    const cipher =
      algorithm === 'aes-256-gcm'
        ? createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
        : createCipheriv('chacha20-poly1305', key, iv, { authTagLength: 16 });
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const t1 = performance.now();

    const t2 = performance.now();
    const decipher =
      algorithm === 'aes-256-gcm'
        ? createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
        : createDecipheriv('chacha20-poly1305', key, iv, { authTagLength: 16 });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const t3 = performance.now();

    if (decrypted.length !== payloadBytes) {
      throw new Error('Decrypted length mismatch during benchmark');
    }

    if (i >= warmup) {
      encryptSamples.push(t1 - t0);
      decryptSamples.push(t3 - t2);
    }
  }

  return {
    encrypt: summarizeSamples(encryptSamples),
    decrypt: summarizeSamples(decryptSamples),
  };
}

async function runEndToEndLatencyBenchmark(runs: number): Promise<Record<string, Stats>> {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const issuerKeys = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const clock = new FakeClock(new Date('2026-12-13T12:00:00.000Z'));
  const config = parseEnv({
    ...process.env,
    NODE_ENV: 'test',
    PORT: '3000',
    WEB_ORIGIN: 'http://localhost:5173',
    DATABASE_URL:
      process.env['TEST_DATABASE_URL'] ??
      'postgresql://app_runtime:dev_runtime_password@localhost:5433/legacy_test?schema=public',
    MIGRATION_DATABASE_URL:
      process.env['TEST_MIGRATION_DATABASE_URL'] ??
      'postgresql://app_migrator:dev_migrator_password@localhost:5433/legacy_test?schema=public',
    REDIS_URL: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    JWT_PRIVATE_KEY_PEM: privateKey,
    JWT_PUBLIC_KEY_PEM: publicKey,
    JWT_ISSUER: 'digital-legacy-platform',
    JWT_AUDIENCE: 'digital-legacy-api',
    ACCESS_TOKEN_TTL_SEC: '600',
    REFRESH_TOKEN_TTL_DAYS: '14',
    KEK_CURRENT_VERSION: '1',
    KEK_V1: Buffer.alloc(32, 9).toString('base64'),
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    MAIL_FROM: 'no-reply@legacy.local',
    STORAGE_DIR: './storage-bench-tmp',
    MAX_UPLOAD_MB: '10',
    TRUST_PROXY: 'false',
    LOG_LEVEL: 'silent',
  });

  const container = createContainer(config, {
    clock,
    mailSender: new FakeMailSender(),
    documentVerifiers: [
      new OcrDocumentVerifier(async () => Promise.resolve('Benchmark Death Certificate')),
      new QrDocumentVerifier(),
      new SignatureDocumentVerifier(),
    ],
    jobEnqueuer: {
      enqueueVerifyDocument(): Promise<void> {
        return Promise.resolve();
      },
    },
  });

  const createdUserIds: string[] = [];
  const createdIssuerIds: string[] = [];

  try {
    const roles = await container.prisma.role.findMany();
    const roleMap = new Map(roles.map((r) => [r.name, r.id]));
    const userRoleId = roleMap.get('USER');
    const verifierRoleId = roleMap.get('VERIFIER');
    if (!userRoleId || !verifierRoleId) {
      throw new Error('Missing seeded USER or VERIFIER roles');
    }

    const issuerName = `Bench Registrar ${randomUUID().slice(0, 8)}`;
    const issuerRow = await container.prisma.trustedIssuer.create({
      data: {
        name: issuerName,
        keyAlg: 'ED25519',
        publicKeyPem: issuerKeys.publicKey,
        isActive: true,
      },
    });
    createdIssuerIds.push(issuerRow.id);

    const qrFields = {
      issuer: issuerName,
      certNo: 'DC-BENCH-01',
      name: 'Bench Owner',
      date: '2026-12-01',
    };
    const qrSig = sign(
      null,
      buildSignedQrCanonicalPayload(qrFields),
      issuerKeys.privateKey,
    ).toString('base64');
    const qrPng = await QRCode.toBuffer(JSON.stringify({ ...qrFields, signature: qrSig }), {
      type: 'png',
      width: 240,
    });

    const ownerId = randomUUID();
    const claimantId = randomUUID();
    const verifierId = randomUUID();
    createdUserIds.push(ownerId, claimantId, verifierId);

    await container.prisma.user.createMany({
      data: [
        {
          id: ownerId,
          email: `bench-owner-${ownerId}@test.example`,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: 'Bench Owner',
          status: 'ACTIVE',
          waitingPeriodDays: 7,
          emailVerifiedAt: clock.now(),
        },
        {
          id: claimantId,
          email: `bench-claimant-${claimantId}@test.example`,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: 'Bench Claimant',
          status: 'ACTIVE',
          emailVerifiedAt: clock.now(),
        },
        {
          id: verifierId,
          email: `bench-verifier-${verifierId}@test.example`,
          passwordHash: '$dev-scrypt$synthetic$hash',
          fullName: 'Bench Verifier',
          status: 'ACTIVE',
          emailVerifiedAt: clock.now(),
        },
      ],
    });
    await container.prisma.userRole.createMany({
      data: [
        { userId: ownerId, roleId: userRoleId },
        { userId: claimantId, roleId: userRoleId },
        { userId: verifierId, roleId: userRoleId },
        { userId: verifierId, roleId: verifierRoleId },
      ],
    });
    const vk = randomBytes(32);
    await container.prisma.userKey.create({
      data: {
        userId: ownerId,
        kekVersion: 1,
        wrappedVaultKey: new Uint8Array(
          container.keyWrapper.wrap(vk, Buffer.from(`vk|${ownerId}|${ownerId}`), 1).wrappedKey,
        ),
      },
    });

    const cat = await container.prisma.assetCategory.findFirstOrThrow();
    const ownerAuth = {
      userId: ownerId,
      sessionId: randomUUID(),
      roles: ['USER'] as const,
      email: `bench-owner-${ownerId}@test.example`,
      fullName: 'Bench Owner',
      mfaCompleted: true,
      mfaAt: clock.now(),
      amr: ['pwd', 'mfa'] as const,
    };

    const meta = { ip: '127.0.0.1', userAgent: 'benchmark' };

    const vaultSvc = new VaultService({
      repo: new VaultRepository(container.prisma),
      audit: container.auditLogger,
      keyWrapper: container.keyWrapper,
      storage: container.storageService,
      scanner: container.scanner,
      clock,
    });
    const claimsRepo = new ClaimsRepository(container.prisma);
    const claimsSvc = new ClaimsService({
      repo: claimsRepo,
      audit: container.auditLogger,
      keyWrapper: container.keyWrapper,
      storage: container.storageService,
      scanner: container.scanner,
      jobEnqueuer: { enqueueVerifyDocument: () => Promise.resolve() },
      clock,
      kekCurrentVersion: 1,
    });
    const verifierSvc = new VerifierClaimsService({
      repo: claimsRepo,
      audit: container.auditLogger,
      keyWrapper: container.keyWrapper,
      storage: container.storageService,
      clock,
    });
    const releasesSvc = new ReleasesService({
      repo: new ReleasesRepository(container.prisma),
      audit: container.auditLogger,
      keyWrapper: container.keyWrapper,
      storage: container.storageService,
      clock,
    });

    const asset = await vaultSvc.createAsset(
      ownerAuth,
      {
        categoryId: cat.id,
        name: `Bench Asset ${randomUUID().slice(0, 8)}`,
        secret: { identifier: 'bench-secret', notes: 'Latency check' },
      },
      meta,
    );

    const contact = await container.prisma.contact.create({
      data: {
        ownerId,
        fullName: 'Bench Contact',
        email: `bench-claimant-${claimantId}@test.example`,
        relationship: 'FRIEND',
      },
      select: { id: true },
    });
    await container.prisma.assetGrant.create({
      data: {
        assetId: asset.id,
        contactId: contact.id,
        trigger: 'DEATH',
        delayDays: 0,
      },
    });

    const uploadSamples: number[] = [];
    const verifySamples: number[] = [];
    const approveSamples: number[] = [];
    const releaseJobSamples: number[] = [];
    const revealSamples: number[] = [];
    const totalSamples: number[] = [];

    for (let i = 0; i < runs; i += 1) {
      const claimantAuth = {
        userId: claimantId,
        sessionId: randomUUID(),
        roles: ['USER'] as const,
        email: `bench-claimant-${claimantId}@test.example`,
        fullName: 'Bench Claimant',
        mfaCompleted: true,
        mfaAt: clock.now(),
        amr: ['pwd', 'mfa'] as const,
      };
      const verifierAuth = {
        userId: verifierId,
        sessionId: randomUUID(),
        roles: ['USER', 'VERIFIER'] as const,
        email: `bench-verifier-${verifierId}@test.example`,
        fullName: 'Bench Verifier',
        mfaCompleted: true,
        mfaAt: clock.now(),
        amr: ['pwd', 'mfa'] as const,
      };

      const tTotal0 = performance.now();

      const tUp0 = performance.now();
      const claim = await claimsSvc.createClaim(
        claimantAuth,
        { contactId: contact.id, trigger: 'DEATH' },
        meta,
      );
      await claimsSvc.uploadDocument(
        claimantAuth,
        claim.id,
        { docType: 'DEATH_CERTIFICATE' },
        {
          fieldname: 'file',
          originalname: 'bench.png',
          encoding: '7bit',
          mimetype: 'image/png',
          size: qrPng.length,
          buffer: qrPng,
        } as Express.Multer.File,
        meta,
      );
      await claimsSvc.submitClaim(claimantAuth, claim.id, meta);
      const tUp1 = performance.now();

      const tVer0 = performance.now();
      await processVerifyDocumentJob({
        claimId: claim.id,
        prisma: container.prisma,
        storage: container.storageService,
        keyWrapper: container.keyWrapper,
        verifiers: container.documentVerifiers,
        audit: container.auditLogger,
        clock,
        logger: container.logger,
      });
      const tVer1 = performance.now();

      const tApp0 = performance.now();
      await verifierSvc.approveClaim(verifierAuth, claim.id, 'Bench OK', meta);
      const tApp1 = performance.now();

      clock.advanceByMs(8 * 24 * 60 * 60 * 1000);
      const tRel0 = performance.now();
      await processWaitingPeriodReleases({
        prisma: container.prisma,
        storage: container.storageService,
        audit: container.auditLogger,
        clock,
        logger: container.logger,
      });
      const tRel1 = performance.now();

      const relRow = await container.prisma.release.findFirstOrThrow({
        where: { claimId: claim.id },
        select: { id: true },
      });

      const tRev0 = performance.now();
      await releasesSvc.revealRelease(claimantAuth, relRow.id, meta);
      const tRev1 = performance.now();

      const tTotal1 = performance.now();

      uploadSamples.push(tUp1 - tUp0);
      verifySamples.push(tVer1 - tVer0);
      approveSamples.push(tApp1 - tApp0);
      releaseJobSamples.push(tRel1 - tRel0);
      revealSamples.push(tRev1 - tRev0);
      totalSamples.push(tTotal1 - tTotal0);

      await container.prisma.claim.update({
        where: { id: claim.id },
        data: { status: 'EXPIRED' },
      });
    }

    return {
      uploadAndSubmit: summarizeSamples(uploadSamples),
      verifyDocumentJob: summarizeSamples(verifySamples),
      verifierApprove: summarizeSamples(approveSamples),
      waitingPeriodReleaseAndPdf: summarizeSamples(releaseJobSamples),
      beneficiaryReveal: summarizeSamples(revealSamples),
      endToEndTotal: summarizeSamples(totalSamples),
    };
  } finally {
    await container.prisma.evidencePackage.deleteMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
    });
    await container.prisma.release.deleteMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
    });
    await container.prisma.documentVerification.deleteMany({
      where: { claimDocument: { claim: { contact: { ownerId: { in: createdUserIds } } } } },
    });
    await container.prisma.claimDocument.deleteMany({
      where: { claim: { contact: { ownerId: { in: createdUserIds } } } },
    });
    await container.prisma.claim.deleteMany({
      where: { contact: { ownerId: { in: createdUserIds } } },
    });
    await container.prisma.assetGrant.deleteMany({
      where: { contact: { ownerId: { in: createdUserIds } } },
    });
    await container.prisma.notification.deleteMany({
      where: { recipientEmail: { contains: 'bench-' } },
    });
    await container.prisma.trustedIssuer.deleteMany({ where: { id: { in: createdIssuerIds } } });
    await container.prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await rm(path.resolve(process.cwd(), 'storage-bench-tmp'), {
      recursive: true,
      force: true,
    });
    await container.close();
  }
}

async function main(): Promise<void> {
  const cpus = os.cpus();
  console.log('=== Benchmark Environment ===');
  console.log(`OS: ${os.type()} ${os.release()} (${os.arch()})`);
  console.log(`Node.js: ${process.version}`);
  console.log(`CPU: ${cpus[0]?.model ?? 'unknown'} (${String(cpus.length)} logical cores)`);
  console.log(`RAM: ${(os.totalmem() / 1024 ** 3).toFixed(2)} GiB`);
  console.log('');

  console.log(
    '=== Crypto Micro-Benchmarks (AES-256-GCM vs ChaCha20-Poly1305, warmup=5, runs=35) ===',
  );
  for (const size of [256, 4096, 65536]) {
    const aes = benchmarkCipherSuite('aes-256-gcm', size, 5, 35);
    const chacha = benchmarkCipherSuite('chacha20-poly1305', size, 5, 35);
    console.log(`Payload ${String(size)} B:`);
    console.log(
      `  AES-256-GCM        encrypt: ${formatStats(aes.encrypt)} | decrypt: ${formatStats(aes.decrypt)}`,
    );
    console.log(
      `  ChaCha20-Poly1305  encrypt: ${formatStats(chacha.encrypt)} | decrypt: ${formatStats(chacha.decrypt)}`,
    );
  }
  console.log('');

  console.log('=== End-to-End Claim Pipeline Latency (runs=30) ===');
  const e2e = await runEndToEndLatencyBenchmark(30);
  for (const [stage, stats] of Object.entries(e2e)) {
    console.log(`  ${stage.padEnd(28)}: ${formatStats(stats)}`);
  }
}

main().catch((err: unknown) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
