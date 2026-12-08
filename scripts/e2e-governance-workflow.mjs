import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { chromium } from 'playwright';

const apiBase = process.env.E2E_API_BASE_URL ?? 'http://127.0.0.1:4000/api/v1';
const webBase = process.env.E2E_WEB_BASE_URL ?? 'http://127.0.0.1:4173';
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL must be configured before running the governance browser workflow.');
}
const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const owner = {
  email: `governance-owner-${suffix}@example.test`,
  password: 'Governance-browser-password-2026!',
  displayName: 'Governance Browser Owner',
  organizationName: `Governance Browser ${suffix}`,
  organizationSlug: `governance-browser-${suffix}`,
};
const reviewer = {
  email: `governance-reviewer-${suffix}@example.test`,
  password: 'Governance-reviewer-password-2026!',
  displayName: 'Governance Browser Reviewer',
  organizationName: `Governance Reviewer ${suffix}`,
  organizationSlug: `governance-reviewer-${suffix}`,
};
const evidenceTitle = `Browser assurance evidence ${suffix}`;
const policyName = `Browser access policy ${suffix}`;
let ownerOrganizationId, reviewerOrganizationId, ownerUserId, reviewerUserId;
let browser;

async function waitForApi() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${apiBase}/health/ready`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('API readiness check did not succeed within 40 seconds.');
}

async function register(credentials) {
  const response = await fetch(`${apiBase}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (response.status !== 201) throw new Error(`Governance test registration failed (${response.status}): ${await response.text()}`);
  return (await response.json()).data;
}

async function signIn(page, credentials, organizationSlug) {
  await page.goto(webBase, { waitUntil: 'networkidle' });
  await page.getByLabel('Email address').fill(credentials.email);
  await page.getByLabel('Password').fill(credentials.password);
  await page.getByLabel('Organization workspace').fill(organizationSlug);
  await page.getByRole('button', { name: /Sign in securely/ }).click();
  try {
    await page.getByRole('button', { name: 'Governance' }).waitFor({ state: 'visible', timeout: 10000 });
  } catch {
    const formError = await page.locator('.form-error').textContent().catch(() => 'No form error was rendered.');
    throw new Error(`Browser login did not reach the workspace for ${credentials.email}: ${formError}`);
  }
  await page.getByRole('button', { name: 'Governance' }).click();
  await page.getByRole('heading', { name: 'Governance & evidence' }).waitFor();
  await page.getByRole('heading', { name: 'Evidence register' }).waitFor();
}

