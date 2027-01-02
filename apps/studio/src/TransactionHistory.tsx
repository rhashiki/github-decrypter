import { useEffect, useState } from 'react';
import { loadHistory, type Feed, type HistoryPage } from './ledger-client.js';
import './transaction-history.css';
import { IntelligentUndo } from './IntelligentUndo.js';
import type { UndoReference } from './intelligent-undo.js';

export function TransactionHistory() {
  const [feed, setFeed] = useState<Feed>('approvals');
  return <section className="tx-history" aria-labelledby="tx-title">
    <header><h1 id="tx-title">Transaction Ledger</h1><small>Local · Read only</small></header>
    <p>Recorded activity across all workspaces on this device.</p>
    <div role="group" aria-label="History type">
      {(['approvals','changes'] as const).map(name =>
        <button key={name} type="button" aria-pressed={feed === name} onClick={() => setFeed(name)}>
          {name === 'approvals' ? 'Approvals' : 'File changes'}
        </button>)}
    </div>
    <HistoryList key={feed} feed={feed} />
  </section>;
}

function HistoryList({feed}: {feed: Feed}) {
  const [selected, select] = useState<UndoReference>();
  const [cursors, setCursors] = useState<number[]>([]);
  const [page, setPage] = useState<HistoryPage>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(() => controller.abort(), 5000);
    setPage(undefined);
    setFailed(false);
    loadHistory(feed, cursors.at(-1), controller.signal)
      .then(data => { if (active) setPage(data); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [feed, cursors]);
  if (selected) return <>
    <button type="button" onClick={() => select(undefined)}>Back to changes</button>
    <p>TX {selected.transaction} · File {selected.fileRef}. Use a 60-second code from the local runtime or import a matching bundle. Older entries may have no snapshots.</p>
    <IntelligentUndo expected={selected} />
  </>;
  return <>
    <p>{feed === 'approvals' ? 'Past decisions do not grant access.' :
      'Matching TX references identify the same AI session. File references reset on restart.'}</p>
    <div aria-live="polite">
      {failed ? <p role="alert">History unavailable. Check the local runtime and open Studio on port 5173 or 4173.</p>
        : !page ? <p>Loading history…</p> : !page.entries.length ?
          <p>{page.nextBefore ? 'No matching events on this page. Check older records.' : 'No events to show.'}</p>
        : <ol>{page.entries.map(item => <li key={item.sequence}>
            <strong>{item.label === 'ai' ? 'AI' : item.label}</strong>
            <span>{item.detail}<code>{item.reference}</code>
              {item.transaction && <code>{item.transaction}</code>}</span>
            <time dateTime={item.occurredAt}>{new Date(item.occurredAt).toLocaleString()}</time>
            {item.undoRef && <button type="button" onClick={() => select(item.undoRef)}>Review undo</button>}
          </li>)}</ol>}
    </div>
    <footer>
      <button type="button" onClick={() => setCursors([])}>{failed ? 'Retry' : 'Refresh latest'}</button>
      <button type="button" disabled={!cursors.length} onClick={() => setCursors(cursors.slice(0,-1))}>Newer</button>
      <button type="button" disabled={!page?.nextBefore} onClick={() => {
        if (page?.nextBefore) setCursors([...cursors, page.nextBefore]);
      }}>Older</button>
    </footer>
  </>;
}
