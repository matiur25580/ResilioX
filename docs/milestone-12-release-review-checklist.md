# Milestone 12 — External Release Review Checklist

This checklist prepares the outstanding human reviews. Completing the document or running automated checks does not constitute reviewer approval.

## 1. Accessibility and assistive technology

Reviewer: _Name / role_  
Review date: _YYYY-MM-DD_  
Application build / commit: _SHA_  
Assistive technology and version: _Name / version_  
Browser and version: _Name / version_

- [ ] Complete the Scenario Lab workflow using keyboard only; verify logical focus order and visible focus.
- [ ] Verify template selection and history selection expose their selected state to assistive technology.
- [ ] Verify scenario submission, loading, success and error states are announced without unexpected focus movement.
- [ ] Verify impact results and run history can be navigated with headings, landmarks and accessible names.
- [ ] Verify narrow viewport layout at 320 CSS pixels and browser zoom at 200%.
- [ ] Record blockers, severity, reproduction steps and follow-up issue links.

Findings: _Add observations and issue links._

Outcome: _Not reviewed / Approved / Changes required_  
Reviewer sign-off: _Name and date_

## 2. Scenario model and risk-owner review

Reviewer: _Business continuity / operational risk owner_  
Review date: _YYYY-MM-DD_  
Model version: 1.0.0

- [ ] Confirm dependency direction for business-service roots and component/supplier roots matches the organization's dependency semantics.
- [ ] Confirm only VERIFIED relationships are appropriate for planning propagation.
- [ ] Review the criticality, depth, severity and duration heuristic; confirm it is understandable and fit for prioritization.
- [ ] Confirm priority scores are clearly presented as heuristics, not probability, expected loss, regulatory ratings or recovery predictions.
- [ ] Confirm approved-plan RTO references are sourced and labeled as objectives, not measured recovery performance.
- [ ] Review graph truncation behavior at 500 visited nodes and confirm the UI communicates the bounded planning scope.
- [ ] Confirm the no-action boundary is clear: no telemetry, failover, restore, infrastructure change, paging or external control-plane action.
- [ ] Identify required model limitations, operating procedures and approval ownership.

Findings and accepted limitations: _Add evidence and decisions._

Outcome: _Not reviewed / Approved / Changes required_  
Reviewer sign-off: _Name and date_

## 3. Independent security and code review

Reviewer: _Independent reviewer_  
Review date: _YYYY-MM-DD_  
Reviewed commit: _SHA_

- [ ] Verify tenant context is derived from authenticated membership, not request-supplied organization identifiers.
- [ ] Verify role authorization for scenario reads and writes, including negative tests.
- [ ] Verify cross-tenant target and run-history access is denied without leaking resource existence.
- [ ] Verify audit/run history immutability and tenant scoping.
- [ ] Review graph input bounds (5,000 combined tenant graph records), HTTP 413 over-limit behavior, 500-node traversal ceiling, high-fan-out behavior and memory/CPU exposure.
- [ ] Review input validation, error handling, logging and sensitive-data exposure.
- [ ] Review benchmark assumptions and ensure synthetic measurements are not represented as production SLO evidence.
- [ ] Record findings with severity, reproduction steps and remediation status.

Findings: _Add observations and issue links._

Outcome: _Not reviewed / Approved / Changes required_  
Reviewer sign-off: _Name and date_

## 4. Automated evidence — implementation verification snapshot

Verified implementation commit: `7a3055bf4e043fd17980d20e397debd64b32c25d`

