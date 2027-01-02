import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkspaceId } from '@github-decrypter/workspace';
import type { WorkspaceManager } from './workspace-manager.js';
import type { AiChangeSessionId } from '@github-decrypter/git';
import type { AiChangeAuthorization } from './change-tracker.js';

export interface UndoCapture {
  readonly interactive?: boolean;
  readonly path: string;
  readonly beforeHash: string;
  readonly afterHash: string;
}

export function readUndoText(manager: WorkspaceManager, workspace: WorkspaceId, path: string) {
  const root = manager.get(workspace)?.rootPath;
  if (!root || path.split('/').some(part => !part || /^[. ]|[. ]$|[\\:\x00-\x1f]/.test(part))
    || /\.(pem|key|p12|pfx|env)$/i.test(path)) throw new Error('Unsupported undo path.');
  const absolute = manager.resolveExistingPath(workspace, path);
  if (absolute !== join(root, path)) throw new Error('Undo requires a canonical file.');
  const file = lstatSync(absolute);
  if (!file.isFile() || file.nlink !== 1 || file.size > 400000) throw new Error('Unsupported undo file.');
  const fd = openSync(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.dev !== file.dev || stat.ino !== file.ino || stat.nlink !== 1 ||
        stat.size !== file.size || manager.resolveExistingPath(workspace, path) !== absolute) {
      throw new Error('Undo file changed during capture.');
    }
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const n = readSync(fd, bytes, count, bytes.length - count, null);
      if (!n) break;
      count += n;
    }
    if (count !== stat.size || fstatSync(fd).ctimeMs !== stat.ctimeMs) throw new Error('Unstable undo file.');
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, count));
    if (text.length > 100000 || text.includes('\0') || (text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g)?.length ?? 0) > 800) {
      throw new Error('Unsupported undo text.');
    }
    return text;
  } finally { closeSync(fd); }
}

type Entry = UndoCapture & { auth?: AiChangeAuthorization; before: string; after?: string; timer: NodeJS.Timeout };

export class UndoSnapshots {
  readonly #entries = new Map<AiChangeSessionId, Entry>();
  get(id: AiChangeSessionId) { return this.#entries.get(id); }
  ids() { return this.#entries.keys(); }
  start(id: AiChangeSessionId, capture: UndoCapture, before: string, auth?: AiChangeAuthorization) {
    if (this.#entries.size >= 16) this.drop(this.#entries.keys().next().value!);
    const timer = setTimeout(() => this.drop(id), 15 * 60_000).unref();
    this.#entries.set(id, { ...capture, before, timer, auth });
  }
  drop(id: AiChangeSessionId) {
    clearTimeout(this.get(id)?.timer);
    this.#entries.delete(id);
  }
  clear() { for (const id of this.#entries.keys()) this.drop(id); }
}
