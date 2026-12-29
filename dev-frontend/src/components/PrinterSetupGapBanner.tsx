import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { findPrinterSetupGaps, PrinterGap } from '../utils/printerSetupGaps';
import { getAuthToken } from '../utils/auth';
import { noticeBottom, noticeCard, watchBottom, NOTICE_GAP, NOTICE_COMPACT_MAX, NoticeCard } from '../utils/bottomNotice';

/**
 * PrinterSetupGapBanner — «프린터가 안 정해진 주방» 을 매장 화면 어디서나 알린다 (2026-11-12 · 표시 전용).
 * Irene «설정 안된 거 있으면 정확히 알려줘서 미싱 못하게 해야 하고».
 *
 * - 판정 = utils/printerSetupGaps (인쇄 코드와 같은 규칙). 이 기기의 설정 사본(localStorage.printerSettings ·
 *   StoreContext 가 서버에서 받아 씀)을 5초마다 다시 읽는다. 인쇄 경로·🔒 보호 파일은 손대지 않는다.
 * - 관리자(RA·SA): «프린터 정하기» → 설정 › 프린터 §2. 직원: 관리자에게 부탁하라는 안내(직원은 설정 못 바꿈).
 * - 닫으면 1시간 뒤 다시 알린다(빠진 게 그대로면 영영 숨기지 않는다). 설정 › 프린터 화면에선 그 화면 상자가 대신 보여 준다.
 */

const DISMISS_KEY = 'printerGapDismissed';
const DISMISS_MS = 60 * 60 * 1000;
const POLL_MS = 5 * 1000; // StoreContext 가 서버에서 받아 사본을 쓰는 시점을 놓치지 않게(읽기만 — 가벼움)
const STAFF_ROUTE = /^\/(restaurant|pos)\//;

type ActiveStation = { id: number | string; name?: string };
// 2026-12-11 (Irene «거기 디바이스에서 했으면 된거 아니야?» · 운영 매장 29): 지운 주방(«Noodles» #29)의 칸이
// printer_settings 에 남아(설정 자물쇠상 API 로 못 지움) 이 알림만 «프린터 없음» 을 계속 띄웠다.
// 설정 › 프린터 상자(SettingsPage)·서버 지킴이처럼 **켜진 주방 목록**으로 거른다. 목록을 못 읽으면 예전처럼(null).
const readGaps = (active: ActiveStation[] | null = null): PrinterGap[] => {
  try {
    const raw = localStorage.getItem('printerSettings');
    if (!raw) return [];
    return findPrinterSetupGaps(JSON.parse(raw), localStorage.getItem('printerMode'), active);
  } catch { return []; }
};
const STATIONS_REFRESH_MS = 5 * 60 * 1000;
const sigOf = (gaps: PrinterGap[]) => gaps.map((g) => (g.kind === 'station' ? `s${g.stationId}` : 'k')).join(',');
// 2026-11-18 (Fable 설계 B2): 띠의 왼쪽 기준 = 본문 칸 왼쪽 끝. 사이드바(매장 전환·내 정보)를 덮지 않게
// 화면 왼쪽에 붙어 세로로 긴 메뉴 칸(nav)의 오른쪽 끝을 찾는다. 못 찾으면 예전처럼 16.
const contentLeft = (): number => {
  try {
    let right = 0;
    for (const el of Array.from(document.querySelectorAll('nav'))) {
      const r = el.getBoundingClientRect();
      if (r.left <= 1 && r.right > 40 && r.height > window.innerHeight * 0.5) right = Math.max(right, r.right);
    }
    // 메뉴 칸 바로 옆에 붙은 둘째 메뉴 칸(aside) — 알림 왼쪽 절반이 그 뒤에 숨어 글이 잘렸다(2026-12-29)
    for (const el of Array.from(document.querySelectorAll('aside'))) {
      const r = el.getBoundingClientRect();
      if (right > 0 && Math.abs(r.left - right) <= 2 && r.width > 40 && r.height > window.innerHeight * 0.5) right = Math.max(right, r.right);
    }
    // 하위 메뉴 창(사이드바 옆에 뜨는 창)이 열려 있으면 그 오른쪽으로 — 창 아래 항목(«프린터» 등)을 덮어
    // 알림이 대신 눌렸다(2026-11-18 Fable 검증 ①)
    for (const el of Array.from(document.querySelectorAll('[data-sec-popover]'))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) right = Math.max(right, r.right);
    }
    return Math.round(right) + 16;
  } catch { return 16; }
};
// 2026-12-27 (Irene «고쳐 줘»): 창·서랍(1000~ · POS 업무 서랍 901)보다 아래, 화면 내용보다 위 — 예전 100010 은 열린 창의 «Cancel» 을 덮었다.
// 앱 설치·새 버전 안내(PwaInstallBanner·NativeAppUpdateBanner)와 같은 층. 창이 닫히면 그대로 다시 보인다.
const Z_NOTICE = 900;
const COMPACT_MAX = NOTICE_COMPACT_MAX; // 이 폭 이하(폰·태블릿)는 한 줄 알약으로 접어 둔다(Fable 설계 B1)

