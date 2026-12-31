import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { useAuth, UserContextOption } from '../../contexts/AuthContext';
import { Button, IconButton, ThemedButton } from '../../components/UI';
import ConfirmModal from '../../components/ConfirmModal';
import { useStore } from '../../contexts/StoreContext';
import { formatDate } from '../../utils/dateFormat';
import { getAuthToken } from '../../utils/auth';
import ContextRequestModal from './ContextRequestModal';
import { Modal, ModalButton, FormGroup, FormLabel, FormTextArea, FormInput } from '../../components/UI/Modal';
import { MENU_GROUPS, WORK_ACCESS } from '../../components/Staff/StaffPermissionPicker';
import { DEMO_BUNDLE, DemoBundleAccount, isDemoBundleUser, switchToDemoAccount } from '../../utils/demoAccountSwitch';
import { managerPermissionTagLabel } from '../../components/Brand/ManagerPermissionPicker';

/**
 * 컨텍스트 선택 화면 ("어느 자격으로 들어갈까").
 * docs/MULTI_CONTEXT_LOGIN_DESIGN.md §6.1.
 *
 * 부여받은 모자가 없으면 목록은 [기본 정체] 1개뿐이라 로그인은 여기 오지 않고 곧장 대시보드로 간다
 * (LoginPage 가 판단). 이 화면은 모자가 2개 이상인 사람과, 상시 전환으로 다시 들어온 사람만 본다.
 *
 * ⚠ 목록의 단일 소스는 `GET /api/auth/contexts` — 로그인 응답의 contexts 는 최초 표시 최적화일 뿐,
 *   부여/회수 직후에도 정확하려면 진입 시 다시 읽어야 한다.
 *
 * v1.3(2026-10-05): 리스트 맨 아래 = 내 역할 요청 행(승인 대기·거절) + 「+ 역할 추가 요청」 카드.
 *   요청은 부여가 아니다 — 승인자(매장 RA 또는 SA)가 승인할 때만 카드가 생긴다(설계 §8-3 봉인 유지).
 */

const Page = styled.div`
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px 20px;
  background: var(--pos-bg, #F6F9FC);
`;

const Panel = styled.div`
  width: 100%;
  max-width: 560px;
`;

const Header = styled.div`
  margin-bottom: 20px;
  text-align: center;
`;

const Title = styled.h1`
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 600;
  color: var(--pos-text, #0A2540);
`;

const Subtitle = styled.p`
  margin: 0;
  font-size: 14px;
  color: var(--pos-text-muted, #425466);
`;

