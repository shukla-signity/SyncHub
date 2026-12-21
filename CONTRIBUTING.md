# Contributing to SyncHub

## Branches

| Branch                      | Created from | Merged into                  | Rules                                                                                      |
| --------------------------- | ------------ | ---------------------------- | ------------------------------------------------------------------------------------------ |
| `main`                      | —            | —                            | Production. Protected: no direct pushes, no force pushes. Every release is tagged `vX.Y.Z` |
| `develop`                   | `main`       | `main` (release)             | Integration branch. Protected: changes arrive by PR only                                   |
| `feature/m<N>-<short-desc>` | `develop`    | `develop`                    | One focused change. Example: `feature/m1-tenant-rls`                                       |
| `fix/<short-desc>`          | `develop`    | `develop`                    | A non-urgent bug fix                                                                       |
| `hotfix/<short-desc>`       | `main`       | `main` **and** `develop`     | An urgent production fix                                                                   |
| `release/vX.Y.Z` (optional) | `develop`    | `main` + back into `develop` | Final checks before a release                                                              |

### Daily flow

```bash
git checkout develop && git pull
git checkout -b feature/m0-monorepo-scaffold
# ...work, commit...
git push -u origin feature/m0-monorepo-scaffold
# open a PR into develop
```

### Release flow

1. Open a PR from `develop` into `main` titled `release: vX.Y.Z`.
2. After the merge, tag it: `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`.

### Hotfix flow

1. Branch `hotfix/<desc>` from `main`.
2. Open a PR into `main`, then tag a patch version.
3. Merge `main` back into `develop`, or open a second PR into `develop`.

## Commit messages ([Conventional Commits](https://www.conventionalcommits.org/))

```
<type>(<scope>): <summary>

feat(connectors): add Shopify OAuth flow
fix(ingestion): reject webhooks older than 5 minutes
docs: update progress for M1
chore(infra): add redis exporter to compose
```

Types: `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `perf`, `ci`, `build`.
Scopes (examples): `api`, `web`, `workers`, `ingestion`, `db`, `connectors`, `infra`, `observability`, `auth`.

## Pull requests

- Target `develop`, unless it is a release or hotfix.
- Keep the PR small and focused (one milestone task).
- Fill in the PR template checklist.
- CI must be green: lint, typecheck, tests, security scans.

## Definition of done

- [ ] Tests added: unit tests, plus integration tests for DB or queue logic.
- [ ] Every new tenant table has `tenant_id` + an RLS policy, and the tenant-isolation tests pass.
- [ ] External input is validated with zod.
- [ ] New flows produce structured logs (`tenant_id`, `job_id`, `trace_id`) and metrics where relevant.
- [ ] Failure paths are handled: retry classification, idempotency, DLQ.
- [ ] No secrets committed; new env vars added to `.env.example`.
- [ ] `docs/PROGRESS.md` is updated, and `docs/DECISIONS.md` too if a decision was made.
