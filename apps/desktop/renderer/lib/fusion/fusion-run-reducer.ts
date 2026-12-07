import type {
  FusionDoneEvent,
  FusionRunResult,
  FusionStartReason,
  FusionStepEvent,
} from '@bombfarm/contracts';

export type FusionRunState =
  | { readonly status: 'idle' }
  | { readonly status: 'starting' }
  | {
      readonly status: 'running';
      readonly runId: string;
      readonly groups: readonly (readonly string[])[];
      readonly steps: readonly FusionStepEvent[];
    }
  | {
      readonly status: 'result';
      readonly runId: string | null;
      readonly groups: readonly (readonly string[])[];
      readonly steps: readonly FusionStepEvent[];
      readonly result: FusionRunResult | null;
      readonly startRefused: FusionStartReason | null;
    };

export type FusionRunAction =
  | { readonly kind: 'starting' }
  | { readonly kind: 'began'; readonly runId: string; readonly groups: readonly (readonly string[])[] }
  | { readonly kind: 'start-refused'; readonly reason: FusionStartReason }
  | { readonly kind: 'step'; readonly event: FusionStepEvent }
  | { readonly kind: 'done'; readonly event: FusionDoneEvent }
  | { readonly kind: 'dismiss' };

export const IDLE_FUSION_RUN: FusionRunState = { status: 'idle' };

export function fusionRunReducer(state: FusionRunState, action: FusionRunAction): FusionRunState {
  switch (action.kind) {
    case 'starting':
      return state.status === 'starting' || state.status === 'running' ? state : { status: 'starting' };
    case 'began':
      return { status: 'running', runId: action.runId, groups: action.groups, steps: [] };
    case 'start-refused':
      return {
        status: 'result',
        runId: null,
        groups: [],
        steps: [],
        result: null,
        startRefused: action.reason,
      };
    case 'step':
      return state.status === 'running' ? { ...state, steps: [...state.steps, action.event] } : state;
    case 'done':
      return {
        status: 'result',
        runId: action.event.runId,
        groups:
          state.status === 'running' || state.status === 'result' ? state.groups : [],
        steps: state.status === 'running' || state.status === 'result' ? state.steps : [],
        result: action.event.result,
        startRefused: null,
      };
    case 'dismiss':
      return state.status === 'result' ? IDLE_FUSION_RUN : state;
  }
}

export function isFusing(state: FusionRunState): boolean {
  return state.status === 'starting' || state.status === 'running';
}

export function justSettled(previous: FusionRunState['status'], next: FusionRunState['status']): boolean {
  return previous !== 'result' && next === 'result';
}
