import React, { useState, useEffect, useCallback, useRef } from 'react';
import styled from 'styled-components';
import { Header, Title, ActionSection } from '../../components/UI/PageComponents';
import { EmptyState, IconButton } from '../../components/UI/TableComponents';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../components/UI/DataTable';
import { useAuth } from '../../contexts/AuthContext';
import { StatsGrid, StatCard, StatValue, StatLabel } from '../../components/UI';
import { Modal, ModalButton, ModalWarning, FormRow, FormGroup, FormLabel, FormInput } from '../../components/UI/Modal';
import { FilterBar, SearchInput } from '../../components/Common/FilterComponents';
import PhoneInput from '../../components/Common/PhoneInput';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
import { statusLabel } from '../../utils/statusLabel';
import { BRAND_MANAGER_PERMISSION_GROUPS } from '../../utils/brandManagerPermissions';
import { formatDate } from '../../utils/dateFormat';
import InviteExistingManagerModal from '../../components/Brand/InviteExistingManagerModal';
import ConfirmModal from '../../components/ConfirmModal';

// 보낸 초대(대기) — GET /api/context-requests/sent 의 BG 가지 = 내 브랜드의 브랜드 매니저 초대만(2026-11-24)
interface InvitePreset { identifier?: string; locked?: boolean; permissions?: string[]; brandIds?: number[] }

interface PendingInvite {
  id: number;
  entity_id: number;
  label: string | null;
  email: string;
  full_name: string | null;
  permissions: string[];
  created_at: string;
  // 사람당 한 줄로 묶는 불투명 값(2026-12-14) · 화면에서 묶은 줄만: 초대 id 전부·브랜드 이름들
  user_key?: string;
  ids?: number[];
  labels?: string[];
}
interface Manager {
  id: string;
  username: string;
  name: string;
  email: string;
  phone: string;
  status: 'active' | 'inactive';
  joinDate: string;
  permissions: string[];
  brand_id?: number | null;
  brand_name?: string;
  brand_scope_all?: boolean;
  managed_brand_ids?: number[];
  // 멀티아이디(브랜드 매니저 모자)로 붙은 매니저 — 본 계정이 따로라 메뉴 권한만 여기서 고친다(2026-10-26)
  linked?: boolean;
  context_id?: number | null;
  // 회사 매니저(2026-12-14) — 이 사람이 내 브랜드들에 가진 모자: 브랜드 id → 모자 행 id
  context_ids?: Record<number, number>;
}

const PERMISSION_GROUPS = BRAND_MANAGER_PERMISSION_GROUPS;

const Container = styled.div`
  min-height: 100vh;
  background: #F9FAFB;
`;




const Button = styled.button<{ variant?: 'primary' | 'secondary' | 'danger' }>`
  padding: 12px 20px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  border: none;

  ${props => props.variant === 'primary' ? `
    background: #635BFF;
    color: white;
    &:hover {
      background: #5A51E6;
      transform: translateY(-2px);
      box-shadow: 0 4px 12px rgba(99, 91, 255, 0.3);
    }
  ` : props.variant === 'danger' ? `
    background: #FEF2F2;
    color: #EF4444;
    border: 1px solid #EF4444;
    &:hover {
      background: #FEE2E2;
    }
  ` : `
    background: white;
    color: #4B5563;
    border: 1px solid #C7CED6;
    &:hover {
      background: #F1F4F8;
      color: #0A2540;
      border-color: #64748B;
    }
  `}
`;

const Content = styled.div`
  padding: 32px;

  /* 2026-11-10 같은 기능 형제 화면과 같은 폰 규칙 */
  @media (max-width: 768px) {
    padding: 20px;
  }
`;

const ManagerName = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
`;

const ManagerEmail = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const PermissionTags = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: center;
`;

const PermissionTag = styled.span`
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 500;
  background: #EDE9FE;
  color: #7C3AED;
  white-space: nowrap;
`;

const StatusBadge = styled.span<{ active: boolean }>`
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  background: ${props => props.active ? '#ECFDF5' : '#FEF2F2'};
  color: ${props => props.active ? '#059669' : '#DC2626'};
`;

const ActionButtons = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
`;

// 2026-11-10 직원 가족 통일: 행 행동 = 공용 IconButton(관리자 Managers·RA 직원과 같은 회색 32px)
const ActionButton = IconButton;

const DeleteButton = styled(ActionButton)`
  &:hover {
    border-color: #DC2626;
    color: #DC2626;
    background: #FEF2F2;
  }
`;


const PermissionGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 8px;
`;

