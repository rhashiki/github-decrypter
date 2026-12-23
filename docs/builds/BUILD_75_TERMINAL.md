# Build 75 — Terminal

Status: **IN PROGRESS — bounded Local Runtime executor staged on branch; no merge or completion claim until commit-bound repository validation passes**.

## Objective

Add the first Terminal execution surface without creating a second execution authority. Build 75 reuses Build 53 Tool Runtime, Build 55 Scope Lock and Build 19 registered workspace identity.

## Implemented slice

- Canonical tool id: `tool:terminal.execute`.
- Direct process launch only with `shell:false`; shell and script-wrapper executables are rejected.
- Working directory is the canonical registered workspace root.
- Arguments, timeout, stdout and stderr are bounded.
- stdin is disabled.
- The child receives an allowlisted environment instead of inheriting `process.env`; Vortex/API credentials are not forwarded by default.
- Generic process execution is treated honestly as high authority. Invocation requires every existing process-relevant Tool Runtime capability: `READ`, `WRITE`, `EXECUTE`, `NETWORK`, `DATABASE_WRITE`, `GIT_WRITE`, `DESTRUCTIVE` and `SECRETS`.
- Mutation must be authorized by an exact Scope Lock execute candidate and match workspace, orchestration, lock id and digests.
- Runtime output explicitly reports that filesystem, network and descendant-process confinement are **not** OS sandboxes.
- The Local Runtime daemon registers Terminal through its central Tool Runtime registration set.

## Explicit non-authority

Build 75 does not add a direct `/v1/terminal` HTTP execution endpoint, browser-side process execution, capability minting, approval authority, validation authority or release authority. The Studio does not receive a fake Execute button while no Tool-Runtime-authorized transport exists.

This slice is a bounded direct-process executor, not an interactive PTY and not an operating-system sandbox. A future transport may expose it only by preserving Tool Runtime and Scope Lock authority.

## Validation

Focused runtime evidence must cover direct execution, workspace cwd, secret-environment non-inheritance, shell denial, timeout, output truncation and fail-closed capability/Scope Lock mismatches.

The canonical acceptance command remains:

`pnpm install --no-frozen-lockfile && pnpm run validate:build75`

The validator records the exact Git commit and rejects dirty or drifting source trees. GitHub Actions remain prohibited.
