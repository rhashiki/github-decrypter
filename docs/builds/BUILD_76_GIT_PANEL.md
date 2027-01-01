# Build 76 — Git Panel

Status: **IN PROGRESS — read-only Git Panel adapter staged on a dependent draft branch; no completion or merge claim until commit-bound validation passes**.

## Objective

Expose bounded Git facts to the Tool Runtime without creating a second Git implementation. Build 76 reuses the canonical Build 21 Local Runtime `GitRuntime`.

## Implemented slice

- Canonical tool id: `tool:git-panel.query`.
- Read-only operations: `status`, `diff`, `log`, `branches`.
- Uses the existing `GitRuntime.statusSnapshot`, `diff`, `log` and `branches` methods.
- No `child_process`, `spawn`, shell, Git CLI wrapper or duplicate repository parser is introduced by the panel adapter.
- Tool Runtime `READ` capability is required and mutation authority remains false.
- Invocation must match the active workspace, orchestration and Scope Lock provenance.
- Diff requests are limited to 32 paths; path text is bounded; log requests are limited to 100 entries.
- The underlying canonical Git Runtime retains its own timeout/output bounds and registered-workspace containment.

## Explicit non-authority

Build 76 does not expose clone, fetch, pull, checkout, branch creation, commit or push through the Git Panel adapter. It has no network, Git-write, validation, release or capability-grant authority.

No direct `/v1/git-panel` Studio transport is added in this slice. A future user-facing panel transport must preserve the read-capability boundary rather than bypassing Tool Runtime.

## Validation

Focused tests use a deterministic fake Git Runtime to prove routing, bounds and fail-closed capability/Scope Lock behavior while separately guarding that no second process executor exists.

Canonical acceptance remains:

`pnpm install --no-frozen-lockfile && pnpm run validate:build76`

GitHub Actions remain prohibited.
