import {
  SUPPORTED_PROTOCOL_VERSIONS,
  asMessageId,
  assertProtocolEnvelope,
  envelope,
  isPeerRole,
  protocolError,
  selectProtocolVersion,
  type ProtocolHandshakeHelloPayload,
  type ProtocolPeer,
} from '@github-decrypter/protocol';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AuditLedgerStatus } from './audit-ledger.js';
import type { CapabilitySecurityStatus } from './capability-security.js';
import type { ChangeTrackerStatus } from './change-tracker.js';
import { MAX_REQUEST_BODY_BYTES } from './config.js';
import type { LocalDatabaseStatus } from './database.js';
import { buildEnvironmentDoctorReport } from './environment-doctor.js';
import type { GitRuntimeStatus } from './git-runtime.js';
import { LOCAL_RUNTIME_BUILD, LOCAL_RUNTIME_FEATURES, LOCAL_RUNTIME_VERSION } from './identity.js';
import type { DurableJobEngineStatus } from './job-types.js';
import { JOBS_CENTER_ACTIONS, type JobsCenter, type JobsCenterAction } from './jobs-center.js';
import type { LocalRuntimeState } from './lifecycle.js';
import type { OfflineExecutionStatus } from './offline-execution.js';
import type { ProjectDetectionStatus } from './project-detector.js';
import type { CrashRecoveryStatus } from './recovery-engine.js';
import type { SecretsVaultStatus } from './secrets-vault.js';
import type { WorkspaceManagerStatus } from './workspace-manager.js';

export const JOBS_CENTER_CLIENT_HEADER = 'gd-studio-jobs-center/1' as const;

export interface LocalRuntimeHealth {
  readonly schema: 'gd-local-health/1';
  readonly product: 'github-decrypter';
  readonly build: typeof LOCAL_RUNTIME_BUILD;
  readonly version: typeof LOCAL_RUNTIME_VERSION;
  readonly state: LocalRuntimeState;
  readonly pid: number;
  readonly host: string;
  readonly port: number | null;
  readonly startedAt: string | null;
  readonly uptimeMs: number;
  readonly protocol: 'gd-protocol/1';
  readonly database: null | {
    readonly open: boolean;
    readonly schemaVersion: number;
    readonly journalMode: string;
    readonly foreignKeys: boolean;
    readonly integrity: 'ok';
  };
  readonly jobs: {
    readonly ready: boolean;
    readonly total: number;
    readonly nonTerminal: number;
    readonly expiredLeases: number;
  };
  readonly recovery: {
    readonly ready: boolean;
    readonly sessionActive: boolean;
    readonly healthy: boolean;
    readonly priorUncleanSessions: number;
    readonly startupRecovered: number;
    readonly lastSweepRecovered: number;
    readonly lastSweepAt: string | null;
  };
  readonly offline: {
    readonly ready: boolean;
    readonly connectivity: OfflineExecutionStatus['connectivity'];
    readonly waitingForNetwork: number;
    readonly localQueued: number;
    readonly localExecutionAvailable: true;
    readonly automaticNetworkProbe: false;
  };
  readonly capabilities: {
    readonly ready: boolean;
    readonly activeGrants: number;
    readonly revokedGrants: number;
    readonly expiredGrants: number;
    readonly denyByDefault: true;
    readonly plaintextTokenPersistence: false;
    readonly secretsVaultReady: boolean;
    readonly approvalTransactionsReady: false;
    readonly externalGrantTransport: false;
  };
  readonly vault: {
    readonly ready: boolean;
    readonly secretCount: number;
    readonly cipher: 'AES-256-GCM';
    readonly kdf: 'HKDF-SHA256';
    readonly keyBackend: 'local-key-file-v1';
    readonly plaintextPersistence: false;
    readonly plaintextResourcePersistence: false;
    readonly externalTransport: false;
  };
  readonly audit: {
    readonly ready: boolean;
    readonly entryCount: number;
    readonly headHash: string;
    readonly integrity: 'ok' | 'unchecked';
    readonly appendOnly: true;
    readonly hashChain: 'sha256';
    readonly externalTransport: false;
  };
  readonly workspaces: {
    readonly ready: boolean;
    readonly registered: number;
    readonly available: number;
    readonly filesystemMutation: false;
    readonly externalTransport: false;
  };
  readonly projectDetection: {
    readonly ready: boolean;
    readonly detections: number;
    readonly rootOnly: true;
    readonly readOnly: true;
    readonly filesystemMutation: false;
    readonly networkAccess: false;
    readonly gitAuthority: false;
    readonly externalTransport: false;
  };
  readonly git: {
    readonly ready: boolean;
    readonly available: boolean;
    readonly version: string | null;
    readonly operations: number;
    readonly shellExecution: false;
    readonly forcePush: false;
    readonly hardReset: false;
    readonly externalTransport: false;
  };
  readonly changeTracking: {
    readonly ready: boolean;
    readonly activeSessions: number;
    readonly invalidatedSessions: number;
    readonly trackedPaths: number;
    readonly human: number;
    readonly ai: number;
    readonly mixed: number;
    readonly unknown: number;
    readonly explicitBoundaries: true;
    readonly contentPersistence: false;
    readonly filesystemMutation: false;
    readonly externalTransport: false;
  };
}

