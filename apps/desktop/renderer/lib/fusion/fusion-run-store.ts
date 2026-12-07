/**
 * Held for the window, not one mount of the page: the shell unmounts a tab the player leaves, and
 * a run that settles meanwhile would never be seen. The writer queue is paused like a deconstruct
 * burn; a fusion run is longer, so the pause lasts until its final event.
 */
import { useEffect, useState } from 'react';
import { isFusionEvent, type FusionEvent } from '@bombfarm/contracts';
import { forgeQueuePort, type ForgeQueuePort } from '../forge/forge-queue-store';
import { createLazySingleton, createSharedStore } from '../shared-store';
import {
  fusionRunReducer,
  IDLE_FUSION_RUN,
  isFusing,
  type FusionRunAction,
  type FusionRunState,
} from './fusion-run-reducer';

type Bridge = NonNullable<Window['bfc']>;

export interface FusionRunStoreDeps {
  readonly bridge: Bridge | null;
  readonly queue: ForgeQueuePort;
}

export interface FusionRunStore {
  readonly getState: () => FusionRunState;
  readonly subscribe: (listener: (state: FusionRunState) => void) => () => void;
  readonly start: () => void;
  readonly fuse: (groups: readonly (readonly string[])[]) => void;
  readonly stop: () => void;
  readonly dismiss: () => void;
}

export function createFusionRunStore(deps: FusionRunStoreDeps): FusionRunStore {
  let send: ((action: FusionRunAction) => void) | null = null;
  let queuePaused = false;
  let awaitingStart = false;
  let pending: FusionEvent[] = [];

  function applyEvent(event: FusionEvent): void {
    send?.(event.type === 'step' ? { kind: 'step', event } : { kind: 'done', event });
    if (event.type === 'done') resumeQueue();
  }

  const store = createSharedStore<FusionRunState, FusionRunAction>({
    initial: IDLE_FUSION_RUN,
    accept: fusionRunReducer,
    connect: (dispatch) => {
      send = dispatch;
      if (!deps.bridge) return;
      deps.bridge.on('fusion:event', (event: FusionEvent) => {
        if (!isFusionEvent(event)) return;
        // The service starts the run before the invoke reply lands. A fast group can finish
        // first; hold its events until `began` has made the run current, or the result is lost.
        if (awaitingStart) {
          pending.push(event);
          return;
        }
        applyEvent(event);
      });
    },
  });

  function resumeQueue(): void {
    if (!queuePaused) return;
    queuePaused = false;
    deps.queue.resume();
  }

  function request(groups: readonly (readonly string[])[]): void {
    const bridge = deps.bridge;
    if (!bridge) return;
    awaitingStart = true;
    bridge
      .invoke('fusion:start', { groups: groups.map((itemIds) => ({ itemIds: [...itemIds] })) })
      .then((result) => {
        if (result.ok) {
          send?.({ kind: 'began', runId: result.runId, groups });
          awaitingStart = false;
          const buffered = pending;
          pending = [];
          for (const event of buffered) applyEvent(event);
          return;
        }
        awaitingStart = false;
        pending = [];
        send?.({ kind: 'start-refused', reason: result.reason });
        resumeQueue();
      })
      .catch(() => {
        awaitingStart = false;
        pending = [];
        send?.({ kind: 'start-refused', reason: 'unavailable' });
        resumeQueue();
      });
  }

  return {
    getState: () => store.getState(),
    subscribe: (listener) => store.subscribe(listener),
    start: () => {
      store.start();
    },
    fuse: (groups) => {
      store.start();
      if (isFusing(store.getState()) || groups.length === 0) return;
      send?.({ kind: 'starting' });
      if (!deps.bridge) {
        send?.({ kind: 'start-refused', reason: 'unavailable' });
        return;
      }
      if (deps.queue.getState().status !== 'running') {
        request(groups);
        return;
      }
      deps.queue.pause();
      queuePaused = true;
      if (deps.queue.getState().active === null) {
        request(groups);
        return;
      }
      const unsubscribe = deps.queue.subscribe((next) => {
        if (next.active !== null) return;
        unsubscribe();
        request(groups);
      });
    },
    stop: () => {
      const state = store.getState();
      if (state.status !== 'running') return;
      void deps.bridge?.invoke('fusion:stop', state.runId);
    },
    dismiss: () => {
      store.start();
      send?.({ kind: 'dismiss' });
    },
  };
}

const sharedFusionRunStore = createLazySingleton(() =>
  createFusionRunStore({
    bridge: typeof window === 'undefined' ? null : ((window as unknown as { bfc?: Bridge }).bfc ?? null),
    queue: forgeQueuePort(),
  }),
);

export function useFusionRun(): FusionRunState {
  const [state, setState] = useState(() => sharedFusionRunStore().getState());
  useEffect(() => {
    const store = sharedFusionRunStore();
    const unsubscribe = store.subscribe(setState);
    setState(store.getState());
    store.start();
    return unsubscribe;
  }, []);
  return state;
}

export function startFusion(groups: readonly (readonly string[])[]): void {
  sharedFusionRunStore().fuse(groups);
}

export function stopFusion(): void {
  sharedFusionRunStore().stop();
}

export function dismissFusionRun(): void {
  sharedFusionRunStore().dismiss();
}
