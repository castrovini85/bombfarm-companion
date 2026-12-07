import { describe, expect, it } from 'vitest';
import type {
  AccountReadResult,
  FusionEvent,
  FusionStartReason,
  FusionDoneEvent,
} from '@bombfarm/contracts';
import {
  SessionToken,
  createPacingGate,
  type ConsentRecord,
  type HttpRequest,
  type HttpResponse,
  type HttpWriteRequest,
  type HttpTransport,
  type PacingGate,
} from '@bombfarm/game-api';
import { consentRecord, grantedConsent } from '@bombfarm/game-api/test-fixtures';
import { createWriterLock } from '../apply/writer-lock.js';
import type { FusionAccountPatch } from './fusion-account-patch.js';
import { createFusionService, type FusionServiceDeps } from './fusion-service.js';

const GRANTED = grantedConsent('2026-11-30T10:00:00.000Z');

function rawGear(id: string, level = 80, rarity = 1, overrides: Record<string, unknown> = {}) {
  return {
    id,
    def_id: 'glacier_calca',
    set: 'glacier',
    rarity,
    category: 0,
    level,
    stats: [],
    power: 100,
    essence_value: 10,
    upgrade: 0,
    tradable: true,
    market_state: 0,
    locked: false,
    equipped_on: null,
    in_stash: false,
    ...overrides,
  };
}

const ROWS = Array.from({ length: 10 }, (_, index) => rawGear(String(index + 1)));
const REQUEST = {
  groups: [
    { itemIds: ['1', '2', '3', '4', '5'] },
    { itemIds: ['6', '7', '8', '9', '10'] },
  ],
};

type Reply = { status: number; body: string; hold?: boolean } | { throws: string };

function scriptedTransport(script: Reply[]) {
  const calls: (HttpRequest | HttpWriteRequest)[] = [];
  const pending: (() => void)[] = [];
  const transport: HttpTransport = (req) => {
    calls.push(req);
    const reply = script.shift();
    if (!reply) throw new Error(`no scripted reply for call ${String(calls.length)}`);
    if ('throws' in reply) return Promise.reject(new Error(reply.throws));
    const response: HttpResponse = { status: reply.status, body: reply.body };
    if (reply.hold !== true) return Promise.resolve(response);
    return new Promise((resolve) => {
      pending.push(() => {
        resolve(response);
      });
    });
  };
  return {
    transport,
    calls,
    release() {
      for (const settle of pending.splice(0)) settle();
    },
    pendingCount: () => pending.length,
  };
}

function immediateGate(): PacingGate {
  return createPacingGate({ now: () => 0, sleep: () => Promise.resolve() });
}

function harness(overrides: Partial<FusionServiceDeps> & { script?: Reply[]; consent?: ConsentRecord } = {}) {
  const wire = scriptedTransport(overrides.script ?? [{ status: 200, body: '{}' }, { status: 200, body: '{}' }]);
  const events: FusionEvent[] = [];
  const applied: FusionAccountPatch[] = [];
  const logs: Record<string, unknown>[] = [];
  const reads: AccountReadResult[] = [];
  const gate = overrides.gate ?? immediateGate();
  const writerLock = overrides.writerLock ?? createWriterLock();
  let clock = 1_000;
  const deps: FusionServiceDeps = {
    consentStore: { read: () => overrides.consent ?? GRANTED },
    readToken: () => ({ ok: true, accountId: '486', token: SessionToken.create('sentinel-fusion-do-not-leak'), mtimeMs: 1 }),
    settings: () => ({ forgeWritesEnabled: true }),
    transport: wire.transport,
    gate,
    accountSource: () => 'server',
    isGameRunning: () => true,
    currentItems: () => ROWS,
    applyResult: (patch) => applied.push(patch),
    writerLock,
    requestReadNow: () => {
      const result: AccountReadResult = { ok: true };
      reads.push(result);
      return result;
    },
    emit: (event) => events.push(event),
    log: {
      info: (record) => logs.push(record),
      warn: (record) => logs.push(record),
      error: (record) => logs.push(record),
    },
    now: () => (clock += 10),
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    ...overrides,
  };
  const service = createFusionService(deps);
  return { service, wire, events, applied, logs, reads, gate, writerLock };
}

