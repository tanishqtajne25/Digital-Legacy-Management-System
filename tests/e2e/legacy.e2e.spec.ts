import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';
import { generateSync } from 'otplib';
import QRCode from 'qrcode';
import { buildSignedQrCanonicalPayload } from '../../apps/api/src/lib/verification/verifiers.js';

const CONTROL_URL = 'http://127.0.0.1:3101';
const STRONG_PASS = 'CorrectHorse#BatteryStaple!942';

interface CapturedEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

async function fetchCapturedEmails(): Promise<readonly CapturedEmail[]> {
  const res = await fetch(`${CONTROL_URL}/emails`);
  const body = (await res.json()) as { emails: readonly CapturedEmail[] };
  return body.emails;
}

async function runWorkerJobs(): Promise<void> {
  const res = await fetch(`${CONTROL_URL}/jobs/run`, { method: 'POST' });
  expect(res.ok).toBe(true);
}

async function grantRole(email: string, role: 'VERIFIER' | 'ADMIN'): Promise<void> {
  const res = await fetch(`${CONTROL_URL}/users/grant-role`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, role }),
  });
  expect(res.ok).toBe(true);
}

async function fastForwardClaimWait(claimId: string): Promise<void> {
  const res = await fetch(
    `${CONTROL_URL}/claims/${encodeURIComponent(claimId)}/fast-forward-wait`,
    {
      method: 'POST',
    },
  );
  expect(res.ok).toBe(true);
}

function extractTokenForEmail(emails: readonly CapturedEmail[], recipient: string): string {
  const matching = [...emails]
    .reverse()
    .find((m) => m.to.toLowerCase() === recipient.toLowerCase());
  if (!matching) {
    throw new Error(`No email captured for ${recipient}`);
  }
  const match = /token=([A-Za-z0-9_-]+)/.exec(matching.text);
  if (!match?.[1]) {
    throw new Error(`No verification token found in email for ${recipient}: ${matching.text}`);
  }
  return decodeURIComponent(match[1]);
}

function extractTotpSecret(otpauthUri: string): string {
  const url = new URL(otpauthUri);
  const secret = url.searchParams.get('secret');
  if (!secret) {
    throw new Error(`Missing TOTP secret in URI: ${otpauthUri}`);
  }
  return secret;
}

async function assertAccessible(page: Page, label: string): Promise<void> {
  await expect(page.getByRole('heading').first()).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(severe, `Serious/critical a11y issues on ${label}: ${JSON.stringify(severe)}`).toEqual([]);
}

async function registerVerifyAndEnrollMfa(
  page: Page,
  user: { readonly fullName: string; readonly email: string },
): Promise<string> {
  await page.goto('/register');
  await page.getByLabel('Full Name').fill(user.fullName);
  await page.getByLabel('Email Address').fill(user.email);
  await page.getByLabel(/^Password$/).fill(STRONG_PASS);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page.getByText(/Check your email/i)).toBeVisible();

  await runWorkerJobs();
  const token = extractTokenForEmail(await fetchCapturedEmails(), user.email);

  await page.goto(`/verify-email?token=${encodeURIComponent(token)}`);
  await expect(page.getByText('Email Verified', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Proceed to Sign In' }).click();

  await page.getByLabel('Email Address').fill(user.email);
  await page.getByLabel(/^Password$/).fill(STRONG_PASS);
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page).toHaveURL(/\/mfa-setup/);
  const uriEl = page.getByTestId('mfa-manual-uri');
  await expect(uriEl).toBeAttached();
  const otpauthUri = (await uriEl.textContent())?.trim() ?? '';
  const totpSecret = extractTotpSecret(otpauthUri);

  await page.getByLabel('6-Digit Verification Code').fill(generateSync({ secret: totpSecret }));
  await page.getByRole('button', { name: /Confirm & Provision Vault/i }).click();

  await expect(page.getByText(/Save Your 10 Recovery Codes/i)).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /Continue to Dashboard/i }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  return totpSecret;
}

