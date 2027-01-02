import { planUndo } from '@github-decrypter/protocol';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, fchmodSync, fsyncSync, lstatSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { LocalRuntimeDaemon } from './daemon.js';
import { changeTrackingWorkspaceResource, type ChangeTracker } from './change-tracker.js';
import { readUndoText } from './undo-snapshots.js';

type Selection = ReturnType<ChangeTracker['interactiveUndo']>;
type Versions = Awaited<ReturnType<ChangeTracker['recoverUndo']>>;
type Review = { preview: string; transaction: string; fileRef: string; digest: string; expires: number };
type Confirmation = Review & { nonce: string };

function proposal(versions: Versions, target: string) {
  const plan = planUndo(versions.before, versions.after, versions.current);
  if (plan.status !== 'ready') throw new Error('No reversible edit.');
  const stat = lstatSync(target, {bigint:true});
  if (!stat.isFile() || stat.nlink !== 1n || (stat.mode & 0o7000n)) throw new Error('Unsupported target.');
  const digest = createHash('sha256').update(JSON.stringify([
    'axis-undo/1', versions.transaction, versions.fileRef, target, String(stat.dev),
    String(stat.ino), String(stat.ctimeNs), versions.before, versions.after, versions.current, plan.text,
  ])).digest('hex');
  return { digest, plan, mode: Number(stat.mode & 0o777n) };
}

function replaceReviewed(daemon: LocalRuntimeDaemon, file: Selection, versions: Versions, review: Review) {
  const target = daemon.workspaces.resolveExistingPath(file.workspaceId, file.path);
  const {plan, mode, digest} = proposal(versions, target);
  if (digest !== review.digest) throw new Error('Review is stale.');
  const temporary = join(dirname(target), '.axis-' + randomUUID() + '.tmp');
  const fd = openSync(temporary, 'wx', 0o600);
  let committed = false;
  try {
    try {
      writeFileSync(fd, plan.text, 'utf8');
      fchmodSync(fd, mode);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    const live = daemon.changeTracking.interactiveUndo(review.transaction, review.fileRef);
    if (live.id !== file.id || Date.now() >= review.expires ||
        readUndoText(daemon.workspaces, file.workspaceId, file.path) !== versions.current ||
        proposal(versions, target).digest !== digest) throw new Error('Review is stale.');
    renameSync(temporary, target);
    committed = true;
  } finally { if (!committed) unlinkSync(temporary); }
}

// This interface is local to the operator's terminal. No browser-supplied path or result is accepted.
export class UndoConsole {
  readonly #daemon: LocalRuntimeDaemon;
  #review?: Review;
  #confirmation?: Confirmation;
  #busy = false;
  #cancelTicket?: () => void;

  constructor(daemon: LocalRuntimeDaemon) { this.#daemon = daemon; }

  async command(line: string): Promise<string> {
    if (this.#busy) return 'Busy. Retry after the current command.';
    this.#busy = true;
    try {
      this.#cancelTicket?.();
      this.#cancelTicket = undefined;
      const request = /^(undo|apply) ([a-f0-9]{16}) ([a-f0-9]{16})(?: ([a-f0-9]{64}))?$/.exec(line);
      const previous = this.#confirmation;
      this.#confirmation = undefined;
      if (request) {
        const [,action,tx,ref] = request;
        const file = this.#daemon.changeTracking.interactiveUndo(tx,ref);
        if (action === 'undo') {
          this.#review = undefined;
          const ticket = await this.#daemon.undoHandoff.issueInteractive(file, versions => {
            this.#review = undefined;
            this.#confirmation = undefined;
            try {
              const target = this.#daemon.workspaces.resolveExistingPath(file.workspaceId, file.path);
              const {digest,plan} = proposal(versions, target);
              const preview = createHash('sha256').update(JSON.stringify([tx,ref,versions.current,plan.text])).digest('hex');
              this.#review = {preview, transaction:tx, fileRef:ref, digest, expires:Date.now()+120_000};
            } catch { /* A conflict still needs to be shown in Studio. */ }
          });
          this.#cancelTicket = ticket.cancel;
          return 'Studio code (60 seconds) ' + ticket.code;
        }
        const review = this.#review;
        if (!review || review.preview !== request[4] || review.transaction !== tx || review.fileRef !== ref) throw new Error();
        const {target,plan} = await this.#verify(review);
        const nonce = randomBytes(6).toString('hex');
        this.#confirmation = {...review, nonce, expires:Math.min(Date.now()+30_000,review.expires)};
        return 'Replace ' + JSON.stringify(target).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'?') +
          ' (' + plan.reversed + ' reversed, ' + plan.preserved + ' preserved). Enter confirm ' + nonce + ' or cancel.';
      }
      this.#review = undefined;
      if (line === 'cancel') return 'Cancelled.';
      if (!previous || line !== 'confirm ' + previous.nonce) throw new Error();
      const {file,requirements} = await this.#verify(previous);
      const approval = await this.#daemon.approvals.request({
        jobId:file.jobId, action:'undo.apply', summary:'Apply reviewed undo ' + previous.transaction + ' / ' + previous.fileRef,
        requirements, payloadDigest:previous.digest, ttlMs:30_000,
      });
      const {receipt} = await this.#daemon.approvals.approve({transactionId:approval.id, actor:'local-terminal'});
      await this.#daemon.approvals.consume(approval.id,receipt,previous.digest);
      const checked = await this.#verify(previous);
      replaceReviewed(this.#daemon,checked.file,checked.versions,previous);
      try {
        await this.#daemon.changeTracking.observeHumanChanges(file.workspaceId);
        return 'Undo applied.';
      } catch { return 'Undo applied. Refresh file history.'; }
    } catch {
      return 'Unavailable. Check permissions, review the latest versions and try again.';
    } finally { this.#busy = false; }
  }

  async #verify(review: Review) {
    const file = this.#daemon.changeTracking.interactiveUndo(review.transaction,review.fileRef);
    const resource = changeTrackingWorkspaceResource(file.workspaceId);
    const requirements = (['READ','WRITE'] as const).map(capability=>({capability,resource}));
    const versions = await file.read();
    await file.verifyWrite();
    const target = this.#daemon.workspaces.resolveExistingPath(file.workspaceId,file.path);
    const {plan,digest} = proposal(versions,target);
    if (digest !== review.digest || Date.now() >= review.expires) throw new Error();
    return {file,versions,target,plan,requirements};
  }
}
