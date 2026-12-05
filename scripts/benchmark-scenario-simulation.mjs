import { performance } from 'node:perf_hooks';
import { calculateScenarioImpact } from '../apps/api/dist/src/lib/scenario-simulation.js';

const sizes = [1_000, 10_000, 50_000];
const samples = 7;
const warmups = 2;
const forceGc = () => {
  if (typeof global.gc !== 'function') {
    throw new Error('Run this benchmark with --expose-gc to measure retained heap consistently.');
  }
  global.gc();
};
const edge = (index) => ({
  id: `service-${index}-root`,
  sourceType: 'BUSINESS_SERVICE',
  sourceId: `service-${index}`,
  targetType: 'SUPPLIER',
  targetId: 'root',
  type: 'DEPENDS_ON',
  status: 'VERIFIED',
  criticality: 'HIGH',
  confidence: 95,
});

const percentile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
};

const cases = sizes.map((size) => {
  const root = { type: 'SUPPLIER', id: 'root', name: 'Benchmark supplier' };
  const nodes = [root, ...Array.from({ length: size }, (_, index) => ({
    type: 'BUSINESS_SERVICE',
    id: `service-${index}`,
    name: `Benchmark service ${index}`,
    criticality: 'HIGH',
  }))];
  const edges = Array.from({ length: size }, (_, index) => edge(index));
  const input = { root, nodes, edges, durationHours: 24, severity: 'UNAVAILABLE' };

  for (let index = 0; index < warmups; index += 1) {
    calculateScenarioImpact(input);
  }

  forceGc();
  const retainedHeapBefore = process.memoryUsage().heapUsed;
  const timings = [];
  let visitedCount = 0;
  let postCalculationObservedHeapDelta = 0;

  for (let index = 0; index < samples; index += 1) {
    forceGc();
    const heapBeforeRun = process.memoryUsage().heapUsed;
    const started = performance.now();
    const result = calculateScenarioImpact(input);
    timings.push(performance.now() - started);
    const heapAfterRun = process.memoryUsage().heapUsed;
    postCalculationObservedHeapDelta = Math.max(postCalculationObservedHeapDelta, heapAfterRun - heapBeforeRun);
    visitedCount = result.affectedNodes.length;
    if (visitedCount !== Math.min(size + 1, 500)) {
      throw new Error(`Unexpected traversal count for ${size} edges: ${visitedCount}`);
    }
  }

  forceGc();
  const retainedHeapAfter = process.memoryUsage().heapUsed;

  return {
    edges: size,
    nodes: nodes.length,
    samples,
    visitedPerRun: visitedCount,
    medianMs: Number(percentile(timings, 0.5).toFixed(2)),
    p95Ms: Number(percentile(timings, 0.95).toFixed(2)),
    postCalculationObservedHeapDeltaMb: Number((postCalculationObservedHeapDelta / 1024 / 1024).toFixed(2)),
    retainedHeapDeltaAfterGcMb: Number(((retainedHeapAfter - retainedHeapBefore) / 1024 / 1024).toFixed(2)),
  };
});

console.log(JSON.stringify({
  benchmark: 'scenario-simulation-graph',
  node: process.version,
  platform: process.platform,
  architecture: process.arch,
  gcExposed: typeof global.gc === 'function',
  traversalLimit: 500,
  samples,
  warmups,
  cases,
}, null, 2));
