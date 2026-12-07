'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canonicalStringify, type AccountSource, type AccountView } from '@bombfarm/contracts';
import {
  buildFusionPlan,
  fusionItemsConsumed,
  fusionRarities,
  type FusionItemGroup,
} from '@bombfarm/domain/fusion';
import { itemRarityLabel } from '@bombfarm/domain/game-labels';
import { buildInventoryView } from '@bombfarm/domain/inventory-view';
import { Banner, Button, ConfirmDialog, EmptyState, Panel, PanelHeader, Switch } from '@bombfarm/ui';
import { sub, useCopy, useLocale } from '../../lib/copy';
import { oldestCaptureOf } from '../../lib/account/account-facts';
import { useAccountReadRequest } from '../../lib/account/use-account-read-request';
import { useAccountView } from '../../lib/account/use-account-view';
import { useScreenRefreshRegistration } from '../../lib/refresh/screen-refresh-store';
import { useForgeQueue } from '../../lib/forge/forge-queue-store';
import { useForgeRun } from '../../lib/forge/forge-run-store';
import { dismissFusionRun, startFusion, stopFusion, useFusionRun } from '../../lib/fusion/fusion-run-store';
import { isFusing, justSettled } from '../../lib/fusion/fusion-run-reducer';
import { inventoryLabels } from '../inventory/inventory-labels';
import {
  fusionButtonReason,
  fusionReasonText,
  fusionStartRefusalText,
  fusionStopText,
} from './fusion-labels';

function sectionsKey(view: AccountView | null): string | null {
  return view === null ? null : canonicalStringify([view.payload.items ?? null]);
}

