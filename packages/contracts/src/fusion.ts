/**
 * The equipment-fusion IPC seam. A run is a sequence of independent groups of five items; each
 * group is one POST and produces one server result. The renderer proposes groups, main validates
 * them against the account it holds, and the run stops on the first refusal.
 */

/** Equipment fusion always takes five items. The capture and the ritual UI agree. */
export const FUSION_GROUP_SIZE = 5;
/** One run's safety bound; the page reports any complete groups left for another run. */
export const FUSION_RUN_MAX_GROUPS = 50;

export interface FusionGroup {
  itemIds: string[];
}

export interface FusionStartRequest {
  groups: FusionGroup[];
}

export type FusionStartReason =
  | 'busy'
  | 'offline'
  | 'bad_request'
  | 'not_consented'
  | 'game_not_running'
  | 'token_unavailable'
  | 'writes_disabled'
  | 'unknown_item'
  | 'blocked_item'
  | 'mixed_group'
  | 'bad_group_size'
  | 'too_many_groups'
  | 'unavailable';

export type FusionStartResult = { ok: true; runId: string } | { ok: false; reason: FusionStartReason };

export type FusionStopReason = 'complete' | 'cancelled' | 'cooldown' | 'session' | 'refused' | 'network' | 'error';

export type FusionFailure = 'cooldown' | 'session' | 'network' | 'unreadable' | 'error';

export type FusionGroupOutcome =
  | { status: 'fused' }
  | { status: 'refused'; code: string }
  | { status: 'failed'; reason: FusionFailure };

export interface FusionGroupResult {
  index: number;
  itemIds: string[];
  result: FusionGroupOutcome;
}

export interface FusionStepEvent {
  type: 'step';
  runId: string;
  index: number;
  total: number;
  itemIds: string[];
  result: FusionGroupOutcome;
}

export interface FusionRunResult {
  stop: FusionStopReason;
  groups: number;
  fused: number;
  results: FusionGroupResult[];
  durationMs: number;
}

export interface FusionDoneEvent {
  type: 'done';
  runId: string;
  result: FusionRunResult;
}

export type FusionEvent = FusionStepEvent | FusionDoneEvent;

/** Test-only: scripted events replayed through the real `fusion:event` seam. */
export interface FusionInjectRequest {
  events: FusionEvent[];
}

const ITEM_ID = /^\d+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isItemIdList(value: unknown, exact: boolean): value is string[] {
  if (!Array.isArray(value)) return false;
  if (exact ? value.length !== FUSION_GROUP_SIZE : value.length === 0) return false;
  if (!value.every((entry) => typeof entry === 'string' && ITEM_ID.test(entry))) return false;
  return new Set(value).size === value.length;
}

function isFusionGroup(value: unknown): value is FusionGroup {
  return isRecord(value) && isItemIdList(value.itemIds, true);
}

export function isFusionStartRequest(value: unknown): value is FusionStartRequest {
  if (!isRecord(value) || !Array.isArray(value.groups)) return false;
  if (value.groups.length === 0 || value.groups.length > FUSION_RUN_MAX_GROUPS) return false;
  if (!value.groups.every(isFusionGroup)) return false;
  const seen = new Set<string>();
  for (const group of value.groups) {
    for (const id of group.itemIds) {
      if (seen.has(id)) return false;
      seen.add(id);
    }
  }
  return true;
}

const FAILURES: readonly FusionFailure[] = ['cooldown', 'session', 'network', 'unreadable', 'error'];
const STOPS: readonly FusionStopReason[] = ['complete', 'cancelled', 'cooldown', 'session', 'refused', 'network', 'error'];

function isGroupOutcome(value: unknown): value is FusionGroupOutcome {
  if (!isRecord(value)) return false;
  switch (value.status) {
    case 'fused':
      return true;
    case 'refused':
      return typeof value.code === 'string' && value.code.length > 0;
    case 'failed':
      return FAILURES.includes(value.reason as FusionFailure);
    default:
      return false;
  }
}

function isGroupResult(value: unknown): value is FusionGroupResult {
  return (
    isRecord(value) &&
    isNonNegativeInteger(value.index) &&
    isItemIdList(value.itemIds, true) &&
    isGroupOutcome(value.result)
  );
}

function isFusionEventValue(value: unknown): value is FusionEvent {
  if (!isRecord(value) || (value.type !== 'step' && value.type !== 'done')) return false;
  if (typeof value.runId !== 'string' || value.runId.length === 0) return false;
  if (value.type === 'step') {
    return (
      isNonNegativeInteger(value.index) &&
      isNonNegativeInteger(value.total) &&
      isItemIdList(value.itemIds, true) &&
      isGroupOutcome(value.result)
    );
  }
  if (!isRecord(value.result)) return false;
  return (
    STOPS.includes(value.result.stop as FusionStopReason) &&
    isNonNegativeInteger(value.result.groups) &&
    isNonNegativeInteger(value.result.fused) &&
    isNonNegativeInteger(value.result.durationMs) &&
    Array.isArray(value.result.results) &&
    (value.result.results as unknown[]).every(isGroupResult)
  );
}

export function isFusionEvent(value: unknown): value is FusionEvent {
  return isFusionEventValue(value);
}

export function isFusionInjectRequest(value: unknown): value is FusionInjectRequest {
  return isRecord(value) && Array.isArray(value.events) && value.events.every(isFusionEventValue);
}
