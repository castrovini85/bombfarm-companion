import { describe, expect, it } from 'vitest';
import {
  buildFusionPlan,
  FUSION_GROUP_SIZE,
  FUSION_MAX_GROUPS,
  fusionGroupProblem,
  fusionItemsConsumed,
  fusionRarities,
} from '@bombfarm/domain/fusion';
import { buildInventoryView, type InventoryViewItem } from '@bombfarm/domain/inventory-view';

type RawRow = Record<string, unknown>;

function rawGear(id: string, level: number, rarity: number, overrides: RawRow = {}): RawRow {
  return {
    id,
    def_id: 'glacier_calca',
    set: 'glacier',
    rarity,
    category: 0,
    level,
    stats: [],
    power: 100,
    essence_value: 10,
    upgrade: 0,
    tradable: true,
    market_state: 0,
    locked: false,
    equipped_on: null,
    in_stash: false,
    ...overrides,
  };
}

function itemsOf(rows: readonly RawRow[]): InventoryViewItem[] {
  return buildInventoryView([...rows]).items;
}

function byId(items: readonly InventoryViewItem[]): Map<string, InventoryViewItem> {
  return new Map(items.map((item) => [item.id, item]));
}

function ids(groups: readonly { items: readonly InventoryViewItem[] }[]): string[][] {
  return groups.map((group) => group.items.map((item) => item.id));
}

describe('buildFusionPlan', () => {
  it('groups exactly five same-level, same-rarity items and leaves the remainder', () => {
    const rows = Array.from({ length: 12 }, (_, index) => rawGear(String(index + 1), 80, 1));
    const plan = buildFusionPlan(itemsOf(rows), { rarityIdx: 1 });

    expect(plan.groups).toHaveLength(2);
    expect(plan.groups.every((group) => group.items.length === FUSION_GROUP_SIZE)).toBe(true);
    expect(plan.groups.flatMap((group) => group.items.map((item) => item.id))).toEqual(
      Array.from({ length: 10 }, (_, index) => String(index + 1)),
    );
    expect(plan.leftovers.map((item) => item.id)).toEqual(['11', '12']);
    expect(plan.levels).toEqual([{ level: 80, eligible: 12, groups: 2, leftover: 2 }]);
  });

  it('never mixes levels or rarities', () => {
    const rows = [
      ...Array.from({ length: 5 }, (_, index) => rawGear(String(index + 1), 80, 1)),
      ...Array.from({ length: 5 }, (_, index) => rawGear(String(index + 10), 81, 1)),
      ...Array.from({ length: 5 }, (_, index) => rawGear(String(index + 20), 80, 2)),
    ];
    const items = itemsOf(rows);
    const plan = buildFusionPlan(items, { rarityIdx: 1 });

    expect(plan.groups).toHaveLength(2);
    expect(plan.groups[0]?.level).toBe(80);
    expect(plan.groups[1]?.level).toBe(81);
    expect(plan.groups.every((group) => group.items.every((item) => item.rarityIdx === 1))).toBe(true);
    expect(plan.groups.every((group) => new Set(group.items.map((item) => item.level)).size === 1)).toBe(true);
  });

  it('can narrow to one level of the selected rarity', () => {
    const rows = [
      ...Array.from({ length: 5 }, (_, index) => rawGear(String(index + 1), 80, 1)),
      ...Array.from({ length: 5 }, (_, index) => rawGear(String(index + 10), 81, 1)),
    ];
    const plan = buildFusionPlan(itemsOf(rows), { rarityIdx: 1, levels: [81] });
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]?.level).toBe(81);
  });

  it('leaves a level with fewer than five items alone', () => {
    const plan = buildFusionPlan(itemsOf([1, 2, 3, 4].map((id) => rawGear(String(id), 80, 1))), { rarityIdx: 1 });
    expect(plan.groups).toHaveLength(0);
    expect(plan.leftovers).toHaveLength(4);
    expect(plan.levels[0]?.groups).toBe(0);
  });

  it('excludes equipped, locked, market, gemmed, export-locked, and non-equipment rows', () => {
    const rows = [
      rawGear('1', 80, 1),
      rawGear('2', 80, 1, { equipped_on: 'h1' }),
      rawGear('3', 80, 1, { locked: true }),
      rawGear('4', 80, 1, { market_state: 1 }),
      rawGear('5', 80, 1, { jewels: [1] }),
      rawGear('6', 80, 1, { export_lock_secs: 60 }),
      { id: '7', def_id: 'gem_ruby', category: 2, rarity: 1, level: 0 },
      rawGear('8', 80, 1),
      rawGear('9', 80, 1),
      rawGear('10', 80, 1),
      rawGear('12', 80, 1),
    ];
    const plan = buildFusionPlan(itemsOf(rows), { rarityIdx: 1 });
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0]?.items.map((item) => item.id)).toEqual(['1', '8', '9', '10', '12']);
  });

  it('is deterministic regardless of input order', () => {
    const rows = Array.from({ length: 10 }, (_, index) => rawGear(String(index + 1), 80, 1));
    const forward = buildFusionPlan(itemsOf(rows), { rarityIdx: 1 });
    const backward = buildFusionPlan(itemsOf([...rows].reverse()), { rarityIdx: 1 });
    expect(ids(forward.groups)).toEqual(ids(backward.groups));
  });

  it('caps one run and reports the complete groups left for later', () => {
    const rows = Array.from({ length: FUSION_GROUP_SIZE * (FUSION_MAX_GROUPS + 1) }, (_, index) =>
      rawGear(String(index + 1), 80, 1),
    );
    const plan = buildFusionPlan(itemsOf(rows), { rarityIdx: 1 });
    expect(plan.groups).toHaveLength(FUSION_MAX_GROUPS);
    expect(plan.deferredGroups).toBe(1);
    expect(fusionItemsConsumed(plan.groups.length)).toBe(FUSION_MAX_GROUPS * FUSION_GROUP_SIZE);
  });
});

