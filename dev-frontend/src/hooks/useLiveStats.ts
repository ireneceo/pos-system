import { useCallback, useEffect, useRef } from 'react';
import { calculatePeriodDateRange, PeriodType } from '../components/Common/DatePeriodFilter';
import { FULL_RELOAD_MS, isPastPeriod, LIVE_STATS_MS, nextDelay } from '../utils/liveStats';

interface PeriodState {
  active: PeriodType;
  custom: boolean;
  range: { start: string; end: string };
  setRange: (r: { start: string; end: string }) => void;
  timeZone?: string;
}

interface Options {
  /** 처음 읽는 중·조건을 바꿔 읽는 중이면 true — 그동안은 갱신하지 않는다 */
  busy?: boolean;
  intervalMs?: number;
  /** 기간이 있는 화면: 자정이 지나면 «오늘» 을 옮기고, 이미 끝난 기간이면 다시 읽지 않는다 */
  period?: PeriodState;
  /** 기간을 위에서 받아 쓰는 화면: 이 날짜까지만 보여 준다 */
  until?: string;
}

/**
 * 통계 화면 자동 갱신 — 화면이 보이는 동안 주기적으로, 그리고 다른 탭·앱에 갔다 돌아왔을 때 refresh 를 부른다.
 *
 * refresh 의 약속: «Loading» 을 띄우지 않고, 실패하면 화면의 숫자를 그대로 둔다(utils/liveStats fetchFor).
 * 앞의 갱신이 끝나기 전에는 다음 것을 시작하지 않는다.
 */
export function useLiveStats(refresh: () => Promise<unknown> | void, options: Options = {}) {
  const latest = useRef({ refresh, options });
  latest.current = { refresh, options };
  const baseMs = options.intervalMs || LIVE_STATS_MS;

  useEffect(() => {
    let alive = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dueAt = Date.now() + baseMs;

    const plan = (delay: number) => {
      dueAt = Date.now() + delay;
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delay);
    };

    const run = async () => {
      if (!alive || running) return;
      // 안 보이는 화면은 쉰다 — 돌아오면 onVisible 이 바로 읽는다
      if (document.visibilityState === 'hidden') return;
      const { refresh: fn, options: opt } = latest.current;
      if (opt.busy) { plan(2000); return; }

      const p = opt.period;
      if (p) {
        if (!p.custom) {
          const next = calculatePeriodDateRange(p.active, p.timeZone);
          if (next.start !== p.range.start || next.end !== p.range.end) {
            p.setRange(next); // 날짜가 바뀌었다 — 기간이 바뀌면 화면이 스스로 다시 읽는다
            plan(baseMs);
            return;
          }
        }
      }
      const until = p ? p.range.end : opt.until;
      if (until && isPastPeriod(until)) { plan(baseMs); return; }

      running = true;
      const started = Date.now();
      try { await fn(); } catch { /* 다음 차례에 다시 — 화면 숫자는 그대로 */ }
      running = false;
      if (alive) plan(nextDelay(baseMs, Date.now() - started));
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() >= dueAt) run();
    };

    plan(baseMs);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [baseMs]);
}

/** 여러 번 겹쳐 읽을 때 «가장 나중에 시작한 것» 만 화면에 쓰게 한다. const isLatest = begin(); … if (!isLatest()) return; */
export function useLatestRun() {
  const seq = useRef(0);
  return useCallback(() => {
    const mine = ++seq.current;
    return () => mine === seq.current;
  }, []);
}

/** 주문 목록 화면: 전체를 다시 읽을 때가 됐나(10분) — 아니면 최근 것만 받는다 */
export function useFullReloadDue() {
  const at = useRef(0);
  const markFull = useCallback(() => { at.current = Date.now(); }, []);
  const fullDue = useCallback(() => Date.now() - at.current >= FULL_RELOAD_MS, []);
  return { markFull, fullDue };
}
