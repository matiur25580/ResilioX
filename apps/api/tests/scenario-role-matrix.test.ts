import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { app } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';

type Account = { userId: string; organizationId: string; slug: string; email: string; password: string; token: string };

async function register(label: string, suffix: string): Promise<Account> {
  const email = `scenario-matrix-${label}-${suffix}@example.test`;
  const password = 'Scenario-matrix-password-2026!';
  const response = await request(app).post('/api/v1/auth/register').send({
    email, password, displayName: `Scenario ${label}`,
    organizationName: `Scenario matrix ${label} ${suffix}`,
    organizationSlug: `scenario-matrix-${label}-${suffix}`,
  });
  expect(response.status).toBe(201);
  return {
    userId: response.body.data.user.id,
    organizationId: response.body.data.organization.id,
    slug: response.body.data.organization.slug,
    email, password, token: response.body.data.accessToken,
  };
}

async function joinAs(account: Account, organizationId: string, organizationSlug: string, role: 'ADMIN' | 'RESILIENCE_MANAGER' | 'ANALYST' | 'VIEWER') {
  await prisma.membership.create({
    data: { userId: account.userId, organizationId, role, status: 'ACTIVE', joinedAt: new Date() },
  });
  const login = await request(app).post('/api/v1/auth/login').send({
    email: account.email, password: account.password, organizationSlug,
  });
  expect(login.status).toBe(200);
  return login.body.data.accessToken as string;
}

