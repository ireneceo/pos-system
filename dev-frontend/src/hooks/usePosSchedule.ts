import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMenu } from '../contexts/MenuContext';
import { useStore } from '../contexts/StoreContext';
import { appliesToChannel, isWithinSchedule, isOutsideOnlyByTime, ScheduleEntry } from '../utils/availabilitySchedule';

/**
 * POS side of menu time schedules (2026-12-14 · .claude/fable-design-20261214-schedule-channel.md §4).
 *
 * An item is «off-schedule on POS» when
 *   - its own schedule (item.availability) applies to 'pos' and now is outside it, OR
 *   - its category's (or that category's parent's) schedule applies to 'pos' and now is outside it.
 * Schedules without apply_to are mobile-only → never affect the POS.
 * POS ignores the schedule's `display` (hide/disable is a mobile choice): off-schedule = greyed + can't add.
 *
 * Judged in the store timezone. Re-checked every 30s, but state only changes when the set of
 * off-schedule items actually changes (the POS page is big — avoid re-rendering it for nothing).
 * isOffSchedule() also re-judges at call time so «the moment it's added» is exact.
 */
const TICK_MS = 30000;

export function usePosSchedule() {
  const { t } = useTranslation();
  const { allCategories, menuItems } = useMenu();
  const { operationSettings } = useStore();
  const tz = operationSettings?.timeZone || 'Asia/Kuala_Lumpur';

  // id → category, name → category (product.category holds the id or the name)
  const catLookup = useMemo(() => {
    const byId = new Map<string, any>();
    const byName = new Map<string, any>();
    for (const c of allCategories || []) {
      byId.set(String(c.id), c);
      if (c.name) byName.set(String(c.name), c);
    }
    return { byId, byName };
  }, [allCategories]);

  // Any POS schedule at all? (most stores: none → hook is a no-op)
  const hasPosSchedules = useMemo(() => {
    if ((allCategories || []).some((c: any) => appliesToChannel(c.schedule, 'pos'))) return true;
    return (menuItems || []).some((i: any) => appliesToChannel(i.availability, 'pos'));
  }, [allCategories, menuItems]);

  /** The POS schedule that currently blocks this item, or null. */
  const blockingSchedule = useCallback((item: any, now: Date): ScheduleEntry | null => {
    if (!item) return null;
    const own = item.availability as ScheduleEntry | null | undefined;
    if (own && appliesToChannel(own, 'pos') && !isWithinSchedule(own, now, tz)) return own;
    const key = String(item.category ?? '');
    const cat = catLookup.byId.get(key) || catLookup.byName.get(key);
    if (cat) {
      if (appliesToChannel(cat.schedule, 'pos') && !isWithinSchedule(cat.schedule, now, tz)) return cat.schedule;
      const parent = cat.parent_id ? catLookup.byId.get(String(cat.parent_id)) : null;
      if (parent && appliesToChannel(parent.schedule, 'pos') && !isWithinSchedule(parent.schedule, now, tz)) return parent.schedule;
    }
    return null;
  }, [catLookup, tz]);

  const computeOffIds = useCallback((): string => {
    if (!hasPosSchedules) return '';
    const now = new Date();
    const ids: string[] = [];
    for (const it of menuItems || []) if (blockingSchedule(it, now)) ids.push(String(it.id));
    return ids.sort().join(',');
  }, [hasPosSchedules, menuItems, blockingSchedule]);

  // Joined id string → React bails out of re-render when unchanged.
  const [offKey, setOffKey] = useState<string>(() => computeOffIds());
  useEffect(() => {
    setOffKey(computeOffIds());
    if (!hasPosSchedules) return undefined;
    const h = window.setInterval(() => setOffKey(computeOffIds()), TICK_MS);
    return () => window.clearInterval(h);
  }, [computeOffIds, hasPosSchedules]);
  const offIds = useMemo(() => new Set(offKey ? offKey.split(',') : []), [offKey]);

  /** For rendering (greyed tile). Follows the 30s tick. */
  const isShownOff = useCallback((item: any) => !!item && offIds.has(String(item.id)), [offIds]);

  /** For add-to-cart guards — judged right now. */
  const isOffSchedule = useCallback((item: any) => hasPosSchedules && !!blockingSchedule(item, new Date()), [hasPosSchedules, blockingSchedule]);

  /** Small grey caption under the price, or null. */
  const offScheduleLabel = useCallback((item: any): string | null => {
    if (!isShownOff(item)) return null;
    const now = new Date();
    const s = blockingSchedule(item, now);
    if (!s) return null;
    if (isOutsideOnlyByTime(s, now, tz)) {
      return t('pos:posScreen.offScheduleWindow', { from: s.start_time, to: s.end_time, defaultValue: 'Available {{from}}–{{to}}' });
    }
    return t('pos:posScreen.offScheduleNow', 'Not available now');
  }, [isShownOff, blockingSchedule, tz, t]);

  return { isOffSchedule, isShownOff, offScheduleLabel };
}

export default usePosSchedule;
