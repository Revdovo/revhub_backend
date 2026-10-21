# Rollback runbook

1. Record the affected immutable API image tag and the last known healthy image.
2. Roll back the API image in the selected host's release mechanism and confirm `/health/live` and `/health/ready`.
3. Re-run staging auth, catalog, hold, checkout idempotency, order transition and staff authorization smoke tests before reopening traffic.
4. Database migrations are forward-only unless a migration explicitly documents a safe reverse path. Before production data changes, rehearse backup and restore and review old/new API compatibility.
5. If a migration has already run, do not roll back by deleting or editing production data. Prefer a compatible forward repair after incident-owner review; restore only under the approved recovery procedure.
6. Preserve request IDs, image digest, migration version and sanitized logs for the incident record.

No rollback or hosted action was performed by this implementation.