async function signInWithMfa(page: Page, email: string, totpSecret: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email Address').fill(email);
  await page.getByLabel(/^Password$/).fill(STRONG_PASS);
  await page.getByRole('button', { name: 'Continue' }).click();

  const mfaInput = page.getByLabel('Authenticator Code');
  await expect(mfaInput).toBeVisible();
  await mfaInput.fill(generateSync({ secret: totpSecret }));
  await page.getByRole('button', { name: /Verify & Sign In/i }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
}

async function completeStepUpIfPrompted(page: Page, totpSecret: string): Promise<void> {
  const stepUpCode = page.getByLabel('Authenticator Code');
  const prompted = await stepUpCode.isVisible({ timeout: 2000 }).catch(() => false);
  if (prompted) {
    await stepUpCode.fill(generateSync({ secret: totpSecret }));
    await page.getByRole('button', { name: /Verify & Continue/i }).click();
  }
}

async function createSignedCertificatePng(
  issuer: string,
  privateKeyPem: string,
  ownerName: string,
): Promise<Buffer> {
  const date = '2026-12-01';
  const certNo = `REG-${randomUUID().slice(0, 8)}`;
  const canonical = buildSignedQrCanonicalPayload({
    issuer,
    certNo,
    name: ownerName,
    date,
  });
  const sigBase64 = sign(null, canonical, privateKeyPem).toString('base64');
  return QRCode.toBuffer(
    JSON.stringify({
      issuer,
      certNo,
      name: ownerName,
      date,
      signature: sigBase64,
    }),
    { width: 320, margin: 2 },
  );
}

function buildMinimalPdfBuffer(): Buffer {
  const body =
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n';
  return Buffer.from(body, 'utf8');
}

test('Death & Incapacity full cross-role flows with axe accessibility checks (SEC-WEB-01..06)', async ({
  browser,
  page,
}) => {
  const suffix = randomUUID().slice(0, 8);
  const adminEmail = `admin-${suffix}@test.example`;
  const verifierEmail = `verifier-${suffix}@test.example`;
  const ownerEmail = `owner-${suffix}@test.example`;
  const beneficiaryEmail = `beneficiary-${suffix}@test.example`;
  const guardianEmail = `guardian-${suffix}@test.example`;
  const ownerName = `E2E Owner ${suffix}`;

  // 1. Public pages accessibility
  await page.goto('/login');
  await assertAccessible(page, '/login');
  await page.goto('/register');
  await assertAccessible(page, '/register');
  await page.goto('/forgot-password');
  await assertAccessible(page, '/forgot-password');

  // 2. Register & enroll Admin, grant ADMIN role, register Ed25519 issuer in UI
  const adminSecret = await registerVerifyAndEnrollMfa(page, {
    fullName: 'E2E Admin',
    email: adminEmail,
  });
  await grantRole(adminEmail, 'ADMIN');
  await signOut(page);
  await signInWithMfa(page, adminEmail, adminSecret);

  const issuerKeys = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  await page.goto('/admin/users');
  await assertAccessible(page, '/admin/users');
  const issuerName = `Civil Registrar ${suffix}`;
  await page.goto('/admin/issuers');
  await page.getByLabel('Issuer Name').fill(issuerName);
  await page.getByLabel('Key Algorithm').selectOption('ED25519');
  await page.getByLabel('SPKI Public Key PEM').fill(issuerKeys.publicKey);

  const issuerPromise = page.waitForResponse(
    (res) => res.url().includes('/api/v1/admin/issuers') && res.request().method() === 'POST',
  );
  await page.getByRole('button', { name: /Register Issuer/i }).click();
  await completeStepUpIfPrompted(page, adminSecret);
  const issuerRes = await issuerPromise;
  expect(issuerRes.status()).toBe(201);
  await signOut(page);

  // 3. Register Verifier & grant VERIFIER role
  const verifierSecret = await registerVerifyAndEnrollMfa(page, {
    fullName: 'E2E Verifier',
    email: verifierEmail,
  });
  await grantRole(verifierEmail, 'VERIFIER');
  await signOut(page);

  // 4. Register Beneficiary & Guardian
  const beneficiarySecret = await registerVerifyAndEnrollMfa(page, {
    fullName: 'E2E Beneficiary',
    email: beneficiaryEmail,
  });
  await signOut(page);

  const guardianSecret = await registerVerifyAndEnrollMfa(page, {
    fullName: 'E2E Guardian',
    email: guardianEmail,
  });
  await signOut(page);

  // 5. Register Owner -> Dashboard + Reload cookie persistence + Zero storage tokens (SEC-WEB-01)
  const ownerSecret = await registerVerifyAndEnrollMfa(page, {
    fullName: ownerName,
    email: ownerEmail,
  });
  await assertAccessible(page, '/dashboard');
  await page.reload();
  await expect(page).toHaveURL(/\/dashboard/);
  const storageCounts = await page.evaluate(() => ({
    ls: localStorage.length,
    ss: sessionStorage.length,
  }));
  expect(storageCounts).toEqual({ ls: 0, ss: 0 });

  // Owner adds Beneficiary & Guardian contacts
  await page.goto('/contacts');
  await assertAccessible(page, '/contacts');

  await page.getByLabel('Full Name').fill('E2E Beneficiary');
  await page.getByLabel('Verified Email').fill(beneficiaryEmail);
  await page.getByLabel('Relationship').selectOption('SPOUSE');
  await page.getByRole('button', { name: 'Add Contact' }).click();
  await expect(page.getByText(beneficiaryEmail).first()).toBeVisible();

  await page.getByLabel('Full Name').fill('E2E Guardian');
  await page.getByLabel('Verified Email').fill(guardianEmail);
  await page.getByLabel('Relationship').selectOption('LEGAL_REP');
  await page.getByRole('button', { name: 'Add Contact' }).click();
  await expect(page.getByText(guardianEmail).first()).toBeVisible();

  // Owner creates Death Asset + reveals it with StepUp + assigns DEATH grant
  await page.goto('/vault/new');
  await assertAccessible(page, '/vault/new');
  await page.getByLabel('Asset Label (Non-Sensitive)').fill(`Death Bank Account ${suffix}`);
  await page.getByLabel('Field key 1').fill('accountNumber');
  await page.getByLabel('Field value 1').fill('SYNTH-DEATH-4242');
  await page.getByLabel('Field key 2').fill('pinNote');
  await page.getByLabel('Field value 2').fill('SYNTH-PIN-99');
  await page.getByRole('button', { name: /Encrypt & Save Asset/i }).click();
  await expect(page).toHaveURL(/\/vault\/[0-9a-f-]+/);

  await page.getByRole('button', { name: /Reveal Secret \(MFA\)/i }).click();
  await completeStepUpIfPrompted(page, ownerSecret);
  await expect(page.getByText('SYNTH-DEATH-4242')).toBeVisible();

  await page
    .locator('#grant-contact')
    .selectOption({ label: `E2E Beneficiary (${beneficiaryEmail})` });
  await page.locator('#grant-trigger').selectOption('DEATH');
  await page.getByRole('button', { name: /Add Release Rule/i }).click();
  await expect(page.getByText(/permanent release/i)).toBeVisible();

  // Owner creates Incapacity Asset + assigns INCAPACITY grant
  await page.goto('/vault/new');
  await page.getByLabel('Asset Label (Non-Sensitive)').fill(`Incapacity Cloud ${suffix}`);
  await page.getByLabel('Field key 1').fill('vaultCode');
  await page.getByLabel('Field value 1').fill('SYNTH-INC-777');
  await page.getByLabel('Field key 2').fill('recovery');
  await page.getByLabel('Field value 2').fill('Local vault key');
  await page.getByRole('button', { name: /Encrypt & Save Asset/i }).click();
  await expect(page).toHaveURL(/\/vault\/[0-9a-f-]+/);

  await page.locator('#grant-contact').selectOption({ label: `E2E Guardian (${guardianEmail})` });
  await page.locator('#grant-trigger').selectOption('INCAPACITY');
  await page.locator('#grant-access').fill('30');
  await page.getByRole('button', { name: /Add Release Rule/i }).click();
  await expect(page.getByText(/expires automatically after 30 days/i)).toBeVisible();

  await page.goto('/vault');
  await assertAccessible(page, '/vault');
  await signOut(page);

  // 6. DEATH SCENARIO: Beneficiary files Death claim + signed QR PNG -> Verifier approves -> Release & Reveal
  await signInWithMfa(page, beneficiaryEmail, beneficiarySecret);
  await page.goto('/designations');
  await assertAccessible(page, '/designations');
  await page.getByRole('link', { name: /Start Claim/i }).click();

  await page.getByLabel('Claim Trigger Event').selectOption('DEATH');
  await page.getByRole('button', { name: /Create Draft & Upload Documents/i }).click();
  await expect(page).toHaveURL(/\/claims\/([0-9a-f-]+)/);
  const deathClaimId = page.url().split('/').at(-1) ?? '';

  const certPng = await createSignedCertificatePng(issuerName, issuerKeys.privateKey, ownerName);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'signed-death-cert.png',
    mimeType: 'image/png',
    buffer: certPng,
  });
  await expect(page.getByText('signed-death-cert.png').first()).toBeVisible();
  await page.getByRole('button', { name: /Submit for Review/i }).click();
  await expect(page.getByText('Submitted').first()).toBeVisible();
  await signOut(page);

  await runWorkerJobs();

  // Verifier reviews dossier and approves with StepUp
  await signInWithMfa(page, verifierEmail, verifierSecret);
  await page.goto('/verifier/queue');
  await assertAccessible(page, '/verifier/queue');
  await page.goto(`/verifier/claims/${deathClaimId}`);
  await expect(page.getByText(/Advisory Signal Summary/i)).toBeVisible();
  await page.getByRole('button', { name: /Approve Claim/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve Claim' }).click();
  await completeStepUpIfPrompted(page, verifierSecret);
  await expect(page.getByText('Waiting Period').first()).toBeVisible();
  await signOut(page);

  // Waiting period elapses -> Policy engine releases assets
  await fastForwardClaimWait(deathClaimId);
  await runWorkerJobs();

  // Beneficiary views release, decrypts payload, downloads Evidence PDF
  await signInWithMfa(page, beneficiaryEmail, beneficiarySecret);
  await page.goto('/releases');
  await page.getByRole('link', { name: /Open Release & Reveal/i }).click();
  await page.getByRole('button', { name: /Reveal Released Secret/i }).click();
  await completeStepUpIfPrompted(page, beneficiarySecret);
  await expect(page.getByText('SYNTH-DEATH-4242')).toBeVisible();

  await page.goto(`/claims/${deathClaimId}`);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download Evidence PDF/i }).click();
  const evidenceDownload = await downloadPromise;
  expect(evidenceDownload.suggestedFilename()).toContain('.pdf');
  await evidenceDownload.delete();
  await signOut(page);

  // Admin checks Audit Log + Verify Hash Chain in a clean browser context
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await signInWithMfa(adminPage, adminEmail, adminSecret);
  await adminPage.goto('/admin/audit');
  await assertAccessible(adminPage, '/admin/audit');
  await adminPage.getByRole('button', { name: /Verify Hash Chain/i }).click();
  await expect(adminPage.getByText(/Hash Chain Intact/i)).toBeVisible();
  await adminContext.close();

  // 7. INCAPACITY SCENARIO: Guardian files claim -> Verifier approves -> Living Owner MFA auto-contests!
  const incContext = await browser.newContext();
  const incPage = await incContext.newPage();
  await signInWithMfa(incPage, guardianEmail, guardianSecret);
  await incPage.goto('/designations');
  await incPage.getByRole('link', { name: /Start Claim/i }).click();
  await incPage.getByLabel('Claim Trigger Event').selectOption('INCAPACITY');
  await incPage.getByRole('button', { name: /Create Draft & Upload Documents/i }).click();
  await expect(incPage).toHaveURL(/\/claims\/([0-9a-f-]+)/);
  const incClaimId = incPage.url().split('/').at(-1) ?? '';

  await incPage.getByLabel('Document Type').selectOption('MEDICAL_CERTIFICATE');
  await incPage.locator('input[type="file"]').setInputFiles({
    name: 'medical-incapacity.pdf',
    mimeType: 'application/pdf',
    buffer: buildMinimalPdfBuffer(),
  });
  await expect(incPage.getByText('medical-incapacity.pdf').first()).toBeVisible();
  await incPage.getByRole('button', { name: /Submit for Review/i }).click();
  await expect(incPage.getByText('Submitted').first()).toBeVisible();
  await incContext.close();

  await runWorkerJobs();

  const verContext = await browser.newContext();
  const verPage = await verContext.newPage();
  await signInWithMfa(verPage, verifierEmail, verifierSecret);
  await verPage.goto(`/verifier/claims/${incClaimId}`);
  await verPage.getByRole('button', { name: /Approve Claim/i }).click();
  await verPage.getByRole('dialog').getByRole('button', { name: 'Approve Claim' }).click();
  await completeStepUpIfPrompted(verPage, verifierSecret);
  await expect(verPage.getByText('Waiting Period').first()).toBeVisible();
  await verContext.close();

  // Living Owner signs in with full MFA -> Waiting period claim auto-contests and shows in /alerts
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await signInWithMfa(ownerPage, ownerEmail, ownerSecret);
  await ownerPage.goto('/alerts');
  await expect(ownerPage.getByText('Contested').first()).toBeVisible();
  await ownerContext.close();
});
