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
- [ ] Review graph input bounds, traversal ceiling, high-fan-out behavior and memory/CPU exposure.
- [ ] Review input validation, error handling, logging and sensitive-data exposure.
- [ ] Review benchmark assumptions and ensure synthetic measurements are not represented as production SLO evidence.
- [ ] Record findings with severity, reproduction steps and remediation status.

Findings: _Add observations and issue links._

Outcome: _Not reviewed / Approved / Changes required_  
Reviewer sign-off: _Name and date_

## 4. Automated evidence to attach

- [ ] Final-head CI run URL and complete successful job summary.
- [ ] Final-head CodeQL run URL and conclusion.
- [ ] Scenario benchmark stdout including Node version, platform, architecture, edge counts, median/p95 and heap delta.
- [ ] Representative tenant-data benchmark plan/results, if available; keep separate from synthetic CI measurements.
- [ ] Relevant API, authorization, tenant-isolation and authenticated browser test results.

## Release decision

Release owner: _Name / role_  
Decision date: _YYYY-MM-DD_  
Decision: _Hold / Approve for next release stage_

Open blockers and accepted risks: _List explicitly._

**Release rule:** Keep the pull request in Draft and do not merge until final-head CI and CodeQL pass, required human reviews are recorded, and all blocking findings are resolved or formally accepted by the responsible owner.
