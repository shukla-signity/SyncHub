---
description: Start a SyncHub work session by loading progress, checking git state and proposing the next task
---

Start a SyncHub work session.

1. Read `docs/PROGRESS.md` (Current focus, Next step, Open questions, Blockers, last 3 session-log rows).
2. Run `git status`, `git branch --show-current` and `git log --oneline -5`, and run `git fetch` to see whether `develop` has moved.
3. Give a short summary (no more than 8 lines):
   - where we are (milestone and last session),
   - uncommitted work, if any,
   - the proposed next task from "Next step",
   - open questions that block this task.
4. If we are on `main` or `develop` and the next task is code work, propose a branch name `feature/m<N>-<short-desc>` and ask before creating it from an up-to-date `develop`.
5. Read only the section of `docs/PLAN.md` that the task needs. Do not read the whole file.

$ARGUMENTS
