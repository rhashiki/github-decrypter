import { decodeUndoBundle, type UndoReference } from './intelligent-undo.js';

export async function loadUndo(code: string, expected: UndoReference, signal: AbortSignal) {
  if (!/^[a-zA-Z0-9_-]{32}$/.test(code)) throw new Error('Invalid code.');
  const response = await fetch('http://127.0.0.1:43110/v1/undo-handoff', {
    method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
    referrerPolicy: 'no-referrer', signal,
    headers: { authorization: 'Bearer ' + code, 'x-axis-transaction': expected.transaction,
      'x-axis-file': expected.fileRef },
  });
  if (!response.ok) throw new Error('Undo unavailable.');
  return decodeUndoBundle(await response.text(), expected).map(input => ({
    ...input, name: 'Local runtime · ' + expected.transaction,
  }));
}
