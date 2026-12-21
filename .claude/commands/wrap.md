---
description: End a SyncHub work session by updating PROGRESS.md and DECISIONS.md and committing
---

Wrap up the current SyncHub work session.

1. Review what changed this session (`git status`, `git diff --stat`, and the conversation).
2. Update `docs/PROGRESS.md`:
   - tick the completed checkboxes,
   - rewrite "Current focus" and "Next step" so the next session can start without any other context,
   - update Open questions and Blockers,
   - add one row to the Session log: date, branch, summary, next.
3. If a decision was made, add an ADR entry to `docs/DECISIONS.md`.
4. Show the user a short summary of the doc changes. Then ask before committing on the current branch with a Conventional Commit message (for example, `docs: update progress after <task>`).
5. Never commit directly to `main`. Ask before pushing.

$ARGUMENTS
