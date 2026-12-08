import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL must be configured before running the database benchmark.');
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });
const forceGc = () => {
  if (typeof global.gc !== 'function') {
    throw new Error('Run this benchmark with --expose-gc.');
  }
  global.gc();
};
const percentile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
};
const summarize = values => ({
  medianMs: Number(percentile(values, 0.5).toFixed(2)),
  p95Ms: Number(percentile(values, 0.95).toFixed(2)),
});
const fixtureId = randomUUID();
const organizationId = randomUUID();
const now = new Date();
const counts = {
  businessServices: 1200,
  businessProcesses: 1000,
  applications: 1000,
  technologyAssets: 500,
  suppliers: 500,
  verifiedDependencies: 500,
  approvedContinuityPlans: 300,
};
const expectedRecords = Object.values(counts).reduce((sum, value) => sum + value, 0);
if (expectedRecords !== 5000) throw new Error('Fixture must exercise the exact 5,000-record graph boundary.');

const ids = count => Array.from({ length: count }, () => randomUUID());
const serviceIds = ids(counts.businessServices);
const processIds = ids(counts.businessProcesses);
const applicationIds = ids(counts.applications);
const assetIds = ids(counts.technologyAssets);
const supplierIds = ids(counts.suppliers);
const batches = async (model, rows, size = 500) => {
  for (let offset = 0; offset < rows.length; offset += size) {
    await model.createMany({ data: rows.slice(offset, offset + size) });
  }
};

const timingsByQuery = new Map();
const totalTimings = [];
let loadedPerSample = 0;
let seedMs = 0;

