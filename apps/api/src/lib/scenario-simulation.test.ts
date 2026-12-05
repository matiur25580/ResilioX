import { describe, expect, it } from 'vitest';
import { calculateScenarioImpact } from './scenario-simulation.js';
import type { GraphEdge } from './dependency-graph.js';

const edge = (sourceType: string, sourceId: string, targetType: string, targetId: string, status = 'VERIFIED'): GraphEdge => ({
  id: sourceId + '-' + targetId, sourceType, sourceId, targetType, targetId,
  type: 'DEPENDS_ON', status, criticality: 'HIGH', confidence: 90,
});

describe('scenario impact engine', () => {
  const nodes = [
    { type: 'SUPPLIER', id: 'supplier', name: 'Cloud provider', criticality: 'HIGH' },
    { type: 'APPLICATION', id: 'app', name: 'Payments app' },
    { type: 'BUSINESS_SERVICE', id: 'critical', name: 'Payments', criticality: 'CRITICAL' },
    { type: 'BUSINESS_SERVICE', id: 'low', name: 'Reporting', criticality: 'LOW' },
  ];
  const edges = [
    edge('BUSINESS_SERVICE', 'critical', 'APPLICATION', 'app'),
    edge('APPLICATION', 'app', 'SUPPLIER', 'supplier'),
    edge('BUSINESS_SERVICE', 'low', 'APPLICATION', 'app'),
    edge('BUSINESS_SERVICE', 'low', 'SUPPLIER', 'supplier', 'PROPOSED'),
  ];

  it('propagates verified edges only and ranks critical services first', () => {
    const result = calculateScenarioImpact({
      root: nodes[0]!, nodes, edges, durationHours: 24, severity: 'UNAVAILABLE',
      approvedRtoByService: { critical: 60 },
    });
    expect(result.affectedNodes.map(node => node.id)).toEqual(['supplier', 'app', 'critical', 'low']);
    expect(result.affectedServices[0]?.id).toBe('critical');
    expect(result.affectedServices[0]?.rtoMinutes).toBe(60);
    expect(result.summary.affectedServiceCount).toBe(2);
    expect(result.graphSnapshot.nodes.map(node => node.id)).toEqual(['supplier', 'app', 'critical', 'low']);
    expect(result.graphSnapshot.edges.map(item => item.id).sort()).toEqual([
      'app-supplier', 'critical-app', 'low-app',
    ]);
    expect(result.graphSnapshot.edges.every(item => item.status === 'VERIFIED')).toBe(true);
    expect(result.graphSnapshot.edges.every(item =>
      result.graphSnapshot.nodes.some(node => node.type === item.sourceType && node.id === item.sourceId)
      && result.graphSnapshot.nodes.some(node => node.type === item.targetType && node.id === item.targetId),
    )).toBe(true);
  });

  it('traces service dependencies outward for a service-outage scenario', () => {
    const result = calculateScenarioImpact({
      root: nodes[2]!, nodes, edges: [
        edge('BUSINESS_SERVICE', 'critical', 'APPLICATION', 'app'),
        edge('APPLICATION', 'app', 'SUPPLIER', 'supplier'),
      ], durationHours: 8, severity: 'UNAVAILABLE',
    });
    expect(result.affectedNodes.map(node => node.id)).toEqual(['critical', 'app', 'supplier']);
    expect(result.affectedServices.map(service => service.id)).toEqual(['critical']);
  });

  it('terminates on verified dependency cycles and snapshots each traversed edge once', () => {
    const root = { type: 'SUPPLIER', id: 'supplier', name: 'Cloud provider' };
    const app = { type: 'APPLICATION', id: 'app', name: 'Payments app' };
    const service = { type: 'BUSINESS_SERVICE', id: 'service', name: 'Payments', criticality: 'CRITICAL' };
    const result = calculateScenarioImpact({
      root,
      nodes: [root, app, service],
      edges: [
        edge('APPLICATION', 'app', 'SUPPLIER', 'supplier'),
        edge('BUSINESS_SERVICE', 'service', 'APPLICATION', 'app'),
        edge('SUPPLIER', 'supplier', 'BUSINESS_SERVICE', 'service'),
      ],
      durationHours: 8,
      severity: 'UNAVAILABLE',
    });

    expect(result.affectedNodes.map(node => node.id)).toEqual(['supplier', 'app', 'service']);
    expect(result.graphSnapshot.edges.map(item => item.id)).toEqual([
      'app-supplier', 'service-app', 'supplier-service',
    ]);
    expect(new Set(result.graphSnapshot.edges.map(item => item.id)).size).toBe(3);
  });

  it('is deterministic for identical inputs', () => {
    const input = { root: nodes[0]!, nodes, edges, durationHours: 8, severity: 'DEGRADED' as const };
    expect(calculateScenarioImpact(input)).toEqual(calculateScenarioImpact(input));
  });

  it('handles a high-fan-out graph while enforcing the documented 500-node traversal ceiling', () => {
    const root = { type: 'SUPPLIER', id: 'root', name: 'Root supplier' };
    const services = Array.from({ length: 1200 }, (_, index) => ({
      type: 'BUSINESS_SERVICE', id: `service-${index}`, name: `Service ${index}`, criticality: 'HIGH',
    }));
    const applications = services.map((_, index) => ({
      type: 'APPLICATION', id: `application-${index}`, name: `Application ${index}`,
    }));
    const nodes = [root, ...services, ...applications];
    const edges = services.flatMap((node, index) => [
      edge(node.type, node.id, root.type, root.id),
      edge('APPLICATION', applications[index]!.id, node.type, node.id),
    ]);
    const result = calculateScenarioImpact({
      root, nodes, edges, durationHours: 12, severity: 'UNAVAILABLE',
    });

    expect(result.affectedNodes).toHaveLength(500);
    expect(result.affectedServices).toHaveLength(499);
    expect(result.affectedNodes[0]?.id).toBe('root');
    // Queued but unprocessed services must not contribute their downstream edges to the snapshot.
    expect(result.graphSnapshot.edges).toHaveLength(499);
    expect(result.graphSnapshot.edges.every(item => item.targetId === 'root')).toBe(true);
  });

  it('does not traverse through stale dependency endpoints missing from the tenant graph', () => {
    const root = { type: 'SUPPLIER', id: 'root', name: 'Root supplier' };
    const app = { type: 'APPLICATION', id: 'app', name: 'Payments app' };
    const service = { type: 'BUSINESS_SERVICE', id: 'service', name: 'Payments' };
    const result = calculateScenarioImpact({
      root,
      nodes: [root, app, service],
      edges: [
        edge('APPLICATION', 'app', 'SUPPLIER', 'root'),
        edge('BUSINESS_SERVICE', 'service', 'APPLICATION', 'missing-app'),
        edge('BUSINESS_SERVICE', 'missing-service', 'APPLICATION', 'app'),
      ],
      durationHours: 8,
      severity: 'UNAVAILABLE',
    });

    expect(result.affectedNodes.map(node => node.id)).toEqual(['root', 'app']);
    expect(result.graphSnapshot.edges.map(item => item.id)).toEqual(['app-root']);
  });

  it('rejects invalid duration values', () => {
    expect(() => calculateScenarioImpact({ root: nodes[0]!, nodes, edges, durationHours: 0, severity: 'UNAVAILABLE' })).toThrow(/duration/);
  });

  it('does not traverse proposed or retired relationships', () => {
    const result = calculateScenarioImpact({
      root: nodes[0]!, nodes, edges: [edge('BUSINESS_SERVICE', 'low', 'SUPPLIER', 'supplier', 'RETIRED')],
      durationHours: 4, severity: 'UNAVAILABLE',
    });
    expect(result.affectedNodes).toHaveLength(1);
    expect(result.affectedServices).toHaveLength(0);
  });
});
