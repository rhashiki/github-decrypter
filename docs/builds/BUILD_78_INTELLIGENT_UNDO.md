# Build 78 — Intelligent Undo

## Studio workflow

Open the curved arrow in the Studio activity bar. Supply three versions of a
single file, in order. The first is the baseline before one AI change, the
second is the exact result of that change, and the last is the current text.
Use the example to see a title revert while a later theme edit survives.

Preview the result, review the comparison and download a separate UTF-8 copy
if appropriate. Editing any input invalidates the result. Empty files must be
provided explicitly. File imports preserve line terminators and a UTF-8 BOM.
Pasting or editing in a textarea may normalize line endings.

## Algorithm and boundaries

The post-AI text is the common base for two line-level patches. One reverses
the AI delta. The other describes later edits. Each uses an LCS alignment
with a unique match per rank. Reject competing alignments, distinct overlapping
edits, conflicting insertions at one position and unintended line joins.
Preserve independent edits and coalesce identical patches. No partial output
is offered for conflicts. Identical current and original text needs no undo.

The model accepts 100,000 UTF-16 units and 800 lines per input and result.
The unified preview has the Build 74 display limits and normalizes CRLF.
The download uses the full computed text, independent of preview truncation.

## Opt-in recovery for new local transactions

A trusted runtime caller may capture one existing UTF-8 file per session.
Supply lowercase SHA-256 hashes of the exact input and planned output bytes
from a reviewed edit. The grant needs READ and WRITE on the workspace files
resource. The edit itself remains the caller's responsibility.

```ts
const tracker = daemon.changeTracking;
const session = await tracker.beginAiChange(workspaceId, auth, {
  path: 'src/example.ts', beforeHash, afterHash,
});
// Execute the approved edit here. On failure call cancelAiChange instead.
await tracker.completeAiChange(session.id, auth);
// Later, with an active job and workspace READ permission
const ticket = await daemon.undoHandoff.issue(session.id, readAuth);
// Present ticket.code privately to the local user. Do not log it.
// Optional manual fallback
const json = JSON.stringify(await tracker.recoverUndo(session.id, readAuth));
```

The runtime keeps at most 16 entries in memory for 15 minutes from start.
Cancellation, shutdown, eviction or a result that differs from the expected
output makes recovery unavailable. The file must have a recorded change.
The ledger remains metadata-only. Older
transactions cannot be reconstructed from hashes.

## Local Studio transfer

Use Transaction Ledger → File changes → Review undo. For a completed AI
or mixed change, enter the matching code and choose Load local versions.
A trusted in-process integration issues codes explicitly. The standalone
daemon CLI does not issue or print them. Each code is a bearer secret for
one file and one session. It expires after 60 seconds. A newer code for
that session replaces it. The local service consumes a code before rechecking
the job and READ permission and rereading Current. A mismatch consumes the
code too. No capability token goes to Studio.

Only the dedicated client can request this transfer. It posts to loopback
on port 43110 with the code in the authorization header and both masked
references in separate headers. Use a trusted Studio origin on port 5173 or
4173. Never share the code or put it in URLs. Responses use no-store.
The comparison model itself remains offline. No repository writes or replay.

Manual JSON imports remain available. Protect saved bundles like source
code. Matching references catch selection mistakes within one runtime
instance but cannot authenticate edited JSON. Refresh Current if the
file changes after loading. Redo belongs to Build 79.

## Checks

Run pnpm run validate:build78 for focused validation and pnpm run
validate:server for cumulative regression. Browser checks should cover the
example, manual conflicts, stale results, file selection and downloaded bytes.