async function untilDone(events: FusionEvent[]): Promise<FusionDoneEvent> {
  for (let spin = 0; spin < 300; spin++) {
    const done = events.find((event): event is FusionDoneEvent => event.type === 'done');
    if (done) return done;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('the run never finished');
}

async function settled(h: ReturnType<typeof harness>, request: unknown = REQUEST): Promise<FusionDoneEvent> {
  const started = h.service.start(request);
  if (!started.ok) throw new Error(`did not start: ${started.reason}`);
  return untilDone(h.events);
}

function heldBy(owner: string) {
  const lock = createWriterLock();
  lock.acquire(owner);
  return lock;
}

describe('fusion refusals', () => {
  const FAULTS: { reason: FusionStartReason; overrides: Partial<FusionServiceDeps> & { consent?: ConsentRecord } }[] = [
    { reason: 'busy', overrides: { writerLock: heldBy('apply') } },
    { reason: 'offline', overrides: { accountSource: () => 'fixture' } },
    { reason: 'unknown_item', overrides: { currentItems: () => [] } },
    { reason: 'not_consented', overrides: { consent: consentRecord({ decision: 'declined' }) } },
    { reason: 'game_not_running', overrides: { isGameRunning: () => false } },
    { reason: 'token_unavailable', overrides: { readToken: () => ({ ok: false, reason: 'not_found' }) } },
    { reason: 'writes_disabled', overrides: { settings: () => ({ forgeWritesEnabled: false }) } },
  ];

  it('answers each reason on its own, sends nothing, and leaves no lock behind', () => {
    for (const { reason, overrides } of FAULTS) {
      const h = harness(overrides);
      const before = h.writerLock.holder;
      expect(h.service.start(REQUEST), reason).toEqual({ ok: false, reason });
      expect(h.wire.calls, reason).toHaveLength(0);
      expect(h.service.isRunning(), reason).toBe(false);
      expect(h.writerLock.holder, reason).toBe(before);
    }
  });

  it('refuses malformed groups and groups that mix levels, rarities, blocked items, or unknown items', () => {
    expect(harness().service.start({ groups: [{ itemIds: ['1', '2', '3', '4'] }] })).toEqual({
      ok: false,
      reason: 'bad_request',
    });
    const mixedRows = [...ROWS.slice(0, 5), rawGear('6', 81), ...ROWS.slice(6)];
    expect(
      harness({ currentItems: () => mixedRows }).service.start({ groups: [{ itemIds: ['1', '2', '3', '4', '6'] }] }),
    ).toEqual({ ok: false, reason: 'mixed_group' });
    expect(
      harness({ currentItems: () => [{ ...rawGear('1'), locked: true }, ...ROWS.slice(1)] }).service.start({
        groups: [{ itemIds: ['1', '2', '3', '4', '5'] }],
      }),
    ).toEqual({ ok: false, reason: 'blocked_item' });
    expect(
      harness().service.start({ groups: [{ itemIds: ['1', '2', '3', '4', '999'] }] }),
    ).toEqual({ ok: false, reason: 'unknown_item' });
  });
});

describe('a fusion run', () => {
  it('sends one fuse POST per group with five ids, a request id, no body, then reads once', async () => {
    const h = harness();
    const done = await settled(h);

    expect(h.wire.calls).toHaveLength(2);
    expect(h.wire.calls[0]?.method).toBe('POST');
    expect(h.wire.calls[0]?.host).toBe('app.bombfarm.net');
    expect(h.wire.calls[0]?.path).toMatch(
      /^\/item\/fuse\?account_id=486&items=1,2,3,4,5&request_id=c\d+-1-500000$/,
    );
    expect(h.wire.calls[0]?.headers['Content-Length']).toBe('0');
    expect(h.wire.calls[1]?.path).toMatch(/items=6,7,8,9,10&request_id=c\d+-2-/);
    expect(done.result).toMatchObject({ stop: 'complete', groups: 2, fused: 2 });
    expect(h.events.filter((event) => event.type === 'step')).toHaveLength(2);
    expect(h.applied).toEqual([{ itemIds: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] }]);
    expect(h.reads).toHaveLength(1);
    expect(h.writerLock.holder).toBeNull();
    expect(JSON.stringify(h.logs)).not.toContain('sentinel-fusion-do-not-leak');
  });

  it('stops on the first refusal, applies only the groups already fused, and reads once', async () => {
    const h = harness({ script: [{ status: 200, body: '{}' }, { status: 400, body: '{"error":"ITEM_EQUIPPED"}' }] });
    const done = await settled(h);

    expect(h.wire.calls).toHaveLength(2);
    expect(done.result.stop).toBe('refused');
    expect(done.result.fused).toBe(1);
    expect(done.result.results).toHaveLength(2);
    expect(h.applied).toEqual([{ itemIds: ['1', '2', '3', '4', '5'] }]);
    expect(h.reads).toHaveLength(1);
    expect(h.writerLock.holder).toBeNull();
  });

  it('never retries a group after a dropped connection', async () => {
    const h = harness({ script: [{ status: 200, body: '{}' }, { throws: 'socket hang up' }] });
    const done = await settled(h);

    expect(h.wire.calls).toHaveLength(2);
    expect(done.result.stop).toBe('network');
    expect(done.result.fused).toBe(1);
    expect(h.applied).toEqual([{ itemIds: ['1', '2', '3', '4', '5'] }]);
  });

  it('honours stop between groups and leaves the second group untouched', async () => {
    const h = harness({ script: [{ status: 200, body: '{}', hold: true }, { status: 200, body: '{}' }] });
    const started = h.service.start(REQUEST);
    if (!started.ok) throw new Error('did not start');
    for (let spin = 0; spin < 100 && h.wire.pendingCount() === 0; spin++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(h.service.stop(started.runId)).toBe(true);
    h.wire.release();
    const done = await untilDone(h.events);

    expect(h.wire.calls).toHaveLength(1);
    expect(done.result.stop).toBe('cancelled');
    expect(done.result.fused).toBe(1);
    expect(h.applied).toEqual([{ itemIds: ['1', '2', '3', '4', '5'] }]);
  });

  it('treats a 200 with no readable body as a fused group; the account read is the authority', async () => {
    const h = harness({ script: [{ status: 200, body: '' }] });
    const done = await settled(h, { groups: [REQUEST.groups[0]] });
    expect(done.result.stop).toBe('complete');
    expect(done.result.fused).toBe(1);
  });
});
