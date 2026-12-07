'use client';

import { Switch } from '@bombfarm/ui';
import type { TeamPlanCopy } from '../copy';
import { availablePointsHint } from '../model/setup-copy';
import { SetupField } from './setup-field';

/**
 * The add-only point constraint. Sits beside Allowed changes and is only drawn when points are on
 * the table; a points-only plan with it off may still buy a respec, with it on it never can.
 */
export function AvailablePointsField({
  t,
  value,
  onChange,
}: {
  t: TeamPlanCopy;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <SetupField
      label={t.teamPlanAvailablePointsLabel}
      hint={availablePointsHint(t, value)}
      className="min-w-48 max-w-sm flex-1"
    >
      <span className="flex h-[34px] items-center">
        <Switch checked={value} onCheckedChange={onChange} aria-label={t.teamPlanAvailablePointsAria} />
      </span>
    </SetupField>
  );
}
