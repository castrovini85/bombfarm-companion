import { describe, expect, it } from 'vitest';
import { teamPlanEn } from '../copy';
import { allowedChangesHint, availablePointsHint, ignoreCrowdingHint, optimizeAriaFor } from './setup-copy';

describe('optimizeAriaFor', () => {
  it('names points only when gear moves are not allowed', () => {
    expect(optimizeAriaFor(teamPlanEn, 'points')).toBe(teamPlanEn.teamPlanOptimizeAriaPoints);
  });

  it('names gear moves only when point resets are not allowed', () => {
    expect(optimizeAriaFor(teamPlanEn, 'gear')).toBe(teamPlanEn.teamPlanOptimizeAriaGear);
  });

  it('names both when neither is restricted', () => {
    expect(optimizeAriaFor(teamPlanEn, 'both')).toBe(teamPlanEn.teamPlanOptimizeAriaBoth);
  });

  it('names banked point spends when only available points may be placed', () => {
    expect(optimizeAriaFor(teamPlanEn, 'points', true)).toBe(teamPlanEn.teamPlanOptimizeAriaPointsAvailable);
    expect(optimizeAriaFor(teamPlanEn, 'both', true)).toBe(teamPlanEn.teamPlanOptimizeAriaBothAvailable);
    expect(optimizeAriaFor(teamPlanEn, 'gear', true)).toBe(teamPlanEn.teamPlanOptimizeAriaGear);
  });
});

describe('allowedChangesHint', () => {
  it('resolves each allowed-changes value to its own hint', () => {
    expect(allowedChangesHint(teamPlanEn, 'points')).toBe(teamPlanEn.teamPlanAllowedChangesHintPoints);
    expect(allowedChangesHint(teamPlanEn, 'gear')).toBe(teamPlanEn.teamPlanAllowedChangesHintGear);
    expect(allowedChangesHint(teamPlanEn, 'both')).toBe(teamPlanEn.teamPlanAllowedChangesHintBoth);
  });

  it('names banked point spends when only available points may be placed', () => {
    expect(allowedChangesHint(teamPlanEn, 'points', true)).toBe(
      teamPlanEn.teamPlanAllowedChangesHintPointsAvailable,
    );
    expect(allowedChangesHint(teamPlanEn, 'both', true)).toBe(
      teamPlanEn.teamPlanAllowedChangesHintBothAvailable,
    );
    expect(allowedChangesHint(teamPlanEn, 'gear', true)).toBe(teamPlanEn.teamPlanAllowedChangesHintGear);
  });
});

describe('ignoreCrowdingHint', () => {
  it('resolves on/off to their own hint', () => {
    expect(ignoreCrowdingHint(teamPlanEn, true)).toBe(teamPlanEn.teamPlanIgnoreCrowdingHintOn);
    expect(ignoreCrowdingHint(teamPlanEn, false)).toBe(teamPlanEn.teamPlanIgnoreCrowdingHintOff);
  });
});

describe('availablePointsHint', () => {
  it('resolves on/off to their own hint', () => {
    expect(availablePointsHint(teamPlanEn, true)).toBe(teamPlanEn.teamPlanAvailablePointsHintOn);
    expect(availablePointsHint(teamPlanEn, false)).toBe(teamPlanEn.teamPlanAvailablePointsHintOff);
  });
});