try {
  await waitForApi();
  const [ownerRegistration, reviewerRegistration] = await Promise.all([register(owner), register(reviewer)]);
  ownerOrganizationId = ownerRegistration.organization.id;
  reviewerOrganizationId = reviewerRegistration.organization.id;
  ownerUserId = ownerRegistration.user.id;
  reviewerUserId = reviewerRegistration.user.id;

  await prisma.membership.create({
    data: {
      userId: reviewerUserId,
      organizationId: ownerOrganizationId,
      role: 'ADMIN',
      status: 'ACTIVE',
      joinedAt: new Date(),
    },
  });
  const reviewerLogin = await fetch(`${apiBase}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: reviewer.email, password: reviewer.password, organizationSlug: owner.organizationSlug }),
  });
  if (!reviewerLogin.ok) throw new Error(`Reviewer membership login preflight failed (${reviewerLogin.status}): ${await reviewerLogin.text()}`);
  const reviewerSession = await reviewerLogin.json();
  const reviewerIdentity = await fetch(`${apiBase}/auth/me`, { headers: { authorization: `Bearer ${reviewerSession.data.accessToken}` } });
  if (!reviewerIdentity.ok) throw new Error(`Reviewer identity preflight failed (${reviewerIdentity.status}): ${await reviewerIdentity.text()}`);

  browser = await chromium.launch({ headless: true });
  const ownerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ownerPage = await ownerContext.newPage();
  const reviewerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const reviewerPage = await reviewerContext.newPage();
  const pageErrors = [];
  ownerPage.on('pageerror', error => pageErrors.push(error.message));
  reviewerPage.on('pageerror', error => pageErrors.push(error.message));

  await signIn(ownerPage, owner, owner.organizationSlug);
  await ownerPage.getByLabel('Evidence title').fill(evidenceTitle);
  await ownerPage.getByLabel('Evidence type').selectOption('AUDIT_REPORT');
  await ownerPage.getByLabel('Reference URL').fill('https://evidence.example.test/assurance.pdf');
  await ownerPage.getByLabel('Description (optional)').fill('Browser-tested external evidence reference; no file upload is performed.');
  await ownerPage.getByRole('button', { name: 'Create evidence reference' }).click();
  await ownerPage.getByText(evidenceTitle, { exact: true }).waitFor();
  await ownerPage.getByRole('button', { name: 'Submit for review' }).click();
  await ownerPage.getByText('SUBMITTED', { exact: true }).waitFor();

  await ownerPage.getByLabel('Policy / control name').fill(policyName);
  await ownerPage.getByLabel('Framework').fill('ISO 22301');
  await ownerPage.getByLabel('Control reference').fill('8.4.2');
  await ownerPage.getByLabel('Requirement description').fill('The organization reviews access control evidence before activating this resilience policy.');
  await ownerPage.getByRole('button', { name: 'Create policy record' }).click();
  await ownerPage.getByText(policyName, { exact: true }).waitFor();
  await ownerPage.getByRole('button', { name: 'Submit policy' }).click();
  await ownerPage.getByText('IN_REVIEW', { exact: true }).waitFor();

  await ownerPage.getByRole('button', { name: 'Verify evidence' }).click();
  await ownerPage.getByRole('alert').getByText(/creator cannot review their own evidence/i).waitFor();
  await ownerPage.getByRole('button', { name: 'Approve policy' }).click();
  await ownerPage.getByRole('alert').getByText(/submitter cannot approve their own policy/i).waitFor();

  await signIn(reviewerPage, reviewer, owner.organizationSlug);
  await reviewerPage.getByRole('button', { name: 'Verify evidence' }).click();
  await reviewerPage.getByText('VERIFIED', { exact: true }).waitFor();
  await reviewerPage.getByRole('button', { name: 'Approve policy' }).click();
  await reviewerPage.getByText('ACTIVE', { exact: true }).waitFor();
  await reviewerPage.getByLabel('Link verified evidence').selectOption({ label: evidenceTitle });
  await reviewerPage.getByText('governance.policy_evidence.linked', { exact: true }).waitFor();

  const auditRows = await reviewerPage.locator('.governance-audit tbody tr').allTextContents();
  assert.ok(auditRows.some(row => row.includes('governance.evidence.reviewed')));
  assert.ok(auditRows.some(row => row.includes('governance.policy.approved')));
  assert.ok(auditRows.some(row => row.includes('governance.policy_evidence.linked')));

  await reviewerPage.setViewportSize({ width: 390, height: 844 });
  const unnamedControls = await reviewerPage.locator('.governance-page input, .governance-page select, .governance-page textarea').evaluateAll(elements =>
    elements.filter(element => !element.labels?.length && !element.getAttribute('aria-label') && !element.getAttribute('aria-labelledby'))
      .map(element => element.outerHTML),
  );
  assert.deepEqual(unnamedControls, [], 'Every governance form control must have an accessible label.');
  const duplicateIds = await reviewerPage.locator('.governance-page [id]').evaluateAll(elements => {
    const ids = elements.map(element => element.id);
    return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  });
  assert.deepEqual(duplicateIds, [], 'Governance controls must not contain duplicate IDs.');
  const overflow = await reviewerPage.locator('.governance-page').evaluate(element => element.scrollWidth > element.clientWidth);
  assert.equal(overflow, false, 'Governance workspace should not overflow at a 390px viewport.');
  if (pageErrors.length) throw new Error(`Browser runtime errors: ${pageErrors.join('; ')}`);
  console.log('Governance browser workflow passed: evidence creation/submission, policy creation/submission, maker-checker rejection, independent review/approval, evidence linking, audit history and mobile accessibility checks.');
} catch (error) {
  if (browser) {
    const pages = browser.contexts().flatMap(context => context.pages());
    await pages[0]?.screenshot({ path: '/tmp/resiliox-governance-workflow-failure.png', fullPage: true }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  if (ownerOrganizationId && reviewerOrganizationId) {
    const orgIds = [ownerOrganizationId, reviewerOrganizationId];
    const userIds = [ownerUserId, reviewerUserId];
    await prisma.policyEvidenceLink.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.governancePolicy.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.governanceEvidence.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.refreshSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.membership.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
  await prisma.$disconnect();
}