const List = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
`;

// 터치 단말 전제 — 카드 자체가 액션이라 최소 높이를 넉넉히 잡는다(44px 이상).
// 로컬 버튼 스타일 신규 금지(디자인 단일 기준) → 공용 Button 을 확장한다.
const Card = styled(Button)`
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 68px;
  padding: 16px 18px;
  border: 1px solid var(--pos-border, #E3E8EE);
  border-radius: 12px;
  background: var(--pos-surface, #FFFFFF);
  color: var(--pos-text, #0A2540);
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;

  /* ⚠ 공용 Button 의 기본형은 **보라 배경 + 흰 글자**라, hover 규칙이 배경을 진한 보라로 바꾼다.
     카드로 쓰려고 배경만 흰색으로 덮으면 hover 순간 배경만 보라로 돌아가 **글자가 안 보인다**
     (실측: 배경 rgb(90,84,229) + 글자 rgb(10,37,64)). 그래서 hover 에서도 배경·글자색을
     명시적으로 유지하고, 강조는 테두리·그림자로만 준다. */
  &:hover:not(:disabled) {
    background: var(--pos-surface, #FFFFFF);
    color: var(--pos-text, #0A2540);
    border-color: #635BFF;
    box-shadow: 0 2px 8px rgba(99, 91, 255, 0.12);
  }

  &:focus-visible {
    background: var(--pos-surface, #FFFFFF);
    color: var(--pos-text, #0A2540);
    outline: 2px solid #635BFF;
    outline-offset: 2px;
  }

  &:active:not(:disabled) {
    background: var(--pos-surface, #FFFFFF);
    color: var(--pos-text, #0A2540);
    transform: none;
  }

  &:disabled {
    opacity: 0.6;
    cursor: default;
  }
`;

const CardGlyph = styled.span`
  font-size: 20px;
  line-height: 1;
  color: #635BFF;
`;

const CardText = styled.span`
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
`;

const CardLabel = styled.span`
  font-size: 15px;
  font-weight: 600;
  color: var(--pos-text, #0A2540);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const CardRole = styled.span`
  font-size: 13px;
  color: var(--pos-text-muted, #425466);
`;

const ErrorText = styled.p`
  margin: 14px 0 0;
  font-size: 13px;
  color: #EF4444;
  text-align: center;
`;

// 내 요청 행 — 카드와 같은 높이, 눌리지 않는다(상태 표시 + 오른쪽 ✕ 만).
const RequestRow = styled.div`
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 68px;
  padding: 12px 12px 12px 18px;
  border: 1px solid var(--pos-border, #E3E8EE);
  border-radius: 12px;
  background: var(--pos-bg, #F6F9FC);
  box-sizing: border-box;
`;

const RequestText = styled(CardText)`
  flex: 1;
`;

const RequestStatus = styled.span<{ $rejected?: boolean }>`
  font-size: 13px;
  color: ${p => (p.$rejected ? '#EF4444' : 'var(--pos-text-muted, #425466)')};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

// 「+ 역할 추가 요청」 — 카드(공용 Button 확장)를 다시 확장: 점선 테두리 · 가운데 정렬.
const AddCard = styled(Card)`
  justify-content: center;
  border-style: dashed;
  color: #635BFF;
  font-weight: 600;

  &:hover:not(:disabled) {
    color: #635BFF;
  }
`;

const SentText = styled.p`
  margin: 12px 0 0;
  font-size: 13px;
  color: var(--pos-text, #0A2540);
  text-align: center;
`;

// 요청은 받을 수 있지만 부여는 승인자만 한다(셀프 부여 금지 — 설계 §8-3). 누가 검토하는지 알려 준다.
const FooterHint = styled.p`
  margin: 16px 0 0;
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
  color: var(--pos-text-muted, #425466);
`;

// 데모 묶음 제목 — 데모 계정으로 들어온 사람에게만 보인다(2026-10-11).
// v1.4 받은 초대 — 요청 행과 같은 틀, 오른쪽에 수락·거절(좁은 폭에선 줄바꿈).
const InviteRow = styled(RequestRow)`
  flex-wrap: wrap;
`;

// 좁은 폭에선 글이 먼저 자리를 잡고(최소 180px) 버튼이 아랫줄로 내려간다 — 매장 이름·초대한 사람이 잘리지 않게.
const InviteText = styled(RequestText)`
  min-width: 180px;
`;

const InviteStatus = styled(RequestStatus)`
  white-space: normal;
`;

const InviteActions = styled.div`
  display: flex;
  gap: 8px;
  align-items: center;
  margin-left: auto;
`;

const InvitePerms = styled.div`
  width: 100%;
  padding-left: 38px;
  font-size: 12px;
  color: var(--pos-text-muted, #425466);
  line-height: 1.6;
`;

const InviteError = styled.div`
  width: 100%;
  padding-left: 38px;
  font-size: 13px;
  color: #EF4444;
`;

const LinkToggle = styled.span`
  margin-left: 6px;
  color: #635BFF;
  cursor: pointer;
  text-decoration: underline;
`;

const permLabel = (k: string) => [...WORK_ACCESS, ...MENU_GROUPS].find(g => g.key === k)?.label || k;

const SectionTitle = styled.p`
  margin: 12px 0 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--pos-text-muted, #425466);
`;

const Footer = styled.div`
  margin-top: 20px;
  display: flex;
  justify-content: center;
`;

const contextKey = (c: UserContextOption) => `${c.kind}:${c.entity_type}:${c.entity_id ?? 'none'}:${c.role}`;

interface Invitation {
  id: number;
  entity_id: number;
  role: string;
  label: string | null;
  permissions: string[];
  message: string | null;
  invited_by_name: string | null;
  created_at: string;
  // 브랜드 매니저 초대 묶음(보낸 사람×회사 · 2026-12-14) — 같은 group 은 카드 1장·수락 한 번
  group?: string;
  company_label?: string | null;
  // 화면에서 묶은 카드만: 묶음의 초대 id 전부 · 브랜드 이름들
  ids?: number[];
  brand_names?: string[];
}

// 같은 group 의 초대를 카드 1장으로 — 대표 id = 가장 작은 id · 권한 = 가장 최근 초대 값(서버 수락 규칙과 같음)
function groupInvitations(list: Invitation[]): Invitation[] {
  const out: Invitation[] = [];
  const byGroup = new Map<string, Invitation[]>();
  for (const inv of list) {
    if (!inv.group) { out.push(inv); continue; }
    if (!byGroup.has(inv.group)) { byGroup.set(inv.group, []); out.push({ ...inv, ids: [] }); }
    byGroup.get(inv.group)!.push(inv);
  }
  return out.map((inv) => {
    if (!inv.group) return inv;
    const rows = byGroup.get(inv.group)!;
    const latest = rows.reduce((a, b) => (new Date(b.created_at) >= new Date(a.created_at) ? b : a));
    const names = rows.map((r) => r.label).filter((x): x is string => !!x).sort((a, b) => a.localeCompare(b));
    return {
      ...latest,
      id: Math.min(...rows.map((r) => r.id)),
      ids: rows.map((r) => r.id),
      brand_names: names,
      label: inv.company_label || latest.label,
    };
  });
}

// 브랜드 이름 나열 — 3개 넘으면 «첫 2개 +N»
const brandList = (names: string[] | undefined, t: (k: string, o?: any) => string): string => {
  if (!names || !names.length) return '';
  if (names.length <= 3) return t('context.card.brands', { names: names.join(', ') });
  return t('context.card.brandsMore', { names: names.slice(0, 2).join(', '), count: names.length - 2 });
};

interface MyRequest {
  id: number;
  entity_type: 'restaurant' | 'brand';
  entity_id: number;
  role: string;
  label: string | null;
  status: 'pending' | 'rejected';
  decision_note: string | null;
  created_at: string;
}

const REQUEST_ROLE_KEY: Record<string, string> = {
  'Staff': 'context.request.typeStoreStaff',
  'Restaurant Admin': 'context.request.typeStoreAdmin',
  'Restaurant Owner': 'context.request.typeStoreOwner',
  'Brand Manager': 'context.request.typeBrandManager'
};

const requestHeaders = () => {
  const token = getAuthToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
};

const ContextSelectPage: React.FC = () => {
  const { t } = useTranslation('auth');
  const navigate = useNavigate();
  const location = useLocation();
  // 알림 버튼(/go)이 «이 계정엔 그 자격이 없다» 며 보낸 안내 한 줄 (2026-10-22 notification-addressee)
  const entryNotice = typeof (location.state as any)?.notice === 'string' ? (location.state as any).notice as string : null;
  const { contexts, refreshContexts, switchContext, logout, user, login } = useAuth();
  const { getStoreInfo } = useStore();

  const [list, setList] = useState<UserContextOption[]>(contexts);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<UserContextOption | null>(null);

  // ── 역할 추가 요청 (v1.3) — SA 와 demo 계정은 입구 없음(서버도 403).
  // 데모 묶음 계정(데모 5개)은 is_test 로만 표시된 것도 있어 따로 막는다 — 데모끼리는 아래 «데모 계정» 카드로 오간다.
  const isDemoBundle = isDemoBundleUser(user);
  const canRequest = !!user && user.role !== 'System Admin' && !user.isDemo && !isDemoBundle;
  const [myRequests, setMyRequests] = useState<MyRequest[]>([]);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<MyRequest | null>(null);
  // v1.4 받은 초대 — 매장 관리자가 이 계정을 직원으로 초대(수락해야 카드가 생긴다).
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [inviteErrors, setInviteErrors] = useState<Record<number, string>>({});
  const [inviteBusy, setInviteBusy] = useState<number | null>(null);
  const [permsOpen, setPermsOpen] = useState<number | null>(null);
  const [declineTarget, setDeclineTarget] = useState<Invitation | null>(null);
  const [declineNote, setDeclineNote] = useState('');
  // PIN 으로 들어온 세션에서 다른 매장을 고르면 — 그 자리에서 비밀번호를 받아 넘어간다
  // (2026-11-13 Irene «다시 핀을 풀던지 하면서 안내를 하던지 해야지» · Fable 권고 A).
  // 서버 새 길 없음: 기존 비밀번호 로그인 → 기존 매장 전환. PIN 세션 전환 차단(403 PIN_SESSION)은 그대로.
  const [pwTarget, setPwTarget] = useState<UserContextOption | null>(null);
  const [pwValue, setPwValue] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  const loadMyRequests = useCallback(async () => {
    if (!canRequest) return;
    try {
      const res = await fetch('/api/context-requests/mine', { headers: requestHeaders() });
      const body = await res.json().catch(() => null);
      if (res.ok && body && Array.isArray(body.data)) setMyRequests(body.data);
      if (res.ok && body) setInvitations(Array.isArray(body.meta?.invitations) ? body.meta.invitations : []);
    } catch { /* 요청 목록은 부가 정보 — 실패해도 카드 선택은 된다 */ }
  }, [canRequest]);

  const setInviteError = (id: number, msg: string | null) =>
    setInviteErrors(prev => { const n = { ...prev }; if (msg) n[id] = msg; else delete n[id]; return n; });

  const acceptInvite = useCallback(async (inv: Invitation) => {
    if (inviteBusy) return;
    setInviteBusy(inv.id);
    setInviteError(inv.id, null);
    try {
      const res = inv.ids && inv.ids.length
        ? await fetch('/api/context-requests/accept-group', { method: 'POST', headers: requestHeaders(), body: JSON.stringify({ ids: inv.ids }) })
        : await fetch(`/api/context-requests/${inv.id}/accept`, { method: 'POST', headers: requestHeaders() });
      const body = await res.json().catch(() => null);
      const failed = Array.isArray(body?.data?.results) ? body.data.results.find((r: any) => r.status === 'failed') : null;
      if (!res.ok) {
        setInviteError(inv.id, (body && body.message) || t('context.invite.failed'));
      } else {
        if (failed) setInviteError(inv.id, failed.reason || t('context.invite.failed'));
        const fresh = await refreshContexts();
        if (fresh) setList(fresh);
      }
    } catch {
      setInviteError(inv.id, t('context.invite.failed'));
    }
    setInviteBusy(null);
    loadMyRequests();
  }, [inviteBusy, refreshContexts, loadMyRequests, t]);

  const declineInvite = useCallback(async () => {
    const inv = declineTarget;
    if (!inv) return;
    setDeclineTarget(null);
    setInviteError(inv.id, null);
    try {
      const res = inv.ids && inv.ids.length
        ? await fetch('/api/context-requests/decline-group', {
          method: 'POST',
          headers: requestHeaders(),
          body: JSON.stringify({ ids: inv.ids, note: declineNote.trim() || undefined })
        })
        : await fetch(`/api/context-requests/${inv.id}/decline`, {
          method: 'POST',
          headers: requestHeaders(),
          body: JSON.stringify({ note: declineNote.trim() || undefined })
        });
      const body = await res.json().catch(() => null);
      if (!res.ok) setInviteError(inv.id, (body && body.message) || t('context.invite.failed'));
    } catch {
      setInviteError(inv.id, t('context.invite.failed'));
    }
    setDeclineNote('');
    loadMyRequests();
  }, [declineTarget, declineNote, loadMyRequests, t]);

  useEffect(() => { loadMyRequests(); }, [loadMyRequests]);

  const removeRequest = useCallback(async (r: MyRequest) => {
    try {
      await fetch(`/api/context-requests/${r.id}`, { method: 'DELETE', headers: requestHeaders() });
    } catch { /* 다시 읽어 실제 상태를 보여 준다 */ }
    setRequestSent(false);
    loadMyRequests();
  }, [loadMyRequests]);

  // ── 데모 묶음 (2026-10-11 Irene «데모들 여기서 다 확인되게») — 지금 계정을 뺀 데모 4개.
  //   카드를 누르면 그 데모 계정으로 새로 로그인한다(모자 전환이 아니라 계정 전환 — 페이지를 새로 연다).
  const otherDemos = useMemo(
    () => (isDemoBundle ? DEMO_BUNDLE.filter(d => d.role !== user?.role) : []),
    [isDemoBundle, user?.role]
  );

  const onPickDemo = useCallback(async (d: DemoBundleAccount) => {
    setBusyKey(`demo:${d.key}`);
    setError(null);
    try {
      await switchToDemoAccount(d.key);
    } catch (e: any) {
      setBusyKey(null);
      setError(e?.message || t('context.switchFailed'));
    }
  }, [t]);

  // 타임존 없는 날짜 표시 금지 — 매장 타임존이 없으면 날짜를 생략한다.
  const requestDate = (iso: string): string | null => {
    const tz = getStoreInfo()?.timeZone;
    return tz ? formatDate(iso, tz) : null;
  };

  // 조회에 성공하면 **결과가 줄어들었어도 그대로 반영**한다 — 회수된 모자가 화면에 남으면 안 된다.
  // (실패는 null 로 구분되며, 그때만 직전 목록을 유지한다.)
  useEffect(() => {
    refreshContexts().then((fresh) => { if (fresh) setList(fresh); });
  }, [refreshContexts]);

  // 승인·거절·회수 즉시 반영 — 소켓 신호(context-changed) + 탭이 다시 보일 때 1회(소켓이 끊겨 있었을 때 대비).
  // focus 는 쓰지 않는다(모달·입력 포커스마다 연발).
  useEffect(() => {
    const reload = () => {
      refreshContexts().then((fresh) => { if (fresh) setList(fresh); });
      loadMyRequests();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('context-changed', reload);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('context-changed', reload);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshContexts, loadMyRequests]);

  // 이 기기가 특정 매장 POS 로 고정돼 있는지 — 다른 매장으로 넘어갈 때 강하게 경고한다.
  // (로그인 시에만 기록되는 값이라 컨텍스트 전환이 이 값을 덮어쓰지 않는다 — 설계 §4.5)
  const deviceRestaurant = useMemo(() => {
    try {
      const raw = localStorage.getItem('pos_device_restaurant');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, []);

  // 브랜드 매니저 초대는 보낸 사람×회사로 묶어 카드 1장(2026-12-14)
  const groupedInvitations = useMemo(() => groupInvitations(invitations), [invitations]);

  // 본래 정체를 항상 맨 위에 — 구글 계정 선택이 주 계정을 배지 없이 맨 위에 두는 방식과 같다.
  const orderedList = useMemo(
    () => [...list].sort((a, b) => (a.kind === 'default' ? -1 : 0) - (b.kind === 'default' ? -1 : 0)),
    [list]
  );

  const applySwitch = useCallback(async (ctx: UserContextOption) => {
    setBusyKey(contextKey(ctx));
    setError(null);
    const target = ctx.kind === 'default'
      ? { target: 'default' as const }
      : { entity_type: ctx.entity_type, entity_id: ctx.entity_id as number, role: ctx.role };

    const res = await switchContext(target);
    setBusyKey(null);
    if (!res.ok && res.error === 'PIN_SESSION') {
      // PIN 으로 들어온 세션은 매장·권한을 못 바꾼다(서버 403 PIN_SESSION · 2026-11-13 hat-admin-pin §2.4-1)
      // → 막다른 오류 대신 비밀번호 확인 창. 맞으면 비밀번호 세션이 되고 고른 곳으로 다시 전환한다.
      setPwTarget(ctx);
      setPwValue('');
      setPwError(null);
      return;
    }
    if (!res.ok) {
      setError(t('context.switchFailed'));
      // 실패 원인이 "회수됨"일 수 있으므로 목록을 다시 읽는다.
      refreshContexts().then((fresh) => { if (fresh) setList(fresh); });
      return;
    }
    // 기기 매장 기억(2026-11-13 hat-admin-pin §2.5 · D2): 매장으로 넘어갔으면 — 기억이 비어 있으면 채우고,
    // 다른 매장이 적혀 있으면(onPick 의 «다른 매장 기기» 확인을 거친 경우만 여기 옴) 확정한 매장으로 바꾼다.
    if (ctx.entity_type === 'restaurant' && ctx.entity_id != null) {
      try {
        const raw = localStorage.getItem('pos_device_restaurant');
        const cur = raw ? JSON.parse(raw) : null;
        if (!cur?.id || String(cur.id) !== String(ctx.entity_id)) {
          localStorage.setItem('pos_device_restaurant', JSON.stringify({ id: String(ctx.entity_id), name: ctx.kind === 'default' ? '' : (ctx.label || '') }));
        }
      } catch { /* blocked storage */ }
    }
    navigate(res.path || '/pos', { replace: true });
  }, [switchContext, refreshContexts, navigate, t]);

  // PIN 토큰에 실린 이 계정의 로그인 아이디(이메일 → 없으면 아이디). 화면 user 에는 아이디가 없어서 토큰에서 읽는다.
  // 고정값이라 다른 계정으로 넘어가는 길이 아니다 — 같은 사람이 비밀번호로 자기 확인만 한다.
  const pinIdentifier = useMemo(() => {
    try {
      const tok = getAuthToken();
      const part = tok ? tok.split('.')[1] : '';
      if (!part) return '';
      const json = JSON.parse(decodeURIComponent(escape(atob(part.replace(/-/g, '+').replace(/_/g, '/')))));
      return String(json.email || json.username || '');
    } catch {
      return '';
    }
  }, [pwTarget]); // eslint-disable-line react-hooks/exhaustive-deps

  const submitPassword = useCallback(async () => {
    const ctx = pwTarget;
    if (!ctx || !pinIdentifier || !pwValue || pwBusy) return;
    setPwBusy(true);
    setPwError(null);
    try {
      // 틀리면 login 이 false 를 돌려주고 토큰·화면 주인은 그대로(PIN 세션 유지).
      const ok = await login(pinIdentifier, pwValue);
      if (!ok) {
        setPwError(t('context.pinUnlock.wrong', 'Incorrect password.'));
        setPwBusy(false);
        return;
      }
    } catch (e: any) {
      setPwError(e?.message || t('context.pinUnlock.failed', 'Could not sign in. Please try again.'));
      setPwBusy(false);
      return;
    }
    setPwBusy(false);
    setPwTarget(null);
    setPwValue('');
    applySwitch(ctx);
  }, [pwTarget, pinIdentifier, pwValue, pwBusy, login, applySwitch, t]);

  const onPick = useCallback((ctx: UserContextOption) => {
    const deviceRid = deviceRestaurant?.id ? String(deviceRestaurant.id) : null;
    const targetRid = ctx.entity_id != null ? String(ctx.entity_id) : null;
    // 기기가 고정된 매장과 다른 곳으로 가려는 경우에만 확인을 받는다.
    if (deviceRid && targetRid !== deviceRid) {
      setConfirmTarget(ctx);
      return;
    }
    applySwitch(ctx);
  }, [deviceRestaurant, applySwitch]);

  return (
    <Page>
      <Panel>
        <Header>
          <Title>{t('context.select.title')}</Title>
          <Subtitle>{t('context.select.subtitle')}</Subtitle>
          {entryNotice && <Subtitle style={{ fontWeight: 600, color: '#B45309' }}>{entryNotice}</Subtitle>}
          {invitations.length > 0 && <Subtitle style={{ fontWeight: 600, color: 'var(--pos-text, #0A2540)' }}>{t('context.invite.banner')}</Subtitle>}
        </Header>

        <List>
          {orderedList.map((ctx) => (
            // 카드 제목은 서버가 정한다 — 기본 카드 = 그 역할 관리자 화면(회사 정보·매장)에서 정한 이름, 부여·오너 카드 = 들어갈 곳의 이름.
            // "기본" 배지는 두지 않는다 — 고르는 사람에겐 3장이 전부 동등한 선택지라 아무 질문에도
            // 답하지 않는 라벨이었다. "내 원래 자리"라는 정보는 **맨 위 고정**으로 전달한다.
            <Card key={contextKey(ctx)} onClick={() => onPick(ctx)} disabled={busyKey !== null}>
              <CardGlyph aria-hidden="true">{ctx.kind === 'default' ? '◉' : ctx.entity_type === 'owner' ? '◯' : ctx.entity_type === 'brand' ? '◐' : '▦'}</CardGlyph>
              <CardText>
                <CardLabel>{ctx.label}</CardLabel>
                <CardRole>
                  {ctx.role}
                  {ctx.kind === 'granted' && ctx.entity_type === 'brand' && ctx.brand_names && ctx.brand_names.length > 0
                    ? ` · ${brandList(ctx.brand_names, t)}` : ''}
                </CardRole>
              </CardText>
            </Card>
          ))}

          {otherDemos.length > 0 && <SectionTitle>{t('context.demo.title')}</SectionTitle>}
          {otherDemos.map((d) => (
            <Card key={`demo:${d.key}`} onClick={() => onPickDemo(d)} disabled={busyKey !== null}>
              <CardGlyph aria-hidden="true">{d.glyph}</CardGlyph>
              <CardText>
                <CardLabel>{t(`context.demo.${d.key}`)}</CardLabel>
                <CardRole>{d.role}</CardRole>
              </CardText>
            </Card>
          ))}

          {/* 받은 초대 — 행동이 필요한 것이 먼저(요청 행 위) */}
          {invitations.length > 0 && <SectionTitle>{t('context.invite.title')}</SectionTitle>}
          {groupedInvitations.map((inv) => {
            const date = requestDate(inv.created_at);
            // 매장 관리자 초대(새 매장 만들 때 · 2026-10-29)는 권한 목록이 없다 — 역할만 보인다.
            const isAdminInvite = inv.role === 'Restaurant Admin';
            // 브랜드 매니저 초대(브랜드 주인이 보냄 · 2026-11-24) — 메뉴 권한 키는 브랜드 매니저 표
            const isBrandInvite = inv.role === 'Brand Manager';
            const line = isAdminInvite
              ? t('context.invite.lineAdmin', { who: inv.invited_by_name || '—' })
              : isBrandInvite
                ? t('context.invite.lineBrandManager', { who: inv.invited_by_name || '—', count: inv.permissions.length })
                  + (inv.brand_names && inv.brand_names.length ? ` · ${t('context.invite.brandsLine', { names: inv.brand_names.join(', ') })}` : '')
                : t('context.invite.line', { who: inv.invited_by_name || '—', count: inv.permissions.length });
            const typeKey = isAdminInvite ? 'context.request.typeStoreAdmin'
              : isBrandInvite ? 'context.request.typeBrandManager' : 'context.request.typeStoreStaff';
            const permText = (k: string) => (isBrandInvite ? managerPermissionTagLabel(k, t) : permLabel(k));  // 'products:view' → «Products · View»
            return (
              <InviteRow key={`inv-${inv.id}`}>
                <CardGlyph aria-hidden="true">{isBrandInvite ? '◐' : '▦'}</CardGlyph>
                <InviteText>
                  <CardLabel>{inv.label || t('context.request.deletedTarget')}</CardLabel>
                  <InviteStatus>
                    {t(typeKey)} · {line}{date ? ` · ${date}` : ''}
                    {!isAdminInvite && (
                      <LinkToggle role="button" tabIndex={0} onClick={() => setPermsOpen(permsOpen === inv.id ? null : inv.id)}>
                        {t('context.invite.viewPermissions')}
                      </LinkToggle>
                    )}
                  </InviteStatus>
                </InviteText>
                <InviteActions>
                  <ThemedButton variant="primary" size="small" disabled={inviteBusy !== null} onClick={() => acceptInvite(inv)}>
                    {t('context.invite.accept')}
                  </ThemedButton>
                  <ThemedButton variant="secondary" size="small" disabled={inviteBusy !== null} onClick={() => { setDeclineNote(''); setDeclineTarget(inv); }}>
                    {t('context.invite.decline')}
                  </ThemedButton>
                </InviteActions>
                {isBrandInvite && inv.group && list.some((c) => c.kind === 'granted' && c.entity_type === 'brand' && c.label === inv.label) && (
                  <InvitePerms>{t('context.invite.addsToCompany', { company: inv.label || '' })}</InvitePerms>
                )}
                {permsOpen === inv.id && (
                  <InvitePerms>{inv.permissions.map(permText).join(' · ')}{inv.message ? ` — “${inv.message}”` : ''}</InvitePerms>
                )}
                {inviteErrors[inv.id] && <InviteError>{inviteErrors[inv.id]}</InviteError>}
              </InviteRow>
            );
          })}

          {/* 맨 아래 — 내 요청(대기·거절) → 「+ 역할 추가 요청」 (Irene 지정 위치) */}
          {canRequest && myRequests.map((r) => {
            const date = r.status === 'pending' ? requestDate(r.created_at) : null;
            const roleLabel = REQUEST_ROLE_KEY[r.role] ? t(REQUEST_ROLE_KEY[r.role]) : r.role;
            const status = r.status === 'pending'
              ? (date ? t('context.request.pending', { date }) : t('context.request.pendingNoDate'))
              : `${t('context.request.rejected')}${r.decision_note ? ` · ${r.decision_note}` : ''}`;
            return (
              <RequestRow key={`req-${r.id}`}>
                <CardGlyph aria-hidden="true">{r.role === 'Restaurant Owner' ? '◯' : r.entity_type === 'brand' ? '◐' : '▦'}</CardGlyph>
                <RequestText>
                  <CardLabel>{r.label || t('context.request.deletedTarget')}</CardLabel>
                  <RequestStatus $rejected={r.status === 'rejected'}>{roleLabel} · {status}</RequestStatus>
                </RequestText>
                <IconButton
                  type="button"
                  variant="delete"
                  title={r.status === 'pending' ? t('context.request.cancel') : t('context.request.dismiss')}
                  aria-label={r.status === 'pending' ? t('context.request.cancel') : t('context.request.dismiss')}
                  onClick={() => (r.status === 'pending' ? setCancelTarget(r) : removeRequest(r))}
                >
                  ✕
                </IconButton>
              </RequestRow>
            );
          })}

          {canRequest && (
            <AddCard onClick={() => { setRequestSent(false); setRequestOpen(true); }} disabled={busyKey !== null}>
              + {t('context.request.add')}
            </AddCard>
          )}
        </List>

        {requestSent && <SentText>{t('context.request.sent')}</SentText>}

        {error && <ErrorText>{error}</ErrorText>}

        <FooterHint>{isDemoBundle ? t('context.demo.hint') : t('context.select.grantHint')}</FooterHint>

        {/* 로그인 직후엔 돌아갈 곳이 없어 "뒤로"가 빈 동작이 된다. 이 화면에서 필요한 탈출구는
            "이 계정으로 안 들어가겠다" = 로그아웃 하나뿐이다. 앱 안에서 들어온 경우엔 쓰던 카드를
            다시 누르면 제자리로 돌아간다. */}
        <Footer>
          <Button variant="secondary" onClick={logout}>
            {t('context.select.logout')}
          </Button>
        </Footer>
      </Panel>

      <ConfirmModal
        isOpen={confirmTarget !== null}
        type="warning"
        title={t('context.confirm.title')}
        message={t('context.confirm.deviceMessage', {
          device: deviceRestaurant?.name || '',
          target: confirmTarget?.label || ''
        })}
        confirmText={t('context.confirm.proceed')}
        cancelText={t('context.confirm.cancel')}
        onConfirm={() => { const c = confirmTarget; setConfirmTarget(null); if (c) applySwitch(c); }}
        onCancel={() => setConfirmTarget(null)}
      />

      {canRequest && (
        <ContextRequestModal
          isOpen={requestOpen}
          onClose={() => setRequestOpen(false)}
          onSent={() => { setRequestOpen(false); setRequestSent(true); loadMyRequests(); }}
          isNativeOwner={(list.find(c => c.kind === 'default')?.role ?? user?.role) === 'Restaurant Owner'}
        />
      )}

      <Modal
        isOpen={declineTarget !== null}
        onClose={() => setDeclineTarget(null)}
        title={t('context.invite.declineTitle')}
        size="small"
        footer={
          <>
            <ModalButton variant="secondary" onClick={() => setDeclineTarget(null)}>{t('context.requests.cancel')}</ModalButton>
            <ModalButton variant="danger" onClick={declineInvite}>{t('context.invite.decline')}</ModalButton>
          </>
        }
      >
        <FormGroup>
          <FormLabel>{t('context.invite.declineNote')}</FormLabel>
          <FormTextArea rows={3} maxLength={300} value={declineNote} onChange={(e) => setDeclineNote(e.target.value)} />
        </FormGroup>
      </Modal>

      <Modal
        isOpen={pwTarget !== null}
        onClose={() => { if (!pwBusy) { setPwTarget(null); setPwValue(''); setPwError(null); } }}
        title={t('context.pinUnlock.title', 'Enter your password')}
        size="small"
        footer={
          <>
            <ModalButton variant="secondary" disabled={pwBusy} onClick={() => { setPwTarget(null); setPwValue(''); setPwError(null); }}>{t('context.requests.cancel')}</ModalButton>
            <ModalButton variant="primary" disabled={pwBusy || !pwValue || !pinIdentifier} onClick={submitPassword}>{t('context.pinUnlock.continue', 'Continue')}</ModalButton>
          </>
        }
      >
        <p style={{ margin: '0 0 12px', fontSize: 14, color: 'var(--pos-text-muted, #425466)' }}>
          {t('context.pinUnlock.body', 'You signed in with a PIN. To go to {{place}}, enter the password for this account.', { place: pwTarget?.label || '' })}
        </p>
        <form onSubmit={(e) => { e.preventDefault(); submitPassword(); }}>
          <FormGroup>
            <FormLabel>{t('context.pinUnlock.account', 'Account')}</FormLabel>
            <FormInput value={pinIdentifier} readOnly autoComplete="username" />
          </FormGroup>
          <FormGroup>
            <FormLabel>{t('context.pinUnlock.password', 'Password')}</FormLabel>
            <FormInput
              type="password"
              autoFocus
              autoComplete="current-password"
              value={pwValue}
              onChange={(e) => { setPwValue(e.target.value); setPwError(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitPassword(); } }}
              data-testid="pin-unlock-password"
            />
          </FormGroup>
          {!pinIdentifier && <p style={{ margin: 0, fontSize: 13, color: '#B45309' }}>{t('context.pinUnlock.noAccount', 'This sign-in has no email or username. Sign out and sign in with your email or username.')}</p>}
          {pwError && <p role="alert" style={{ margin: 0, fontSize: 13, color: '#DC2626' }}>{pwError}</p>}
        </form>
      </Modal>

      <ConfirmModal
        isOpen={cancelTarget !== null}
        type="warning"
        title={t('context.request.cancel')}
        message={t('context.request.cancelConfirm')}
        confirmText={t('context.request.cancel')}
        cancelText={t('context.request.keep')}
        onConfirm={() => { const r = cancelTarget; setCancelTarget(null); if (r) removeRequest(r); }}
        onCancel={() => setCancelTarget(null)}
      />
    </Page>
  );
};

export default ContextSelectPage;
