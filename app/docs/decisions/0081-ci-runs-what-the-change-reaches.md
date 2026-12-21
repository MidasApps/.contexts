# 0081. CI runs what the change reaches

- **Status:** proposed
- **Date:** 2026-12-20
- **Scope:** `.github/workflows/app-ci.yml`, `app/turbo.json`, `app/apps/web/playwright.config.ts`,
  `app/apps/desktop/playwright.config.ts`, the `@smoke` tags in the e2e journeys (local decision;
  the framework is unchanged)

## Context

Every pull request ran the whole pipeline: ten jobs, with e2e as the slowest (about 500 web
journeys on four browsers plus desktop-web, 15 to 23 minutes). A pull request that changed only
`.contexts/` waited 23 minutes for jobs its change could not affect. On `main`, every push shared one
concurrency group, so the next merge replaced the queued run of the previous one, and some merged
commits never got a result.

The framework already asks for less on a pull request:

- `rules/testing.md` §17: keep E2E in a separate pipeline, or a critical subset on the PR.
- `rules/testing.md` §18: unit and integration under two minutes, `--bail` on the PR.
- `processes/git.md` §20: Turborepo for selective CI, based on what the change affects.
- `stacks/testing/playwright.md`: critical journeys carry the `@smoke` tag.

## Decision

1. **A `changes` job classifies each pull request.** When nothing under `app/` or
   `.github/workflows/` changed, the app jobs are skipped. The push to `main` and manual runs run
   everything.
2. **Lint, typecheck and unit tests check what the change reaches.** On a pull request they run
   with `turbo run --affected` against the pull request base. Unit tests stop at the first
   failure (`--bail=1`). `turbo.json` lists the root files that change every package
   (`globalDependencies`).
3. **E2E on a pull request runs the critical journeys on Desktop Chrome.** `E2E_SCOPE=smoke`
   keeps the `smoke` project (web) and the `@smoke` journeys (desktop). The push to `main` runs
   every journey on every browser.
4. **Every push to `main` keeps its own run.** The concurrency group is the commit on a push.
5. **`ci-ok` is the single required check.** It fails when any job failed or was cancelled, and
   passes when each job passed or was skipped because the change does not reach it.
6. **The framework's hook tests run on every change** (`node --test .claude/hooks/`).

## Consequences

- A docs-only or framework-only pull request runs the guard, the secret scan and the hook tests.
- A journey that is not `@smoke` can break on a pull request and show up only on `main`. The run
  on `main` is the full suite, and `main` stays the place where that is caught and fixed first.
- The `@smoke` list is short on purpose: sign in, sign out, switching organization and project,
  one streamed chat answer, the admin API refusing a non-staff owner, and sign in on desktop.
  Adding a journey is adding the tag.
- Branch protection or a ruleset should require `ci-ok` only. On GitHub Free with a private
  repository there is no required check, so the merge itself has to wait for it.

## Alternatives rejected

- **Path filters per job.** Most packages depend on `modules/*` and `packages/*`, so the paths
  of one job would be the whole tree; `--affected` reads the real dependency graph.
- **Nightly full runs instead of the run on `main`.** A broken `main` would be found hours later.
- **Chromium only on every run.** The other browsers would never run.
- **Let the dependency audit only warn on pull requests that change no dependency.**
  `rules/security.md` blocks merge on high and critical advisories without a registered
  mitigation, on every change. An advisory that lands upstream is handled by a pin or a recorded
  exception, not by skipping the audit.
