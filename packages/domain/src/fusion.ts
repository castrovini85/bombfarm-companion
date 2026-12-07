import type { InventoryViewItem } from './inventory-view';

/**
 * Equipment fusion groups five items of the same item level and rarity. Nothing else is mixed:
 * not levels, not rarities, not slots. This module is only the rule set; the server remains the
 * final validator and the run stops on its refusal.
 */
export const FUSION_GROUP_SIZE = 5;

/** The run's own safety bound. The page reports the remaining complete groups and the user can
 *  start another run; this keeps one click from becoming an unbounded loop. */
export const FUSION_MAX_GROUPS = 50;

export type FusionBlockReason =
  | 'not_equipment'
  | 'equipped'
  | 'locked'
  | 'market'
  | 'has_gems'
  | 'export_locked';

export type FusionGroupProblem = 'bad_size' | 'missing' | 'blocked' | 'mixed';

export type FusionItemGroup = {
  readonly level: number;
  readonly rarityIdx: number;
  readonly items: readonly InventoryViewItem[];
};

export type FusionLevelSummary = {
  readonly level: number;
  readonly eligible: number;
  readonly groups: number;
  readonly leftover: number;
};

export type FusionPlan = {
  readonly rarityIdx: number;
  /** Complete groups after the run cap; each group is five disjoint items. */
  readonly groups: readonly FusionItemGroup[];
  /** Items left over in a level because that level has fewer than five eligible items. */
  readonly leftovers: readonly InventoryViewItem[];
  readonly levels: readonly FusionLevelSummary[];
  /** Complete groups the cap left for a later run. */
  readonly deferredGroups: number;
};

export type FusionPlanOptions = {
  readonly rarityIdx: number;
  /** Absent means every level of the selected rarity. */
  readonly levels?: readonly number[];
};

/** Why the game would not let this item enter a fusion, or `null` when the local filter accepts it. */
export function fusionBlockReason(item: InventoryViewItem): FusionBlockReason | null {
  if (item.kind !== 'equipment') return 'not_equipment';
  if (item.equipped) return 'equipped';
  if (item.locked) return 'locked';
  if (item.marketBlocked) return 'market';
  if (item.hasGems) return 'has_gems';
  if (item.exportLocked) return 'export_locked';
  return null;
}

export function fusionEligible(item: InventoryViewItem): boolean {
  return fusionBlockReason(item) === null;
}

/** Item ids are digit strings of unbounded length; shorter is smaller, equal lengths compare text. */
function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function countsFor(items: readonly InventoryViewItem[]): { groups: number; leftover: number } {
  return {
    groups: Math.floor(items.length / FUSION_GROUP_SIZE),
    leftover: items.length % FUSION_GROUP_SIZE,
  };
}

/** Every complete group for one rarity, optionally narrowed to specific levels. */
export function buildFusionPlan(items: readonly InventoryViewItem[], options: FusionPlanOptions): FusionPlan {
  const levels = options.levels === undefined ? null : new Set(options.levels);
  const byLevel = new Map<number, InventoryViewItem[]>();

  for (const item of items) {
    if (item.rarityIdx !== options.rarityIdx) continue;
    if (levels !== null && !levels.has(item.level)) continue;
    if (!fusionEligible(item)) continue;
    const bucket = byLevel.get(item.level);
    if (bucket === undefined) byLevel.set(item.level, [item]);
    else bucket.push(item);
  }

  const sortedLevels = [...byLevel.keys()].sort((a, b) => a - b);
  const allGroups: FusionItemGroup[] = [];
  const leftovers: InventoryViewItem[] = [];
  const summaries: FusionLevelSummary[] = [];

  for (const level of sortedLevels) {
    const levelItems = byLevel.get(level) ?? [];
    levelItems.sort((a, b) => compareIds(a.id, b.id));
    const counts = countsFor(levelItems);
    summaries.push({ level, eligible: levelItems.length, groups: counts.groups, leftover: counts.leftover });

    for (let index = 0; index < counts.groups * FUSION_GROUP_SIZE; index += FUSION_GROUP_SIZE) {
      allGroups.push({
        level,
        rarityIdx: options.rarityIdx,
        items: levelItems.slice(index, index + FUSION_GROUP_SIZE),
      });
    }
    leftovers.push(...levelItems.slice(counts.groups * FUSION_GROUP_SIZE));
  }

  const groups = allGroups.slice(0, FUSION_MAX_GROUPS);
  return {
    rarityIdx: options.rarityIdx,
    groups,
    leftovers,
    levels: summaries,
    deferredGroups: allGroups.length - groups.length,
  };
}

export type FusionRaritySummary = {
  readonly rarityIdx: number;
  readonly eligible: number;
  readonly groups: number;
  readonly leftover: number;
};

/** Rarities present in the bag, with how much fusion each would afford right now. */
export function fusionRarities(items: readonly InventoryViewItem[]): FusionRaritySummary[] {
  const byRarity = new Map<number, number>();
  for (const item of items) {
    if (!fusionEligible(item)) continue;
    byRarity.set(item.rarityIdx, (byRarity.get(item.rarityIdx) ?? 0) + 1);
  }
  return [...byRarity.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rarityIdx, eligible]) => ({
      rarityIdx,
      eligible,
      groups: Math.floor(eligible / FUSION_GROUP_SIZE),
      leftover: eligible % FUSION_GROUP_SIZE,
    }));
}

/**
 * Validates a group the renderer asked for against the account main holds. The renderer may only
 * choose a subset of one level/rarity, but it may never mix them, name a missing item, or include
 * an item the local filter blocks.
 */
export function fusionGroupProblem(
  byId: ReadonlyMap<string, InventoryViewItem>,
  itemIds: readonly string[],
): FusionGroupProblem | null {
  if (itemIds.length !== FUSION_GROUP_SIZE) return 'bad_size';
  if (new Set(itemIds).size !== itemIds.length) return 'bad_size';

  const items: InventoryViewItem[] = [];
  for (const id of itemIds) {
    const item = byId.get(id);
    if (item === undefined) return 'missing';
    if (!fusionEligible(item)) return 'blocked';
    items.push(item);
  }

  const first = items[0];
  if (first === undefined) return 'bad_size';
  for (const item of items) {
    if (item.level !== first.level || item.rarityIdx !== first.rarityIdx) return 'mixed';
  }
  return null;
}

/** The number of items a run would consume for a group count. */
export function fusionItemsConsumed(groups: number): number {
  return groups * FUSION_GROUP_SIZE;
}
