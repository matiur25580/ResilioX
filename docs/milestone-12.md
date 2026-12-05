# Milestone 12 — Scenario Simulation

## Outcome
Provide a reproducible, explainable planning engine that estimates which tenant-owned business services may be exposed when a recorded dependency is disrupted. This is decision support, not a live outage detector or recovery controller.

## Delivered scope
- Four scenario templates: critical service outage, critical supplier disruption, application degradation and technology asset loss.
- User-selected tenant-owned root node, disruption severity and duration (1–720 hours).
- Deterministic propagation over VERIFIED dependency edges only, with affected nodes and explicit dependency paths.
- Explainable service prioritization using recorded service criticality, graph depth, severity and duration.
- Approved continuity-plan RTO surfaced as a planning reference; missing RTO remains unknown.
- Versioned calculation model (1.0.0), explicit assumptions and point-in-time graph/output snapshot.
- Tenant-scoped run history stored as append-only audit events.
- Read access for authenticated members; scenario creation requires continuity:write.

## API
All endpoints are under /api/v1/scenarios:
- GET /templates — available scenario templates.
- GET /runs — latest 50 tenant-scoped simulation records.
- POST /runs — create a simulation from a tenant-owned root node.

Creation body: templateId, rootType, rootId, severity (DEGRADED or UNAVAILABLE), durationHours (integer 1–720), optional notes (max 2,000 chars). The API enforces the target type for each template: service outage → BUSINESS_SERVICE; supplier disruption → SUPPLIER; application degradation → APPLICATION; technology asset loss → TECHNOLOGY_ASSET. Organization is always derived from the authenticated membership, never from client input. The API accepts at most **5,000 combined graph records** per interactive run across business services, processes, applications, technology assets, suppliers, VERIFIED dependencies and APPROVED continuity plans. It reads each category sequentially with only the remaining record budget plus one sentinel row; if the aggregate exceeds the limit, it returns HTTP `413 SCENARIO_GRAPH_LIMIT_EXCEEDED` and does not create a partial simulation.

## Calculation model and limitations
- The engine respects dependency direction: business-service scenarios traverse source-to-target dependencies, while component, process, application, asset and supplier disruptions trace incoming dependents in reverse. Only VERIFIED relationships are traversed; undocumented relationships are not inferred.
- Priority is a heuristic score, not probability, expected loss, a regulatory metric or a recovery-time prediction. The score is deterministic for a fixed graph, model version and input.
- Only approved continuity-plan RTO values are surfaced. RTO is an objective recorded in a plan, not measured recovery performance.
- Graph and output snapshots preserve the evidence basis at run time; later dependency changes do not rewrite old runs.
- The graph traversal is bounded to 500 visited nodes per simulation. High-fan-out traversal stops enqueueing once the cap is reached.
- API graph materialization is separately bounded to 5,000 combined records across tenant nodes, VERIFIED dependencies and APPROVED continuity plans. Sequential reads consume only the remaining budget plus one sentinel record; an over-limit request fails with HTTP `413 SCENARIO_GRAPH_LIMIT_EXCEEDED` before later categories are loaded. The graph is never silently truncated and no partial simulation is persisted.
- The CI benchmark script exercises 1,000, 10,000 and 50,000 verified dependency edges, reports median/p95 runtime, post-calculation observed heap growth and post-GC retained heap delta, and verifies the 500-node result ceiling. Measurements are environment-specific diagnostics, not universal latency SLOs or proof of production-scale capacity.
- No cloud, network, database, identity, DNS, infrastructure, failover, restore, paging or notification action is executed.

## Verification and release gates
- Unit tests cover verified-edge propagation, non-verified-edge exclusion, deterministic output, criticality prioritization and input bounds.
- API integration coverage now exercises OWNER, ADMIN, RESILIENCE_MANAGER, ANALYST and VIEWER permissions, cross-tenant target rejection and tenant-scoped run history.
- The authenticated Chromium browser workflow exercises navigation, tenant target selection, simulation submission, impact results, run history, accessible form labels and a narrow mobile viewport.
- CI runs a repeatable in-memory graph benchmark at 1k/10k/50k edges and a PostgreSQL-backed synthetic tenant-fixture benchmark at the exact 5,000-record API graph boundary. The database benchmark exercises root validation plus all seven bounded reads under RepeatableRead and reports transaction/per-query median and p95 timings with memory observations. Representative customer tenant-data benchmarks and capacity/SLO acceptance remain release gates.
- Manual accessibility/assistive-technology review and independent risk-owner/code-security review remain release gates.
- CI must validate Prisma, run all tests, type-check, build, run dependency audit and CodeQL on the final PR head.
- This milestone does not claim production readiness, predictive accuracy, regulatory compliance or live recovery capability.

