import { DIFF_VIEWER_MAX_CHARACTERS, DIFF_VIEWER_MAX_LINES } from './diff-viewer-model.js';

type Edit = { start: number; end: number; lines: number[] };
export type UndoPlan =
  | { status: 'conflict'; reason: 'ambiguous' | 'overlap' | 'line-ending'; line: number }
  | { status: 'ready' | 'unchanged'; text: string; reversed: number; preserved: number };

function tokenize(text: string) {
  if (typeof text !== 'string' || text.length > DIFF_VIEWER_MAX_CHARACTERS || text.includes('\0')) {
    throw new RangeError('Use plain text up to 100,000 characters per version.');
  }
  const lines: string[] = text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
  if (lines.length > DIFF_VIEWER_MAX_LINES) throw new RangeError('Use up to 800 lines per version.');
  return lines;
}

// An anchor can occur at rank k in an optimal alignment iff its best prefix
// and suffix plus that anchor reach the optimum. Reject competing anchors.
function edits(base: number[], target: number[]): Edit[] | number {
  const n = base.length, m = target.length, stride = m + 1;
  const prefix = new Uint16Array((n + 1) * stride);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const p = i * stride + j;
    prefix[p + stride + 1] = base[i] === target[j] ? prefix[p] + 1
      : Math.max(prefix[p + 1], prefix[p + stride]);
  }
  const length = prefix[n * stride + m];
  const anchors: [number, number][] = [];
  let suffix = new Uint16Array(stride);
  for (let i = n - 1; i >= 0; i--) {
    const row = new Uint16Array(stride);
    for (let j = m - 1; j >= 0; j--) {
      if (base[i] === target[j]) {
        row[j] = suffix[j + 1] + 1;
        const rank = prefix[i * stride + j];
        if (rank + row[j] === length) {
          if (anchors[rank]) return i + 1;
          anchors[rank] = [i, j];
        }
      } else row[j] = Math.max(row[j + 1], suffix[j]);
    }
    suffix = row;
  }
  anchors.push([n, m]);
  const changes: Edit[] = [];
  let start = 0, from = 0;
  for (const [end, to] of anchors) {
    if (start !== end || from !== to) changes.push({ start, end, lines: target.slice(from, to) });
    start = end + 1;
    from = to + 1;
  }
  return changes;
}

function intersects(a: Edit, b: Edit) {
  if (a.start === a.end && b.start === b.end) return a.start === b.start;
  if (a.start === a.end) return b.start < a.start && a.start < b.end;
  if (b.start === b.end) return a.start < b.start && b.start < a.end;
  return a.start < b.end && b.start < a.end;
}

/** Build an inverse text patch and merge later edits in post-AI coordinates. */
export function planUndo(original: string, afterAI: string, current: string): UndoPlan {
  const before = tokenize(original), base = tokenize(afterAI), now = tokenize(current);
  if (original === afterAI || original === current) {
    return { status: 'unchanged', text: current, reversed: 0, preserved: 0 };
  }
  if (afterAI === current) return { status: 'ready', text: original, reversed: 1, preserved: 0 };

  // Intern once to bound comparison cost for large, repetitive input.
  const ids = new Map<string, number>();
  const encode = (line: string) => {
    if (!ids.has(line)) ids.set(line, ids.size);
    return ids.get(line)!;
  };
  const tokens = base.map(encode);
  const inverse = edits(tokens, before.map(encode));
  const later = edits(tokens, now.map(encode));
  if (typeof inverse === 'number') return { status: 'conflict', reason: 'ambiguous', line: inverse };
  if (typeof later === 'number') return { status: 'conflict', reason: 'ambiguous', line: later };
  const merged = later.slice();
  for (const patch of inverse) {
    const overlap = later.filter(change => intersects(patch, change));
    if (overlap.length === 0) merged.push(patch);
    else {
      const first = overlap[0];
      if (overlap.length === 1 && first.start === patch.start && first.end === patch.end
        && first.lines.join(',') === patch.lines.join(',')) continue;
      return { status: 'conflict', reason: 'overlap', line: patch.start + 1 };
    }
  }
  const dictionary = Array.from(ids.keys());
  const output: string[] = [];
  let position = 0;
  for (const edit of merged.sort((a, b) => a.start - b.start || a.end - b.end)) {
    output.push(...base.slice(position, edit.start), ...edit.lines.map(id => dictionary[id]));
    position = edit.end;
  }
  output.push(...base.slice(position));
  const text = output.join('');
  if (tokenize(text).length !== output.length) {
    return { status: 'conflict', reason: 'line-ending', line: base.length };
  }
  return { status: text === current ? 'unchanged' : 'ready', text,
    reversed: merged.length - later.length, preserved: later.length };
}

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
    tokenize(value);
    if (/[\uD800-\uDFFF]/u.test(value)) throw new Error('Invalid Unicode.');
  }
  return texts.map(text => ({ text, name: 'Imported · ' + data.transaction }));
}
