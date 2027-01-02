import { createHash, randomBytes } from 'node:crypto';
import type { AiChangeSessionId } from '@github-decrypter/git';
import type { AiChangeAuthorization, ChangeTracker } from './change-tracker.js';

type Bundle = Awaited<ReturnType<ChangeTracker['recoverUndo']>>;
interface Ticket {
  onRead?: (bundle: Bundle) => void;
  session: AiChangeSessionId;
  read: () => Promise<Bundle>;
  expires: number;
  timer: NodeJS.Timeout;
}

const digest = (code: string) => createHash('sha256').update(code).digest('hex');

export class UndoHandoff {
  readonly #tickets = new Map<string, Ticket>();
  readonly #tracker: ChangeTracker;
  constructor(tracker: ChangeTracker) { this.#tracker = tracker; }

  // Only the trusted in-process caller can issue a code. Never log the return value.
  async issue(session: AiChangeSessionId, { jobId, token }: AiChangeAuthorization) {
    const auth = { jobId, token };
    return this.#create(session, () => this.#tracker.recoverUndo(session, auth));
  }

  async issueInteractive(file: ReturnType<ChangeTracker['interactiveUndo']>, onRead: (bundle: Bundle) => void) {
    const ticket = await this.#create(file.id, file.read, onRead);
    return {...ticket, cancel: this.#cancellation(digest(ticket.code))};
  }

  async #create(session: AiChangeSessionId, read: Ticket['read'], onRead?: Ticket['onRead']) {
    const { transaction, fileRef } = await read();
    for (const [key, ticket] of this.#tickets) if (ticket.session === session) this.#drop(key);
    if (this.#tickets.size >= 16) this.#drop(this.#tickets.keys().next().value!);
    const code = randomBytes(24).toString('base64url');
    const key = digest(code);
    const expires = Date.now() + 60_000;
    const timer = setTimeout(() => this.#drop(key), 60_000).unref();
    this.#tickets.set(key, { session, read, expires, timer, onRead });
    return { code, transaction, fileRef, expires };
  }

  async redeem(code: string, transaction: string, fileRef: string) {
    const key = digest(code);
    const ticket = this.#tickets.get(key);
    this.#drop(key); // Consume synchronously before any asynchronous permission check.
    if (!ticket || Date.now() >= ticket.expires) return null;
    const bundle = await ticket.read();
    if (bundle.transaction !== transaction || bundle.fileRef !== fileRef || Date.now() >= ticket.expires) return null;
    ticket.onRead?.(bundle);
    return bundle;
  }

  #cancellation(key: string) { return () => this.#drop(key); }

  #drop(key: string) {
    clearTimeout(this.#tickets.get(key)?.timer);
    this.#tickets.delete(key);
  }
  clear() { for (const key of this.#tickets.keys()) this.#drop(key); }
}
