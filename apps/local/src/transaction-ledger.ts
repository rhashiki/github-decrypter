import type { AuditLedger } from './audit-ledger.js';

export const TRANSACTION_LEDGER_SCHEMA = 'gd-transaction-ledger/1';
const approvalId = /^gd_approval_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const outcomes = new Map([
  ['approval.requested', ['requested']],
  ['approval.decided', ['approved', 'denied']],
  ['approval.consumed', ['consumed']],
  ['approval.cancelled', ['cancelled']],
]);

/** Process-local projection. Only canonical approval events cross this boundary. */
export class TransactionLedger {
  readonly #audit: Pick<AuditLedger, 'status' | 'getBySequence'>;

  constructor(audit: Pick<AuditLedger, 'status' | 'getBySequence'>) {
    this.#audit = audit;
  }

  readPage(limit = 25, before?: number, transactionId?: string) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new RangeError('Invalid transaction page size.');
    }
    if (transactionId !== undefined && (typeof transactionId !== 'string' || !approvalId.test(transactionId))) {
      throw new TypeError('Invalid approval identifier.');
    }
    const status = this.#audit.status();
    if (!status.ready || status.integrity !== 'ok' || status.schemaVersion < 8) {
      throw new Error('Audit ledger unavailable.');
    }
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1 || before > status.entryCount + 1)) {
      throw new RangeError('Invalid transaction cursor.');
    }
    const entries = [];
    let sequence = before === undefined ? status.entryCount : before - 1;
    // A sparse page may be empty and still have a continuation.
    for (let scanned = 0; sequence > 0 && scanned < 256 && entries.length < limit; scanned++, sequence--) {
      const event = this.#audit.getBySequence(sequence);
      if (!event || event.sequence !== sequence) throw new Error('Audit sequence unavailable.');
      if (event.category !== 'approval' || !approvalId.test(event.subject)
        || (transactionId !== undefined && transactionId !== event.subject)
        || !outcomes.get(event.action)?.includes(event.outcome)) continue;
      entries.push(Object.freeze({
        sequence, transactionId: event.subject, occurredAt: event.occurredAt,
        action: event.action, outcome: event.outcome,
      }));
    }
    return Object.freeze({
      schema: TRANSACTION_LEDGER_SCHEMA, entries: Object.freeze(entries),
      nextBefore: sequence > 0 ? sequence + 1 : null,
    });
  }
}