try {
  const seedStarted = performance.now();
  await prisma.organization.create({
    data: { id: organizationId, name: 'Scenario DB benchmark fixture', slug: `scenario-db-bench-${fixtureId.slice(0, 12)}` },
  });
  await batches(prisma.businessService, serviceIds.map((id, index) => ({
    id, organizationId, name: `Benchmark service ${index}`, criticality: 'HIGH',
  })));
  await batches(prisma.businessProcess, processIds.map((id, index) => ({
    id, organizationId, name: `Benchmark process ${index}`,
  })));
  await batches(prisma.application, applicationIds.map((id, index) => ({
    id, organizationId, name: `Benchmark application ${index}`,
  })));
  await batches(prisma.technologyAsset, assetIds.map((id, index) => ({
    id, organizationId, name: `Benchmark asset ${index}`, assetType: 'DATABASE',
  })));
  await batches(prisma.supplier, supplierIds.map((id, index) => ({
    id, organizationId, name: `Benchmark supplier ${index}`, criticality: 'HIGH',
  })));
  await batches(prisma.dependency, Array.from({ length: counts.verifiedDependencies }, (_, index) => ({
    id: randomUUID(), organizationId,
    sourceType: 'BUSINESS_SERVICE', sourceId: serviceIds[index],
    targetType: 'SUPPLIER', targetId: supplierIds[index],
    type: 'DEPENDS_ON', status: 'VERIFIED', criticality: 'HIGH', confidence: 95, verifiedAt: now,
  })));
  await batches(prisma.continuityPlan, Array.from({ length: counts.approvedContinuityPlans }, (_, index) => ({
    id: randomUUID(), organizationId, serviceId: serviceIds[index], version: 1,
    title: `Benchmark plan ${index}`, ownerName: 'Benchmark owner',
    scope: 'Synthetic database benchmark only',
    activationCriteria: 'Synthetic database benchmark only',
    recoveryStrategy: 'Synthetic database benchmark only',
    recoveryProcedures: 'Synthetic database benchmark only',
    communicationsPlan: 'Synthetic database benchmark only',
    rtoMinutes: 240, rpoMinutes: 60, status: 'APPROVED', approvedAt: now,
  })));
  seedMs = performance.now() - seedStarted;

  const runLoad = async () => {
    const queryTimings = {};
    let loaded = 0;
    const timed = async (name, operation) => {
      const started = performance.now();
      const value = await operation();
      queryTimings[name] = performance.now() - started;
      return value;
    };
    const result = await prisma.$transaction(async tx => {
      const root = await timed('rootValidation', () => tx.businessService.findFirst({
        where: { id: serviceIds[0], organizationId },
        select: { id: true, name: true, criticality: true },
      }));
      if (!root) throw new Error('Benchmark root target was not found.');

      const load = async (name, operation) => {
        const take = 5001 - loaded;
        const rows = await timed(name, () => operation(take));
        loaded += rows.length;
        if (loaded > 5000) throw new Error('Benchmark fixture unexpectedly exceeded the graph record cap.');
        return rows;
      };
      await load('businessServices', take => tx.businessService.findMany({
        where: { organizationId }, take, select: { id: true, name: true, criticality: true },
      }));
      await load('businessProcesses', take => tx.businessProcess.findMany({
        where: { organizationId }, take, select: { id: true, name: true },
      }));
      await load('applications', take => tx.application.findMany({
        where: { organizationId }, take, select: { id: true, name: true },
      }));
      await load('technologyAssets', take => tx.technologyAsset.findMany({
        where: { organizationId }, take, select: { id: true, name: true },
      }));
      await load('suppliers', take => tx.supplier.findMany({
        where: { organizationId }, take, select: { id: true, name: true, criticality: true },
      }));
      await load('verifiedDependencies', take => tx.dependency.findMany({
        where: { organizationId, status: 'VERIFIED' }, take,
        orderBy: [{ sourceType: 'asc' }, { sourceId: 'asc' }, { targetType: 'asc' }, { targetId: 'asc' }],
      }));
      await load('approvedContinuityPlans', take => tx.continuityPlan.findMany({
        where: { organizationId, status: 'APPROVED' }, take,
        orderBy: [{ serviceId: 'asc' }, { version: 'desc' }],
        select: { serviceId: true, rtoMinutes: true },
      }));
      return { loaded, queryTimings };
    }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
    if (result.loaded !== expectedRecords) {
      throw new Error(`Expected ${expectedRecords} graph records, loaded ${result.loaded}.`);
    }
    return result;
  };

  const warmups = 2;
  const samples = 7;
  for (let index = 0; index < warmups; index += 1) await runLoad();
  forceGc();
  const retainedHeapBefore = process.memoryUsage().heapUsed;
  let observedHeapGrowth = 0;
  for (let index = 0; index < samples; index += 1) {
    forceGc();
    const heapBefore = process.memoryUsage().heapUsed;
    const started = performance.now();
    const result = await runLoad();
    totalTimings.push(performance.now() - started);
    observedHeapGrowth = Math.max(observedHeapGrowth, process.memoryUsage().heapUsed - heapBefore);
    loadedPerSample = result.loaded;
    for (const [name, duration] of Object.entries(result.queryTimings)) {
      if (!timingsByQuery.has(name)) timingsByQuery.set(name, []);
      timingsByQuery.get(name).push(duration);
    }
  }
  forceGc();
  const retainedHeapAfter = process.memoryUsage().heapUsed;
  console.log(JSON.stringify({
    benchmark: 'scenario-simulation-postgresql-graph-loading',
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
    database: 'PostgreSQL (CI service)',
    isolationLevel: 'RepeatableRead',
    graphRecordLimit: 5000,
    fixture: counts,
    recordsLoadedPerSample: loadedPerSample,
    queryCountPerSample: 8,
    warmups,
    samples,
    seedMs: Number(seedMs.toFixed(2)),
    totalTransaction: summarize(totalTimings),
    perQuery: Object.fromEntries([...timingsByQuery.entries()].map(([name, values]) => [name, summarize(values)])),
    postTransactionObservedHeapGrowthMb: Number((observedHeapGrowth / 1024 / 1024).toFixed(2)),
    retainedHeapDeltaAfterGcMb: Number(((retainedHeapAfter - retainedHeapBefore) / 1024 / 1024).toFixed(2)),
    caveat: 'Synthetic CI tenant fixture; database-backed query-path diagnostic, not representative customer data, production SLO, concurrency capacity, peak RSS or an end-to-end HTTP request benchmark.',
  }, null, 2));
} finally {
  try {
    await prisma.dependency.deleteMany({ where: { organizationId } });
    await prisma.continuityPlan.deleteMany({ where: { organizationId } });
    await prisma.businessService.deleteMany({ where: { organizationId } });
    await prisma.businessProcess.deleteMany({ where: { organizationId } });
    await prisma.application.deleteMany({ where: { organizationId } });
    await prisma.technologyAsset.deleteMany({ where: { organizationId } });
    await prisma.supplier.deleteMany({ where: { organizationId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
  } finally {
    await prisma.$disconnect();
  }
}