export interface LocalRuntimeServerContext {
  readonly peer: ProtocolPeer;
  getState(): LocalRuntimeState;
  getStartedAt(): string | null;
  getAddress(): AddressInfo | null;
  getDatabaseStatus(): LocalDatabaseStatus | null;
  getJobEngineStatus(): DurableJobEngineStatus;
  getJobsCenter(): JobsCenter;
  redeemUndo?: import('./undo-handoff.js').UndoHandoff['redeem'];
  readChanges(before?: number): ReturnType<import('./change-tracker.js').ChangeTracker['readHistory']>;
  readApprovals(before?: number): ReturnType<import('./transaction-ledger.js').TransactionLedger['readPage']>;
  getRecoveryStatus(): CrashRecoveryStatus;
  getOfflineExecutionStatus(): OfflineExecutionStatus;
  getCapabilitySecurityStatus(): CapabilitySecurityStatus;
  getSecretsVaultStatus(): SecretsVaultStatus;
  getAuditLedgerStatus(): AuditLedgerStatus;
  getWorkspaceManagerStatus(): WorkspaceManagerStatus;
  getProjectDetectionStatus(): ProjectDetectionStatus;
  getGitRuntimeStatus(): GitRuntimeStatus;
  getChangeTrackerStatus(): ChangeTrackerStatus;
  now(): string;
}

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.end(`${JSON.stringify(body)}\n`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHandshakeHelloPayload(value: unknown): value is ProtocolHandshakeHelloPayload {
  if (!isRecord(value) || !isRecord(value.peer)) return false;
  const peer = value.peer;
  if (typeof peer.id !== 'string' || peer.id.length === 0) return false;
  if (!isPeerRole(peer.role)) return false;
  if (peer.product !== 'github-decrypter') return false;
  if (typeof peer.productVersion !== 'string' || peer.productVersion.length === 0) return false;
  if (!Array.isArray(value.supportedVersions) || !value.supportedVersions.every(Number.isSafeInteger)) return false;
  if (!Array.isArray(value.features) || !value.features.every((item) => typeof item === 'string')) return false;
  return true;
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.byteLength;
    if (bytes > MAX_REQUEST_BODY_BYTES) {
      const error = new Error(`Request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes.`);
      (error as NodeJS.ErrnoException).code = 'ERR_BODY_TOO_LARGE';
      throw error;
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) return null;
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

function buildHealth(context: LocalRuntimeServerContext): LocalRuntimeHealth {
  const startedAt = context.getStartedAt();
  const address = context.getAddress();
  const startedMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  const nowMs = Date.parse(context.now());
  const database = context.getDatabaseStatus();
  const jobs = context.getJobEngineStatus();
  const recovery = context.getRecoveryStatus();
  const offline = context.getOfflineExecutionStatus();
  const capabilities = context.getCapabilitySecurityStatus();
  const vault = context.getSecretsVaultStatus();
  const audit = context.getAuditLedgerStatus();
  const workspaces = context.getWorkspaceManagerStatus();
  const projectDetection = context.getProjectDetectionStatus();
  const git = context.getGitRuntimeStatus();
  const changeTracking = context.getChangeTrackerStatus();
  return {
    schema: 'gd-local-health/1',
    product: 'github-decrypter',
    build: LOCAL_RUNTIME_BUILD,
    version: LOCAL_RUNTIME_VERSION,
    state: context.getState(),
    pid: process.pid,
    host: address?.address ?? '127.0.0.1',
    port: address?.port ?? null,
    startedAt,
    uptimeMs: Number.isFinite(startedMs) && Number.isFinite(nowMs) ? Math.max(0, nowMs - startedMs) : 0,
    protocol: 'gd-protocol/1',
    database: database ? {
      open: database.open,
      schemaVersion: database.schemaVersion,
      journalMode: database.journalMode,
      foreignKeys: database.foreignKeys,
      integrity: database.integrity,
    } : null,
    jobs: {
      ready: jobs.ready,
      total: jobs.summary.total,
      nonTerminal: jobs.summary.nonTerminal,
      expiredLeases: jobs.summary.expiredLeases,
    },
    recovery: {
      ready: recovery.ready,
      sessionActive: recovery.sessionActive,
      healthy: recovery.healthy,
      priorUncleanSessions: recovery.priorUncleanSessions,
      startupRecovered: recovery.startupRecovered,
      lastSweepRecovered: recovery.lastSweepRecovered,
      lastSweepAt: recovery.lastSweepAt,
    },
    offline: {
      ready: offline.ready,
      connectivity: offline.connectivity,
      waitingForNetwork: offline.waitingForNetwork,
      localQueued: offline.localQueued,
      localExecutionAvailable: true,
      automaticNetworkProbe: false,
    },
    capabilities: {
      ready: capabilities.ready,
      activeGrants: capabilities.activeGrants,
      revokedGrants: capabilities.revokedGrants,
      expiredGrants: capabilities.expiredGrants,
      denyByDefault: true,
      plaintextTokenPersistence: false,
      secretsVaultReady: vault.ready,
      approvalTransactionsReady: false,
      externalGrantTransport: false,
    },
    vault: {
      ready: vault.ready,
      secretCount: vault.secretCount,
      cipher: vault.cipher,
      kdf: vault.kdf,
      keyBackend: vault.keyBackend,
      plaintextPersistence: false,
      plaintextResourcePersistence: false,
      externalTransport: false,
    },
    audit: {
      ready: audit.ready,
      entryCount: audit.entryCount,
      headHash: audit.headHash,
      integrity: audit.integrity,
      appendOnly: true,
      hashChain: 'sha256',
      externalTransport: false,
    },
    workspaces: {
      ready: workspaces.ready,
      registered: workspaces.registered,
      available: workspaces.available,
      filesystemMutation: false,
      externalTransport: false,
    },
    projectDetection: {
      ready: projectDetection.ready,
      detections: projectDetection.detections,
      rootOnly: true,
      readOnly: true,
      filesystemMutation: false,
      networkAccess: false,
      gitAuthority: false,
      externalTransport: false,
    },
    git: {
      ready: git.ready,
      available: git.available,
      version: git.version,
      operations: git.operations,
      shellExecution: false,
      forcePush: false,
      hardReset: false,
      externalTransport: false,
    },
    changeTracking: {
      ready: changeTracking.ready,
      activeSessions: changeTracking.activeSessions,
      invalidatedSessions: changeTracking.invalidatedSessions,
      trackedPaths: changeTracking.trackedPaths,
      human: changeTracking.human,
      ai: changeTracking.ai,
      mixed: changeTracking.mixed,
      unknown: changeTracking.unknown,
      explicitBoundaries: true,
      contentPersistence: false,
      filesystemMutation: false,
      externalTransport: false,
    },
  };
}

function isAllowedEnvironmentDoctorOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
  } catch {
    return false;
  }
}