const PermissionLabel = styled.label<{ alwaysOn?: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  background: ${props => props.alwaysOn ? '#F0FDF4' : 'white'};
  border: 1px solid ${props => props.alwaysOn ? '#BBF7D0' : '#C7CED6'};
  cursor: ${props => props.alwaysOn ? 'default' : 'pointer'};
  font-size: 13px;
  color: ${props => props.alwaysOn ? '#166534' : '#1F2937'};
  opacity: ${props => props.alwaysOn ? 0.8 : 1};
  transition: all 0.15s;

  &:hover {
    border-color: ${props => props.alwaysOn ? '#BBF7D0' : '#635BFF'};
  }
`;

const AlwaysOnBadge = styled.span`
  font-size: 11px;
  color: #16A34A;
`;

const BrandStaffPage: React.FC = () => {
  const { t } = useTranslation('common');
  const { user } = useAuth();
  const [managers, setManagers] = useState<Manager[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Add Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newManager, setNewManager] = useState({
    username: '',
    name: '',
    email: '',
    phone: '',
    permissions: ['dashboard'] as string[],
    brand_scope_all: true,
    brand_ids: [] as number[]
  });

  // Edit Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingManager, setEditingManager] = useState<Manager | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    phone: '',
    username: '',
    permissions: [] as string[],
    brand_scope_all: true,
    brand_ids: [] as number[]
  });

  // Password display modal
  const [tempPassword, setTempPassword] = useState('');
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordCopied, setPasswordCopied] = useState(false);

  // Error/Notice modal
  const [errorMessage, setErrorMessage] = useState('');

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<Manager | null>(null);

  // Reset Password
  const [resetPasswordTarget, setResetPasswordTarget] = useState<Manager | null>(null);

  // Form error
  const [formError, setFormError] = useState('');
  // «Add New Manager» 에서 이미 있는 계정을 만났을 때 — 'email' | 'username' (2026-12-12 아이디 겹침도 초대로 잇기)
  const [addInUse, setAddInUse] = useState<'' | 'email' | 'username'>('');
  // 오류·«이 아이디를 매니저로 추가하기» 가 긴 창 맨 아래에 뜨면 휴대폰에선 안 보임 → 뜰 때 그 자리로 굴려 보여 준다(2026-12-12 AI 테스트)
  const addNoticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showAddModal || (!formError && !addInUse)) return;
    const id = window.setTimeout(() => addNoticeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50);
    return () => window.clearTimeout(id);
  }, [formError, addInUse, showAddModal]);

  // 기존 계정 초대(2026-11-24) — 초대 모달 · 대기 초대 · 취소 · 연결 매니저 떼기
  const [showInvite, setShowInvite] = useState(false);
  const [invitePreset, setInvitePreset] = useState<InvitePreset>({});
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [cancelInviteTarget, setCancelInviteTarget] = useState<PendingInvite | null>(null);
  const [removeLinkedTarget, setRemoveLinkedTarget] = useState<Manager | null>(null);

  const brandId = user?.brand_id;
  const [ownedBrands, setOwnedBrands] = useState<Array<{ id: number; name: string }>>([]);

  const fetchOwnedBrands = useCallback(async () => {
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/brands`, { headers: { Authorization: `Bearer ${token}` } });
      if (response.ok) {
        const data = await response.json();
        const arr = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
        setOwnedBrands(arr.map((b: any) => ({ id: b.id, name: b.name })));
      }
    } catch (_) { /* silent */ }
  }, []);

  const fetchManagers = useCallback(async () => {
    if (!brandId) return;
    try {
      const token = getAuthToken();
      // Fetch managers across all owned brands (for Brand General who may own multiple)
      const brands = ownedBrands.length > 0 ? ownedBrands : [{ id: brandId, name: '' }];
      const all: any[] = [];
      for (const b of brands) {
        try {
          const response = await fetch(`/api/brands/${b.id}/staff`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (response.ok) {
            const data = await response.json();
            const arr = data.data || [];
            arr.forEach((u: any) => { u._brand_name = b.name; });
            all.push(...arr);
          }
        } catch {}
      }
      const transformed: Manager[] = all.map((u: any) => ({
        id: u.id.toString(),
        username: u.username || '',
        name: u.full_name || u.username || 'Unknown',
        email: u.email,
        phone: u.phone || '',
        status: 'active' as const,
        joinDate: u.createdAt ? new Date(u.createdAt).toISOString().split('T')[0] : '',
        permissions: (() => {
          if (Array.isArray(u.permissions)) return u.permissions;
          if (typeof u.permissions === 'string') {
            try { return JSON.parse(u.permissions); } catch { return []; }
          }
          return [];
        })(),
        brand_id: u.brand_id || null,
        brand_name: u._brand_name || '',
        brand_scope_all: !!u.brand_scope_all,
        managed_brand_ids: Array.isArray(u.managed_brand_ids) ? u.managed_brand_ids.map(Number) : [],
        linked: !!u.linked,
        context_id: u.context_id ?? null,
        context_ids: u.context_ids && typeof u.context_ids === 'object'
          ? Object.fromEntries(Object.entries(u.context_ids).map(([k, v]) => [Number(k), Number(v)]))
          : (u.linked && u.context_id ? { [Number(u.brand_id)]: Number(u.context_id) } : undefined)
      }));
      // 연결(기존 아이디) 매니저는 사람당 한 줄 — 브랜드마다 같은 사람이 오므로 합친다(2026-12-14 회사 매니저)
      const merged: Manager[] = [];
      const linkedById = new Map<string, Manager>();
      for (const m of transformed) {
        if (!m.linked) { merged.push(m); continue; }
        const prev = linkedById.get(m.id);
        if (!prev) { linkedById.set(m.id, m); merged.push(m); continue; }
        prev.managed_brand_ids = Array.from(new Set([...(prev.managed_brand_ids || []), ...(m.managed_brand_ids || [])]));
        prev.context_ids = { ...(prev.context_ids || {}), ...(m.context_ids || {}) };
      }
      setManagers(merged);
    } catch (_) { /* silently fail */ }
  }, [brandId, ownedBrands]);

  useEffect(() => {
    if (user) {
      fetchOwnedBrands();
    }
  }, [user, fetchOwnedBrands]);

  useEffect(() => {
    if (user && brandId) {
      fetchManagers();
    }
  }, [user, brandId, fetchManagers, ownedBrands]);

  const isOwnerGeneral = user?.role === 'Brand General';
  const fetchPendingInvites = useCallback(async () => {
    if (!isOwnerGeneral) return;
    try {
      const res = await fetch('/api/context-requests/sent', { headers: { Authorization: `Bearer ${getAuthToken()}` } });
      if (!res.ok) return;
      const body = await res.json();
      const arr = Array.isArray(body?.data) ? body.data : [];
      const rows: PendingInvite[] = arr.filter((x: any) => x.entity_type === 'brand' && x.role === 'Brand Manager');
      // 사람당 한 줄(user_key) — 브랜드 이름·초대 id 를 모은다(2026-12-14)
      const byKey = new Map<string, PendingInvite>();
      const out: PendingInvite[] = [];
      for (const r of rows) {
        const key = r.user_key || `id${r.id}`;
        const prev = byKey.get(key);
        if (!prev) {
          const row = { ...r, ids: [r.id], labels: r.label ? [r.label] : [] };
          byKey.set(key, row); out.push(row); continue;
        }
        prev.ids = [...(prev.ids || []), r.id];
        if (r.label) prev.labels = [...(prev.labels || []), r.label];
      }
      setPendingInvites(out);
    } catch (_) { /* silent */ }
  }, [isOwnerGeneral]);

  useEffect(() => {
    if (user) fetchPendingInvites();
  }, [user, fetchPendingInvites]);

  const openInvite = (preset: InvitePreset = {}) => {
    setInvitePreset(preset);
    setShowInvite(true);
  };

  // «Add New Manager» → «기존 아이디 추가» 로 넘기기 — 친 아이디(또는 이메일)·권한·브랜드를 그대로 들고 간다(2026-12-12).
  //   «All company brands» 였으면 지금 있는 브랜드 전부(연결 매니저엔 «나중 브랜드 포함» 이 없다 — Fable E7).
  const switchToInvite = (identifier: string, locked: boolean) => {
    const brandIds = newManager.brand_scope_all ? ownedBrands.map(b => b.id) : newManager.brand_ids;
    setShowAddModal(false);
    setFormError('');
    setAddInUse('');
    openInvite({ identifier: identifier || undefined, locked: locked && !!identifier, permissions: newManager.permissions, brandIds });
  };

  const executeCancelInvite = async () => {
    if (!cancelInviteTarget) return;
    try {
      // 그 사람의 초대 전부를 한 번에(행마다 종전 DELETE)
      for (const id of (cancelInviteTarget.ids && cancelInviteTarget.ids.length ? cancelInviteTarget.ids : [cancelInviteTarget.id])) {
        const res = await fetch(`/api/context-requests/${id}`, {
          method: 'DELETE', headers: { Authorization: `Bearer ${getAuthToken()}` }
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setErrorMessage(body.message || t('common:brandStaffPage.inviteCancelFailed', 'Could not cancel the invitation.'));
          break;
        }
      }
      await fetchPendingInvites();
    } catch (error) {
      setErrorMessage((error as Error).message);
    }
    setCancelInviteTarget(null);
  };

  // 연결 매니저 떼기 — 계정은 그대로, 이 브랜드 접근(모자)만 회수(DELETE /api/users/:id/contexts/:context_id · 브랜드 주인 허용)
  const executeRemoveLinked = async () => {
    if (!removeLinkedTarget) return;
    try {
      // 사람 단위 — 그 사람의 내 브랜드 모자 전부(행마다 종전 DELETE · 2026-12-14)
      const ctxIds = removeLinkedTarget.context_ids && Object.keys(removeLinkedTarget.context_ids).length
        ? Object.values(removeLinkedTarget.context_ids)
        : [removeLinkedTarget.context_id];
      for (const cid of ctxIds) {
        const res = await fetch(`/api/users/${removeLinkedTarget.id}/contexts/${cid}`, {
          method: 'DELETE', headers: { Authorization: `Bearer ${getAuthToken()}` }
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setErrorMessage(body.message || t('common:brandStaffPage.removeLinkedFailed', 'Could not remove this manager from the brand.'));
          break;
        }
      }
      await fetchManagers();
    } catch (error) {
      setErrorMessage((error as Error).message);
    }
    setRemoveLinkedTarget(null);
  };

  const filteredManagers = managers.filter(m => {
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!m.name.toLowerCase().includes(q) && !m.email.toLowerCase().includes(q)) {
        return false;
      }
    }
    return true;
  });

  const stats = {
    total: managers.length,
    active: managers.filter(m => m.status === 'active').length,
  };

  // === Add Modal ===
  const handleOpenAddModal = () => {
    // 기본 = 회사 브랜드 전체(Fable 판정 §2-1 · Irene «권고대로»)
    setNewManager({ username: '', name: '', email: '', phone: '', permissions: ['dashboard'], brand_scope_all: true, brand_ids: [] });
    setFormError('');
    setAddInUse('');
    setShowAddModal(true);
  };

  const handleSubmitManager = async () => {
    if (!newManager.username.trim()) { setFormError('Username is required.'); return; }
    if (!newManager.name.trim()) { setFormError('Full Name is required.'); return; }
    if (!newManager.email.trim()) { setFormError('Email is required.'); return; }
    if (!newManager.brand_scope_all && newManager.brand_ids.length === 0) {
      setFormError(t('common:brandStaffPage.selectAtLeastOneBrand', 'Select at least one brand, or choose All company brands.'));
      return;
    }

    try {
      const token = getAuthToken();
      // 홈 브랜드(계정이 속하는 브랜드) = 회사 전체면 내 브랜드, 고른 브랜드면 그중 첫 번째(내 브랜드가 있으면 그것)
      const myBrand = Number(brandId);
      const targetBrandId = newManager.brand_scope_all
        ? (ownedBrands.some(b => b.id === myBrand) ? myBrand : (ownedBrands[0]?.id ?? myBrand))
        : (newManager.brand_ids.includes(myBrand) ? myBrand : newManager.brand_ids[0]);
      const response = await fetch(`/api/brands/${targetBrandId}/staff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          username: newManager.username.trim(),
          email: newManager.email.trim(),
          full_name: newManager.name.trim(),
          phone: newManager.phone.trim() || null,
          permissions: newManager.permissions,
          brand_scope_all: newManager.brand_scope_all,
          brand_ids: newManager.brand_scope_all ? [] : newManager.brand_ids
        })
      });

      if (response.ok) {
        const result = await response.json();
        await fetchManagers();
        setShowAddModal(false);
        if (result.generatedPassword) {
          setTempPassword(result.generatedPassword);
          setShowPasswordModal(true);
        }
      } else {
        const errorData = await response.json();
        setFormError(errorData.message || 'Failed to create manager');
        // 이메일이 이미 다른 계정 것이면 «그 계정을 초대하기» 로 잇는다(2026-11-24)
        setAddInUse(errorData.code === 'EMAIL_IN_USE' ? 'email' : errorData.code === 'USERNAME_IN_USE' ? 'username' : '');
      }
    } catch (error) {
      setFormError((error as Error).message);
    }
  };

  // === Edit Modal ===
  const handleOpenEditModal = (manager: Manager) => {
    setEditingManager(manager);
    setEditForm({
      name: manager.name,
      email: manager.email,
      phone: manager.phone,
      username: manager.username,
      permissions: [...manager.permissions],
      brand_scope_all: !!manager.brand_scope_all,
      brand_ids: manager.managed_brand_ids && manager.managed_brand_ids.length
        ? [...manager.managed_brand_ids]
        : (manager.brand_id ? [Number(manager.brand_id)] : [])
    });
    setFormError('');
    setShowEditModal(true);
  };

  const handleUpdateManager = async () => {
    if (!editingManager) return;
    // 연결 계정 = 메뉴 권한만 — 모자 행 권한 수정(PUT /api/users/:id/contexts/:context_id, 브랜드 소유자 허용)
    if (editingManager.linked) {
      if (editForm.brand_ids.length === 0) {
        setFormError(t('common:brandStaffPage.linkedBrandsMin', 'Pick at least one brand'));
        return;
      }
      try {
        // 맡은 브랜드가 바뀌었으면 먼저(주인이 바로 · 다시 수락 없음 — 2026-12-14 회사 매니저)
        const before = [...(editingManager.managed_brand_ids || [])].sort((a, b) => a - b).join(',');
        const after = [...editForm.brand_ids].sort((a, b) => a - b).join(',');
        if (isOwnerGeneral && before !== after) {
          const br = await fetch(`/api/brands/linked-managers/${editingManager.id}/brands`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getAuthToken()}` },
            body: JSON.stringify({ brand_ids: editForm.brand_ids })
          });
          if (!br.ok) {
            const errorData = await br.json().catch(() => ({}));
            setFormError(errorData.message || 'Failed to update brands');
            return;
          }
        }
        // 권한은 남은 모자 하나로 보내면 서버가 회사 묶음 전부를 맞춘다
        const keepCtx = editingManager.context_ids && editForm.brand_ids.map(b => editingManager.context_ids![b]).find(Boolean);
        const ctxForPerm = keepCtx || editingManager.context_id;
        if (!keepCtx && before !== after) {
          // 남은 브랜드가 모두 새로 더한 것 — 목록을 다시 읽어 그 행으로 권한을 보낸다
          await fetchManagers();
          setShowEditModal(false);
          setEditingManager(null);
          return;
        }
        const res = await fetch(`/api/users/${editingManager.id}/contexts/${ctxForPerm}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getAuthToken()}` },
          body: JSON.stringify({ permissions: editForm.permissions })
        });
        if (!res.ok) {
          const errorData = await res.json().catch(() => ({}));
          setFormError(errorData.message || 'Failed to update permissions');
          return;
        }
        await fetchManagers();
        setShowEditModal(false);
        setEditingManager(null);
      } catch (error) {
        setFormError((error as Error).message);
      }
      return;
    }
    if (!editForm.name.trim()) { setFormError('Full Name is required.'); return; }
    if (!editForm.email.trim()) { setFormError('Email is required.'); return; }

    try {
      const token = getAuthToken();

      // 매니저가 속한(홈) 브랜드 주소로 — 내 첫 브랜드가 아닌 브랜드 소속이면 예전엔 404 였다
      const homeBrandId = editingManager.brand_id || brandId;
      const response = await fetch(`/api/brands/${homeBrandId}/staff/${editingManager.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          full_name: editForm.name.trim(),
          email: editForm.email.trim(),
          phone: editForm.phone.trim() || null,
          username: editForm.username.trim(),
          brand_scope_all: editForm.brand_scope_all,
          brand_ids: editForm.brand_scope_all ? [] : editForm.brand_ids
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        setFormError(errorData.message || 'Failed to update manager');
        return;
      }

      const permResponse = await fetch(`/api/brands/${homeBrandId}/staff/${editingManager.id}/permissions`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ permissions: editForm.permissions })
      });

      if (permResponse.ok) {
        await fetchManagers();
        setShowEditModal(false);
        setEditingManager(null);
      } else {
        const errorData = await permResponse.json();
        setFormError(errorData.message || 'Failed to update permissions');
      }
    } catch (error) {
      setFormError((error as Error).message);
    }
  };

  // === Delete ===
  const executeDelete = async () => {
    if (!deleteTarget) return;
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/brands/${deleteTarget.brand_id || brandId}/staff/${deleteTarget.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        await fetchManagers();
      } else {
        const errorData = await response.json();
        setErrorMessage(errorData.message || 'Failed to delete manager');
      }
    } catch (error) {
      setErrorMessage((error as Error).message);
    }
    setDeleteTarget(null);
  };

  // === Reset Password ===
  const executeResetPassword = async () => {
    if (!resetPasswordTarget) return;
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/brands/${resetPasswordTarget.brand_id || brandId}/staff/${resetPasswordTarget.id}/reset-password`, {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const result = await response.json();
        if (result.generatedPassword) {
          setTempPassword(result.generatedPassword);
          setShowPasswordModal(true);
        }
      } else {
        const errorData = await response.json();
        setErrorMessage(errorData.message || 'Failed to reset password');
      }
    } catch (error) {
      setErrorMessage((error as Error).message);
    }
    setResetPasswordTarget(null);
  };

  // 맡을 브랜드 — «회사 브랜드 전체»(기본) 또는 고른 브랜드(여러 개). 홈 브랜드(계정이 속한 브랜드)는 수정 때 잠금.
  //   판정은 서버 utils/managerBrandScope 하나 — 여기는 고르기만 한다(2026-10-11 Fable 판정 §2-1).
  const renderBrandAccess = (
    scopeAll: boolean,
    brandIds: number[],
    homeId: number | null,
    onChange: (next: { brand_scope_all: boolean; brand_ids: number[] }) => void
  ) => {
    if (ownedBrands.length <= 1) return null;
    return (
      <div style={{ marginTop: '20px', padding: '16px', background: '#F1F4F8', borderRadius: '8px', border: '1px solid #C7CED6' }}>
        <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540', marginBottom: '4px' }}>
          {t('common:brandStaffPage.brandAccess', 'Brand Access')} *
        </div>
        <div style={{ fontSize: '12px', color: '#4B5563', marginBottom: '12px' }}>
          {t('common:brandStaffPage.brandAccessHint', 'Which brands this manager works on. Orders, invoices and reports are combined across these brands. Products, stock items and suppliers are shared by the whole company.')}
        </div>
        <PermissionGrid>
          <PermissionLabel>
            <input
              type="radio"
              checked={scopeAll}
              onChange={() => onChange({ brand_scope_all: true, brand_ids: brandIds })}
              style={{ accentColor: '#635BFF' }}
            />
            {t('common:brandStaffPage.allCompanyBrands', 'All company brands (including brands added later)')}
          </PermissionLabel>
          <PermissionLabel>
            <input
              type="radio"
              checked={!scopeAll}
              onChange={() => onChange({ brand_scope_all: false, brand_ids: brandIds.length ? brandIds : (homeId ? [homeId] : []) })}
              style={{ accentColor: '#635BFF' }}
            />
            {t('common:brandStaffPage.selectedBrandsOnly', 'Selected brands only')}
          </PermissionLabel>
        </PermissionGrid>
        {!scopeAll && (
          <PermissionGrid style={{ marginTop: '12px' }}>
            {ownedBrands.map(b => {
              const isHome = homeId != null && b.id === homeId;
              return (
                <PermissionLabel key={b.id} alwaysOn={isHome}>
                  <input
                    type="checkbox"
                    checked={isHome || brandIds.includes(b.id)}
                    disabled={isHome}
                    onChange={(e) => {
                      const next = e.target.checked ? [...brandIds, b.id] : brandIds.filter(id => id !== b.id);
                      onChange({ brand_scope_all: false, brand_ids: next });
                    }}
                    style={{ accentColor: '#635BFF' }}
                  />
                  {b.name}
                  {isHome && <AlwaysOnBadge>{t('common:brandStaffPage.homeBrand', '(Home brand)')}</AlwaysOnBadge>}
                </PermissionLabel>
              );
            })}
          </PermissionGrid>
        )}
      </div>
    );
  };

  const brandScopeLabel = (m: Manager): string => {
    if (m.brand_scope_all) return t('common:brandStaffPage.allBrands', 'All brands');
    const ids = m.managed_brand_ids && m.managed_brand_ids.length ? m.managed_brand_ids : (m.brand_id ? [Number(m.brand_id)] : []);
    const names = ids.map(id => ownedBrands.find(b => b.id === id)?.name).filter(Boolean);
    return names.length ? names.join(', ') : (m.brand_name || '—');
  };

  const renderPermissionCheckboxes = (
    permissions: string[],
    onChange: (updated: string[]) => void
  ) => (
    <div style={{ marginTop: '20px', padding: '16px', background: '#F1F4F8', borderRadius: '8px', border: '1px solid #C7CED6' }}>
      <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540', marginBottom: '4px' }}>{t('common:brandStaffPage.menuAccess')}</div>
      <div style={{ fontSize: '12px', color: '#4B5563', marginBottom: '12px' }}>
        Select which menu sections this manager can access:
      </div>
      <PermissionGrid>
        {PERMISSION_GROUPS.map(group => (
          <PermissionLabel key={group.key} alwaysOn={group.alwaysOn}>
            <input
              type="checkbox"
              checked={group.alwaysOn || permissions.includes(group.key)}
              disabled={group.alwaysOn}
              onChange={(e) => {
                if (group.alwaysOn) return;
                const updated = e.target.checked
                  ? [...permissions, group.key]
                  : permissions.filter(p => p !== group.key);
                onChange(updated);
              }}
              style={{ accentColor: '#635BFF' }}
            />
            {group.label}
            {group.alwaysOn && <AlwaysOnBadge>(Always ON)</AlwaysOnBadge>}
          </PermissionLabel>
        ))}
      </PermissionGrid>
    </div>
  );

  const isGeneral = user?.role === 'Brand General';

  return (
    <Container>
      <Header>
        <Title>{t('common:brandStaffPage.managers')}</Title>
        {isGeneral && (
          <ActionSection>
            <Button variant="secondary" onClick={() => openInvite()}>
              {t('common:brandStaffPage.inviteExisting', 'Invite existing account')}
            </Button>
            <Button variant="primary" onClick={handleOpenAddModal}>
              {t('common:brandStaffPage.addManager')}
            </Button>
          </ActionSection>
        )}
      </Header>

      <Content>
        <StatsGrid>
          <StatCard color="#7C3AED">
            <StatValue>{stats.total}</StatValue>
            <StatLabel>{t('common:brandStaffPage.totalManagers')}</StatLabel>
          </StatCard>
          <StatCard color="#059669">
            <StatValue>{stats.active}</StatValue>
            <StatLabel>{t('common:brandStaffPage.active')}</StatLabel>
          </StatCard>
        </StatsGrid>

        <FilterBar>
          <SearchInput
            type="text"
            placeholder={t('common:ui.managers.searchPh')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            autoComplete="off"
          />
        </FilterBar>

        <DataTableContainer>
          {filteredManagers.length === 0 ? (
            <EmptyState>
              <div style={{ fontSize: '16px', fontWeight: '600', marginBottom: '8px' }}>
                No managers found
              </div>
              <div style={{ fontSize: '14px' }}>
                {isGeneral ? 'Add managers to help manage your brand' : 'No managers assigned to this brand'}
              </div>
            </EmptyState>
          ) : (
            <DataTable data-card-upto="1280">
              <DataTableHead>
                <tr>
                  <DataTableHeaderCell align="left">{t('common:brandStaffPage.manager')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="center">{t('common:brandStaffPage.phone')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="center">{t('common:brandStaffPage.brands', 'Brands')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="center">{t('common:brandStaffPage.permissions')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="center">{t('common:brandStaffPage.joined')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="center">{t('common:brandStaffPage.status')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="right">{t('common:brandStaffPage.actions')}</DataTableHeaderCell>
                </tr>
              </DataTableHead>
              <tbody>
                {filteredManagers.map(manager => (
                  <DataTableRow key={manager.linked ? `ctx-${manager.context_id}` : manager.id}>
                    <DataTableCell data-label={t('common:brandStaffPage.manager')}>
                      <ManagerName>
                        {manager.name}
                        {manager.linked && <PermissionTag style={{ marginLeft: 6 }}>{t('common:brandStaffPage.linkedTag', 'Linked account')}</PermissionTag>}
                      </ManagerName>
                      <ManagerEmail>{manager.email}</ManagerEmail>
                    </DataTableCell>

                    <DataTableCell data-label={t('common:brandStaffPage.phone')} align="center">
                      <span style={{ fontSize: '13px', color: '#4B5563' }}>
                        {manager.phone || '—'}
                      </span>
                    </DataTableCell>

                    <DataTableCell data-label={t('common:brandStaffPage.brands')} align="center">
                      <span style={{ fontSize: '13px', color: '#4B5563' }}>{brandScopeLabel(manager)}</span>
                    </DataTableCell>

                    <DataTableCell data-label={t('common:brandStaffPage.permissions')} align="center">
                      <PermissionTags>
                        {manager.permissions.length === 0 ? (
                          <span style={{ fontSize: '12px', color: '#6B7280' }}>{t('common:brandStaffPage.noPermissions')}</span>
                        ) : (
                          manager.permissions.map(p => (
                            <PermissionTag key={p}>
                              {t(`common:ui.brandManagerPerm.${p}`, { defaultValue: PERMISSION_GROUPS.find(g => g.key === p)?.label.split(' (')[0] || p })}
                            </PermissionTag>
                          ))
                        )}
                      </PermissionTags>
                    </DataTableCell>

                    <DataTableCell data-label={t('common:brandStaffPage.joined')} align="center">
                      <span style={{ fontSize: '13px', color: '#4B5563' }}>
                        {manager.joinDate || '—'}
                      </span>
                    </DataTableCell>

                    <DataTableCell data-label={t('common:brandStaffPage.status')} align="center">
                      <StatusBadge active={manager.status === 'active'}>
                        {statusLabel(t, manager.status)}
                      </StatusBadge>
                    </DataTableCell>

                    <DataTableCell data-label="" align="right" mobileFullWidth>
                      <ActionButtons>
                        <ActionButton onClick={() => handleOpenEditModal(manager)}>
                          {t('common:button.edit')}
                        </ActionButton>
                        {isGeneral && !manager.linked && (
                          <>
                            <ActionButton onClick={() => setResetPasswordTarget(manager)}>
                              {t('common:ui.managers.resetPw')}
                            </ActionButton>
                            <DeleteButton onClick={() => setDeleteTarget(manager)}>
                              {t('common:button.delete')}
                            </DeleteButton>
                          </>
                        )}
                        {isGeneral && manager.linked && (
                          <DeleteButton onClick={() => setRemoveLinkedTarget(manager)}>
                            {t('common:brandStaffPage.removeLinked', 'Remove from this brand')}
                          </DeleteButton>
                        )}
                      </ActionButtons>
                    </DataTableCell>
                  </DataTableRow>
                ))}
              </tbody>
            </DataTable>
          )}
        </DataTableContainer>

        {isGeneral && pendingInvites.length > 0 && (
          <div style={{ marginTop: 24 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#0A2540', marginBottom: 8 }}>
              {t('common:brandStaffPage.pendingInvites', 'Invited — waiting for acceptance')}
            </div>
            <DataTableContainer>
              <DataTable data-card-upto="1280">
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('common:brandStaffPage.inviteEmailCol', 'Email')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('common:brandStaffPage.brands', 'Brands')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('common:brandStaffPage.permissions')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('common:brandStaffPage.invitedOn', 'Invited')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="right">{t('common:brandStaffPage.actions')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {pendingInvites.map(inv => (
                    <DataTableRow key={`inv-${inv.id}`}>
                      <DataTableCell data-label={t('common:brandStaffPage.inviteEmailCol', 'Email')}>
                        <ManagerName>
                          {inv.full_name || inv.email}
                          <PermissionTag style={{ marginLeft: 6 }}>{t('common:brandStaffPage.pendingTag', 'Waiting')}</PermissionTag>
                        </ManagerName>
                        <ManagerEmail>{inv.email}</ManagerEmail>
                      </DataTableCell>
                      <DataTableCell data-label={t('common:brandStaffPage.brands', 'Brands')} align="center">
                        <span style={{ fontSize: '13px', color: '#4B5563' }}>{(inv.labels && inv.labels.length ? inv.labels.join(', ') : inv.label) || '—'}</span>
                      </DataTableCell>
                      <DataTableCell data-label={t('common:brandStaffPage.permissions')} align="center">
                        <PermissionTags>
                          {(inv.permissions || []).map(p => (
                            <PermissionTag key={p}>
                              {t(`common:ui.brandManagerPerm.${p}`, { defaultValue: PERMISSION_GROUPS.find(g => g.key === p)?.label.split(' (')[0] || p })}
                            </PermissionTag>
                          ))}
                        </PermissionTags>
                      </DataTableCell>
                      <DataTableCell data-label={t('common:brandStaffPage.invitedOn', 'Invited')} align="center">
                        <span style={{ fontSize: '13px', color: '#4B5563' }}>{formatDate(inv.created_at)}</span>
                      </DataTableCell>
                      <DataTableCell data-label="" align="right" mobileFullWidth>
                        <ActionButtons>
                          <DeleteButton onClick={() => setCancelInviteTarget(inv)}>
                            {t('common:brandStaffPage.cancelInvite', 'Cancel invitation')}
                          </DeleteButton>
                        </ActionButtons>
                      </DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            </DataTableContainer>
          </div>
        )}
      </Content>

      <InviteExistingManagerModal
        isOpen={showInvite}
        onClose={() => setShowInvite(false)}
        brands={ownedBrands}
        presetIdentifier={invitePreset.identifier}
        presetLocked={invitePreset.locked}
        presetPermissions={invitePreset.permissions}
        presetBrandIds={invitePreset.brandIds}
        onSent={() => { fetchPendingInvites(); }}
      />

      <ConfirmModal
        isOpen={!!cancelInviteTarget}
        title={t('common:brandStaffPage.cancelInvite', 'Cancel invitation')}
        message={t('common:brandStaffPage.cancelInviteConfirm', { email: cancelInviteTarget?.full_name || cancelInviteTarget?.email || '', brand: (cancelInviteTarget?.labels && cancelInviteTarget.labels.length ? cancelInviteTarget.labels.join(', ') : cancelInviteTarget?.label) || '', defaultValue: 'Cancel the invitation for {{email}} to {{brand}}?' })}
        onConfirm={executeCancelInvite}
        onCancel={() => setCancelInviteTarget(null)}
        confirmText={t('common:brandStaffPage.cancelInvite', 'Cancel invitation')}
        cancelText={t('common:brandStaffPage.keep', 'Keep')}
        type="danger"
      />

      <ConfirmModal
        isOpen={!!removeLinkedTarget}
        title={t('common:brandStaffPage.removeLinked', 'Remove from this brand')}
        message={t('common:brandStaffPage.removeLinkedConfirm', { name: removeLinkedTarget?.name || '', brand: removeLinkedTarget ? brandScopeLabel(removeLinkedTarget) : '', defaultValue: 'Remove {{name}} from {{brand}}? Their account is not deleted — only access to this brand ends.' })}
        onConfirm={executeRemoveLinked}
        onCancel={() => setRemoveLinkedTarget(null)}
        confirmText={t('common:brandStaffPage.removeLinked', 'Remove from this brand')}
        cancelText={t('common:brandStaffPage.cancel', 'Cancel')}
        type="danger"
      />

      {/* ===== Add Manager Modal ===== */}
      <Modal
        isOpen={showAddModal}
        onClose={() => { setShowAddModal(false); setFormError(''); }}
        title="Add New Manager"
        size="large"
        footer={
          <>
            <ModalButton variant="secondary" onClick={() => { setShowAddModal(false); setFormError(''); }}>{t('common:brandStaffPage.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={handleSubmitManager}>{t('common:brandStaffPage.addManager')}</ModalButton>
          </>
        }
      >
        {isGeneral && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 12px', marginBottom: 16, background: '#F1F4F8', border: '1px solid #C7CED6', borderRadius: 8, fontSize: 13, color: '#1F2937' }}>
            <span style={{ flex: '1 1 240px' }}>{t('common:brandStaffPage.addExistingHint', "Does this person already have a PurpleHere username (for example a restaurant admin)? Don't create a new one.")}</span>
            <Button variant="secondary" onClick={() => switchToInvite(newManager.username.trim(), false)}>
              {t('common:brandStaffPage.addExistingLink', 'Add the existing account')}
            </Button>
          </div>
        )}
        <FormRow>
          <FormGroup>
            <FormLabel>Username *</FormLabel>
            <FormInput
              type="text"
              value={newManager.username}
              onChange={(e) => setNewManager(prev => ({ ...prev, username: e.target.value }))}
              placeholder="Enter unique username" maxLength={50}
              autoComplete="off"
            />
            <div style={{ fontSize: '12px', color: '#4B5563', marginTop: '4px' }}>
              A strong password will be auto-generated
            </div>
          </FormGroup>
          <FormGroup>
            <FormLabel>Full Name *</FormLabel>
            <FormInput
              type="text"
              value={newManager.name}
              onChange={(e) => setNewManager(prev => ({ ...prev, name: e.target.value }))}
              placeholder="Enter full name" maxLength={255}
              autoComplete="off"
            />
          </FormGroup>
        </FormRow>

        <FormRow>
          <FormGroup>
            <FormLabel>Email *</FormLabel>
            <FormInput
              type="email"
              value={newManager.email}
              onChange={(e) => setNewManager(prev => ({ ...prev, email: e.target.value }))}
              placeholder="Enter email address" maxLength={100}
              autoComplete="off"
            />
          </FormGroup>
          <FormGroup>
            <FormLabel>{t('common:brandStaffPage.phone')}</FormLabel>
            <PhoneInput
              value={newManager.phone}
              onChange={(value) => setNewManager(prev => ({ ...prev, phone: value.slice(0, 20) }))}
            />
          </FormGroup>
        </FormRow>

        {renderBrandAccess(
          newManager.brand_scope_all,
          newManager.brand_ids,
          null,
          (next) => setNewManager(prev => ({ ...prev, ...next }))
        )}

        {renderPermissionCheckboxes(
          newManager.permissions,
          (updated) => setNewManager(prev => ({ ...prev, permissions: updated }))
        )}

        <div ref={addNoticeRef}>
        {formError && showAddModal && (
          <ModalWarning>{formError}</ModalWarning>
        )}
        {addInUse && showAddModal && (
          <div style={{ marginTop: 8 }}>
            <Button
              variant="secondary"
              onClick={() => switchToInvite(addInUse === 'email' ? newManager.email.trim() : newManager.username.trim(), true)}
            >
              {addInUse === 'email'
                ? t('common:brandStaffPage.inviteInstead', 'This email already has an account — invite it instead')
                : t('common:brandStaffPage.inviteInsteadUsername', { username: newManager.username.trim(), defaultValue: '"{{username}}" already has an account — add that account as a manager' })}
            </Button>
          </div>
        )}
        </div>
      </Modal>

      {/* ===== Edit Manager Modal ===== */}
      <Modal
        isOpen={showEditModal}
        onClose={() => { setShowEditModal(false); setEditingManager(null); setFormError(''); }}
        title={`Edit Manager: ${editingManager?.name || ''}`}
        size="large"
        footer={
          <>
            <ModalButton variant="secondary" onClick={() => { setShowEditModal(false); setEditingManager(null); setFormError(''); }}>{t('common:brandStaffPage.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={handleUpdateManager}>{t('common:brandStaffPage.updateManager')}</ModalButton>
          </>
        }
      >
        {editingManager && editingManager.linked && (
          <>
            <div style={{ fontSize: '13px', color: '#4B5563', marginBottom: '12px', lineHeight: 1.5 }}>
              {t('common:brandStaffPage.linkedHint', 'This manager uses their own account (linked). Name, email and password belong to that account — here you can change which of your brands they work on and which menus they see.')}
            </div>
            {isGeneral && ownedBrands.length > 1 && (
              <div style={{ marginTop: '12px', padding: '16px', background: '#F1F4F8', borderRadius: '8px', border: '1px solid #C7CED6' }}>
                <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540', marginBottom: '12px' }}>
                  {t('common:brandStaffPage.linkedBrands', 'Brands this manager works on')} *
                </div>
                <PermissionGrid>
                  {ownedBrands.map(b => (
                    <PermissionLabel key={b.id}>
                      <input
                        type="checkbox"
                        checked={editForm.brand_ids.includes(b.id)}
                        onChange={(e) => {
                          const next = e.target.checked ? [...editForm.brand_ids, b.id] : editForm.brand_ids.filter(id => id !== b.id);
                          setEditForm(prev => ({ ...prev, brand_ids: next }));
                        }}
                        style={{ accentColor: '#635BFF' }}
                      />
                      {b.name}
                    </PermissionLabel>
                  ))}
                </PermissionGrid>
              </div>
            )}
            {renderPermissionCheckboxes(
              editForm.permissions,
              (updated) => setEditForm(prev => ({ ...prev, permissions: updated }))
            )}
            {formError && showEditModal && (
              <ModalWarning>{formError}</ModalWarning>
            )}
          </>
        )}
        {editingManager && !editingManager.linked && (
          <>
            <FormRow>
              <FormGroup>
                <FormLabel>{t('common:brandStaffPage.username')}</FormLabel>
                <FormInput
                  type="text"
                  value={editForm.username}
                  onChange={(e) => setEditForm(prev => ({ ...prev, username: e.target.value }))}
                  placeholder="Username"
                  autoComplete="off"
                />
              </FormGroup>
              <FormGroup>
                <FormLabel>Full Name *</FormLabel>
                <FormInput
                  type="text"
                  value={editForm.name}
                  onChange={(e) => setEditForm(prev => ({ ...prev, name: e.target.value }))}
                  placeholder="Enter full name"
                  autoComplete="off"
                />
              </FormGroup>
            </FormRow>

            <FormRow>
              <FormGroup>
                <FormLabel>Email *</FormLabel>
                <FormInput
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm(prev => ({ ...prev, email: e.target.value }))}
                  placeholder="Enter email address"
                  autoComplete="off"
                />
              </FormGroup>
              <FormGroup>
                <FormLabel>{t('common:brandStaffPage.phone')}</FormLabel>
                <PhoneInput
                  value={editForm.phone}
                  onChange={(value) => setEditForm(prev => ({ ...prev, phone: value }))}
                />
              </FormGroup>
            </FormRow>

            {renderBrandAccess(
              editForm.brand_scope_all,
              editForm.brand_ids,
              editingManager.brand_id ? Number(editingManager.brand_id) : null,
              (next) => setEditForm(prev => ({ ...prev, ...next }))
            )}

            {renderPermissionCheckboxes(
              editForm.permissions,
              (updated) => setEditForm(prev => ({ ...prev, permissions: updated }))
            )}

            {formError && showEditModal && (
              <ModalWarning>{formError}</ModalWarning>
            )}
          </>
        )}
      </Modal>

      {/* ===== Generated Password Modal ===== */}
      <Modal
        isOpen={showPasswordModal}
        onClose={() => setShowPasswordModal(false)}
        title="Password Generated"
        size="small"
        footer={
          <>
            <ModalButton
              variant="secondary"
              onClick={() => {
                navigator.clipboard.writeText(tempPassword);
                setPasswordCopied(true);
                setTimeout(() => setPasswordCopied(false), 2000);
              }}
            >
              {passwordCopied ? 'Copied!' : 'Copy Password'}
            </ModalButton>
            <ModalButton variant="primary" onClick={() => setShowPasswordModal(false)}>
              Done
            </ModalButton>
          </>
        }
      >
        <div style={{ marginBottom: '20px', fontSize: '14px', color: '#4B5563' }}>
          Please share this password with the manager. They should change it after first login.
        </div>
        <div style={{
          background: '#F1F4F8',
          border: '1px solid #C7CED6',
          borderRadius: '8px',
          padding: '16px',
          textAlign: 'center',
          marginBottom: '16px'
        }}>
          <div style={{ fontSize: '12px', color: '#4B5563', marginBottom: '8px', fontWeight: 600 }}>
            Temporary Password
          </div>
          <div style={{
            fontSize: '18px',
            fontWeight: 700,
            color: '#0A2540',
            fontFamily: 'monospace',
            letterSpacing: '1px',
            userSelect: 'all' as const
          }}>
            {tempPassword}
          </div>
        </div>
        <div style={{ fontSize: '12px', color: '#DC2626' }}>
          This password will not be shown again. Please copy it now.
        </div>
      </Modal>

      {/* ===== Delete Confirmation Modal ===== */}
      <Modal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="Delete Manager"
        size="small"
        footer={
          <>
            <ModalButton variant="secondary" onClick={() => setDeleteTarget(null)}>{t('common:brandStaffPage.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={executeDelete}>{t('common:brandStaffPage.delete')}</ModalButton>
          </>
        }
      >
        <div style={{ fontSize: '14px', color: '#1F2937' }}>
          Are you sure you want to delete <strong>{deleteTarget?.name}</strong>?
        </div>
        <div style={{ fontSize: '13px', color: '#DC2626', marginTop: '8px' }}>
          This action cannot be undone. The manager will lose access immediately.
        </div>
      </Modal>

      {/* ===== Error/Notice Modal ===== */}
      <Modal
        isOpen={!!errorMessage}
        onClose={() => setErrorMessage('')}
        title="Notice"
        size="small"
        footer={
          <ModalButton variant="primary" onClick={() => setErrorMessage('')}>{t('common:brandStaffPage.ok')}</ModalButton>
        }
      >
        <div style={{ fontSize: '14px', color: '#1F2937' }}>
          {errorMessage}
        </div>
      </Modal>

      {/* ===== Reset Password Confirmation Modal ===== */}
      <Modal
        isOpen={!!resetPasswordTarget}
        onClose={() => setResetPasswordTarget(null)}
        title="Reset Password"
        size="small"
        footer={
          <>
            <ModalButton variant="secondary" onClick={() => setResetPasswordTarget(null)}>{t('common:brandStaffPage.cancel')}</ModalButton>
            <ModalButton variant="primary" onClick={executeResetPassword}>{t('common:brandStaffPage.reset')}</ModalButton>
          </>
        }
      >
        <div style={{ fontSize: '14px', color: '#1F2937' }}>
          Reset the password for <strong>{resetPasswordTarget?.name}</strong>?
        </div>
        <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '8px' }}>
          A new password will be generated. The current password will no longer work.
        </div>
      </Modal>
    </Container>
  );
};

export default BrandStaffPage;
