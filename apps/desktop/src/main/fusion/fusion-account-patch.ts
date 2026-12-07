import type { AccountPayload, SectionFidelity } from '@bombfarm/contracts';

export interface FusionAccountPatch {
  /** Items the server has already consumed in a fused group. */
  readonly itemIds: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Removes the fused input items from the held bag until the authoritative re-read arrives. Only
 * the items section is re-stamped; a fusion charges no gold or essence, and the new item is left
 * to the read that follows every run.
 */
export function patchAccountAfterFusion(payload: AccountPayload, patch: FusionAccountPatch, now: string): AccountPayload {
  const resolved: SectionFidelity = { status: 'resolved', capturedAt: now };
  const consumed = new Set(patch.itemIds);
  const items =
    payload.items === undefined
      ? undefined
      : payload.items.filter((row) => !(isRecord(row) && typeof row.id === 'string' && consumed.has(row.id)));
  const fidelity = payload.fidelity
    ? {
        ...payload.fidelity,
        ...(items === undefined ? {} : { items: resolved }),
      }
    : undefined;
  return { ...payload, items, fidelity };
}
