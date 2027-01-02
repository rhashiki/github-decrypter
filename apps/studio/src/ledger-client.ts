export type Feed = 'approvals' | 'changes';
export interface HistoryItem {
  sequence: number;
  occurredAt: string;
  label: string;
  reference: string;
  detail: string;
  transaction?: string;
  undoRef?: {transaction: string; fileRef: string};
}
export interface HistoryPage { entries: HistoryItem[]; nextBefore: number | null }

const decisions = new Map([
  ['requested', 'approval.requested'], ['approved', 'approval.decided'],
  ['denied', 'approval.decided'], ['cancelled', 'approval.cancelled'], ['consumed', 'approval.consumed'],
]);

function invalid(): never { throw new Error('Invalid local history response.'); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}

export function decodePage(input: unknown, feed: Feed, before = Number.MAX_SAFE_INTEGER): HistoryPage {
  const { schema, feed: returned, entries, nextBefore } = object(input);
  if (schema !== 'gd-studio-ledger/1' || returned !== feed || !Array.isArray(entries)
    || entries.length > 25) invalid();
  let previous = before;
  const items = entries.map(raw => {
    const { sequence, occurredAt, transactionId, action, outcome, fileRef, origin, dirty, transaction } = object(raw);
    if (!positive(sequence) || sequence >= previous || typeof occurredAt !== 'string'
      || occurredAt.length > 32 || !Number.isFinite(Date.parse(occurredAt))) invalid();
    previous = sequence;
    if (feed === 'changes') {
      if (typeof fileRef !== 'string' || !/^[a-f0-9]{16}$/.test(fileRef) || typeof dirty !== 'boolean'
        || typeof origin !== 'string' || !['human','ai','mixed','unknown'].includes(origin)) invalid();
      let undoRef: HistoryItem['undoRef'];
      let session: string | undefined;
      if (transaction !== null) {
        const { ref, state } = object(transaction);
        if (typeof ref !== 'string' || !/^[a-f0-9]{16}$/.test(ref) || typeof state !== 'string'
          || !['active','completed','cancelled','invalidated'].includes(state)) invalid();
        if (state === 'completed' && (origin === 'ai' || origin === 'mixed')) undoRef = {transaction: ref, fileRef};
        session = 'TX ' + ref + ' · ' + state;
      }
      return { sequence, occurredAt, label: origin, reference: 'File ' + fileRef, transaction: session, ...(undoRef && {undoRef}),
        detail: dirty ? 'Changed' : 'Clean' };
    }
    if (typeof transactionId !== 'string' || !/^gd_approval_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(transactionId)
      || typeof outcome !== 'string' || !decisions.has(outcome) || decisions.get(outcome) !== action) invalid();
    return { sequence, occurredAt, label: outcome, reference: 'Request ' + transactionId.slice(-10), detail: 'Approval' };
  });
  if (nextBefore !== null && (!positive(nextBefore) || nextBefore >= before || nextBefore > previous)) invalid();
  return { entries: items, nextBefore };
}

export async function loadHistory(feed: Feed, before: number | undefined, signal: AbortSignal) {
  const endpoint = new URL('http://127.0.0.1:43110/v1/transaction-ledger');
  endpoint.searchParams.set('feed', feed);
  if (before !== undefined) endpoint.searchParams.set('before', String(before));
  const response = await fetch(endpoint, {
    method: 'GET', signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', headers: { 'x-github-decrypter-client': 'gd-studio-ledger/1' },
  });
  if (!response.ok) throw new Error('Local history unavailable.');
  return decodePage(await response.json(), feed, before);
}
