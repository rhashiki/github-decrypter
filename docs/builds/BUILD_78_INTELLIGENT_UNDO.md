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
const json = JSON.stringify(await tracker.recoverUndo(session.id, readAuth));
```

The runtime keeps at most 16 entries in memory for 15 minutes from start.
Cancellation, shutdown, eviction or a result that differs from the expected
output makes recovery unavailable. The file must have a recorded change.
The ledger and HTTP endpoint retain their metadata-only contract. Older
transactions cannot be reconstructed from hashes.

If a trusted caller saves the JSON locally, treat it as source code. Studio
does not request it over HTTP. Choose Transaction Ledger → File changes →
Review undo on a completed AI or mixed change and import the matching JSON.
The two references catch selection mistakes within this runtime instance.
They cannot authenticate edited JSON. Check the texts and refresh Current
after subsequent edits. The main Undo screen also accepts standalone bundles
or manual inputs. No automatic bundle export, repository writes or replay.
Redo belongs to Build 79.

## Checks

Run pnpm run validate:build78 for focused validation and pnpm run
validate:server for cumulative regression. Browser checks should cover the
example, manual conflicts, stale results, file selection and downloaded bytes.
