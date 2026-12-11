import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { Button, ThemedButton } from '../UI';
import ConfirmModal from '../ConfirmModal';
import { Modal, ModalButton, ModalWarning, FormGroup, FormLabel, FormInput } from '../UI/Modal';
import { getAuthToken } from '../../utils/auth';
import { BRAND_MANAGER_PERMISSION_GROUPS } from '../../utils/brandManagerPermissions';

/**
 * 유저별 컨텍스트("모자") 부여 관리 — System Admin 전용 섹션.
 * docs/MULTI_CONTEXT_LOGIN_DESIGN.md §7-P4.
 *
 * v1 은 (매장 × Restaurant Admin), v1.1 은 여기에 (매장 × Restaurant Owner) 를 더한다 — 역할은 이 둘뿐이다.
 * 오너 부여는 user_contexts 행이 아니라 소유행(restaurant_managers)이라 목록·회수도 따로 온다(ownerships).
 *
 * ⚠ 부여는 **다른 사람에게 그 매장의 관리자 권한을 주는 행위**다. 그래서 회수 시 확인을 받고,
 *   대상 매장이 사라진 "고아 모자"도 따로 보여준다(회수 누락을 사람이 알아채게).
 */

const Section = styled.div`
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--pos-border, #E3E8EE);
`;

const Head = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
`;

const Title = styled.h4`
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--pos-text, #0A2540);
`;

const Hint = styled.p`
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--pos-text-muted, #425466);
`;

const Row = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--pos-border, #E3E8EE);
  border-radius: 8px;
  margin-bottom: 8px;
  font-size: 13px;
`;

const RowLabel = styled.span`
  flex: 1;
  min-width: 0;
  color: var(--pos-text, #0A2540);
`;

const Tag = styled.span<{ tone?: 'default' | 'warn' }>`
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: ${(p) => (p.tone === 'warn' ? 'rgba(245, 158, 11, 0.12)' : 'rgba(99, 91, 255, 0.1)')};
  color: ${(p) => (p.tone === 'warn' ? '#B45309' : '#635BFF')};
`;

const Empty = styled.p`
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--pos-text-muted, #425466);
`;

const Picker = styled.select`
  flex: 1;
  min-width: 0;
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--pos-border, #E3E8EE);
  border-radius: 8px;
  background: #FFFFFF;
  font-size: 13px;
`;

const PermBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  margin: -4px 0 8px;
  border: 1px solid var(--pos-border, #E3E8EE);
  border-top: none;
  border-radius: 0 0 8px 8px;
  font-size: 12px;
  color: var(--pos-text, #0A2540);
`;

const PermLine = styled.label`
  display: flex;
  align-items: flex-start;
  gap: 8px;
  line-height: 1.4;
  cursor: pointer;
`;

const PermActions = styled.div`
  display: flex;
  justify-content: flex-end;
`;

const Error = styled.p`
  margin: 8px 0 0;
  font-size: 12px;
  color: #EF4444;
`;

interface Ctx {
  kind: 'default' | 'granted';
  id?: number;
  entity_type: string;
  entity_id: number | null;
  role: string;
  label: string;
  permissions?: string[] | null;
}

// 브랜드 매니저 모자 기본 권한 = 서버 BRAND_MANAGER_HAT_PERMISSIONS(NULL 일 때 기본값)와 같게.
const BM_DEFAULT_PERMISSIONS = ['dashboard', 'products'];

interface Orphan { id: number; entity_type: string; entity_id: number; role: string; }

interface Ownership { id: number; name: string; }

interface Props { userId: number | string; }

const UserContextsSection: React.FC<Props> = ({ userId }) => {
  const { t } = useTranslation('auth');
  const [contexts, setContexts] = useState<Ctx[]>([]);
  const [orphans, setOrphans] = useState<Orphan[]>([]);
  const [ownerships, setOwnerships] = useState<Ownership[]>([]);
  // 부여 유형 — 매장(관리자·오너) / 브랜드(브랜드 관리자, v1.2 2026-10-04)
  const [pickType, setPickType] = useState<'restaurant' | 'brand'>('restaurant');
  const [pickRole, setPickRole] = useState<'Restaurant Admin' | 'Restaurant Owner' | 'Brand Manager'>('Restaurant Admin');
  const [restaurants, setRestaurants] = useState<Array<{ id: number; name: string }>>([]);
  const [brands, setBrands] = useState<Array<{ id: number; name: string }>>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 브랜드 매니저 모자 메뉴 권한(2026-10-26) — 부여할 때 고르는 값 · 이미 있는 모자별 고치는 중인 값
  const [grantPerms, setGrantPerms] = useState<string[]>(BM_DEFAULT_PERMISSIONS);
  const [editPerms, setEditPerms] = useState<Record<number, string[]>>({});
  const [revoking, setRevoking] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  // 매장 관리자 모자 PIN «새로 정하기»(2026-12-11 admin-sets-hat-pin §3.2) — 값은 보이지 않고 바꾸기만 · 누가 바꿨는지 서버가 기록
  const [pinCtx, setPinCtx] = useState<Ctx | null>(null);
  const [pinValue, setPinValue] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinDone, setPinDone] = useState<string | null>(null);

  const headers = useCallback(() => {
    const token = getAuthToken();
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/users/${userId}/contexts`, { headers: headers() });
      if (!res.ok) { setError(t('context.admin.loadFailed')); return; }
      const json = await res.json();
      setContexts(json?.data?.contexts || []);
      setOrphans(json?.data?.orphans || []);
      setOwnerships(json?.data?.ownerships || []);
      setError(null);
    } catch {
      setError(t('context.admin.loadFailed'));
    }
  }, [userId, headers, t]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/restaurants', { headers: headers() });
        if (!res.ok) return;
        const json = await res.json();
        const list = (json?.data || json || []).map((r: any) => ({ id: r.id, name: r.name }));
        setRestaurants(list);
      } catch { /* 목록 실패 시 부여 UI 만 비활성 — 조회는 계속 동작 */ }
    })();
  }, [headers]);

  // 브랜드 목록 — 응답은 배열 그대로(routes/brands-core.js GET /)
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/brands', { headers: headers() });
        if (!res.ok) return;
        const json = await res.json();
        const arr = Array.isArray(json) ? json : (json?.data || []);
        setBrands(arr.map((b: any) => ({ id: b.id, name: b.name })));
      } catch { /* 목록 실패 시 브랜드 부여만 비활성 */ }
    })();
  }, [headers]);

  const changeType = (next: 'restaurant' | 'brand') => {
    setPickType(next);
    setPick('');
    setPickRole(next === 'brand' ? 'Brand Manager' : 'Restaurant Admin');
  };
  const targets = pickType === 'brand' ? brands : restaurants;

  const grant = async () => {
    if (!pick) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/users/${userId}/contexts`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          entity_type: pickType, entity_id: Number(pick), role: pickRole,
          ...(pickRole === 'Brand Manager' ? { permissions: grantPerms } : {})
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json?.message || t('context.admin.grantFailed')); return; }
      setPick('');
      setGrantPerms(BM_DEFAULT_PERMISSIONS);
      await load();
    } catch {
      setError(t('context.admin.grantFailed'));
    } finally {
      setBusy(false);
    }
  };

  const revokeContext = async (ctx: Ctx) => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/users/${userId}/contexts/${ctx.id}`, { method: 'DELETE', headers: headers() });
      if (!res.ok) { setError(t('context.admin.revokeFailed')); return; }
      await load();
    } catch {
      setError(t('context.admin.revokeFailed'));
    } finally {
      setBusy(false);
    }
  };

  const savePermissions = async (ctx: Ctx) => {
    const perms = editPerms[ctx.id as number];
    if (!perms) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/users/${userId}/contexts/${ctx.id}`, {
        method: 'PUT', headers: headers(), body: JSON.stringify({ permissions: perms })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json?.message || t('context.admin.saveFailed')); return; }
      setEditPerms((prev) => { const next = { ...prev }; delete next[ctx.id as number]; return next; });
      await load();
    } catch {
      setError(t('context.admin.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  // 7개 메뉴 권한 체크칸 — 대시보드는 항상 켜짐(일반 매니저 화면과 같은 표)
  const renderPermBox = (value: string[], onChange: (next: string[]) => void, footer?: React.ReactNode) => (
    <PermBox>
      <span>{t('context.admin.menuAccess')}</span>
      {BRAND_MANAGER_PERMISSION_GROUPS.map((g) => (
        <PermLine key={g.key}>
          <input
            type="checkbox"
            checked={g.alwaysOn || value.includes(g.key)}
            disabled={g.alwaysOn || busy}
            onChange={(e) => onChange(e.target.checked ? [...value, g.key] : value.filter((k) => k !== g.key))}
          />
          <span>{g.label}</span>
        </PermLine>
      ))}
      {footer}
    </PermBox>
  );

  const revokeOwnership = async (o: Ownership) => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/users/${userId}/ownerships/${o.id}`, { method: 'DELETE', headers: headers() });
      if (!res.ok) { setError(t('context.admin.revokeFailed')); return; }
      await load();
    } catch {
      setError(t('context.admin.revokeFailed'));
    } finally {
      setBusy(false);
    }
  };

  const savePin = async () => {
    if (!pinCtx) return;
    setPinBusy(true); setPinError('');
    try {
      const res = await fetch(`/api/users/${userId}/contexts/${pinCtx.id}/pin`, {
        method: 'PUT', headers: headers(), body: JSON.stringify({ pin_code: pinValue }),
      });
      const json = await res.json().catch(() => ({} as any));
      if (!res.ok || !json?.success) {
        const code = json?.code || json?.error?.code;
        setPinError(code === 'PIN_IN_USE' ? t('context.admin.pinInUse', 'This PIN is already used in this store. Choose another.')
          : code === 'PIN_SESSION' ? t('context.admin.pinSession', 'You signed in with a PIN. Sign in with your email or username to set a PIN.')
          : t('context.admin.pinFailed', 'Could not save the PIN. Please try again.'));
        return;
      }
      setPinDone(pinCtx.label);
      setPinCtx(null);
    } catch {
      setPinError(t('context.admin.pinFailed', 'Could not save the PIN. Please try again.'));
    } finally {
      setPinBusy(false);
    }
  };

  const granted = contexts.filter((c) => c.kind === 'granted' && c.entity_type !== 'owner');

  return (
    <Section>
      <Head>
        <Title>{t('context.admin.title')}</Title>
      </Head>
      <Hint>{t('context.admin.hint')}</Hint>

      {granted.length === 0 && ownerships.length === 0 && <Empty>{t('context.admin.none')}</Empty>}

      {granted.map((c) => {
        const isBM = c.entity_type === 'brand' && c.role === 'Brand Manager';
        const pending = editPerms[c.id as number];
        const current = pending || c.permissions || BM_DEFAULT_PERMISSIONS;
        return (
          <React.Fragment key={c.id}>
            <Row>
              <RowLabel>{c.label}</RowLabel>
              <Tag>{c.role}</Tag>
              {c.entity_type === 'restaurant' && c.role === 'Restaurant Admin' && (
                <Button variant="secondary" disabled={busy} data-testid="context-set-pin"
                  onClick={() => { setPinCtx(c); setPinValue(''); setPinError(''); setPinDone(null); }}>
                  {t('context.admin.setPin', 'Set new PIN')}
                </Button>
              )}
              <Button variant="danger" size="small" disabled={busy} onClick={() => setRevoking({ label: c.label, run: () => revokeContext(c) })}>
                {t('context.admin.revoke')}
              </Button>
            </Row>
            {isBM && renderPermBox(
              current,
              (next) => setEditPerms((prev) => ({ ...prev, [c.id as number]: next })),
              pending ? (
                <PermActions>
                  <ThemedButton variant="primary" size="small" disabled={busy} onClick={() => savePermissions(c)}>
                    {t('context.admin.savePermissions')}
                  </ThemedButton>
                </PermActions>
              ) : null
            )}
          </React.Fragment>
        );
      })}

      {orphans.map((o) => (
        <Row key={'orphan-' + o.id}>
          <RowLabel>{o.entity_type === 'brand' ? t('context.admin.deletedBrand', { id: o.entity_id }) : t('context.admin.deletedRestaurant', { id: o.entity_id })}</RowLabel>
          <Tag tone="warn">{t('context.admin.orphan')}</Tag>
          <Button
            variant="danger"
            size="small"
            disabled={busy}
            onClick={() => setRevoking({ label: String(o.entity_id), run: () => revokeContext({ kind: 'granted', id: o.id, entity_type: o.entity_type, entity_id: o.entity_id, role: o.role, label: String(o.entity_id) }) })}
          >
            {t('context.admin.revoke')}
          </Button>
        </Row>
      ))}

      {ownerships.map((o) => (
        <Row key={'own-' + o.id}>
          <RowLabel>{o.name}</RowLabel>
          <Tag>Restaurant Owner</Tag>
          <Button variant="danger" size="small" disabled={busy} onClick={() => setRevoking({ label: o.name, run: () => revokeOwnership(o) })}>
            {t('context.admin.revoke')}
          </Button>
        </Row>
      ))}

      <Row>
        <Picker value={pickType} onChange={(e) => changeType(e.target.value as 'restaurant' | 'brand')} disabled={busy}>
          <option value="restaurant">{t('context.admin.typeRestaurant')}</option>
          <option value="brand">{t('context.admin.typeBrand')}</option>
        </Picker>
        <Picker value={pickRole} onChange={(e) => setPickRole(e.target.value as 'Restaurant Admin' | 'Restaurant Owner' | 'Brand Manager')} disabled={busy}>
          {pickType === 'brand' ? (
            <option value="Brand Manager">{t('context.admin.roleBrandManager')}</option>
          ) : (
            <>
              <option value="Restaurant Admin">{t('context.admin.roleAdmin')}</option>
              <option value="Restaurant Owner">{t('context.admin.roleOwner')}</option>
            </>
          )}
        </Picker>
        <Picker value={pick} onChange={(e) => setPick(e.target.value)} disabled={busy || targets.length === 0}>
          <option value="">{pickType === 'brand' ? t('context.admin.selectBrand') : t('context.admin.selectRestaurant')}</option>
          {targets.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </Picker>
        <Button variant="primary" size="small" disabled={busy || !pick} onClick={grant}>
          {t('context.admin.grant')}
        </Button>
      </Row>

      {pickRole === 'Brand Manager' && renderPermBox(grantPerms, setGrantPerms)}

      {error && <Error>{error}</Error>}
      {pinDone && <Hint>{t('context.admin.pinSaved', 'New PIN saved for {{name}}.', { name: pinDone })}</Hint>}

      <Modal
        isOpen={pinCtx !== null}
        onClose={() => setPinCtx(null)}
        title={t('context.admin.pinTitle', 'Set new PIN — {{name}}', { name: pinCtx?.label || '' })}
        size="small"
        footer={
          <>
            <ModalButton variant="secondary" onClick={() => setPinCtx(null)}>{t('context.confirm.cancel')}</ModalButton>
            <ModalButton variant="primary" disabled={pinBusy || !/^\d{4}$/.test(pinValue)} onClick={savePin} data-testid="context-pin-save">
              {t('context.admin.pinSave', 'Save PIN')}
            </ModalButton>
          </>
        }
      >
        <Hint>{t('context.admin.pinBody', 'Enter a new 4-digit PIN for this admin at this store. Their current PIN stops working. This change is recorded with your name.')}</Hint>
        <FormGroup>
          <FormLabel>{t('context.admin.pinLabel', 'PIN (4 digits)')}</FormLabel>
          <FormInput
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pinValue}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 4))}
            data-testid="context-pin-input"
          />
        </FormGroup>
        {pinError && <ModalWarning>{pinError}</ModalWarning>}
      </Modal>

      <ConfirmModal
        isOpen={revoking !== null}
        type="danger"
        title={t('context.admin.revokeConfirmTitle')}
        message={t('context.admin.revokeConfirmMessage', { name: revoking?.label || '' })}
        confirmText={t('context.admin.revoke')}
        cancelText={t('context.confirm.cancel')}
        onConfirm={() => { const c = revoking; setRevoking(null); if (c) c.run(); }}
        onCancel={() => setRevoking(null)}
      />
    </Section>
  );
};

export default UserContextsSection;