const BOX_MAX = 440; // 펼친 상자의 최대 폭

const readDismissed = (): { sig: string; until: number } | null => {
  try { const v = JSON.parse(localStorage.getItem(DISMISS_KEY) || 'null'); return v && typeof v.until === 'number' ? v : null; } catch { return null; }
};

const PrinterSetupGapBanner: React.FC = () => {
  const { t } = useTranslation('common');
  const { user } = useAuth();
  const { pathname, search } = useLocation();
  const [active, setActive] = useState<ActiveStation[] | null>(null);
  const [stationsTried, setStationsTried] = useState(false); // 목록을 한 번 읽어 본 뒤에만 알린다(지운 주방이 잠깐 번쩍이지 않게)
  const activeRef = useRef<ActiveStation[] | null>(null);
  const [gaps, setGaps] = useState<PrinterGap[]>(() => readGaps(null));
  const [dismissed, setDismissed] = useState(readDismissed);
  const [now, setNow] = useState(() => Date.now());
  const [left, setLeft] = useState(16);
  const [bottom, setBottom] = useState(NOTICE_GAP);
  const [card, setCard] = useState<NoticeCard | null>(null); // 앱 설치·새 버전 카드가 떠 있으면 그 위로
  const [vw, setVw] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440));
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const tick = () => { setGaps(readGaps(activeRef.current)); setNow(Date.now()); setLeft(contentLeft()); };
    const onResize = () => { setVw(window.innerWidth); setLeft(contentLeft()); };
    const id = window.setInterval(tick, POLL_MS);
    window.addEventListener('storage', tick);
    window.addEventListener('resize', onResize);
    const first = window.setTimeout(() => setLeft(contentLeft()), 300);
    // 하위 메뉴 창은 누르거나 마우스를 올리는 순간 열리므로 왼쪽 기준을 자주(0.4초) 다시 잰다 — 메뉴 칸 몇 개만 읽어 가볍다
    const fast = window.setInterval(() => setLeft((prev) => { const v = contentLeft(); return v === prev ? prev : v; }), 400);
    return () => { window.clearInterval(id); window.clearInterval(fast); window.clearTimeout(first); window.removeEventListener('storage', tick); window.removeEventListener('resize', onResize); };
  }, []);
  useEffect(() => { setGaps(readGaps(activeRef.current)); setOpen(false); setLeft(contentLeft()); }, [pathname]);
  // 아래 단추 줄·안내 카드 자리 — 같은 값이면 다시 그리지 않음
  useEffect(() => {
    const measure = () => {
      const l = contentLeft();
      setBottom(noticeBottom(pathname, { left: l, right: l + BOX_MAX }));
      setCard((prev) => { const c = noticeCard(); return prev?.left === c?.left && prev?.lift === c?.lift ? prev : c; });
    };
    measure();
    return watchBottom(measure);
  }, [pathname]);
  const ridForStations = user?.restaurantId || (user as any)?.restaurant_id;
  // 켜진 주방 목록 — 매장이 바뀔 때 + 5분마다(주방은 드물게 바뀜). 읽기만.
  useEffect(() => {
    activeRef.current = null; setActive(null); setStationsTried(false);
    if (!ridForStations) return undefined;
    let stop = false;
    const load = async () => {
      try {
        const token = getAuthToken();
        // 응답이 매달리면 진짜 알림까지 숨으므로 8초에서 끊는다(Fable 판정 권고) — 끊기면 예전 판정 그대로
        const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const to = window.setTimeout(() => ac?.abort(), 8000);
        const r = await fetch(`/api/kitchen-stations?restaurant_id=${ridForStations}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: ac?.signal }).finally(() => window.clearTimeout(to));
        if (!r.ok) return;
        const j = await r.json();
        const list = Array.isArray(j?.data) ? j.data : (Array.isArray(j?.data?.stations) ? j.data.stations : null);
        if (stop || !Array.isArray(list) || list.length === 0) return;
        const on = list.filter((st: any) => st && st.is_active !== false).map((st: any) => ({ id: st.id, name: st.name }));
        activeRef.current = on; setActive(on);
      } catch { /* 못 읽으면 예전 판정 그대로 */ } finally { if (!stop) setStationsTried(true); }
    };
    void load();
    const id = window.setInterval(load, STATIONS_REFRESH_MS);
    return () => { stop = true; window.clearInterval(id); };
  }, [ridForStations]);
  useEffect(() => { setGaps(readGaps(active)); }, [active]);
  // 펼친 상자는 바깥을 누르면 다시 알약으로
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('touchstart', onDown); };
  }, [open]);

  const sig = useMemo(() => sigOf(gaps), [gaps]);
  const rid = user?.restaurantId || (user as any)?.restaurant_id;
  const onPrinterTab = /\/settings/.test(pathname) && /tab=printer/.test(search);
  if (!user || !rid || !stationsTried || gaps.length === 0 || !STAFF_ROUTE.test(pathname) || onPrinterTab) return null;
  if (dismissed && dismissed.sig === sig && now < dismissed.until) return null;

  const canEdit = user.role === 'Restaurant Admin' || user.role === 'System Admin';
  const names = gaps.map((g) => (g.kind === 'station' ? g.name : t('printerGap.kitchenMain', 'Kitchen'))).join(', ');
  const close = () => {
    const v = { sig, until: Date.now() + DISMISS_MS };
    try { localStorage.setItem(DISMISS_KEY, JSON.stringify(v)); } catch { /* blocked storage */ }
    setDismissed(v);
  };

  const compact = vw <= COMPACT_MAX && !open;
  const leftPx = Math.min(left, Math.max(16, vw - 276));
  // 안내 카드와 가로로 겹칠 때만 그 위로 쌓는다(넓은 화면은 왼쪽·오른쪽이라 그대로)
  const rightEdge = compact ? leftPx + 260 : (vw <= COMPACT_MAX ? leftPx : left) + BOX_MAX;
  const bottomPx = bottom + (card && rightEdge > card.left ? card.lift : 0);

  if (compact) {
    return (
      <button
        type="button"
        role="alert"
        data-testid="printer-gap-banner"
        data-printer-notice
        data-compact="1"
        onClick={() => setOpen(true)}
        aria-expanded={false}
        style={{
          position: 'fixed', left: leftPx, bottom: bottomPx, zIndex: Z_NOTICE,
          maxWidth: 260, height: 40, boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', gap: 6,
          background: '#FFFBEB', color: '#92400E', border: '1px solid #FCD34D', borderRadius: 20,
          padding: '0 14px', boxShadow: '0 4px 14px rgba(0,0,0,0.16)', fontSize: 13, fontWeight: 700, cursor: 'pointer',
          whiteSpace: 'nowrap', overflow: 'hidden',
        }}
      >
        <span aria-hidden>●</span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {t('printerGap.pill', { count: gaps.length, defaultValue: 'No printer: {{count}} kitchen(s)' })}
        </span>
        <span aria-hidden>›</span>
      </button>
    );
  }

  return (
    <div
      ref={boxRef}
      role="alert"
      data-testid="printer-gap-banner"
      data-printer-notice
      style={{
        position: 'fixed', left: vw <= COMPACT_MAX ? leftPx : left, bottom: bottomPx, zIndex: Z_NOTICE,
        width: `calc(100vw - ${(vw <= COMPACT_MAX ? leftPx : left) + 16}px)`, maxWidth: BOX_MAX, boxSizing: 'border-box',
        background: '#FFFBEB', color: '#92400E', border: '1px solid #FDE68A', borderRadius: 10,
        padding: '12px 14px', boxShadow: '0 6px 20px rgba(0,0,0,0.18)', fontSize: 14,
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: 4 }}>
        <span aria-hidden style={{ marginRight: 6 }}>●</span>
        {t('printerGap.title', { names, count: gaps.length, defaultValue: 'No printer chosen: {{names}}' })}
      </div>
      <div style={{ lineHeight: 1.45 }}>
        {canEdit
          ? t('printerGap.bodyAdmin', 'Tickets for this kitchen will not print until you choose its printer.')
          : t('printerGap.bodyStaff', 'Tickets for this kitchen will not print. Only the restaurant admin can choose the printer — please tell them.')}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button
          type="button" onClick={close}
          style={{ background: 'transparent', color: '#92400E', border: '1px solid #FCD34D', borderRadius: 6, padding: '6px 12px', fontWeight: 600, cursor: 'pointer', minHeight: 36 }}
        >
          {t('printerGap.later', 'Remind me in 1 hour')}
        </button>
        {canEdit && (
          <button
            type="button" data-testid="printer-gap-fix"
            onClick={() => { window.location.href = `/restaurant/${rid}/settings?tab=printer#printer-sec-assign`; }}
            style={{ background: '#635BFF', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 36 }}
          >
            {t('printerGap.fix', 'Choose printer')}
          </button>
        )}
      </div>
    </div>
  );
};

export default PrinterSetupGapBanner;