function applyEnvironmentDoctorCors(request: IncomingMessage, response: ServerResponse): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  if (!isAllowedEnvironmentDoctorOrigin(origin)) return false;
  response.setHeader('access-control-allow-origin', origin);
  response.setHeader('vary', 'Origin');
  response.setHeader('access-control-allow-methods', 'GET, OPTIONS');
  response.setHeader('access-control-allow-headers', 'Accept');
  response.setHeader('access-control-max-age', '600');
  return true;
}

function isAllowedJobsCenterOrigin(origin: string): boolean {
  return isAllowedEnvironmentDoctorOrigin(origin);
}

function applyJobsCenterCors(request: IncomingMessage, response: ServerResponse): boolean {
  const origin = request.headers.origin;
  if (origin !== undefined && !isAllowedJobsCenterOrigin(origin)) return false;
  if (origin !== undefined) {
    response.setHeader('access-control-allow-origin', origin);
    response.setHeader('vary', 'Origin');
  }
  response.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  response.setHeader('access-control-allow-headers', 'Accept, Content-Type, X-GitHub-Decrypter-Client');
  response.setHeader('access-control-max-age', '600');
  return true;
}

function hasJobsCenterClientHeader(request: IncomingMessage): boolean {
  return request.headers['x-github-decrypter-client'] === JOBS_CENTER_CLIENT_HEADER;
}

