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

The ledger stores references rather than file contents. This increment does
not authenticate the supplied snapshots, infer authorship, mutate repositories,
persist snapshots or replay transactions. Supplying an unrelated pair can
reverse unrelated changes. Automatic transaction selection and authorized
workspace writes require further integration. Redo belongs to Build 79.

## Checks

Run pnpm run validate:build78 for focused validation and pnpm run
validate:server for cumulative regression. Browser checks should cover the
example, manual conflicts, stale results, file selection and downloaded bytes.
