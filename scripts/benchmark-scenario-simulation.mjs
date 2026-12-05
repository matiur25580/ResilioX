import { performance } from 'node:perf_hooks';
import { calculateScenarioImpact } from '../apps/api/dist/src/lib/scenario-simulation.js';

const sizes = [1_000, 10_000, 50_000];
const samples = 7;
const warmups = 2;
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

console.log(JSON.stringify({
  benchmark: 'scenario-simulation-graph',
  node: process.version,
  platform: process.platform,
  architecture: process.arch,
  traversalLimit: 500,
  cases: sizes.map((size) => {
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

    const heapBefore = process.memoryUsage().heapUsed;
    const timings = [];
    let visitedCount = 0;
    for (let index = 0; index < samples; index += 1) {
      const started = performance.now();
      const result = calculateScenarioImpact(input);
      timings.push(performance.now() - started);
      visitedCount = result.affectedNodes.length;
      if (visitedCount !== Math.min(size + 1, 500)) {
        throw new Error(`Unexpected traversal count for ${size} edges: ${visitedCount}`);
      }
    }

    return {
      edges: size,
      nodes: nodes.length,
      samples,
      visitedPerRun: visitedCount,
      medianMs: Number(percentile(timings, 0.5).toFixed(2)),
      p95Ms: Number(percentile(timings, 0.95).toFixed(2)),
      heapDeltaMb: Number(((process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024).toFixed(2)),
    };
  }),
}, null, 2));
