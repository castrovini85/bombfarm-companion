import {
  FUSION_RUN_MAX_GROUPS,
  isFusionStartRequest,
  type AccountReadResult,
  type AccountSource,
  type AppSettings,
  type ConsentRecord,
  type FusionEvent,
  type FusionGroupOutcome,
  type FusionGroupResult,
  type FusionStartReason,
  type FusionStartResult,
  type FusionStopReason,
} from '@bombfarm/contracts';
import { buildInventoryView } from '@bombfarm/domain/inventory-view';
import { fusionGroupProblem } from '@bombfarm/domain/fusion';
import {
  PacingRefusedError,
  WRITE_ROUTES,
  WriteNotEnabledError,
  createRequestIdSource,
  grantSession,
  grantWriteSession,
  isGranted,
  requestPost,
  type GrantedConsent,
  type HttpTransport,
  type PacingGate,
  type RequestOutcome,
  type WriteSession,
} from '@bombfarm/game-api';
import type { WriterLock } from '../apply/writer-lock.js';
import type { SessionTokenFileResult } from '../game-api/session-token-file.js';
import type { LogPort } from '../storage/index.js';
import type { FusionAccountPatch } from './fusion-account-patch.js';

/**
 * A fusion run is a sequence of independent groups of five items. Main validates each group
 * against the account it holds, makes one call per group through the shared write gate, and stops
 * on the first refusal. A 200 is a fused group; the account re-read after the run is the truth
 * about the new item. Nothing is ever retried: a retry would be a second fusion.
 */

