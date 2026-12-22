/**
 * POS 위의 «할 일» 안내 — 단추 + 안내 한 줄 + 서랍 (docs/STORE_TASKS_DESIGN.md §6-4 · §15)
 * App.tsx 전역 부품. POS 터미널 주소일 때만 그린다 — 🔒 POSTerminalPage 는 건드리지 않는다.
 * 여기서 무엇이 고장 나도 POS 는 그대로여야 한다: 숫자를 못 읽으면 숨고, 그리다 터져도 이 부품만 사라진다.
 * 소리 없음 · 서랍은 저절로 열리지 않음 · 결제·PIN 창(z 1000 이상)보다 아래.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import styled, { createGlobalStyle, css, keyframes } from 'styled-components';
import { matchPath, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../UI/Button';
import { Priority, tasksApi } from '../../pages/Todos/storeTasksApi';
import { PHONE_BAR, PHONE_EDGE, PHONE_QUERY, useToolbarGap } from './useToolbarGap';

const loadDrawer = () => import('./StoreTaskDrawer');
const StoreTaskDrawer = React.lazy(loadDrawer);

const Z_DOCK = 900;
const POLL_MS = 30000;
const IMPORTANT_MS = 8000;   // «중요» 는 저절로 접힘. 긴급·늦음은 누를 때까지
const SIZE = 44;
const PAD = 12;              // 빈 칸 양옆 여백
const ONE_LINE = 240;        // 이보다 넓으면 한 줄형, 좁으면 두 줄 칩
const CHIP = 110;            // 이보다 좁으면 숫자 단추만
const MAX_W = 320;

export interface PosAlert { id: number; title: string; priority: Priority; late: boolean; due_date: string | null; due_time: string | null }
interface Counts { pos_alerts: number; pos_list: PosAlert[]; date: string }
type Seen = Record<string, 'on' | 'late'>;

const isHot = (a: PosAlert) => a.late || a.priority === 'urgent';
const tone = (hot: boolean) => (hot ? '#EF4444' : '#635BFF');

const pulse = keyframes`
  0%, 100% { box-shadow: 0 0 0 0 rgba(99, 91, 255, 0.6); }
  50% { box-shadow: 0 0 0 8px rgba(99, 91, 255, 0); }
`;
const Box = styled.div`
  position: fixed;
  z-index: ${Z_DOCK};
  display: flex;
  height: ${SIZE}px;
  box-sizing: border-box;
`;
/** 휴대폰: «메뉴 | 주문» 두 단추를 그만큼 좁혀 숫자 단추 자리를 낸다. 부품이 사라지면 막대도 원래 폭으로 돌아간다 */
const PhoneRoom = createGlobalStyle`
  @media ${PHONE_QUERY} {
    ${PHONE_BAR}${PHONE_BAR} { padding-right: ${PHONE_EDGE + SIZE + 8}px; }
  }
`;
const Round = styled(Button).attrs({ variant: 'secondary' })<{ $bg: string; $idle: boolean; $pulse: boolean }>`
  &&, &&:hover:not(:disabled) {
  flex: 0 0 ${SIZE}px;
  width: ${SIZE}px;
  height: ${SIZE}px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid ${p => (p.$idle ? '#C7CED6' : p.$bg)};
  background: ${p => (p.$idle ? '#F3F4F6' : p.$bg)};
  color: ${p => (p.$idle ? '#6B7280' : '#FFFFFF')};
  font-size: 16px;
  font-weight: 700;
  cursor: pointer;
  ${p => p.$pulse && css`animation: ${pulse} 1s ease-out 2;`}
  }
`;
const Strip = styled.div<{ $bg: string }>`
  flex: 1;
  min-width: 0;
  display: flex;
  height: ${SIZE}px;
  box-sizing: border-box;
  border: 2px solid ${p => p.$bg};
  border-radius: 22px;
  background: #FFFFFF;
  overflow: hidden;
`;
const Part = styled(Button).attrs({ variant: 'secondary' })`
  &&, &&:hover:not(:disabled) {
    height: 100%;
    padding: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    color: #111827;
    font-weight: 400;
  }
`;
const Num = styled(Part)<{ $bg: string }>`
  &&&, &&&:hover:not(:disabled) {
  flex: 0 0 40px;
  background: ${p => p.$bg};
  color: #FFFFFF;
  font-size: 16px;
  font-weight: 700;
  }
`;
const OneLine = styled(Part)`
  &&&, &&&:hover:not(:disabled) {
  flex: 1;
  min-width: 0;
  padding: 0 4px 0 10px;
  text-align: left;
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: block;
  }
`;
const TwoLine = styled(Part)`
  &&&, &&&:hover:not(:disabled) {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: stretch;
  justify-content: flex-start;
  gap: 0;
  text-align: left;
  font-size: 12px;
  line-height: 1.3;
  > span.n { flex: 0 0 26px; display: flex; align-items: center; justify-content: center; color: #FFFFFF; font-size: 14px; font-weight: 700; }
  > span.t { flex: 1; min-width: 0; padding: 4px 8px 4px 6px; }
  > span.t > span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  }
`;
const Label = styled.b<{ $hot: boolean }>`
  color: ${p => (p.$hot ? '#B91C1C' : '#4F46E5')};
`;

