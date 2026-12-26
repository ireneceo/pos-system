/**
 * «할 일» 모아 보기 — 모든 역할 공용 화면 (설계 .claude/fable-design-20261209-all-todos.md §5)
 *
 * 서버 한 곳(GET /api/todos)이 역할별 할 일을 모아 준다. 이 화면은 그리기만 한다.
 *  - 위에 갈래 탭(전체/주문·예약/발주·재고/돈/사람/소식) · URL ?tab=
 *  - 종류 한 줄 = 제목 · 건수 · 급함 표시 · «열기»(그 일의 화면으로 바로 이동) + 미리보기 최대 5줄
 *  - 0건 종류는 그리지 않는다 · 못 불러온 종류는 0 으로 숨기지 않고 «불러오지 못함»
 *  - 종류표에 없는 종류는 조용히 사라지지 않게 «기타» 로 보인다(PlanQ 확인 필요 교훈)
 *  - 지난 응답으로 바로 그리고, 뒤에서 조용히 다시 받는다(깜빡임 없음)
 * 매장 주소(/restaurant/:id/todos)에서는 «Today · Tasks · (관리 자격만) Board · To process» 탭(2026-12-22 · docs/STORE_TASKS_DESIGN.md §6-1).
 *   이 화면의 시스템 목록 = To process. ?tab=money 처럼 갈래로 온 옛 주소는 그대로 To process 안 갈래로 열린다.
 * 1차는 «그 화면으로 이동» 만 한다 — 그 자리 처리 버튼은 2차(예약 확인·휴가 승인·판매자 주문 확인 3가지).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { Container, Header, Title, Content } from '../../components/UI/PageComponents';
import { TabContainer, Tab } from '../../components/UI/Tabs';
import { Button } from '../../components/UI/Button';
import { DataTableEmpty } from '../../components/UI/DataTable';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { getAuthHeaders, getAuthToken } from '../../utils/auth';
import { formatDate, formatDateTime } from '../../utils/dateFormat';
import { formatCurrency } from '../../utils/currency';
import { StandardSelect } from '../../components/UI/SelectComponents';
import StoreToday from './StoreToday';
import StoreTaskList from './StoreTaskList';
import StoreBoard from './StoreBoard';
import ScheduleEditor from './ScheduleEditor';
import OwnerStores from './OwnerStores';
import TodoSettingsModal from './TodoSettingsModal';
import { PeopleData, tasksApi } from './storeTasksApi';

type Group = 'orders' | 'stock' | 'money' | 'people' | 'system';
const GROUPS: Group[] = ['orders', 'stock', 'money', 'people', 'system'];
type TabKey = 'all' | Group;
const TABS: TabKey[] = ['all', ...GROUPS];

interface PreviewRow {
  id: number | string | null;
  label: string | null;
  sub?: string | null;
  status?: string;
  at?: string | null;
  end?: string | null;
  amount?: number | null;
  currency?: string | null;
  urgent?: boolean;
  party_size?: number;
  stock?: number | null;
  unit?: string | null;
  link?: string | null;
}
interface KindRow {
  kind: string;
  group: string;
  count: number;
  urgent: number;
  link: string | null;
  preview?: PreviewRow[];
  extra?: { standing?: number; month?: string };
}
interface TodosData {
  total: number;
  urgent: number;
  kinds: KindRow[];
  failed: string[];
  available: string[];
  computed_at: string;
}

// 화면이 아는 종류 → 갈래. 서버가 보낸 group 이 여기 없으면 «시스템» 칸 맨 아래로 보인다.
// 공지·문의·받을 배송은 할 일이 아니라 뺐다(2026-12-14 Irene — 처리할 업무만 · 배송했으면 끝).
const KNOWN_KINDS = [
  'team_tasks',   // 팀 업무 — Today·Tasks 탭이 보여 준다(To process 목록에는 겹쳐 그리지 않음)
  'new_orders', 'reservations_pending', 'incoming_orders', 'short_claims', 'orders_to_ship', 'stock_short',
  'reorder_needed', 'po_drafts', 'brand_menu_updates', 'po_approvals', 'supplier_low_stock',
  'invoices_to_pay', 'receivables_overdue', 'overdue_invoices_all',
  'leave_requests', 'payroll_issues', 'staff_requests', 'contract_requests',
  'system_alerts',
];

// 마지막 응답 — 다시 들어오면 바로 그린다(사용자별)
const memo: { key: string; data: TodosData | null } = { key: '', data: null };

type MainTab = 'today' | 'tasks' | 'board' | 'process';

const TodosPage: React.FC = () => {
  const { t, ready } = useTranslation(['todos', 'common', 'tasks']);
  const { user } = useAuth();
  const navigate = useNavigate();
  const store = useStore();
  const tz = (store as any)?.operationSettings?.timeZone || undefined;
  const [params, setParams] = useSearchParams();
  const { restaurantId: routeStore } = useParams<{ restaurantId?: string }>();
  // 주인·브랜드 본사 — 매장 주소로 가지 않고 자기 «할 일» 안에서 고른 매장을 그린다(?store= · 설계 §14 Fable 판단).
  //   서버가 준 자기 매장 목록에 없는 번호는 무시한다.
  const [stores, setStores] = useState<{ id: number; name: string }[]>([]);
  const askedStore = params.get('store');
  const storeId = routeStore || stores.find(x => String(x.id) === askedStore)?.id.toString();
  const ownStore = user?.role === 'Restaurant Admin' || user?.role === 'Staff';
  const isOwner = user?.role === 'Restaurant Owner';   // 매장별 한 줄 표에서 고른다(§6-6) · 본사는 고르는 칸
  const askedMain = params.get('tab');
  const [manage, setManage] = useState<boolean | null>(null);   // null = 아직 모름
  const canManage = manage === true;
  // 매장 주소에서만 세 탭 · 주인·브랜드 본사가 매장을 열면 Today·Tasks 두 탭(시스템 목록은 자기 «할 일» 에 있다)
  const mainTabs: MainTab[] = !storeId ? [] : ['today', 'tasks', ...(canManage ? ['board' as const] : []), ...(ownStore ? ['process' as const] : [])];
  const main: MainTab | null = !storeId ? null
    : askedMain === 'today' || askedMain === 'tasks' ? askedMain
      : askedMain === 'board' ? (manage === false ? 'today' : 'board')
      : !ownStore ? 'today'
        : askedMain || user?.role !== 'Staff' ? 'process' : 'today';
  const ownOrNoStore = !storeId || ownStore;
  const showProcess = !main || main === 'process';
  const editing = main === 'today' && params.get('view') === 'schedule';
  const [settingsOpen, setSettingsOpen] = useState(false);
  const asked = askedMain as TabKey | null;
  const tab: TabKey = asked && TABS.includes(asked) ? asked : 'all';

  const cacheKey = `${user?.id || ''}|${user?.role || ''}|${(user as any)?.restaurant_id || (user as any)?.restaurantId || ''}`;
  const [data, setData] = useState<TodosData | null>(() => (memo.key === cacheKey ? memo.data : null));
  const [loading, setLoading] = useState(() => !(memo.key === cacheKey && memo.data));
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const token = getAuthToken();
      const res = await fetch('/api/todos', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) { setError(t('loadError', 'Could not load your to-dos.')); return; }
      setData(j.data);
      setError('');
      memo.key = cacheKey; memo.data = j.data;
    } catch {
      setError(t('loadError', 'Could not load your to-dos.'));
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [cacheKey, t]);

  // 처음 · 30초마다(화면이 보일 때만) · 다른 화면이 상태를 바꿨다고 알릴 때 · 화면으로 돌아왔을 때 — 조용히 다시 받는다
  useEffect(() => {
    load();
    const iv = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    const onRefresh = () => load();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('refreshBadgeCounts', onRefresh);
    return () => {
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('refreshBadgeCounts', onRefresh);
    };
  }, [load]);

  useEffect(() => {
    setManage(null);
    if (!storeId) return;
    tasksApi<PeopleData>(storeId, '/people').then(r => setManage(r.ok && r.data.can_manage));
  }, [storeId]);
  // 주인·브랜드 본사 — 자기 매장의 일정표·팀 업무로 들어가는 길
  useEffect(() => {
    if (routeStore || !['Restaurant Owner', 'Brand General'].includes(user?.role || '')) { setStores([]); return; }
    fetch('/api/todos/stores', { headers: getAuthHeaders() }).then(r => r.json()).then(j => setStores(j?.success ? j.data : [])).catch(() => setStores([]));
  }, [routeStore, user?.role]);

  const pickStore = (id: string) => {
    const next = new URLSearchParams();
    if (id) { next.set('store', id); next.set('tab', 'today'); }
    setParams(next);
  };
  const openMain = (k: MainTab) => {
    const next = new URLSearchParams(params);
    next.set('tab', k); next.delete('view');
    setParams(next, { replace: true });
  };
  const setView = (view: 'schedule' | null) => {
    const next = new URLSearchParams(params);
    next.set('tab', 'today');
    if (view) next.set('view', view); else next.delete('view');
    setParams(next);
  };

  const groupOf = (k: KindRow): Group => (KNOWN_KINDS.includes(k.kind) && GROUPS.includes(k.group as Group) ? (k.group as Group) : 'system');

  const systemKinds = useMemo(() => (data?.kinds || []).filter(k => k.kind !== 'team_tasks'), [data]);

  // 갈래별 건수(탭 숫자) — 실패 종류는 숫자에 넣지 않는다
  const groupCounts = useMemo(() => {
    const c: Record<TabKey, number> = { all: 0, orders: 0, stock: 0, money: 0, people: 0, system: 0 };
    for (const k of systemKinds) { c[groupOf(k)] += k.count; c.all += k.count; }
    return c;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // 보일 종류 — 0건은 숨기고, 급한 것이 위로
  const visibleKinds = useMemo(() => {
    const rows = systemKinds.filter(k => k.count > 0 && (tab === 'all' || groupOf(k) === tab));
    return rows.sort((a, b) => (b.urgent > 0 ? 1 : 0) - (a.urgent > 0 ? 1 : 0)
      || GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tab]);

  // 지금 할 일이 있는 갈래 탭만 보인다(0건 탭 숨김 · 2026-12-15 AI 테스트 «Money·People 0건인데 남음»)
  // 불러오기 실패 종류가 있는 갈래는 그 안내를 볼 수 있게 남기고, 주소로 연 탭도 남긴다.
  const shownTabs = useMemo((): TabKey[] => {
    if (!data) return ['all'];
    const failed = new Set(data.failed || []);
    const have = new Set<Group>();
    for (const k of systemKinds) if (k.count > 0 || failed.has(k.kind)) have.add(groupOf(k));
    return ['all', ...GROUPS.filter(g => have.has(g) || g === tab)];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tab]);

  const failedHere = useMemo(() => (data?.failed || []).filter(kind => {
    if (tab === 'all') return true;
    const known = (data?.kinds || []).find(k => k.kind === kind);
    return known ? groupOf(known) === tab : false;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [data, tab]);

  const go = (k: TabKey) => {
    const next = new URLSearchParams(params);
    if (k !== 'all') next.set('tab', k); else if (storeId) next.set('tab', 'process'); else next.delete('tab');
    setParams(next, { replace: true });
  };

  const kindTitle = (kind: string) => (KNOWN_KINDS.includes(kind) ? t(`kinds.${kind}.title`) : t('kinds.unknown.title', 'Other'));
  const kindOpen = (kind: string) => (KNOWN_KINDS.includes(kind) ? t(`kinds.${kind}.open`) : t('open', 'Open'));

  const previewSub = (k: KindRow, r: PreviewRow): string => {
    const parts: string[] = [];
    if (r.sub) parts.push(r.sub);
    if (k.kind === 'reservations_pending' && r.party_size) parts.push(t('preview.party', '{{count}} guests', { count: r.party_size }));
    if (k.kind === 'reorder_needed' && r.status) parts.push(t(`preview.stock.${r.status}`, r.status));
    if (k.kind === 'supplier_low_stock' && r.stock != null) parts.push(t('preview.onHand', 'On hand {{qty}}', { qty: `${r.stock}${r.unit ? ` ${r.unit}` : ''}` }));
    return parts.join(' · ');
  };
  const previewWhen = (k: KindRow, r: PreviewRow): string => {
    if (!r.at) return '';
    if (['invoices_to_pay', 'overdue_invoices_all', 'receivables_overdue'].includes(k.kind)) return t('preview.due', 'Due {{date}}', { date: formatDate(r.at, tz) });
    if (k.kind === 'leave_requests') return r.end && r.end !== r.at ? `${formatDate(r.at, tz)} – ${formatDate(r.end, tz)}` : formatDate(r.at, tz);
    return formatDateTime(r.at, tz);
  };

  return (
    <Container>
      <Header>
        <Title>
          {t('title', 'To-Do')}
          {data && ownOrNoStore && data.total > 0 && <TotalPill>{data.total > 99 ? '99+' : data.total}</TotalPill>}
        </Title>
        {storeId && canManage && (
          <Button type="button" variant="secondary" onClick={() => setSettingsOpen(true)} data-testid="todo-settings">{t('tasks:settings.open')}</Button>
        )}
      </Header>
      <Content>
        {!storeId && stores.length > 0 && isOwner && ready && <OwnerStores stores={stores} onOpen={pickStore} />}
        {stores.length > 0 && (storeId || !isOwner) && (
          <StorePick>
            <label htmlFor="todo-store">{t('tasks:storePick.label')}</label>
            <StandardSelect id="todo-store" value={storeId || ''} onChange={e => pickStore(e.target.value)}>
              <option value="">{storeId ? t('tasks:storePick.back') : t('tasks:storePick.choose')}</option>
              {stores.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </StandardSelect>
          </StorePick>
        )}
        {!ready ? <DataTableEmpty aria-busy="true">…</DataTableEmpty> : <>
        {mainTabs.length > 0 && !editing && (
          <TabContainer>
            {mainTabs.map(k => (
              <Tab key={k} active={main === k} onClick={() => openMain(k)} data-testid={`todos-main-${k}`}>{t(`tasks:tabs.${k}`)}</Tab>
            ))}
          </TabContainer>
        )}
        {storeId && editing && <ScheduleEditor storeId={storeId} onBack={() => setView(null)} />}
        {storeId && main === 'today' && !editing && <StoreToday key={storeId} storeId={storeId} ownStore={ownStore} onEditSchedule={() => setView('schedule')} />}
        {storeId && main === 'tasks' && <StoreTaskList key={storeId} storeId={storeId} ownStore={ownStore} />}
        {storeId && main === 'board' && canManage && <StoreBoard key={storeId} storeId={storeId} />}
        {storeId && settingsOpen && (
          <TodoSettingsModal storeId={storeId} onClose={() => setSettingsOpen(false)} onSaved={() => { setSettingsOpen(false); load(); }} />
        )}

        {showProcess && <>
        <Lead>{t('lead', 'Everything waiting for you, in one place. Open an item to handle it.')}</Lead>
        <TabContainer>
          {shownTabs.map(k => (
            <Tab key={k} active={tab === k} onClick={() => go(k)} data-testid={`todos-tab-${k}`}>
              {t(`tabs.${k}`)}{groupCounts[k] > 0 ? ` ${groupCounts[k]}` : ''}
            </Tab>
          ))}
        </TabContainer>

        {loading && !data && <DataTableEmpty>{t('loading', 'Loading…')}</DataTableEmpty>}
        {error && !data && (
          <ErrorBox>
            {error} <Button variant="secondary" size="small" onClick={() => load()}>{t('retry', 'Try again')}</Button>
          </ErrorBox>
        )}

        {data && failedHere.length > 0 && (
          <ErrorBox data-testid="todos-failed">
            {t('failed', 'Could not load: {{list}}', { list: failedHere.map(kindTitle).join(', ') })}
            {' '}<Button variant="secondary" size="small" onClick={() => load()}>{t('retry', 'Try again')}</Button>
          </ErrorBox>
        )}

        {data && visibleKinds.length === 0 && failedHere.length === 0 && (
          <DataTableEmpty data-testid="todos-empty">{tab === 'all' ? t('emptyAll', 'Nothing to do right now.') : t('emptyTab', 'Nothing to do here right now.')}</DataTableEmpty>
        )}

        <KindList>
          {visibleKinds.map(k => (
            <KindCard key={k.kind} $urgent={k.urgent > 0} data-testid={`todos-kind-${k.kind}`}>
              <KindHead>
                <KindTitleWrap>
                  <KindTitle>{kindTitle(k.kind)}</KindTitle>
                  <KindCount>{t('count', '{{count}} items', { count: k.count })}</KindCount>
                  {k.urgent > 0 && <UrgentTag>{t(`kinds.${k.kind}.urgent`, { count: Math.min(k.urgent, k.count), defaultValue: t('urgent', 'Urgent') })}</UrgentTag>}
                  {k.kind === 'po_approvals' && !!k.extra?.standing && <SubNote>{t('preview.standing', '{{count}} standing orders', { count: k.extra.standing })}</SubNote>}
                </KindTitleWrap>
                {k.link && (
                  <Button variant={k.urgent > 0 ? 'primary' : 'secondary'} size="small" onClick={() => navigate(k.link as string)}>
                    {kindOpen(k.kind)}
                  </Button>
                )}
              </KindHead>
              {(k.preview || []).length > 0 && (
                <PreviewList>
                  {(k.preview || []).map((r, i) => {
                    const sub = previewSub(k, r);
                    const when = previewWhen(k, r);
                    const inner = (
                      <>
                        <PreviewMain>
                          <PreviewLabel>{r.urgent && <Dot aria-hidden />}{r.label || '—'}</PreviewLabel>
                          {sub && <PreviewSub>{sub}</PreviewSub>}
                        </PreviewMain>
                        <PreviewSide>
                          {r.amount != null && <PreviewAmount>{formatCurrency(r.amount, r.currency || 'MYR')}</PreviewAmount>}
                          {when && <PreviewWhen>{when}</PreviewWhen>}
                        </PreviewSide>
                      </>
                    );
                    return r.link
                      ? <PreviewLink key={`${r.id}-${i}`} to={r.link}>{inner}</PreviewLink>
                      : <PreviewRowBox key={`${r.id}-${i}`}>{inner}</PreviewRowBox>;
                  })}
                  {k.count > (k.preview || []).length && k.link && (
                    <MoreLink to={k.link}>{t('more', '+ {{count}} more', { count: k.count - (k.preview || []).length })}</MoreLink>
                  )}
                </PreviewList>
              )}
            </KindCard>
          ))}
        </KindList>
        </>}
        </>}
      </Content>
    </Container>
  );
};

export default TodosPage;

// ── 모양 (색 = RA 표준: primary #635BFF · danger #EF4444) ──
const Lead = styled.p`
  margin: 0 0 16px;
  color: #6B7280;
  font-size: 14px;
`;
const StorePick = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 16px;
  font-size: 14px;
  color: #374151;
  select { width: auto; max-width: 100%; }
`;
const TotalPill = styled.span`
  display: inline-block;
  margin-left: 10px;
  min-width: 26px;
  padding: 2px 8px;
  border-radius: 12px;
  background: #635BFF;
  color: #FFFFFF;
  font-size: 14px;
  font-weight: 600;
  text-align: center;
  vertical-align: middle;
`;
const ErrorBox = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
  padding: 10px 14px;
  border: 1px solid #FCA5A5;
  background: #FEF2F2;
  color: #B91C1C;
  border-radius: 8px;
  font-size: 13px;
`;
const KindList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
`;
const KindCard = styled.section<{ $urgent: boolean }>`
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-left: 4px solid ${p => (p.$urgent ? '#EF4444' : '#635BFF')};
  border-radius: 8px;
  padding: 14px 16px;
`;
const KindHead = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
`;
const KindTitleWrap = styled.div`
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
`;
const KindTitle = styled.h3`
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: #111827;
`;
const KindCount = styled.span`
  font-size: 14px;
  font-weight: 600;
  color: #374151;
`;
const UrgentTag = styled.span`
  font-size: 12px;
  font-weight: 600;
  color: #B91C1C;
  background: #FEF2F2;
  border: 1px solid #FCA5A5;
  border-radius: 10px;
  padding: 1px 8px;
`;
const SubNote = styled.span`
  font-size: 12px;
  color: #6B7280;
`;
const PreviewList = styled.div`
  margin-top: 10px;
  border-top: 1px solid #F3F4F6;
`;
const rowCss = `
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 2px;
  border-bottom: 1px solid #F3F4F6;
  color: inherit;
  text-decoration: none;
  min-height: 40px;
`;
const PreviewLink = styled(Link)`
  ${rowCss}
  &:hover { background: #F9FAFB; }
`;
const PreviewRowBox = styled.div`
  ${rowCss}
`;
const PreviewMain = styled.div`
  min-width: 0;
  flex: 1;
`;
const PreviewLabel = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  color: #111827;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;
const Dot = styled.span`
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #EF4444;
  flex-shrink: 0;
`;
const PreviewSub = styled.div`
  font-size: 12px;
  color: #6B7280;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;
const PreviewSide = styled.div`
  text-align: right;
  flex-shrink: 0;
`;
const PreviewAmount = styled.div`
  font-size: 13px;
  font-weight: 600;
  color: #111827;
`;
const PreviewWhen = styled.div`
  font-size: 12px;
  color: #6B7280;
`;
const MoreLink = styled(Link)`
  display: inline-block;
  margin-top: 8px;
  font-size: 13px;
  color: #635BFF;
  text-decoration: none;
  &:hover { text-decoration: underline; }
`;