export interface FusionServiceDeps {
  consentStore: { read(): ConsentRecord };
  readToken: (consent: GrantedConsent) => SessionTokenFileResult;
  settings: () => Pick<AppSettings, 'forgeWritesEnabled'>;
  transport: HttpTransport;
  gate: PacingGate;
  accountSource: () => AccountSource;
  isGameRunning: () => boolean;
  /** The items section rows of the account the renderer is looking at. */
  currentItems: () => readonly unknown[] | null;
  applyResult: (patch: FusionAccountPatch) => void;
  writerLock: WriterLock;
  requestReadNow: () => AccountReadResult;
  emit: (event: FusionEvent) => void;
  log: LogPort;
  /** Milliseconds. */
  now: () => number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface FusionService {
  start(request: unknown): FusionStartResult;
  /** True when the named run was still active; the in-flight group always settles first. */
  stop(runId: string): boolean;
  isRunning(): boolean;
}

function outcomeOf(
  outcome: RequestOutcome,
): { readonly result: FusionGroupOutcome; readonly stop: FusionStopReason | null } {
  switch (outcome.kind) {
    case 'ok':
      return { result: { status: 'fused' }, stop: null };
    case 'api_error':
      return { result: { status: 'refused', code: outcome.code }, stop: 'refused' };
    case 'unauthorized':
      return { result: { status: 'failed', reason: 'session' }, stop: 'session' };
    case 'cooldown':
      return { result: { status: 'failed', reason: 'cooldown' }, stop: 'cooldown' };
    case 'malformed_json':
    case 'too_large':
      // The fusion needs no body to be known fused; a 200 is the server's answer. The account
      // read after the run is the authority on what the new item was.
      return { result: { status: 'fused' }, stop: null };
    case 'http_error':
    case 'transport_error':
      return { result: { status: 'failed', reason: 'network' }, stop: 'network' };
  }
}

function describe(result: FusionGroupOutcome): Record<string, unknown> {
  switch (result.status) {
    case 'fused':
      return { status: result.status };
    case 'refused':
      return { status: result.status, code: result.code };
    case 'failed':
      return { status: result.status, reason: result.reason };
  }
}

function refusalFor(problem: ReturnType<typeof fusionGroupProblem>): FusionStartReason | null {
  switch (problem) {
    case null:
      return null;
    case 'bad_size':
      return 'bad_group_size';
    case 'missing':
      return 'unknown_item';
    case 'blocked':
      return 'blocked_item';
    case 'mixed':
      return 'mixed_group';
  }
}

export function createFusionService(deps: FusionServiceDeps): FusionService {
  const random = deps.random ?? Math.random;
  const startedAtMs = deps.now();
  const requestIds = createRequestIdSource({ uptimeMs: () => deps.now() - startedAtMs, random });
  let activeRunId: string | null = null;
  let cancelRequested = false;
  let sequence = 0;

  const isCancelled = (): boolean => cancelRequested;

  function refuse(reason: FusionStartReason): FusionStartResult {
    deps.log.info({ scope: 'fusion', event: 'run.refused', reason });
    return { ok: false, reason };
  }

  async function callGroup(
    runId: string,
    session: WriteSession,
    itemIds: readonly string[],
  ): Promise<{ result: FusionGroupOutcome; stop: FusionStopReason | null; evaluations: number }> {
    let outcome: RequestOutcome;
    try {
      outcome = await deps.gate.runWrite('fusion', () =>
        requestPost(session, deps.transport, { route: WRITE_ROUTES.fuse, items: itemIds }, requestIds.next()),
      );
    } catch (error) {
      if (error instanceof PacingRefusedError) {
        deps.log.warn({ scope: 'fusion', event: 'run.refused_by_gate', runId, error: String(error) });
        return {
          result: { status: 'failed', reason: error.gateState === 'halted' ? 'session' : 'cooldown' },
          stop: error.gateState === 'halted' ? 'session' : 'cooldown',
          evaluations: 0,
        };
      }
      deps.log.error({ scope: 'fusion', event: 'run.failed', runId, error: String(error) });
      return { result: { status: 'failed', reason: 'error' }, stop: 'error', evaluations: 0 };
    }
    deps.gate.observe(outcome);
    return { ...outcomeOf(outcome), evaluations: 0 };
  }

  function settle(runId: string, consumed: readonly string[]): void {
    if (consumed.length > 0) {
      try {
        deps.applyResult({ itemIds: consumed });
      } catch (error) {
        deps.log.error({ scope: 'fusion', event: 'run.apply_failed', runId, error: String(error) });
      }
    }
    try {
      const read = deps.requestReadNow();
      if (!read.ok) deps.log.warn({ scope: 'fusion', event: 'run.read_now_refused', runId, reason: read.reason });
    } catch (error) {
      deps.log.error({ scope: 'fusion', event: 'run.read_now_failed', runId, error: String(error) });
    }
  }

  async function run(
    runId: string,
    session: WriteSession,
    groups: readonly { itemIds: readonly string[] }[],
  ): Promise<void> {
    const started = deps.now();
    const results: FusionGroupResult[] = [];
    const consumed: string[] = [];
    let stop: FusionStopReason = 'complete';
    let fused = 0;

    try {
      for (let index = 0; index < groups.length; index += 1) {
        if (isCancelled()) {
          stop = 'cancelled';
          break;
        }
        if (index > 0) {
          // Same humanised cadence as a forge roll: 700–2500 ms normally and an occasional
          // 4–12 s pause, on top of the gate's own 1.5 s write gap. A burst of fusions should
          // look like a person using the ritual, not a script emptying the bag.
          const gapMs = deps.gate.nextForgeDelayMs(random);
          if (gapMs > 0 && deps.sleep !== undefined) await deps.sleep(gapMs);
          if (isCancelled()) {
            stop = 'cancelled';
            break;
          }
        }

        const group = groups[index];
        if (group === undefined) break;
        const called = await callGroup(runId, session, group.itemIds);
        const result: FusionGroupResult = { index, itemIds: [...group.itemIds], result: called.result };
        results.push(result);

        deps.log.info({ scope: 'fusion', event: 'run.group', runId, index, ...describe(called.result) });
        try {
          deps.emit({
            type: 'step',
            runId,
            index,
            total: groups.length,
            itemIds: result.itemIds,
            result: result.result,
          });
        } catch (error) {
          deps.log.error({ scope: 'fusion', event: 'run.emit_failed', runId, error: String(error) });
        }

        if (called.result.status === 'fused') {
          fused += 1;
          consumed.push(...group.itemIds);
          continue;
        }
        stop = called.stop ?? 'error';
        break;
      }
    } catch (error) {
      deps.log.error({ scope: 'fusion', event: 'run.failed', runId, error: String(error) });
      stop = 'error';
    } finally {
      settle(runId, consumed);
      deps.writerLock.release('fusion');
      activeRunId = null;
      cancelRequested = false;
      const durationMs = Math.max(0, deps.now() - started);
      deps.log.info({
        scope: 'fusion',
        event: 'run.finished',
        runId,
        groups: groups.length,
        fused,
        stop,
        durationMs,
      });
      try {
        deps.emit({
          type: 'done',
          runId,
          result: { stop, groups: groups.length, fused, results, durationMs },
        });
      } catch (error) {
        deps.log.error({ scope: 'fusion', event: 'run.emit_failed', runId, error: String(error) });
      }
    }
  }

  return {
    start(request: unknown) {
      if (!isFusionStartRequest(request)) return refuse('bad_request');
      if (request.groups.length > FUSION_RUN_MAX_GROUPS) return refuse('too_many_groups');
      if (activeRunId !== null || deps.writerLock.holder !== null) return refuse('busy');
      if (deps.accountSource() === 'fixture') return refuse('offline');

      const items = buildInventoryView(deps.currentItems() ?? []).items;
      const byId = new Map(items.map((item) => [item.id, item]));
      for (const group of request.groups) {
        const reason = refusalFor(fusionGroupProblem(byId, group.itemIds));
        if (reason !== null) return refuse(reason);
      }

      const consent = deps.consentStore.read();
      if (!isGranted(consent)) return refuse('not_consented');
      if (!deps.isGameRunning()) return refuse('game_not_running');

      const token = deps.readToken(consent);
      if (!token.ok) return refuse('token_unavailable');

      let session: WriteSession;
      try {
        session = grantWriteSession(grantSession(consent, { accountId: token.accountId, token: token.token }), deps.settings());
      } catch (error) {
        if (error instanceof WriteNotEnabledError) return refuse('writes_disabled');
        throw error;
      }

      sequence += 1;
      const runId = `${String(deps.now())}-${String(sequence)}`;
      const groups = request.groups.map((group) => ({ itemIds: [...group.itemIds] }));
      if (!deps.writerLock.acquire('fusion')) return refuse('busy');
      activeRunId = runId;
      cancelRequested = false;
      deps.log.info({ scope: 'fusion', event: 'run.started', runId, groups: groups.length });
      void run(runId, session, groups).catch((error: unknown) => {
        deps.log.error({ scope: 'fusion', event: 'run.emit_failed', runId, error: String(error) });
      });
      return { ok: true, runId };
    },

    stop(runId: string) {
      if (activeRunId === null || activeRunId !== runId) return false;
      cancelRequested = true;
      return true;
    },

    isRunning() {
      return activeRunId !== null;
    },
  };
}
