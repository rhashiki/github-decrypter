# Build 77 — Transaction Ledger

Open the clock in the Studio activity bar after onboarding. The local daemon
serves read-only history across registered workspaces on this device. The two
feeds have independent sequence numbers. They do not imply a causal link.

- Approvals include recorded requests, decisions, consumption and cancellation.
  A past approval is not proof of current authorization. Expiry is not inferred.
  The existing audit store remains the source of truth. The local API
  `daemon.transactionLedger.readPage(limit, before, transactionId)` scans up to
  256 records per page and accepts 1–100 results (default 25).
- File changes show observations made by ChangeTracker, with human, AI,
  mixed or unknown attribution. Clean and changed describe the recorded state.
  TX references link events in the same stored AI session across restarts.
  Cancelled sessions retain unknown attribution. No link is inferred from timestamps.
  File references are scoped to a workspace and reset on runtime restart.
  The view never scans the filesystem, captures edits or returns paths,
  workspace IDs, digests or file contents.

## Transport

The dedicated GET route at `http://127.0.0.1:43110/v1/transaction-ledger`
accepts a required feed (approvals or changes) and optional exclusive before
cursor. The Studio client uses the gd-studio-ledger/1 header and local HTTP
origins on ports 5173 and 4173. This local browser boundary is not user
authentication. No raw ledger, write operation or generic RPC is exposed.
The view is loaded on navigation and on explicit refresh, without polling.
Pages have at most 25 events. Follow nextBefore until null even on an empty
approval page. No additional database, credentials or receipts are required.

## Verification

Run pnpm run validate:build77 for focused tests and pnpm run validate:server
for cumulative regression. Tests cover restart, local origin and method checks,
pagination, redaction, attribution and malformed responses. Undo and redo
remain assigned to Builds 78 and 79.