- [x] Latest-head CI: [run #280](https://github.com/matiur25580/ResilioX/actions/runs/47480006113) — successful on the verified commit above. API quality gates, dependency audit, Prisma validation, migrations, type check, tests, build, scenario benchmark, Chromium installation and authenticated browser workflows all completed successfully.
- [x] Latest-head CodeQL: [run #190](https://github.com/matiur25580/ResilioX/actions/runs/47480006096) — successful TypeScript analysis.
- [x] Authenticated browser evidence: latest-head Scenario Lab workflow passed; the workflow exercises navigation, tenant target selection, simulation, impact results, run history, accessible labels and mobile layout.
- [x] API graph-size guard: sequential bounded reads enforce a 5,000-record aggregate limit; over-limit requests return HTTP 413 without persisting a partial simulation. The API regression test verifies early rejection and that later graph categories are not queried.
- [x] Synthetic benchmark output captured from CI #278 on the preceding code commit; CI #280 reran the benchmark successfully on the latest documentation head. Node v22.23.5, Linux x64, 7 measured samples after 2 warmups; all cases returned 500 visited nodes.
- [ ] Representative customer tenant-data benchmark with recorded environment and latency/memory measurements, if available; keep separate from synthetic CI measurements.
- [x] PostgreSQL-backed synthetic tenant-fixture benchmark at the exact 5,000-record boundary; measures the same eight read queries (root validation plus seven bounded graph reads) inside RepeatableRead transactions. This is database-backed synthetic evidence, not representative customer data.
- [ ] Manual accessibility/assistive-technology review and independent risk-owner/security review sign-offs.

### Final-head synthetic benchmark — CI #278

| Verified dependency edges | Input nodes | Visited per run | Median | p95 | Post-calculation observed heap growth | Retained heap delta after GC |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1,001 | 500 | 1.52 ms | 1.84 ms | 1.19 MB | 0.22 MB |
| 10,000 | 10,001 | 500 | 7.86 ms | 10.42 ms | 7.08 MB | 0.20 MB |
| 50,000 | 50,001 | 500 | 39.82 ms | 49.55 ms | 16.56 MB | 0.21 MB |

These are synthetic, single-process CI diagnostics, not representative tenant workload results, concurrency capacity, production SLOs or a peak-allocation/RSS profile. Observed heap growth is sampled immediately after calculation; retained heap is measured after forced GC.



### Consistent database snapshot — final-head CI #289

Verified implementation commit: `018a964bbb2349bee26ffee051ab0286614faa35`

- [x] Scenario target validation, all bounded graph reads, deterministic calculation inputs and immutable audit-event creation execute within one Prisma interactive transaction using PostgreSQL `RepeatableRead` isolation and a 10-second transaction timeout.
- [x] API tests assert the transaction isolation and timeout options while retaining the existing role, tenant-isolation, graph-limit and boundary coverage.
- [x] CI [run #289](https://github.com/matiur25580/ResilioX/actions/runs/47484200299) — successful: dependency audit, Prisma validation, migrations, type check, API tests, build, synthetic benchmark and authenticated supplier/Scenario Lab browser workflows.
- [x] CodeQL [run #200](https://github.com/matiur25580/ResilioX/actions/runs/47484200438) — successful TypeScript analysis.
- [x] Deterministic PostgreSQL integration test: a RepeatableRead transaction reads a business-service row, waits at a synchronization barrier while a separate client commits an update, then reads again. Both transaction reads must return the original value; a fresh read must return the updated value. The test uses explicit barriers, not timing sleeps.
- [x] CI [run #291](https://github.com/matiur25580/ResilioX/actions/runs/47492039700) — successful on this implementation; API tests, type check, build, benchmark and authenticated browser workflows passed.
- [x] CodeQL [run #202](https://github.com/matiur25580/ResilioX/actions/runs/47492039703) — successful TypeScript analysis.

## Release decision

Release owner: _Name / role_  
Decision date: _YYYY-MM-DD_  
Decision: _Hold / Approve for next release stage_

Open blockers and accepted risks: _List explicitly._

**Release rule:** Keep the pull request in Draft and do not merge until final-head CI and CodeQL pass, required human reviews are recorded, and all blocking findings are resolved or formally accepted by the responsible owner.


### PostgreSQL-backed synthetic graph-loading benchmark

The CI workflow runs `npm run benchmark:scenario:db` against its disposable PostgreSQL 17 service after migrations. The script creates an isolated synthetic tenant with exactly 5,000 graph records across business services, processes, applications, technology assets, suppliers, VERIFIED dependencies and APPROVED continuity plans. It executes root validation and the seven bounded graph reads used by the scenario endpoint inside PostgreSQL `RepeatableRead` transactions, with two warmups and seven measured samples. It records fixture seed time, transaction median/p95, per-query median/p95 and process heap observations, then removes the fixture in a `finally` cleanup block.

This improves on the in-memory-only benchmark by exercising the database-backed query path at the graph-size boundary. It remains synthetic CI evidence: it is not representative customer tenant data, an end-to-end HTTP benchmark, a concurrency-capacity test, a production SLO or a peak-RSS/allocation profile. The customer-data benchmark gate remains open until a representative dataset and workload are available.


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
