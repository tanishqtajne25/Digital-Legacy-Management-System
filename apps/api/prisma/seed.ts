import { generateKeyPairSync, randomBytes, scryptSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { config as loadDotenv } from 'dotenv';

const rootEnvPath = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnvPath)) {
  loadDotenv({ path: rootEnvPath });
}

const ROLES = [
  { id: 1, name: 'USER' },
  { id: 2, name: 'VERIFIER' },
  { id: 3, name: 'ADMIN' },
] as const;

const ASSET_CATEGORIES = [
  { id: 1, code: 'BANK_ACCOUNT', name: 'Bank Account' },
  { id: 2, code: 'INVESTMENT', name: 'Investment' },
  { id: 3, code: 'CRYPTO_WALLET', name: 'Crypto Wallet' },
  { id: 4, code: 'EMAIL_ACCOUNT', name: 'Email Account' },
  { id: 5, code: 'SOCIAL_MEDIA', name: 'Social Media' },
  { id: 6, code: 'CLOUD_STORAGE', name: 'Cloud Storage' },
  { id: 7, code: 'SUBSCRIPTION', name: 'Subscription' },
  { id: 8, code: 'INSURANCE', name: 'Insurance' },
  { id: 9, code: 'PROPERTY_DOC', name: 'Property Document' },
  { id: 10, code: 'OTHER', name: 'Other' },
] as const;

function createDevPasswordPlaceholder(): { plain: string; hash: string } {
  const plain = randomBytes(18).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 32).toString('hex');
  return { plain, hash: `$dev-scrypt$${salt}$${derived}` };
}

async function upsertDevUser(
  prisma: PrismaClient,
  input: { email: string; fullName: string; roleIds: readonly number[] },
): Promise<{ id: string; createdPassword?: string }> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    for (const roleId of input.roleIds) {
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: existing.id, roleId } },
        update: {},
        create: { userId: existing.id, roleId },
      });
    }
    return { id: existing.id };
  }

  const { plain, hash } = createDevPasswordPlaceholder();
  const created = await prisma.user.create({
    data: {
      email: input.email,
      fullName: input.fullName,
      passwordHash: hash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      userRoles: {
        create: input.roleIds.map((roleId) => ({ roleId })),
      },
    },
  });

  return { id: created.id, createdPassword: plain };
}

export async function runSeed(prisma: PrismaClient): Promise<void> {
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('Refusing to run synthetic seed in production environment.');
  }

  for (const role of ROLES) {
    await prisma.role.upsert({
      where: { id: role.id },
      update: { name: role.name },
      create: { id: role.id, name: role.name },
    });
  }

  for (const category of ASSET_CATEGORIES) {
    await prisma.assetCategory.upsert({
      where: { id: category.id },
      update: { code: category.code, name: category.name },
      create: { id: category.id, code: category.code, name: category.name },
    });
  }

  const admin = await upsertDevUser(prisma, {
    email: 'admin@legacy.example',
    fullName: 'Synthetic Dev Admin',
    roleIds: [1, 3],
  });
  const verifier = await upsertDevUser(prisma, {
    email: 'verifier@legacy.example',
    fullName: 'Synthetic Dev Verifier',
    roleIds: [1, 2],
  });
  const owner = await upsertDevUser(prisma, {
    email: 'owner@legacy.example',
    fullName: 'Aarav Demo Owner',
    roleIds: [1],
  });
  await upsertDevUser(prisma, {
    email: 'beneficiary@legacy.example',
    fullName: 'Meera Demo Beneficiary',
    roleIds: [1],
  });
  await upsertDevUser(prisma, {
    email: 'guardian@legacy.example',
    fullName: 'Rohan Demo Guardian',
    roleIds: [1],
  });

  const issuerName = 'Synthetic Municipal Registrar (Dev Only)';
  const existingIssuer = await prisma.trustedIssuer.findUnique({ where: { name: issuerName } });
  if (!existingIssuer) {
    const { publicKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    await prisma.trustedIssuer.create({
      data: {
        name: issuerName,
        keyAlg: 'ED25519',
        publicKeyPem: publicKey,
        isActive: true,
      },
    });
  }

  const beneficiaryContact = await prisma.contact.upsert({
    where: { ownerId_email: { ownerId: owner.id, email: 'beneficiary@legacy.example' } },
    update: { fullName: 'Meera Demo Beneficiary', relationship: 'SPOUSE' },
    create: {
      ownerId: owner.id,
      fullName: 'Meera Demo Beneficiary',
      email: 'beneficiary@legacy.example',
      relationship: 'SPOUSE',
    },
  });

  const guardianContact = await prisma.contact.upsert({
    where: { ownerId_email: { ownerId: owner.id, email: 'guardian@legacy.example' } },
    update: { fullName: 'Rohan Demo Guardian', relationship: 'LEGAL_REP' },
    create: {
      ownerId: owner.id,
      fullName: 'Rohan Demo Guardian',
      email: 'guardian@legacy.example',
      relationship: 'LEGAL_REP',
    },
  });

  const bankAsset = await prisma.asset.upsert({
    where: { ownerId_name: { ownerId: owner.id, name: 'Demo Savings Account Reference' } },
    update: {},
    create: {
      ownerId: owner.id,
      categoryId: 1,
      name: 'Demo Savings Account Reference',
    },
  });

  const cloudAsset = await prisma.asset.upsert({
    where: { ownerId_name: { ownerId: owner.id, name: 'Demo Cloud Archive Reference' } },
    update: {},
    create: {
      ownerId: owner.id,
      categoryId: 6,
      name: 'Demo Cloud Archive Reference',
    },
  });

  await prisma.assetGrant.upsert({
    where: {
      assetId_contactId_trigger: {
        assetId: bankAsset.id,
        contactId: beneficiaryContact.id,
        trigger: 'DEATH',
      },
    },
    update: {},
    create: {
      assetId: bankAsset.id,
      contactId: beneficiaryContact.id,
      trigger: 'DEATH',
      delayDays: 0,
      accessDays: null,
    },
  });

  await prisma.assetGrant.upsert({
    where: {
      assetId_contactId_trigger: {
        assetId: cloudAsset.id,
        contactId: guardianContact.id,
        trigger: 'INCAPACITY',
      },
    },
    update: {},
    create: {
      assetId: cloudAsset.id,
      contactId: guardianContact.id,
      trigger: 'INCAPACITY',
      delayDays: 0,
      accessDays: 30,
    },
  });

  if (admin.createdPassword) {
    console.info(
      `[seed] Created dev admin (admin@legacy.example) password: ${admin.createdPassword}`,
    );
  }
  if (verifier.createdPassword) {
    console.info(
      `[seed] Created dev verifier (verifier@legacy.example) password: ${verifier.createdPassword}`,
    );
  }
  if (owner.createdPassword) {
    console.info(
      `[seed] Created dev owner (owner@legacy.example) password: ${owner.createdPassword}`,
    );
  }
}

async function main(): Promise<void> {
  const datasourceUrl = process.env['MIGRATION_DATABASE_URL'] ?? process.env['DATABASE_URL'];
  if (!datasourceUrl) {
    throw new Error('MIGRATION_DATABASE_URL or DATABASE_URL is required to run seed.');
  }

  const prisma = new PrismaClient({ datasources: { db: { url: datasourceUrl } } });
  try {
    await runSeed(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

const isEntrypoint = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isEntrypoint) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
