# Build 77 — Transaction Ledger

The first increment exposes local approval history through
`daemon.transactionLedger.readPage(limit, before, transactionId)`.
The default page size is 25 and the maximum is 100. Pass the returned
`nextBefore` as the exclusive cursor until it is null. A page may be empty
after scanning 256 unrelated events. New entries appear on refresh.

The projection reads the existing Audit Ledger after initialization. It
shows recorded requests, decisions, consumption and cancellations in reverse
sequence order. It cannot establish current authorization or infer expiry.
Queries run inside the trusted local process and have no HTTP transport.
No second database, credentials, actor names, free-form metadata or receipts
are included in the result.

Validate with `pnpm run validate:build77`. Run `pnpm run validate:server` for
the full cumulative regression before acceptance. Studio presentation and
change tracking integration remain open. Undo and redo belong to Builds 78 and 79.
