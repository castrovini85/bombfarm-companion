import { isFusionInjectRequest, type FusionEvent } from '@bombfarm/contracts';

/**
 * The smoke hook: scripted events through the real `fusion:event` seam, with no transport and no
 * account change. The caller decides whether it is honoured, exactly like the deconstruct injector.
 */
export interface FusionInjector {
  inject(payload: unknown): { ok: boolean };
}

export function createFusionInjector(deps: {
  honoured: () => boolean;
  emit: (event: FusionEvent) => void;
}): FusionInjector {
  return {
    inject(payload) {
      if (!deps.honoured() || !isFusionInjectRequest(payload)) return { ok: false };
      for (const event of payload.events) deps.emit(event);
      return { ok: true };
    },
  };
}
