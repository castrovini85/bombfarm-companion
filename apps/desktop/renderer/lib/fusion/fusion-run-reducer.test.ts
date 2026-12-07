import { describe, expect, it } from 'vitest';
import type { FusionDoneEvent, FusionStepEvent } from '@bombfarm/contracts';
import {
  fusionRunReducer,
  IDLE_FUSION_RUN,
  isFusing,
  justSettled,
  type FusionRunState,
} from './fusion-run-reducer';

const ids = ['1', '2', '3', '4', '5'];
const step: FusionStepEvent = {
  type: 'step',
  runId: 'run-1',
  index: 0,
  total: 2,
  itemIds: ids,
  result: { status: 'fused' },
};
const done: FusionDoneEvent = {
  type: 'done',
  runId: 'run-1',
  result: { stop: 'complete', groups: 2, fused: 2, results: [], durationMs: 10 },
};

describe('fusionRunReducer', () => {
  it('moves from idle through starting and running', () => {
    const starting = fusionRunReducer(IDLE_FUSION_RUN, { kind: 'starting' });
    expect(starting).toEqual({ status: 'starting' });
    const running = fusionRunReducer(starting, {
      kind: 'began',
      runId: 'run-1',
      groups: [ids],
    });
    expect(running.status).toBe('running');
    expect(isFusing(running)).toBe(true);
  });

  it('appends steps and keeps a result with the run totals', () => {
    const running: FusionRunState = { status: 'running', runId: 'run-1', groups: [ids, ids], steps: [] };
    const withStep = fusionRunReducer(running, { kind: 'step', event: step });
    expect(withStep.status === 'running' && withStep.steps).toHaveLength(1);
    const result = fusionRunReducer(withStep, { kind: 'done', event: done });
    expect(result.status).toBe('result');
    expect(result.status === 'result' && result.result).toEqual(done.result);
    expect(isFusing(result)).toBe(false);
    expect(justSettled('running', result.status)).toBe(true);
  });

  it('records a start refusal and clears it on dismiss', () => {
    const refused = fusionRunReducer(IDLE_FUSION_RUN, { kind: 'start-refused', reason: 'busy' });
    expect(refused).toMatchObject({ status: 'result', startRefused: 'busy', result: null });
    expect(fusionRunReducer(refused, { kind: 'dismiss' })).toEqual(IDLE_FUSION_RUN);
  });
});
