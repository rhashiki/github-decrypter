import { tokenizeUndo } from '@github-decrypter/protocol';
export { planUndo, type UndoPlan } from '@github-decrypter/protocol';

// A local bundle is untrusted input. The reference is a label, never authority.
export interface UndoReference { transaction: string; fileRef: string }
export function decodeUndoBundle(raw: string, expected?: UndoReference) {
  if (raw.length > 1_801_000) throw new Error('Oversized undo bundle.');
  const data = JSON.parse(raw);
  if (data?.schema !== 'axis-undo/1' || typeof data.transaction !== 'string' ||
      !/^[0-9a-f]{16}$/.test(data.transaction) || typeof data.fileRef !== 'string' ||
      !/^[0-9a-f]{16}$/.test(data.fileRef) || Object.keys(data).length !== 6) {
    throw new Error('Invalid undo bundle.');
  }
  if (expected && (expected.transaction !== data.transaction || expected.fileRef !== data.fileRef)) {
    throw new Error('The transaction or file reference does not match this history entry.');
  }
  const texts: string[] = [data.before, data.after, data.current];
  for (const value of texts) {
    tokenizeUndo(value);
    if (/[\uD800-\uDFFF]/u.test(value)) throw new Error('Invalid Unicode.');
  }
  return texts.map(text => ({ text, name: 'Imported · ' + data.transaction }));
}
