# Audit retention operations

The application database role must not own the `audit_events` table and must not receive the maintenance role. Ordinary application sessions are intentionally blocked from updating or deleting audit events by the `audit_events_append_only` trigger.

## Controlled role provisioning

A database administrator should provision the non-login maintenance role and grant it only to a separately controlled operator login. Replace `<controlled_operator_login>` with an existing, approved database principal; do not put that principal's credentials in application configuration.

```sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'continuitygrid_audit_maintenance') THEN
    CREATE ROLE continuitygrid_audit_maintenance NOLOGIN;
  END IF;
END
$$;

GRANT SELECT, UPDATE, DELETE ON TABLE audit_events TO continuitygrid_audit_maintenance;
GRANT continuitygrid_audit_maintenance TO <controlled_operator_login>;
```

The role is deliberately `NOLOGIN`. The operator must explicitly assume it with `SET ROLE`; the trigger checks PostgreSQL's effective `current_user`, not an application-controlled session variable.

## Retention rehearsal

Do not delete records until the organization has approved a documented retention schedule, legal-hold process and cutoff. For a controlled rehearsal, use a reviewed cutoff timestamp and inspect the affected count before deletion:

```sql
BEGIN;
SET LOCAL ROLE continuitygrid_audit_maintenance;

SELECT count(*) AS candidate_events
FROM audit_events
WHERE created_at < TIMESTAMPTZ '2020-01-01 00:00:00+00';

-- Execute only after the candidate count and approved cutoff are reviewed.
-- DELETE FROM audit_events
-- WHERE created_at < TIMESTAMPTZ '2020-01-01 00:00:00+00';

ROLLBACK;
```

The example intentionally rolls back and does not establish a retention period. Production retention requires a separate approval, evidence of legal-hold exclusions, a tested backup/restore path and an auditable operator record. Do not run the example cutoff as a production policy.

## Verification

- From the normal application role, `UPDATE` and `DELETE` against `audit_events` must fail with `audit_events is append-only`.
- In a controlled maintenance session after `SET ROLE continuitygrid_audit_maintenance`, the trigger permits approved maintenance changes.
- Foreign-key-driven anonymization of organization/user references remains allowed without granting the application role general mutation access.
- Record the operator, approved ticket, cutoff, candidate count, execution result and rollback/backup evidence outside the application audit table being maintained.