describe('fusionRarities', () => {
  it('counts only eligible equipment and reports complete groups per rarity', () => {
    const rows = [
      ...Array.from({ length: 6 }, (_, index) => rawGear(String(index + 1), 80, 1)),
      ...Array.from({ length: 4 }, (_, index) => rawGear(String(index + 10), 80, 2)),
      rawGear('20', 80, 3, { locked: true }),
    ];
    expect(fusionRarities(itemsOf(rows))).toEqual([
      { rarityIdx: 1, eligible: 6, groups: 1, leftover: 1 },
      { rarityIdx: 2, eligible: 4, groups: 0, leftover: 4 },
    ]);
  });
});

describe('fusionGroupProblem', () => {
  const items = itemsOf([
    ...Array.from({ length: 6 }, (_, index) => rawGear(String(index + 1), 80, 1)),
    rawGear('10', 81, 1),
    rawGear('11', 80, 1, { equipped_on: 'h1' }),
  ]);

  it('accepts five same-level, same-rarity eligible items', () => {
    expect(fusionGroupProblem(byId(items), ['1', '2', '3', '4', '5'])).toBeNull();
  });

  it('rejects wrong sizes, duplicates, missing, blocked, and mixed groups', () => {
    expect(fusionGroupProblem(byId(items), ['1', '2', '3', '4'])).toBe('bad_size');
    expect(fusionGroupProblem(byId(items), ['1', '1', '2', '3', '4'])).toBe('bad_size');
    expect(fusionGroupProblem(byId(items), ['1', '2', '3', '4', '999'])).toBe('missing');
    expect(fusionGroupProblem(byId(items), ['1', '2', '3', '4', '11'])).toBe('blocked');
    expect(fusionGroupProblem(byId(items), ['1', '2', '3', '4', '10'])).toBe('mixed');
  });
});
