import { describe, expect, it } from 'vitest';
import type { Context, EffectiveDeltas, HeroSheet } from '@bombfarm/domain/model';
import { ZERO_PTS } from '@bombfarm/domain/planner-constants';
import { allocateAvailablePointsDps, availablePointsBudget } from '@bombfarm/domain/team-plan';

const effective: HeroSheet = {
  rarity: 'Raro',
  attack: 100,
  energy: 100,
  speed: 50,
  critChance: 5,
  critDmg: 50,
  penetration: 1,
  cdr: 1,
  attackPerPoint: 10,
  energyPerPoint: 8,
};

const effectiveDelta: EffectiveDeltas = {
  attack: 10,
  energy: 8,
  speed: 1,
  critChance: 0.5,
  critDmg: 5,
  penetration: 0.2,
  cdr: 0.2,
  luck: 0.5,
};

const context: Context = {
  restSeconds: 60,
  mitigation: 0,
  blastRange: 1,
  ato: 1,
  drainMult: 1,
};

function basePts() {
  const pts = ZERO_PTS();
  pts.attack = 10;
  pts.energy = 5;
  return pts;
}

describe('availablePointsBudget', () => {
  it('is level minus every spent point, including Luck', () => {
    expect(availablePointsBudget(basePts(), 30)).toBe(15);
  });

  it('is zero when every point is spent, and never negative', () => {
    expect(availablePointsBudget(basePts(), 15)).toBe(0);
    expect(availablePointsBudget(basePts(), 10)).toBe(0);
    expect(availablePointsBudget(basePts(), Number.NaN)).toBe(0);
  });
});

describe('allocateAvailablePointsDps', () => {
  it('only adds points, spends at most the banked budget, and never touches Luck', () => {
    const pts = basePts();
    const result = allocateAvailablePointsDps({ pts, level: 30, effective, effectiveDelta, context });

    expect(result.budget).toBe(15);
    expect(result.placed).toBeGreaterThan(0);
    expect(result.placed).toBeLessThanOrEqual(result.budget);
    expect(result.unallocated).toBe(result.budget - result.placed);

    for (const key of Object.keys(pts) as (keyof typeof pts)[]) {
      expect(result.pts[key]).toBeGreaterThanOrEqual(pts[key]);
    }
    expect(result.pts.luck).toBe(pts.luck);
    expect(Object.values(result.pts).reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(30);
  });

  it('returns the current vector unchanged when no points are banked', () => {
    const pts = basePts();
    const result = allocateAvailablePointsDps({ pts, level: 15, effective, effectiveDelta, context });
    expect(result.budget).toBe(0);
    expect(result.placed).toBe(0);
    expect(result.pts).toEqual(pts);
  });

  it('stops before spending a point that buys no DPS', () => {
    const pts = basePts();
    const capped: HeroSheet = {
      ...effective,
      critChance: 100,
      attackPerPoint: 0,
      energyPerPoint: 0,
    };
    const noGain: EffectiveDeltas = {
      attack: 0,
      energy: 0,
      speed: 0,
      critChance: 0,
      critDmg: 0,
      penetration: 0,
      cdr: 0,
      luck: 0,
    };
    const result = allocateAvailablePointsDps({
      pts,
      level: 30,
      effective: capped,
      effectiveDelta: noGain,
      context,
    });
    expect(result.placed).toBe(0);
    expect(result.unallocated).toBe(result.budget);
  });
});