describe('scenario simulation tenant role matrix', () => {
  it('allows only continuity writers to create runs while every member reads only their tenant history', async () => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 10);
    const accounts: Account[] = [];
    let serviceIds: string[] = [];
    try {
      const owner = await register('owner', suffix); accounts.push(owner);
      const foreign = await register('foreign', suffix); accounts.push(foreign);
      const admin = await register('admin', suffix); accounts.push(admin);
      const manager = await register('manager', suffix); accounts.push(manager);
      const analyst = await register('analyst', suffix); accounts.push(analyst);
      const viewer = await register('viewer', suffix); accounts.push(viewer);

      const [adminToken, managerToken, analystToken, viewerToken] = await Promise.all([
        joinAs(admin, owner.organizationId, owner.slug, 'ADMIN'),
        joinAs(manager, owner.organizationId, owner.slug, 'RESILIENCE_MANAGER'),
        joinAs(analyst, owner.organizationId, owner.slug, 'ANALYST'),
        joinAs(viewer, owner.organizationId, owner.slug, 'VIEWER'),
      ]);

      const [service, foreignService] = await Promise.all([
        prisma.businessService.create({
          data: { organizationId: owner.organizationId, name: `Scenario matrix service ${suffix}`, criticality: 'CRITICAL', status: 'ACTIVE' },
        }),
        prisma.businessService.create({
          data: { organizationId: foreign.organizationId, name: `Foreign scenario service ${suffix}`, status: 'ACTIVE' },
        }),
      ]);
      serviceIds = [service.id, foreignService.id];

      // Exercise PostgreSQL RepeatableRead against a real concurrent writer.
      // Barriers make the ordering deterministic: the transaction establishes
      // its snapshot before the independent update commits, then reads again.
      let signalSnapshotRead!: () => void;
      let signalWriterFinished!: () => void;
      const snapshotRead = new Promise<void>(resolve => { signalSnapshotRead = resolve; });
      const writerFinished = new Promise<void>(resolve => { signalWriterFinished = resolve; });
      const originalServiceName = service.name;
      const snapshotTransaction = prisma.$transaction(async tx => {
        const firstRead = await tx.businessService.findUnique({ where: { id: service.id }, select: { name: true } });
        signalSnapshotRead();
        await writerFinished;
        const secondRead = await tx.businessService.findUnique({ where: { id: service.id }, select: { name: true } });
        return { firstRead, secondRead };
      }, { isolationLevel: 'RepeatableRead', timeout: 10000 });
      await snapshotRead;
      let concurrentWriterError: unknown;
      try {
        await prisma.businessService.update({ where: { id: service.id }, data: { name: `Updated during snapshot ${suffix}` } });
      } catch (error) {
        concurrentWriterError = error;
      } finally {
        signalWriterFinished();
      }
      const snapshotReads = await snapshotTransaction;
      if (concurrentWriterError) throw concurrentWriterError;
      expect(snapshotReads.firstRead?.name).toBe(originalServiceName);
      expect(snapshotReads.secondRead?.name).toBe(originalServiceName);
      expect((await prisma.businessService.findUnique({ where: { id: service.id }, select: { name: true } }))?.name)
        .toBe(`Updated during snapshot ${suffix}`);

      const createRun = (token: string, rootId: string) => request(app)
        .post('/api/v1/scenarios/runs')
        .set('Authorization', `Bearer ${token}`)
        .send({ templateId: 'service-outage', rootType: 'BUSINESS_SERVICE', rootId, severity: 'UNAVAILABLE', durationHours: 8 });

      const transactionOptions: unknown[] = [];
      const installScenarioTransactionMock = () => vi.spyOn(prisma, '$transaction').mockImplementation((async (operation: unknown, options?: unknown) => {
        transactionOptions.push(options);
        return (operation as (tx: typeof prisma) => Promise<unknown>)(prisma);
      }) as never);
      installScenarioTransactionMock();

      expect((await request(app).get('/api/v1/scenarios/runs')).status).toBe(401);
      const supportedTemplateTargets = [
        ['service-outage', 'BUSINESS_SERVICE'],
        ['supplier-disruption', 'SUPPLIER'],
        ['application-degradation', 'APPLICATION'],
        ['technology-asset-loss', 'TECHNOLOGY_ASSET'],
      ] as const;
      const allNodeTypes = ['BUSINESS_SERVICE', 'BUSINESS_PROCESS', 'APPLICATION', 'TECHNOLOGY_ASSET', 'SUPPLIER'] as const;
      for (const [templateId, expectedRootType] of supportedTemplateTargets) {
        for (const rootType of allNodeTypes) {
          if (rootType === expectedRootType) continue;
          const mismatch = await request(app)
            .post('/api/v1/scenarios/runs')
            .set('Authorization', `Bearer ${owner.token}`)
            .send({ templateId, rootType, rootId: service.id, severity: 'UNAVAILABLE', durationHours: 8 });
          expect(mismatch.status, `${templateId} must reject ${rootType}`).toBe(400);
          expect(mismatch.body.error.code).toBe('SCENARIO_TEMPLATE_TARGET_MISMATCH');
        }
      }

      expect((await createRun(owner.token, service.id)).status).toBe(201);
      expect((await createRun(adminToken, service.id)).status).toBe(201);
      expect((await createRun(managerToken, service.id)).status).toBe(201);
      expect((await createRun(analystToken, service.id)).status).toBe(403);
      expect((await createRun(viewerToken, service.id)).status).toBe(403);
      expect((await createRun(owner.token, foreignService.id)).status).toBe(404);

      for (const token of [owner.token, adminToken, managerToken, analystToken, viewerToken]) {
        const history = await request(app).get('/api/v1/scenarios/runs').set('Authorization', `Bearer ${token}`);
        expect(history.status).toBe(200);
        expect(history.body.data).toHaveLength(3);
      }
      const foreignHistory = await request(app).get('/api/v1/scenarios/runs').set('Authorization', `Bearer ${foreign.token}`);
      expect(foreignHistory.status).toBe(200);
      expect(foreignHistory.body.data).toHaveLength(0);
      const oversizedProbe = vi.spyOn(prisma.businessService, 'findMany').mockResolvedValue(
        Array.from({ length: 5001 }, (_, index) => ({ id: `oversized-${index}` })) as never,
      );
      const fullGraphReadSpies = [
        vi.spyOn(prisma.businessProcess, 'findMany'),
        vi.spyOn(prisma.application, 'findMany'),
        vi.spyOn(prisma.technologyAsset, 'findMany'),
        vi.spyOn(prisma.supplier, 'findMany'),
        vi.spyOn(prisma.dependency, 'findMany'),
        vi.spyOn(prisma.continuityPlan, 'findMany'),
      ];
      const oversized = await createRun(owner.token, service.id);
      expect(oversized.status).toBe(413);
      expect(oversized.body.error.code).toBe('SCENARIO_GRAPH_LIMIT_EXCEEDED');
      expect(oversizedProbe).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true, name: true, criticality: true }, take: 5001 }));
      expect(fullGraphReadSpies.every(spy => spy.mock.calls.length === 0)).toBe(true);

      // The aggregate budget must also stop when several individually valid
      // categories exceed the limit together, not only when the first category does.
      vi.restoreAllMocks();
      installScenarioTransactionMock();
      const serviceBudgetProbe = vi.spyOn(prisma.businessService, 'findMany').mockResolvedValue(
        Array.from({ length: 3000 }, (_, index) => ({ id: `service-${index}`, name: 'Service', criticality: 'MEDIUM' })) as never,
      );
      const processBudgetProbe = vi.spyOn(prisma.businessProcess, 'findMany').mockResolvedValue(
        Array.from({ length: 2001 }, (_, index) => ({ id: `process-${index}`, name: 'Process' })) as never,
      );
      const laterCategorySpies = [
        vi.spyOn(prisma.application, 'findMany'),
        vi.spyOn(prisma.technologyAsset, 'findMany'),
        vi.spyOn(prisma.supplier, 'findMany'),
        vi.spyOn(prisma.dependency, 'findMany'),
        vi.spyOn(prisma.continuityPlan, 'findMany'),
      ];
      const aggregateOversized = await createRun(owner.token, service.id);
      expect(aggregateOversized.status).toBe(413);
      expect(aggregateOversized.body.error.code).toBe('SCENARIO_GRAPH_LIMIT_EXCEEDED');
      expect(serviceBudgetProbe).toHaveBeenCalledWith(expect.objectContaining({ take: 5001 }));
      expect(processBudgetProbe).toHaveBeenCalledWith(expect.objectContaining({ take: 2001 }));
      expect(laterCategorySpies.every(spy => spy.mock.calls.length === 0)).toBe(true);

      // The exact aggregate boundary is valid; later categories receive only
      // the remaining one-row sentinel budget and empty results.
      vi.restoreAllMocks();
      installScenarioTransactionMock();
      const exactServices = vi.spyOn(prisma.businessService, 'findMany').mockResolvedValue(
        Array.from({ length: 3000 }, (_, index) => ({ id: index === 0 ? service.id : `boundary-service-${index}`, name: 'Service', criticality: 'MEDIUM' })) as never,
      );
      const exactProcesses = vi.spyOn(prisma.businessProcess, 'findMany').mockResolvedValue(
        Array.from({ length: 2000 }, (_, index) => ({ id: `boundary-process-${index}`, name: 'Process' })) as never,
      );
      const exactRemaining = [
        vi.spyOn(prisma.application, 'findMany').mockResolvedValue([]),
        vi.spyOn(prisma.technologyAsset, 'findMany').mockResolvedValue([]),
        vi.spyOn(prisma.supplier, 'findMany').mockResolvedValue([]),
        vi.spyOn(prisma.dependency, 'findMany').mockResolvedValue([]),
        vi.spyOn(prisma.continuityPlan, 'findMany').mockResolvedValue([]),
      ];
      const exactBoundary = await createRun(owner.token, service.id);
      expect(exactBoundary.status).toBe(201);
      expect(exactServices).toHaveBeenCalledWith(expect.objectContaining({ take: 5001 }));
      expect(exactProcesses).toHaveBeenCalledWith(expect.objectContaining({ take: 2001 }));
      expect(exactRemaining.every(spy => spy.mock.calls.length === 1 && spy.mock.calls[0]?.[0]?.take === 1)).toBe(true);
      expect(transactionOptions.length).toBeGreaterThan(0);
      expect(transactionOptions.every(option => JSON.stringify(option) === JSON.stringify({ isolationLevel: 'RepeatableRead', timeout: 10000 }))).toBe(true);

    } finally {
      vi.restoreAllMocks();
      const organizationIds = accounts.map(account => account.organizationId);
      const userIds = accounts.map(account => account.userId);
      await prisma.auditEvent.deleteMany({ where: { organizationId: { in: organizationIds } } });
      await prisma.businessService.deleteMany({ where: { id: { in: serviceIds } } });
      await prisma.refreshSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.membership.deleteMany({ where: { organizationId: { in: organizationIds } } });
      await prisma.organization.deleteMany({ where: { id: { in: organizationIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  }, 45000);
});

afterAll(async () => { await prisma.$disconnect(); });
