# Progress ledger (SDD / multi-task plans)

Append-only. Survives conversation compaction. Controllers and SessionStart may
read the **tail** of this file.

## Format

```text
- YYYY-MM-DD | Task N complete | plan: docs/plans/<file>.md | commits: <base>..<head> | review: clean
- YYYY-MM-DD | Task N blocked | plan: ... | reason: ...
```

## Rules

1. Mark complete only after task-reviewer **Spec PASS** + **Quality APPROVED** (or human override).
2. After compact/resume: trust this ledger + `git log` over chat memory — do not re-dispatch completed tasks.
3. Keep entries one line each; details live in plan/report files.

## Entries

<!-- append below -->

- 2026-11-17 | Task 1 complete | plan: docs/plans/2026-11-17-devcontainer-skill.md | commits: 5ef39226..a53bb95b | review: clean (minor fixes amended)
- 2026-11-17 | Task 2 complete | plan: docs/plans/2026-11-17-devcontainer-skill.md | commits: a53bb95b..5221d17b | review: changes applied by controller
- 2026-11-17 | Task 3 complete | plan: docs/plans/2026-11-17-devcontainer-skill.md | commits: 5221d17b..a218b8af | review: changes applied (6 items)