/** 이 기기에서 접은 기억 — 매장·날짜마다. 같은 업무로 다시 펼치지 않되, 늦음으로 바뀌면 한 번 더 */
const seenKey = (storeId: string, date: string) => `posTasks:${storeId}:${date}`;
function readSeen(key: string): Seen {
  try { return JSON.parse(sessionStorage.getItem(key) || '{}') || {}; } catch { return {}; }
}

const Dock: React.FC<{ storeId: string }> = ({ storeId }) => {
  const { t } = useTranslation('tasks');
  const gap = useToolbarGap(SIZE);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [seen, setSeen] = useState<Seen>({});
  const [open, setOpen] = useState(false);
  const visible = !!gap && !!counts;

  const load = useCallback(async () => {
    const r = await tasksApi<Counts>(storeId, '/count');
    if (!r.ok || !Array.isArray(r.data?.pos_list)) { setCounts(null); return; }
    setSeen(readSeen(seenKey(storeId, r.data.date)));
    setCounts(r.data);
  }, [storeId]);

  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    const iv = window.setInterval(again, POLL_MS);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', again); };
  }, [load]);

  // 처음 눌렀을 때 바로 열리게 서랍 파일을 미리 받아 둔다(못 받아도 누를 때 다시 받는다)
  useEffect(() => { if (visible) loadDrawer().catch(() => undefined); }, [visible]);

  const list = useMemo(() => counts?.pos_list || [], [counts]);
  const fresh = list.filter(a => !seen[a.id] || (a.late && seen[a.id] !== 'late'));
  const freshKey = fresh.map(a => `${a.id}${a.late ? 'L' : ''}`).join(',');
  const freshHot = fresh.some(isHot);

  const fold = useCallback(() => {
    if (!counts) return;
    const key = seenKey(storeId, counts.date);
    const next: Seen = { ...readSeen(key) };
    list.forEach(a => { next[a.id] = a.late ? 'late' : 'on'; });
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* 저장이 막힌 기기 — 화면에서만 접는다 */ }
    setSeen(next);
  }, [counts, list, storeId]);

  // fold 는 30초 갱신마다 새로 만들어진다 — 타이머가 그때마다 처음부터 다시 돌지 않게 ref 로 부른다
  const foldRef = React.useRef(fold);
  foldRef.current = fold;
  useEffect(() => {
    if (!visible || !freshKey || freshHot || open) return undefined;
    const id = window.setTimeout(() => foldRef.current(), IMPORTANT_MS);
    return () => window.clearTimeout(id);
  }, [visible, freshKey, freshHot, open]);

  const drawer = open && (
    <React.Suspense fallback={null}>
      <StoreTaskDrawer storeId={storeId} zIndex={Z_DOCK + 1} onChanged={load} onClose={() => { fold(); setOpen(false); }} />
    </React.Suspense>
  );
  if (!gap || !counts) return drawer || null;   // 숫자를 한 번 못 읽었다고 보고 있던 서랍을 닫지 않는다

  const width = Math.min(MAX_W, gap.width - PAD * 2);
  const n = counts.pos_alerts;
  const color = tone(list.some(isHot));
  const top = fresh[0];
  const openDrawer = () => setOpen(true);
  const label = top && (top.late ? t('late') : t(`priority.${top.priority}`));
  const more = n > 1 ? ` +${n - 1}` : '';
  const stretched = !!top && !open && width >= CHIP;

  return (
    <>
      <PhoneRoom />
      <Box style={{ left: gap.left + Math.min(PAD, (gap.width - SIZE) / 2), top: gap.top, width: stretched ? width : SIZE }} data-testid="pos-task-dock">
        {!stretched ? (
          <Round
            type="button" $bg={color} $idle={!n} $pulse={!!top && !open} onClick={openDrawer} data-testid="pos-task-button"
            aria-label={n ? t('dock.buttonCount', { count: n }) : t('dock.button')} title={t('dock.button')}
          >{n || '≡'}</Round>
        ) : (
          <Strip $bg={color} role="status" data-testid="pos-task-strip">
            {width >= ONE_LINE ? (
              <>
                <Num type="button" $bg={color} onClick={openDrawer} aria-label={t('dock.buttonCount', { count: n })}>{n}</Num>
                <OneLine type="button" onClick={openDrawer} title={top.title}><Label $hot={isHot(top)}>{label}{more}</Label> · {top.title}</OneLine>
                <Part type="button" style={{ flex: '0 0 40px' }} onClick={fold} aria-label={t('dock.hide')} data-testid="pos-task-hide">✕</Part>
              </>
            ) : (
              <TwoLine type="button" onClick={openDrawer} title={top.title}>
                <span className="n" style={{ background: color }}>{n}</span>
                <span className="t"><span><Label $hot={isHot(top)}>{label}{more}</Label></span><span>{top.title}</span></span>
              </TwoLine>
            )}
          </Strip>
        )}
      </Box>
      {drawer}
    </>
  );
};

class Quiet extends React.Component<{ children: React.ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(e: Error) { console.warn('[pos-tasks] hidden:', e.message); }
  render() { return this.state.broken ? null : this.props.children; }
}

const StoreTaskDock: React.FC = () => {
  const { pathname } = useLocation();
  const storeId = matchPath('/restaurant/:restaurantId/pos-terminal', pathname)?.params.restaurantId;
  if (!storeId) return null;
  return <Quiet key={storeId}><Dock storeId={storeId} /></Quiet>;
};

export default StoreTaskDock;