function jobsCenterJobId(pathname: string, suffix = ''): string | null {
  const escapedSuffix = suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^/v1/jobs/([^/]+)${escapedSuffix}$`).exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

function isJobsCenterAction(value: unknown): value is JobsCenterAction {
  return typeof value === 'string' && (JOBS_CENTER_ACTIONS as readonly string[]).includes(value);
}

function rejectJobsCenterOrigin(response: ServerResponse): void {
  writeJson(response, 403, {
    schema: 'gd-local-http-error/1',
    error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Jobs Center accepts only loopback Studio origins.' },
  });
}

function rejectJobsCenterClient(response: ServerResponse): void {
  writeJson(response, 403, {
    schema: 'gd-local-http-error/1',
    error: { code: 'CLIENT_NOT_ALLOWED', message: 'Jobs Center requires the canonical Studio client header.' },
  });
}

async function serveUndoHandoff(request: IncomingMessage, response: ServerResponse, context: LocalRuntimeServerContext) {
  const origin = request.headers.origin;
  const reject = () => writeJson(response, 403, { error: 'Undo unavailable.' });
  if (request.url !== '/v1/undo-handoff' || request.socket.remoteAddress !== '127.0.0.1'
      || request.headers.host !== '127.0.0.1:' + request.socket.localPort || !origin
      || !/^http:\/\/(127\.0\.0\.1|localhost):(5173|4173)$/.test(origin)) return reject();
  response.setHeader('access-control-allow-origin', origin);
  response.setHeader('vary', 'Origin');
  if (request.method === 'OPTIONS') {
    response.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    response.setHeader('access-control-allow-headers', 'authorization, x-axis-transaction, x-axis-file');
    response.writeHead(204).end();
    return;
  }
  const tx = request.headers['x-axis-transaction'];
  const file = request.headers['x-axis-file'];
  const match = /^Bearer ([a-zA-Z0-9_-]{32})$/.exec(request.headers.authorization ?? '');
  if (request.method !== 'POST' || !match || typeof tx !== 'string' || typeof file !== 'string'
      || !/^[a-f0-9]{16}$/.test(tx) || !/^[a-f0-9]{16}$/.test(file)
      || request.headers['transfer-encoding'] || Number(request.headers['content-length'] ?? 0) !== 0) return reject();
  try {
    const bundle = await context.redeemUndo?.(match[1]!, tx, file);
    if (!bundle) return reject();
    writeJson(response, 200, bundle);
  } catch { reject(); }
}

function serveLedger(request: IncomingMessage, response: ServerResponse, context: LocalRuntimeServerContext, url: URL): void {
  const origin = request.headers.origin;
  const fail = (status: number) => writeJson(response, status, { error: 'History request rejected.' });
  if (request.headers.host !== '127.0.0.1:' + request.socket.localPort || !origin
    || !/^http:\/\/(127\.0\.0\.1|localhost):(5173|4173)$/.test(origin)) return fail(403);
  response.setHeader('access-control-allow-origin', origin);
  response.setHeader('vary', 'Origin');
  if (request.method === 'OPTIONS') {
    response.setHeader('access-control-allow-methods', 'GET, OPTIONS');
    response.setHeader('access-control-allow-headers', 'x-github-decrypter-client');
    response.writeHead(204).end();
    return;
  }
  if (request.method !== 'GET') return fail(405);
  if (request.headers['x-github-decrypter-client'] !== 'gd-studio-ledger/1') return fail(403);
  const params = url.searchParams;
  const feed = params.get('feed');
  if (feed !== 'approvals' && feed !== 'changes') return fail(400);
  for (const key of params.keys()) {
    if ((key !== 'feed' && key !== 'before') || params.getAll(key).length !== 1) return fail(400);
  }
  const raw = params.get('before');
  const before = raw === null ? undefined : Number(raw);
  if (raw !== null && (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(before))) return fail(400);
  try {
    const page = feed === 'changes' ? context.readChanges(before) : context.readApprovals(before);
    writeJson(response, 200, { schema: 'gd-studio-ledger/1', feed, entries: page.entries, nextBefore: page.nextBefore });
  } catch (error) {
    fail(error instanceof RangeError ? 400 : 503);
  }
}

async function handleJobsCenter(
  request: IncomingMessage,
  response: ServerResponse,
  context: LocalRuntimeServerContext,
  url: URL,
): Promise<boolean> {
  const isJobsPath = url.pathname === '/v1/jobs' || url.pathname.startsWith('/v1/jobs/');
  if (!isJobsPath) return false;
  if (!applyJobsCenterCors(request, response)) {
    rejectJobsCenterOrigin(response);
    return true;
  }
  if (request.method === 'OPTIONS') {
    response.statusCode = 204;
    response.setHeader('cache-control', 'no-store');
    response.end();
    return true;
  }
  if (!hasJobsCenterClientHeader(request)) {
    rejectJobsCenterClient(response);
    return true;
  }

  const center = context.getJobsCenter();
  if (request.method === 'GET' && url.pathname === '/v1/jobs') {
    writeJson(response, 200, center.list());
    return true;
  }

  const detailId = jobsCenterJobId(url.pathname);
  if (request.method === 'GET' && detailId !== null) {
    const detail = center.get(detailId);
    if (!detail) {
      writeJson(response, 404, { schema: 'gd-local-http-error/1', error: { code: 'JOB_NOT_FOUND', message: 'Durable job was not found.' } });
      return true;
    }
    writeJson(response, 200, detail);
    return true;
  }

  const controlId = jobsCenterJobId(url.pathname, '/control');
  if (request.method === 'POST' && controlId !== null) {
    let body: unknown;
    try {
      body = await readJsonBody(request);
    } catch (error) {
      const tooLarge = (error as NodeJS.ErrnoException).code === 'ERR_BODY_TOO_LARGE';
      writeJson(response, tooLarge ? 413 : 400, {
        schema: 'gd-local-http-error/1',
        error: { code: tooLarge ? 'BODY_TOO_LARGE' : 'MALFORMED_MESSAGE', message: 'Jobs Center control body is invalid.' },
      });
      return true;
    }
    if (!isRecord(body) || Object.keys(body).length !== 1 || !isJobsCenterAction(body.action)) {
      writeJson(response, 400, {
        schema: 'gd-local-http-error/1',
        error: { code: 'INVALID_JOB_CONTROL', message: 'Jobs Center accepts exactly one canonical control action.' },
      });
      return true;
    }
    if (!center.get(controlId)) {
      writeJson(response, 404, { schema: 'gd-local-http-error/1', error: { code: 'JOB_NOT_FOUND', message: 'Durable job was not found.' } });
      return true;
    }
    try {
      writeJson(response, 200, await center.control({ jobId: controlId, action: body.action }));
    } catch (error) {
      writeJson(response, 409, {
        schema: 'gd-local-http-error/1',
        error: { code: 'JOB_CONTROL_REJECTED', message: error instanceof Error ? error.message : 'Jobs Center control was rejected.' },
      });
    }
    return true;
  }

  writeJson(response, 405, {
    schema: 'gd-local-http-error/1',
    error: { code: 'METHOD_NOT_ALLOWED', message: 'Jobs Center route or method is not supported.' },
  });
  return true;
}

async function handleHandshake(request: IncomingMessage, response: ServerResponse, context: LocalRuntimeServerContext): Promise<void> {
  let raw: unknown;
  try {
    raw = await readJsonBody(request);
    assertProtocolEnvelope(raw);
  } catch (error) {
    const tooLarge = (error as NodeJS.ErrnoException).code === 'ERR_BODY_TOO_LARGE';
    writeJson(response, tooLarge ? 413 : 400, {
      schema: 'gd-local-http-error/1',
      error: { code: tooLarge ? 'BODY_TOO_LARGE' : 'MALFORMED_MESSAGE', message: error instanceof Error ? error.message : 'Invalid request body.' },
    });
    return;
  }

  if (raw.kind !== 'handshake.hello' || !isHandshakeHelloPayload(raw.payload)) {
    writeJson(response, 400, { schema: 'gd-local-http-error/1', error: { code: 'INVALID_REQUEST', message: 'Expected a handshake.hello envelope.' } });
    return;
  }

  if (raw.payload.peer.id !== raw.meta.source.id || raw.payload.peer.role !== raw.meta.source.role || raw.payload.peer.product !== raw.meta.source.product) {
    writeJson(response, 400, { schema: 'gd-local-http-error/1', error: { code: 'PEER_MISMATCH', message: 'Handshake peer must match envelope source identity.' } });
    return;
  }

  const selectedVersion = selectProtocolVersion(SUPPORTED_PROTOCOL_VERSIONS, raw.payload.supportedVersions);
  const meta = {
    messageId: asMessageId(`gd_msg_${randomUUID()}`), timestamp: context.now(), source: context.peer,
    destination: { role: raw.meta.source.role, peerId: raw.meta.source.id },
  } as const;

  if (selectedVersion === null) {
    writeJson(response, 426, envelope({
      kind: 'handshake.reject', meta,
      payload: { error: protocolError('UNSUPPORTED_PROTOCOL', 'No mutually supported Vortex Axis AI protocol version.', { retryable: false, details: { supportedVersions: [...SUPPORTED_PROTOCOL_VERSIONS] } }) },
    }));
    return;
  }

  writeJson(response, 200, envelope({
    kind: 'handshake.accept', meta,
    payload: { peer: context.peer, selectedVersion, features: [...LOCAL_RUNTIME_FEATURES] },
  }));
}

export function createLocalRuntimeHttpServer(context: LocalRuntimeServerContext): Server {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/healthz') {
      writeJson(response, 200, buildHealth(context));
      return;
    }
    if (request.method === 'GET' && url.pathname === '/readyz') {
      const health = buildHealth(context);
      const ready = health.state === 'running'
        && health.database?.open === true
        && health.database.integrity === 'ok'
        && health.jobs.ready
        && health.recovery.ready
        && health.recovery.healthy
        && health.offline.ready
        && health.capabilities.ready
        && health.vault.ready
        && health.audit.ready
        && health.audit.integrity === 'ok'
        && health.workspaces.ready
        && health.projectDetection.ready
        && health.git.ready
        && health.git.available
        && health.changeTracking.ready;
      writeJson(response, ready ? 200 : 503, {
        schema: 'gd-local-readiness/1',
        ready,
        state: health.state,
        databaseReady: health.database?.open === true,
        jobsReady: health.jobs.ready,
        recoveryReady: health.recovery.ready,
        offlineExecutionReady: health.offline.ready,
        capabilitySecurityReady: health.capabilities.ready,
        secretsVaultReady: health.vault.ready,
        auditLedgerReady: health.audit.ready,
        auditIntegrity: health.audit.integrity,
        workspaceManagerReady: health.workspaces.ready,
        registeredWorkspaces: health.workspaces.registered,
        availableWorkspaces: health.workspaces.available,
        projectDetectionReady: health.projectDetection.ready,
        projectDetections: health.projectDetection.detections,
        gitRuntimeReady: health.git.ready,
        gitAvailable: health.git.available,
        gitVersion: health.git.version,
        changeTrackingReady: health.changeTracking.ready,
        trackedChangePaths: health.changeTracking.trackedPaths,
        activeAiChangeSessions: health.changeTracking.activeSessions,
        connectivity: health.offline.connectivity,
        localExecutionAvailable: health.offline.localExecutionAvailable,
        denyByDefault: health.capabilities.denyByDefault,
      });
      return;
    }
    if ((request.method === 'GET' || request.method === 'OPTIONS') && url.pathname === '/v1/environment-doctor') {
      if (!applyEnvironmentDoctorCors(request, response)) {
        writeJson(response, 403, { schema: 'gd-local-http-error/1', error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Environment Doctor accepts only loopback Studio origins.' } });
        return;
      }
      if (request.method === 'OPTIONS') {
        response.statusCode = 204;
        response.setHeader('cache-control', 'no-store');
        response.end();
        return;
      }
      const health = buildHealth(context);
      writeJson(response, 200, buildEnvironmentDoctorReport(health, context.now()));
      return;
    }
    if (url.pathname === '/v1/undo-handoff') return serveUndoHandoff(request, response, context);
    if (url.pathname === '/v1/transaction-ledger') return serveLedger(request, response, context, url);
    if (await handleJobsCenter(request, response, context, url)) return;
    if (request.method === 'POST' && url.pathname === '/v1/handshake') {
      await handleHandshake(request, response, context);
      return;
    }
    writeJson(response, 404, { schema: 'gd-local-http-error/1', error: { code: 'NOT_FOUND', message: 'This Build exposes only health, readiness, Environment Doctor, Jobs Center and protocol handshake endpoints.' } });
  });
}
