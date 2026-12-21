## What & why

<!-- What does this PR change, and why? Link the milestone task, e.g. M1 – RLS policies -->

## How to test

<!-- Steps or commands to verify -->

## Checklist

- [ ] Targets `develop` (or `main` only for a release or hotfix)
- [ ] Tests added or updated (unit; integration for DB/queue logic)
- [ ] Tenant isolation: new tenant tables have `tenant_id` + RLS; isolation tests pass
- [ ] External input validated (zod)
- [ ] Idempotency and failure handling considered (retry classification, DLQ)
- [ ] Structured logs and metrics added for new flows (no PII or tokens in logs)
- [ ] No secrets committed; `.env.example` updated if needed
- [ ] `docs/PROGRESS.md` updated (and `docs/DECISIONS.md` if a decision was made)