## Initial synthetic benchmark evidence

An initial CI benchmark completed successfully on implementation commit `1e1647ea090ec1a75d67eeb09519e15fa12a286b` in run [CI #255](https://github.com/matiur25580/ResilioX/actions/runs/47475976644). Environment: Node `v22.23.5`, Linux x64; seven measured samples per case after two warmups.

| Verified dependency edges | Input nodes | Visited per run | Median runtime | p95 runtime | Process heap delta (pre-GC) |
|---:|---:|---:|---:|---:|---:|
| 1,000 | 1,001 | 500 | 1.96 ms | 2.53 ms | 0.31 MB |
| 10,000 | 10,001 | 500 | 8.94 ms | 12.93 ms | 1.18 MB |
| 50,000 | 50,001 | 500 | 30.15 ms | 35.96 ms | 45.58 MB |

All three cases returned exactly 500 visited nodes and passed the benchmark's traversal-cap assertion. CI #255 was later cancelled after the benchmark and Chromium installation steps completed, when a newer commit superseded that run; the authenticated browser workflows were not completed in that run. The current PR head has its own CI run and must pass independently.

The original heap delta is a before/after `heapUsed` observation across repeated calls, not peak resident memory, retained heap after garbage collection, or an allocation profile. The benchmark now forces GC between samples and reports per-run observed heap growth plus retained heap delta after GC separately; the historical numbers above remain the original measurement and must not be compared directly to the new metrics. The graph is synthetic and high-fan-out; these measurements do not establish representative tenant workload performance, concurrency capacity, production SLOs or a universal performance guarantee.


The updated benchmark requires Node's `--expose-gc` flag, enabled by `npm run benchmark:scenario`, to make retained-heap observations more repeatable. Its per-run observed heap growth is sampled immediately after calculation and is not a true peak-allocation profiler or RSS measurement.


## Implementation verification snapshot — 2026-12-05

Implementation commit `7a3055bf4e043fd17980d20e397debd64b32c25d` passed both workflows:

- [CI #282](https://github.com/matiur25580/ResilioX/actions/runs/47482497652) — successful. Dependency audit, Prisma validation, migrations, type check, all API tests, build, scenario benchmark, Chromium installation, authenticated supplier workflow and authenticated Scenario Lab browser workflow all completed successfully.
- [CodeQL #192](https://github.com/matiur25580/ResilioX/actions/runs/47482497658) — successful TypeScript analysis.

The CI run includes the aggregate 5,000-record API graph limit regression, confirms that over-limit runs return HTTP 413 before later graph categories are loaded, and reruns the synthetic benchmark and authenticated browser workflows. The benchmark data table below remains the separately recorded CI #278 reference.

### Synthetic benchmark reference — CI #278

Environment: Node `v22.23.5`, Linux x64, 7 measured samples after 2 warmups, explicit GC enabled.

| Verified dependency edges | Input nodes | Visited per run | Median | p95 | Post-calculation observed heap growth | Retained heap delta after GC |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1,001 | 500 | 1.52 ms | 1.84 ms | 1.19 MB | 0.22 MB |
| 10,000 | 10,001 | 500 | 7.86 ms | 10.42 ms | 7.08 MB | 0.20 MB |
| 50,000 | 50,001 | 500 | 39.82 ms | 49.55 ms | 16.56 MB | 0.21 MB |

All cases respected the 500-node traversal limit. Observed heap growth is sampled immediately after calculation, not peak allocation or RSS; retained heap is measured after forced garbage collection. These synthetic measurements do not establish representative tenant-data performance, concurrency capacity or production SLOs.

Automated latest-head gates are passed. Manual accessibility/assistive-technology review, independent risk-owner model review, independent security/code review and representative tenant-data benchmarking remain outstanding release gates. The PR remains Draft until those gates are completed.


## Template-target interaction

The Scenario Lab derives its target type from the selected template and disables manual target-type changes, matching the API validation contract. The authenticated browser workflow checks the four template-to-target mappings before running the service-outage scenario.


## Consistent database snapshot

Scenario creation runs in a Prisma interactive transaction configured with PostgreSQL `RepeatableRead` isolation and a 10-second timeout. The selected tenant-owned root is validated inside the transaction; all seven bounded graph-component reads use the same transaction client; calculation inputs are assembled from that snapshot; and the immutable scenario audit event is written before the transaction completes. This prevents the individual reads in one run from observing different committed snapshots. The aggregate 5,000-record limit and fail-closed HTTP 413 behavior remain enforced inside the transaction.

On implementation commit `49f00a44bca867e67966fabf7afcbc471268a5d8`, CI [#289](https://github.com/matiur25580/ResilioX/actions/runs/47484200299) passed all API quality gates, benchmark and authenticated browser workflows, and CodeQL [#200](https://github.com/matiur25580/ResilioX/actions/runs/47484200438) passed TypeScript analysis. The API test asserts the configured isolation level and timeout using a mocked transaction callback. A deterministic PostgreSQL integration test now verifies the isolation behavior using the CI PostgreSQL service. A transaction reads a business-service row, pauses at a synchronization barrier, waits while an independent client commits an update, and reads again. Both transaction reads must see the original value, while a fresh read sees the committed update. Explicit barriers make the ordering deterministic without timing sleeps. CI #291 passed API tests, type check, build, benchmark and authenticated browser workflows; CodeQL #202 passed TypeScript analysis.


## PostgreSQL concurrent-writer integration evidence

Commit `018a964bbb2349bee26ffee051ab0286614faa35` adds a deterministic integration test against the PostgreSQL service used by CI. A RepeatableRead transaction reads a business-service row, pauses at a promise barrier, and resumes after an independent client commits an update. Both reads inside the transaction must return the original value; a fresh read after commit must return the updated value. Synchronization barriers are used instead of timing sleeps.

- [CI #291](https://github.com/matiur25580/ResilioX/actions/runs/47492039700) — successful; API tests, type check, build, benchmark and authenticated supplier/Scenario Lab browser workflows passed.
- [CodeQL #202](https://github.com/matiur25580/ResilioX/actions/runs/47492039703) — successful TypeScript analysis.


## PostgreSQL-backed synthetic graph-loading benchmark

The CI workflow provisions a disposable PostgreSQL 17 service, applies the repository migrations, and runs `npm run benchmark:scenario:db`. The benchmark creates an isolated tenant fixture with exactly 5,000 records: 1,200 business services, 1,000 business processes, 1,000 applications, 500 technology assets, 500 suppliers, 500 VERIFIED dependencies and 300 APPROVED continuity plans. It runs the same root-target lookup and seven bounded graph queries as the scenario API, in a PostgreSQL `RepeatableRead` transaction, with two warmups and seven measured samples. Output includes fixture seed time, transaction median/p95, per-query median/p95 and post-transaction heap observations. Fixture records are removed in a `finally` cleanup path.

This is database-backed synthetic CI evidence at the configured API boundary, not representative customer tenant data, an end-to-end HTTP benchmark, concurrency-capacity evidence, a production SLO or peak RSS/allocation profiling. A representative customer-data benchmark remains a release gate when suitable data and workload become available.


### PostgreSQL-backed synthetic graph-loading results — CI #299

Verified benchmark commit: `cb1119f5f82fe533c48195132b06eddba3d95768`  
Environment: Node `v22.23.5`, Linux x64, PostgreSQL 17 CI service, `RepeatableRead`, two warmups and seven measured samples. The isolated tenant fixture contained exactly 5,000 graph records; each sample executed root validation plus seven graph reads.

- [CI #299](https://github.com/matiur25580/ResilioX/actions/runs/47494330249) — successful, including Prisma validation/migrations, API tests, build, in-memory benchmark, PostgreSQL graph-loading benchmark, and authenticated supplier/Scenario Lab browser workflows.
- [CodeQL #210](https://github.com/matiur25580/ResilioX/actions/runs/47494330245) — successful TypeScript analysis.

| Measurement | Median | p95 |
|---|---:|---:|
| Complete graph-loading transaction (8 reads) | 28.58 ms | 29.97 ms |
| Root target validation | 1.01 ms | 1.12 ms |
| Business services (1,200) | 4.98 ms | 5.12 ms |
| Business processes (1,000) | 3.50 ms | 3.70 ms |
| Applications (1,000) | 3.41 ms | 3.60 ms |
| Technology assets (500) | 2.12 ms | 2.49 ms |
| Suppliers (500) | 2.42 ms | 2.75 ms |
| VERIFIED dependencies (500) | 7.92 ms | 8.25 ms |
| APPROVED continuity plans (300) | 2.00 ms | 2.19 ms |

Fixture seed time: 396.04 ms (reported separately, excluded from transaction timings). Post-transaction observed heap growth: 2.85 MB; retained heap delta after forced GC: 0.05 MB. These are process heap observations, not peak allocation or RSS. Results are synthetic CI diagnostics, not representative customer data, an end-to-end HTTP benchmark, concurrency capacity or production SLO evidence. The representative customer-data benchmark gate remains open.
