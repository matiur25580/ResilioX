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
  throw new Error('DATABASE_URL must be configured before running the Scenario Lab browser workflow.');
}
const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });
const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
const credentials = {
  email: `scenario-browser-${suffix}@example.test`,
  password: 'Scenario-browser-password-2026!',
  displayName: 'Scenario Browser Owner',
  organizationName: `Scenario Browser ${suffix}`,
  organizationSlug: `scenario-browser-${suffix}`,
};
const serviceName = `Browser Scenario Service ${suffix}`;
let organizationId;
let serviceId;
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

try {
  await waitForApi();
  const registration = await fetch(`${apiBase}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (registration.status !== 201) {
    throw new Error(`Scenario test tenant registration failed (${registration.status}): ${await registration.text()}`);
  }
  const registered = await registration.json();
  organizationId = registered.data.organization.id;
  const service = await prisma.businessService.create({
    data: { organizationId, name: serviceName, criticality: 'CRITICAL', status: 'ACTIVE' },
    select: { id: true },
  });
  serviceId = service.id;

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto(webBase, { waitUntil: 'networkidle' });
  await page.getByLabel('Email address').fill(credentials.email);
  await page.getByLabel('Password').fill(credentials.password);
  await page.getByLabel('Organization workspace').fill(credentials.organizationSlug);
  await page.getByRole('button', { name: /Sign in securely/ }).click();
  await page.getByRole('button', { name: 'Scenario lab' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Scenario lab' }).click();
  await page.getByRole('heading', { name: 'Scenario simulation' }).waitFor();
  await page.getByRole('heading', { name: 'Scenario configuration' }).waitFor();
  const targetType = page.getByLabel('Disruption target type');
  for (const [templateName, expectedType] of [
    ['Critical supplier disruption', 'SUPPLIER'],
    ['Application degradation', 'APPLICATION'],
    ['Technology asset loss', 'TECHNOLOGY_ASSET'],
    ['Critical service outage', 'BUSINESS_SERVICE'],
  ]) {
    const templateButton = page.getByRole('button', { name: new RegExp(templateName) });
    await templateButton.click();
    assert.equal(await templateButton.getAttribute('aria-pressed'), 'true', `${templateName} must expose its selected state.`);
    assert.equal(await page.locator('.scenario-template[aria-pressed="true"]').count(), 1, 'Exactly one scenario template must be selected.');
    assert.equal(await targetType.inputValue(), expectedType, `${templateName} must select its supported target type.`);
    assert.equal(await targetType.isDisabled(), true, 'Target type is determined by the selected scenario template.');
  }
  await page.getByLabel('Target record').selectOption(serviceId);
  await page.getByLabel('Scenario notes (optional)').fill('Browser-verified scenario simulation for the tenant-owned critical service.');
  await page.getByRole('button', { name: 'Run scenario simulation' }).click();
  await page.getByRole('heading', { name: 'Impact analysis' }).waitFor();
  await page.locator('.scenario-results tbody tr strong').filter({ hasText: serviceName }).waitFor();
  await page.getByText('1 services impacted').waitFor();
  await page.getByRole('heading', { name: 'Simulation history' }).waitFor();
  await page.locator('.scenario-run-list').getByRole('button', { name: /Critical service outage/ }).waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  const unnamedControls = await page.locator('.scenario-page input:not([type="hidden"]), .scenario-page select, .scenario-page textarea').evaluateAll(elements =>
    elements.filter(element => !element.labels?.length && !element.getAttribute('aria-label') && !element.getAttribute('aria-labelledby'))
      .map(element => element.outerHTML),
  );
  assert.deepEqual(unnamedControls, [], 'Every Scenario Lab form control must have an accessible label.');
  const horizontalOverflow = await page.locator('.scenario-page').evaluate(element => element.scrollWidth > element.clientWidth);
  assert.equal(horizontalOverflow, false, 'Scenario Lab should not overflow horizontally at a 390px viewport.');
  if (pageErrors.length) throw new Error(`Browser runtime errors: ${pageErrors.join('; ')}`);
  console.log('Browser Scenario Lab workflow passed: authenticated navigation, tenant target selection, simulation, impact results, run history, accessible labels and mobile layout.');
} catch (error) {
  if (browser) {
    const pages = browser.contexts().flatMap(context => context.pages());
    await pages[0]?.screenshot({ path: '/tmp/resiliox-scenario-workflow-failure.png', fullPage: true }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  if (serviceId) await prisma.businessService.deleteMany({ where: { id: serviceId } });
  if (organizationId) {
    // Audit history is immutable; tenant deletion anonymizes only its foreign-key references.
    await prisma.refreshSession.deleteMany({ where: { organizationId } });
    await prisma.membership.deleteMany({ where: { organizationId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { email: credentials.email } });
  }
  await prisma.$disconnect();
}
