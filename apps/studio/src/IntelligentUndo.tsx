import { loadUndo } from './undo-handoff.js';
import { useState, useRef, useEffect } from 'react';
import { decodeUndoBundle, type UndoReference, planUndo, type UndoPlan } from './intelligent-undo.js';
import { compareExplicitTexts, unifiedDiffPreview, DIFF_VIEWER_MAX_CHARACTERS } from './diff-viewer-model.js';
import './intelligent-undo.css';

const fields = ['Before AI', 'After AI', 'Current'] as const;
const sample = [
  'const title = "Welcome";\nconst theme = "dark";\n',
  'const title = "Hello";\nconst theme = "dark";\n',
  'const title = "Hello";\nconst theme = "light";\n',
];
const reasons = {
  ambiguous: 'Repeated lines have more than one possible match.',
  overlap: 'A later edit touches the same lines as the proposed reversal.',
  'line-ending': 'Reversing this edit could join separate lines.',
};
type Input = { text: string; name: string };

export function IntelligentUndo({expected}: {expected?: UndoReference}) {
  const [inputs, setInputs] = useState<(Input | undefined)[]>([]);
  const [plan, setPlan] = useState<UndoPlan>();
  const [fingerprint, setFingerprint] = useState('');
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (expected && live && plan?.status === 'ready' && globalThis.crypto?.subtle) {
      const bytes = new TextEncoder().encode(JSON.stringify([expected.transaction, expected.fileRef, inputs[2]!.text, plan.text]));
      void crypto.subtle.digest('SHA-256', bytes).then(hash => {
        if (active) setFingerprint(Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join(''));
      }).catch(() => { if (active) setFingerprint(''); });
    }
    return () => { active = false; };
  }, [plan, inputs, expected, live]);
  const transfer = useRef<AbortController | null>(null);
  useEffect(() => () => transfer.current?.abort(), []);
  async function receive(input: HTMLInputElement) {
    if (!expected || busy) return;
    const code = input.value.trim();
    input.value = '';
    const controller = new AbortController();
    transfer.current = controller;
    const timer = setTimeout(() => controller.abort(), 10000);
    setBusy(true);
    setError('');
    try {
      reset(await loadUndo(code, expected, controller.signal));
      setLive(true);
    } catch {
      setError('Versions unavailable. Check the selected file and get a fresh code from the local runtime.');
    } finally {
      clearTimeout(timer);
      transfer.current = null;
      setBusy(false);
    }
  }
  const ready = fields.every((_, i) => inputs[i] !== undefined);
  function reset(next: (Input | undefined)[]) {
    setFingerprint(''); setLive(false); setInputs(next); setPlan(undefined); setError('');
  }
  function update(i: number, text: string, name = 'Pasted text') {
    const next = inputs.slice();
    next[i] = { text, name };
    reset(next);
  }
  async function read(i: number, file: File) {
    setBusy(true); setPlan(undefined); setError('');
    try {
      if (file.size > 400000) throw new Error();
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      if (text.includes('\0') || text.length > DIFF_VIEWER_MAX_CHARACTERS) throw new Error();
      update(i, text, file.name);
    } catch {
      const next = inputs.slice();
      next[i] = undefined;
      reset(next);
      setError('Choose a UTF-8 text file up to 100,000 characters.');
    } finally { setBusy(false); }
  }
  async function importBundle(file: File) {
    setBusy(true);
    setError('');
    setPlan(undefined);
    try {
      if (file.size > 1_801_000) throw new Error();
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      reset(decodeUndoBundle(raw, expected));
    } catch {
      setError(expected ? 'Choose an Axis bundle matching this transaction and file.' : 'Choose a valid Axis undo JSON bundle with three UTF-8 text versions.');
    } finally { setBusy(false); }
  }
  function preview() {
    if (!ready) return;
    try {
      setError('');
      setPlan(planUndo(inputs[0]!.text, inputs[1]!.text, inputs[2]!.text));
    } catch (cause) {
      setPlan(undefined);
      setError(cause instanceof Error ? cause.message : 'Cannot compare these versions.');
    }
  }
  function save(text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'undo-result.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  const diff = plan?.status === 'ready' ? compareExplicitTexts(inputs[2]!.text, plan.text) : null;
  return <section className="diffv undo78" aria-labelledby="undo78-title">
    <header className="diffv-heading">
      <div><small>Build 78 · Local recovery</small>
        <h1 id="undo78-title">Intelligent Undo</h1>
        <p>Use three versions of the same file. Only include the AI edit you want to reverse between the first two. Previewing leaves the project untouched.</p>
      </div>
    </header>
    {expected && !inputs.some(Boolean) &&
      <form className="diffv-toolbar" autoComplete="off" onSubmit={event => {
        event.preventDefault();
        void receive(event.currentTarget.querySelector('input')!);
      }}>
        <p>In the local runtime terminal, run <code>undo {expected.transaction} {expected.fileRef}</code> for an interactive session.</p>
        <label>One-time code <input type="password" autoComplete="one-time-code"
          required minLength={32} maxLength={32} disabled={busy} /></label>
        <button className="diffv-primary" disabled={busy} type="submit">Load local versions</button>
      </form>}
    <div className="diffv-toolbar">
      <label className="diffv-file">Import transaction
        <input type="file" accept=".json" disabled={busy || inputs.some(Boolean)}
          aria-label="Import transaction" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importBundle(file);
          }}/>
      </label>
      {!expected && <button type="button" disabled={busy || inputs.some(Boolean)}
        onClick={() => reset(sample.map(text => ({text, name: 'Example'})))}>Try example</button>}
      <button type="button" disabled={busy} onClick={() => reset([])}>Clear all</button>
    </div>
    {inputs.some(input => input?.name.startsWith('Imported · ')) &&
      <p>Imported copies are unverified. Check the versions and refresh Current if the file changed.</p>}
    {fields.map((field,i) => <div key={field} className="diffv-side">
      <div className="diffv-side-heading">
        <label htmlFor={'undo78-' + i}>{i+1} · {field}</label>
        <label className="diffv-file">Choose file
          <input type="file" disabled={busy || (!!expected && (i !== 2 || !inputs[0]))} aria-label={'Choose ' + field + ' file'} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void read(i, file);
          }}/>
        </label>
      </div>
      <textarea id={'undo78-' + i} rows={3} value={inputs[i]?.text ?? ''} spellCheck={false}
        placeholder={expected ? "Import the transaction first" : "Paste text or choose a local file"} disabled={busy || (!!expected && (i !== 2 || !inputs[0]))}
        maxLength={DIFF_VIEWER_MAX_CHARACTERS + 1} onChange={event => update(i,event.target.value)}/>
      <div className="diffv-name">{inputs[i] ? inputs[i]!.name + ' · ' + inputs[i]!.text.length + ' characters' :
        <button type="button" disabled={busy || (!!expected && (i !== 2 || !inputs[0]))} onClick={() => update(i, '', 'Empty file')}>Use empty file</button>}</div>
    </div>)}
    <div className="diffv-toolbar">
      <button type="button" className="diffv-primary" disabled={!ready || busy} onClick={preview}>Preview undo</button>
      <span>800 lines per version</span>
    </div>
    {error && <div className="diffv-error" role="alert">{error}</div>}
    {plan?.status === 'conflict' && <div className="diffv-error" role="alert">
      Conflict near line {plan.line} of After AI. {reasons[plan.reason]} Review manually. No result generated.
    </div>}
    {plan?.status === 'unchanged' && <p role="status">Nothing to undo. The current version is unchanged.</p>}
    {plan?.status === 'ready' && diff && <div className="diffv-results" aria-live="polite">
      <strong>Proposed result</strong>
      <p>{plan.preserved} later edit {plan.preserved === 1 ? 'group' : 'groups'} retained. Review the full text before using it.</p>
      {diff.unchanged ? <p>Only line endings differ.</p> : <details className="diffv-export">
        <summary>Compare with current{diff.truncated ? ' (partial preview)' : ''}</summary>
        <textarea readOnly aria-label="Proposed diff" rows={7} value={unifiedDiffPreview(diff,'current','result')}/>
      </details>}
      <div className="diffv-side">
        <textarea readOnly rows={6} aria-label="Undo result" value={plan.text}/>
        <span>{plan.text.length} characters</span>
      </div>
      {expected && live && fingerprint && <p>To replace the project file, review the result and run <code>apply {expected.transaction} {expected.fileRef} {fingerprint}</code> in the same terminal within two minutes. Check the path before confirming.</p>}
      <button className="diffv-primary" type="button" onClick={() => save(plan.text)}>Download a copy</button>
    </div>}
  </section>;
}