export function FusionView({
  forgeWritesEnabled,
  accountSource,
}: {
  forgeWritesEnabled: boolean;
  accountSource: AccountSource | null;
}) {
  const t = useCopy();
  const { lang } = useLocale();
  const accountViewState = useAccountView();

  const live = accountViewState.status === 'loaded' ? accountViewState.view : null;
  const [pinned, setPinned] = useState<AccountView | null>(null);
  useEffect(() => {
    if (pinned === null && live !== null) setPinned(live);
  }, [pinned, live]);
  const view = pinned ?? live;
  const liveRef = useRef(live);
  liveRef.current = live;

  const liveKey = useMemo(() => sectionsKey(live), [live]);
  const pinnedKey = useMemo(() => sectionsKey(view), [view]);
  const stale = liveKey !== null && pinnedKey !== null && liveKey !== pinnedKey;

  const adoptLive = useCallback(() => {
    setPinned(liveRef.current);
  }, []);
  const { state: refreshState, request: refresh } = useAccountReadRequest(adoptLive);

  const rawItems = view?.payload.items;
  const items = useMemo(() => buildInventoryView(rawItems ?? []).items, [rawItems]);
  const labels = useMemo(() => inventoryLabels(t, lang), [t, lang]);
  const rarities = useMemo(() => fusionRarities(items), [items]);

  const [rarityIdx, setRarityIdx] = useState<number | null>(null);
  useEffect(() => {
    if (rarityIdx !== null && rarities.some((entry) => entry.rarityIdx === rarityIdx)) return;
    const next = rarities.find((entry) => entry.groups > 0) ?? rarities[0];
    setRarityIdx(next?.rarityIdx ?? null);
  }, [rarities, rarityIdx]);

  const [excludedLevels, setExcludedLevels] = useState<ReadonlySet<number>>(new Set());
  const plan = useMemo(
    () => (rarityIdx === null ? null : buildFusionPlan(items, { rarityIdx })),
    [items, rarityIdx],
  );

  const groups = useMemo(
    () => (plan === null ? [] : plan.groups.filter((group) => !excludedLevels.has(group.level))),
    [plan, excludedLevels],
  );
  const totalItems = fusionItemsConsumed(groups.length);

  const selectRarity = useCallback((next: number) => {
    setRarityIdx(next);
    setExcludedLevels(new Set());
  }, []);

  const toggleLevel = useCallback((level: number) => {
    setExcludedLevels((current) => {
      const next = new Set(current);
      if (next.has(level)) next.delete(level);
      else next.add(level);
      return next;
    });
  }, []);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const run = useFusionRun();
  const forgeRun = useForgeRun();
  const queue = useForgeQueue();
  const fusing = isFusing(run);
  const resulting = run.status === 'result';
  const forgeBusy =
    forgeRun.status === 'running' || queue.status === 'running' || queue.active !== null;

  const reason = fusionButtonReason({
    accountSource,
    forgeWritesEnabled,
    fusing,
    resulting,
    forgeBusy,
    groups: groups.length,
  });

  const previousStatus = useRef(run.status);
  useEffect(() => {
    const before = previousStatus.current;
    previousStatus.current = run.status;
    if (justSettled(before, run.status)) setPinned(null);
  }, [run.status]);

  const onFuse = useCallback(() => {
    if (reason !== 'ready') return;
    setConfirmOpen(true);
  }, [reason]);

  const onConfirm = useCallback(() => {
    setConfirmOpen(false);
    startFusion(groups.map((group) => group.items.map((item) => item.id)));
  }, [groups]);

  const onDismiss = useCallback(() => {
    setPinned(null);
    dismissFusionRun();
  }, []);

  const capturedAt = view === null ? null : oldestCaptureOf(view.payload);
  useScreenRefreshRegistration('forge', {
    capturedAt,
    stale,
    busy: fusing,
    readState: refreshState,
    onRefresh: refresh,
  });

  if (accountViewState.status === 'bridge-unavailable') {
    return (
      <div data-testid="fusion-view">
        <EmptyState title={t.emptyBridgeUnavailableTitle} />
      </div>
    );
  }

  if (accountViewState.status === 'error') {
    return (
      <div data-testid="fusion-view">
        <Banner tone="warn" title={t.errorAccountReadFailed} data-account-error-detail={accountViewState.message}>
          {t.errorAccountReadFailedDescription}
        </Banner>
      </div>
    );
  }

  if (view === null) {
    return (
      <div data-testid="fusion-view">
        <EmptyState title={t.accountLoadingTitle} />
      </div>
    );
  }

  const refusedResult = run.status === 'result' ? run.result : null;
  const refusedCode = refusedResult?.results.find((entry) => entry.result.status === 'refused');
  const failedStep = refusedResult?.results.find((entry) => entry.result.status === 'failed');

  return (
    <div data-testid="fusion-view" className="flex flex-1 flex-col gap-3">
      <Panel>
        <PanelHeader title={t.fusionTitle} />
        <p className="m-0 text-xs leading-[1.5] text-muted">{t.fusionSubtitle}</p>
      </Panel>

      <Panel>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t.fusionRarityLabel}>
          <span className="text-xs font-medium text-muted">{t.fusionRarityLabel}</span>
          {rarities.length === 0 ? (
            <span className="text-xs text-muted">{t.fusionNoRarities}</span>
          ) : (
            rarities.map((entry) => (
              <Button
                key={entry.rarityIdx}
                type="button"
                variant={entry.rarityIdx === rarityIdx ? 'default' : 'ghost'}
                data-testid={`fusion-rarity-${String(entry.rarityIdx)}`}
                onClick={() => {
                  selectRarity(entry.rarityIdx);
                }}
                disabled={fusing}
              >
                {sub(t.fusionRarityOption, {
                  rarity: itemRarityLabel(entry.rarityIdx, lang),
                  groups: entry.groups,
                })}
              </Button>
            ))
          )}
        </div>
      </Panel>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(280px,360px)] gap-3 max-compact:grid-cols-1">
        <Panel data-testid="fusion-groups" className="flex min-h-0 flex-col gap-2">
          <PanelHeader title={t.fusionGroupsTitle} className="mb-0" />
          {plan === null || plan.levels.length === 0 ? (
            <EmptyState title={t.fusionEmptyTitle} description={t.fusionEmptyBody} />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
              {plan.levels.map((level) => (
                <div
                  key={level.level}
                  className="flex items-start gap-3 rounded-md border border-border/60 p-2"
                  data-testid={`fusion-level-${String(level.level)}`}
                >
                  <Switch
                    checked={!excludedLevels.has(level.level)}
                    onCheckedChange={() => {
                      toggleLevel(level.level);
                    }}
                    aria-label={sub(t.fusionSelectLevel, { level: level.level })}
                    disabled={level.groups === 0 || fusing}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-medium">{sub(t.fusionLevel, { level: level.level })}</span>
                      <span className="text-xs text-muted">
                        {sub(t.fusionLevelCounts, {
                          items: level.eligible,
                          groups: level.groups,
                          leftover: level.leftover,
                        })}
                      </span>
                    </div>
                    {level.groups > 0 ? (
                      <div className="mt-1 flex flex-col gap-1">
                        {plan.groups
                          .filter((group) => group.level === level.level)
                          .map((group) => (
                            <GroupRow key={`${String(group.level)}-${group.items[0]?.id ?? ''}`} group={group} labels={labels} />
                          ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel data-testid="fusion-summary" className="flex flex-col gap-2">
          <PanelHeader title={t.fusionSummaryTitle} className="mb-0" />
          <p className="m-0 text-sm">{sub(t.fusionGroupsCount, { groups: groups.length })}</p>
          <p className="m-0 text-sm">{sub(t.fusionItemsCount, { items: totalItems })}</p>
          {plan !== null && plan.deferredGroups > 0 ? (
            <p className="m-0 text-xs text-muted">{sub(t.fusionDeferred, { groups: plan.deferredGroups })}</p>
          ) : null}

          {run.status === 'running' ? (
            <div data-testid="fusion-progress" className="flex flex-col gap-2">
              <p className="m-0 text-sm">
                {sub(t.fusionProgress, {
                  index: Math.min(run.steps.length + 1, run.groups.length),
                  total: run.groups.length,
                })}
              </p>
              <Button type="button" variant="ghost" onClick={stopFusion}>
                {t.fusionStop}
              </Button>
            </div>
          ) : null}

          {run.status === 'result' ? (
            <div data-testid="fusion-result" className="flex flex-col gap-1">
              <p className="m-0 text-sm font-medium">{t.fusionResultTitle}</p>
              {run.startRefused !== null ? (
                <p className="m-0 text-xs text-warn">{fusionStartRefusalText(run.startRefused, t)}</p>
              ) : null}
              {run.result !== null ? (
                <>
                  <p className="m-0 text-sm">
                    {sub(t.fusionResultSummary, {
                      fused: run.result.fused,
                      groups: run.result.groups,
                    })}
                  </p>
                  {fusionStopText(run.result.stop, t, refusedCode?.result.status === 'refused' ? refusedCode.result.code : undefined) !== '' ? (
                    <p className="m-0 text-xs text-warn">
                      {fusionStopText(run.result.stop, t, refusedCode?.result.status === 'refused' ? refusedCode.result.code : undefined)}
                    </p>
                  ) : null}
                  {failedStep !== undefined ? (
                    <p className="m-0 text-xs text-warn">
                      {sub(t.fusionResultStepFailed, { index: failedStep.index + 1 })}
                    </p>
                  ) : null}
                </>
              ) : null}
              <Button type="button" variant="ghost" onClick={onDismiss}>
                {t.fusionDismiss}
              </Button>
            </div>
          ) : null}

          <div className="mt-auto flex flex-col gap-1">
            <Button
              type="button"
              variant="primary"
              data-testid="fusion-start"
              data-reason={reason}
              disabled={reason !== 'ready'}
              onClick={onFuse}
            >
              {sub(t.fusionFuse, { groups: groups.length })}
            </Button>
            <span data-testid="fusion-start-reason" className="text-[11px] text-muted">
              {fusionReasonText(reason, t)}
            </span>
          </div>
        </Panel>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t.fusionConfirmTitle}
        confirmLabel={sub(t.fusionConfirmAction, { groups: groups.length })}
        cancelLabel={t.fusionConfirmCancel}
        closeLabel={t.confirmDialogClose}
        onConfirm={onConfirm}
      >
        <p className="m-0 text-sm">
          {sub(t.fusionConfirmBody, { items: totalItems, groups: groups.length })}
        </p>
      </ConfirmDialog>
    </div>
  );
}

function GroupRow({
  group,
  labels,
}: {
  group: FusionItemGroup;
  labels: ReturnType<typeof inventoryLabels>;
}) {
  return (
    <p className="m-0 truncate text-xs text-muted" data-testid="fusion-group">
      {group.items.map((item) => labels.itemName(item)).join(' · ')}
    </p>
  );
}
