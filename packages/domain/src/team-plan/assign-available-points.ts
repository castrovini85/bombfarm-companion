/**
 * Add-only stat-point allocation: spend only the points the game has already granted and the
 * hero has not placed yet. The budget is `max(0, level - spent)`, so the result is add-only by
 * construction and never needs a respec.
 *
 * Two entry points share the rankers the rest of the planner already uses:
 * - `allocateAvailablePointsDps` — per-hero `greedyWalk` over the DPS ranker (`gateClear`/`pvp`).
 * - `allocateAvailablePointsForFarmObjective` — a joint greedy over the farm ranker, because farm
 *   gold is a squad rate and one hero's point changes what every other hero's points are worth.
 *
 * Pure: same arguments, same result, no clock and no module-level mutable state.
 */
import { budgetOf, greedyWalk, REOPT_GATE_MAX_EVALUATIONS } from '../points-reopt-core';
import { sustainedDps, type BattleField, type Context, type EffectiveDeltas, type HeroSheet } from '../model';
import type { SheetKey } from '../planner-constants';
import { rankNextPointForFarm } from '../farm-point-rank';
import type { HeroFarmBasis } from '../farm-rate';
import type { SquadFarmAccount } from '../farm-rate';
import type { EconomyBoost, ReturnBonusMode } from '../farm-rate';
import type { FarmObjective } from '../farm-optimize-objective';
import type { PointAlloc } from '../gear/types';
import type { TeamPlanFarmObjective } from './types';

export type AvailablePointsAllocation = {
  pts: PointAlloc;
  budget: number;
  placed: number;
  unallocated: number;
  gainPct: number;
  evaluations: number;
  budgetExhausted: boolean;
};

/** `level - spent`, Luck included; never negative. The whole definition of "available points". */
export function availablePointsBudget(pts: PointAlloc, level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.floor(level) - budgetOf(pts));
}

export type AvailablePointsDpsInput = {
  pts: PointAlloc;
  level: number;
  effective: HeroSheet;
  effectiveDelta: EffectiveDeltas;
  context: Context;
  evaluationBudget?: number;
};

/** Spend only banked points into the best DPS stats; Luck is never a target. */
export function allocateAvailablePointsDps(input: AvailablePointsDpsInput): AvailablePointsAllocation {
  const budget = availablePointsBudget(input.pts, input.level);
  if (budget <= 0) {
    return {
      pts: { ...input.pts },
      budget: 0,
      placed: 0,
      unallocated: 0,
      gainPct: 0,
      evaluations: 1,
      budgetExhausted: false,
    };
  }

  const startScore = sustainedDps(input.effective, input.context);
  const walked = greedyWalk(
    input.pts,
    startScore,
    budget,
    input.effective,
    input.pts,
    input.effectiveDelta,
    input.context,
    input.evaluationBudget ?? REOPT_GATE_MAX_EVALUATIONS,
  );

  return {
    pts: walked.pts,
    budget,
    placed: budget - walked.unallocated,
    unallocated: walked.unallocated,
    gainPct: startScore > 0 ? (walked.score / startScore - 1) * 100 : 0,
    evaluations: walked.evaluations + 1,
    budgetExhausted: walked.budgetExhausted,
  };
}

export type AvailablePointsJointInput = {
  bases: readonly HeroFarmBasis[];
  account: SquadFarmAccount;
  objective: FarmObjective | null;
  ptsByHeroId: Readonly<Record<string, PointAlloc>>;
  budgetsByHeroId: Readonly<Record<string, number>>;
  maxPhase?: number | null;
  pinnedPhase?: number | null;
  ignoreFieldCrowding?: boolean;
  returnBonus?: ReturnBonusMode;
  pass?: boolean;
  boost?: EconomyBoost | undefined;
  field?: BattleField;
  evaluationBudget: number;
};

export type AvailablePointsJointResult = {
  ptsByHeroId: Record<string, PointAlloc>;
  placed: number;
  unallocated: number;
  evaluations: number;
  budgetExhausted: boolean;
};

