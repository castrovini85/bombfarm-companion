import type { AccountSource, FusionStartReason, FusionStopReason } from '@bombfarm/contracts';
import { sub, type Copy } from '../../lib/copy';
import { forgeStartRefusalText } from '../forge/forge-labels';

export type FusionButtonReason = 'running' | 'result' | 'forge' | 'fixture' | 'switch-off' | 'none' | 'ready';

export function fusionButtonReason(input: {
  accountSource: AccountSource | null;
  forgeWritesEnabled: boolean;
  fusing: boolean;
  resulting: boolean;
  forgeBusy: boolean;
  groups: number;
}): FusionButtonReason {
  if (input.fusing) return 'running';
  if (input.resulting) return 'result';
  if (input.forgeBusy) return 'forge';
  if (input.accountSource === 'fixture') return 'fixture';
  if (!input.forgeWritesEnabled) return 'switch-off';
  if (input.groups === 0) return 'none';
  return 'ready';
}

export function fusionReasonText(reason: FusionButtonReason, t: Copy): string {
  switch (reason) {
    case 'running':
      return t.fusionReasonRunning;
    case 'result':
      return t.fusionReasonResult;
    case 'forge':
      return t.fusionReasonForge;
    case 'fixture':
      return t.fusionReasonFixture;
    case 'switch-off':
      return sub(t.fusionReasonSwitchOff, { switch: t.settingsForgeWritesLabel });
    case 'none':
      return t.fusionReasonNoGroups;
    case 'ready':
      return t.fusionReasonReady;
  }
}

export function fusionStartRefusalText(reason: FusionStartReason, t: Copy): string {
  switch (reason) {
    case 'busy':
      return forgeStartRefusalText('busy', t);
    case 'offline':
      return t.fusionReasonFixture;
    case 'bad_request':
      return t.fusionStartBadRequest;
    case 'not_consented':
      return t.fusionStartNotConsented;
    case 'game_not_running':
      return t.fusionStartGameNotRunning;
    case 'token_unavailable':
      return forgeStartRefusalText('token_unavailable', t);
    case 'writes_disabled':
      return sub(t.fusionReasonSwitchOff, { switch: t.settingsForgeWritesLabel });
    case 'unknown_item':
      return t.fusionStartUnknownItem;
    case 'blocked_item':
      return t.fusionStartBlockedItem;
    case 'mixed_group':
      return t.fusionStartMixedGroup;
    case 'bad_group_size':
      return t.fusionStartBadGroupSize;
    case 'too_many_groups':
      return t.fusionStartTooManyGroups;
    case 'unavailable':
      return forgeStartRefusalText('unavailable', t);
  }
}

export function fusionStopText(stop: FusionStopReason, t: Copy, refusedCode?: string): string {
  switch (stop) {
    case 'complete':
      return '';
    case 'cancelled':
      return t.fusionResultCancelled;
    case 'refused':
      return refusedCode === undefined ? t.fusionResultRefusedNoCode : sub(t.fusionResultRefused, { code: refusedCode });
    case 'cooldown':
      return t.deconstructFailedCooldown;
    case 'session':
      return t.deconstructFailedSession;
    case 'network':
      return t.deconstructFailedNetwork;
    case 'error':
      return t.deconstructFailedError;
  }
}