/**
 * Joint add-only farm greedy. Each step ranks every hero that still has banked points and takes
 * the single best positive (hero, stat) pair, so the squad rate — not one hero's rate — decides.
 * Bounded by `evaluationBudget`; the remainder is reported, never silently dropped.
 */
export function allocateAvailablePointsJoint(input: AvailablePointsJointInput): AvailablePointsJointResult {
  const current: Record<string, PointAlloc> = { ...input.ptsByHeroId };
  for (const basis of input.bases) {
    if (current[basis.heroId] === undefined) current[basis.heroId] = { ...basis.pts };
  }

  const remaining: Record<string, number> = {};
  let totalBudget = 0;
  for (const basis of input.bases) {
    const budget = Math.max(0, Math.floor(input.budgetsByHeroId[basis.heroId] ?? 0));
    remaining[basis.heroId] = budget;
    totalBudget += budget;
  }

  if (input.evaluationBudget <= 0 || totalBudget <= 0 || input.bases.length === 0) {
    return {
      ptsByHeroId: current,
      placed: 0,
      unallocated: totalBudget,
      evaluations: 0,
      budgetExhausted: input.evaluationBudget <= 0,
    };
  }

  let evaluations = 0;
  let placed = 0;
  let exhausted = false;

  while (placed < totalBudget) {
    let best: { heroId: string; stat: SheetKey; gainPct: number } | null = null;

    for (const basis of input.bases) {
      if ((remaining[basis.heroId] ?? 0) <= 0) continue;
      const rank = rankNextPointForFarm({
        bases: input.bases,
        account: input.account,
        heroId: basis.heroId,
        objective: input.objective,
        maxPhase: input.maxPhase,
        pinnedPhase: input.pinnedPhase,
        ignoreFieldCrowding: input.ignoreFieldCrowding,
        returnBonus: input.returnBonus,
        pass: input.pass,
        boost: input.boost,
        field: input.field,
        currentPtsByHeroId: new Map(Object.entries(current)),
      });
      evaluations += rank.evaluations;
      if (evaluations >= input.evaluationBudget) {
        exhausted = true;
        break;
      }
      const top = rank.rows?.[0];
      if (top && top.gainPct > 0 && (best === null || top.gainPct > best.gainPct)) {
        best = { heroId: basis.heroId, stat: top.stat, gainPct: top.gainPct };
      }
    }

    if (exhausted || best === null) break;
    const heroPts = current[best.heroId];
    current[best.heroId] = { ...heroPts, [best.stat]: heroPts[best.stat] + 1 };
    remaining[best.heroId] -= 1;
    placed += 1;
  }

  return {
    ptsByHeroId: current,
    placed,
    unallocated: totalBudget - placed,
    evaluations,
    budgetExhausted: exhausted,
  };
}

export type AvailablePointsFarmObjectiveInput = {
  objective: TeamPlanFarmObjective;
  bases: readonly HeroFarmBasis[];
  ptsByHeroId: Readonly<Record<string, PointAlloc>>;
  budgetsByHeroId: Readonly<Record<string, number>>;
  evaluationBudget: number;
};

/** The farm-objective wrapper: carries the plan's own phase/field options into the joint greedy. */
export function allocateAvailablePointsForFarmObjective(
  input: AvailablePointsFarmObjectiveInput,
): AvailablePointsJointResult {
  const phase = input.objective.phaseOptions;
  return allocateAvailablePointsJoint({
    bases: input.bases,
    account: input.objective.account,
    objective: input.objective.rateObjective,
    ptsByHeroId: input.ptsByHeroId,
    budgetsByHeroId: input.budgetsByHeroId,
    maxPhase: phase.maxPhase,
    pinnedPhase: phase.pinnedPhase,
    ignoreFieldCrowding: phase.ignoreFieldCrowding,
    returnBonus: phase.returnBonus,
    pass: phase.pass,
    boost: phase.boost,
    field: phase.field,
    evaluationBudget: input.evaluationBudget,
  });
}
