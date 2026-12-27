import React, { useState, useEffect, useCallback } from 'react';
import styled from 'styled-components';
import { Header, Title, ActionSection } from '../../components/UI/PageComponents';
import { EmptyState, IconButton } from '../../components/UI/TableComponents';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty, DataTableStatus } from '../../components/UI/DataTable';
import { useAuth } from '../../contexts/AuthContext';
import { StatsGrid, StatCard, StatValue, StatLabel } from '../../components/UI';
import { Modal, ModalButton, ModalWarning, FormRow, FormGroup, FormLabel, FormInput, FormSelect } from '../../components/UI/Modal';
import FormSaveError, { fieldTooLongText } from '../../components/UI/FormSaveError';
import { FilterBar, SearchInput, FilterSelect } from '../../components/Common/FilterComponents';
import PhoneInput from '../../components/Common/PhoneInput';
import { useTranslation } from 'react-i18next';
import { statusLabel } from '../../utils/statusLabel';
import { getRoleDisplayName } from '../../utils/roleDisplay';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { getAuthToken } from '../../utils/auth';
import StaffLoginGuide from '../../components/Staff/StaffLoginGuide';
import StaffPermissionPicker, { MENU_GROUPS, WORK_ACCESS } from '../../components/Staff/StaffPermissionPicker';
import ContextRequestsPanel from '../../components/ContextRequests/ContextRequestsPanel';
import InviteExistingStaffModal from '../../components/Staff/InviteExistingStaffModal';

// Staff ID 매장 네임스페이스(r{restaurant_id}:counter) → 화면 표시용으로 prefix 제거.
// 백엔드가 저장 시 prefix 를 붙이므로 폼/리스트에는 항상 벗긴 친근한 ID 만 노출한다.
const stripStaffNs = (u?: string | null): string => (u || '').replace(/^r\d+:/i, '');

interface Staff {
  id: string;
  username: string;
  /** 로그인 화면에 그대로 치는 아이디(매장 prefix 포함 r29:kdine) — 연결 계정은 없음(남의 계정) */
  loginId?: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  department: string;
  pin_code?: string | null;
  company_name?: string;
  restaurantId?: string;
  restaurantName?: string;
  status: 'active' | 'inactive';
  joinDate: string;
  permissions: string[];
  /** 'context' = 승인·부여로 이 매장 Staff 모자를 가진 다른 계정(«연결 계정») — Staff ID·PIN 없음, 남의 계정이라 수정 버튼 없음 */
  accessKind?: 'native' | 'context';
  contextId?: number;
  /** 연결 관리자(Restaurant Admin 모자) — 읽기 전용 행 · 본인 줄만 «Set PIN» (2026-11-13 hat-admin-pin §2.7) */
  linkedAdmin?: boolean;
  hasPin?: boolean;
  isSelf?: boolean;
}

/** 저장 실패 안내 자리 — 창 내용 맨 위에 붙어 스크롤해도 늘 보인다. 아래 단추 쪽은 «프린터 미지정» 알림이 가린다 (2026-12-27) */
const StickyError = styled.div`
  /* 창 안쪽 여백(ModalBody 24 · 폰 16)까지 덮는다 — 안 그러면 위 틈으로 스크롤한 내용이 비친다 */
  position: sticky;
  top: -24px;
  z-index: 2;
  margin-top: -24px;
  padding: 24px 0 12px;
  @media (max-width: 640px) {
    top: -16px;
    margin-top: -16px;
    padding-top: 16px;
  }
  background: var(--pos-surface, white);
  > [data-form-save-error] { margin: 0; }
  > button { margin-top: 8px; }
`;

const StaffContainer = styled.div`
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background-color: #F9FAFB;
  min-height: 100vh;
`;




const Button = styled.button<{ variant?: 'primary' | 'secondary' }>`
  padding: 8px 16px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
  border: ${props => props.variant === 'primary' ? 'none' : '1px solid #C7CED6'};
  background: ${props => props.variant === 'primary' ? '#635BFF' : 'white'};
  color: ${props => props.variant === 'primary' ? 'white' : '#4B5563'};

  &:hover {
    background: ${props => props.variant === 'primary' ? '#5A51E6' : '#F4F6F9'};
    transform: translateY(-1px);
  }
`;

const Content = styled.div`
  padding: 32px;

  @media (max-width: 768px) {
    padding: 20px;
  }
`;

const PermissionTags = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  justify-content: center;

  /* 카드 상태(폰·태블릿): 다른 칸처럼 왼쪽부터 — 가운데로 쏠려 칸 이름과 떨어져 보였다(2026-11-18) */
  @media (max-width: 1024px) { justify-content: flex-start; }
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

const StaffInfo = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
`;

const StaffAvatar = styled.div<{ role: string }>`
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  font-size: 16px;
  color: white;
  flex-shrink: 0;
  background: ${props => {
    switch(props.role.toLowerCase()) {
      case 'restaurant admin': return '#DC2626';
      case 'staff': return '#059669';
      default: return '#4B5563';
    }
  }};
`;

const StaffDetails = styled.div`
  flex: 1;
  min-width: 0;
`;

const StaffName = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #1F2937;
  margin-bottom: 2px;
`;

const StaffMeta = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const RoleBadge = styled.span<{ role: string }>`
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  display: inline-block;
  background: ${props => {
    switch(props.role.toLowerCase()) {
      case 'restaurant admin': return '#FEE2E2';
      case 'staff': return '#ECFDF5';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.role.toLowerCase()) {
      case 'restaurant admin': return '#DC2626';
      case 'staff': return '#059669';
      default: return '#4B5563';
    }
  }};
`;

const StatusBadge = styled.span<{ active: boolean }>`
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  background: ${props => props.active ? '#ECFDF5' : '#FEF2F2'};
  color: ${props => props.active ? '#059669' : '#DC2626'};
`;

const ActionGroup = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;

  /* 카드 상태: 행동 줄은 카드 맨 아래 왼쪽부터(표준 — 다른 목록 카드와 같게) */
  @media (max-width: 1024px) { justify-content: flex-start; }
`;



const StaffPage: React.FC = () => {
  const { t } = useTranslation('staff');
  const { user } = useAuth();
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [listError, setListError] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');

  // Add Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newStaff, setNewStaff] = useState({
    username: '',
    name: '',
    email: '',
    phone: '',
    role: 'Staff',
    department: '',
    company_name: '',
    pin_code: '',
    permissions: [] as string[]
  });

  // Edit Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingStaff, setEditingStaff] = useState<Staff | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    phone: '',
    department: '',
    company_name: '',
    pin_code: '',
    permissions: [] as string[]
  });

  // Password display modal
  const [tempPassword, setTempPassword] = useState('');
  const [tempLoginId, setTempLoginId] = useState('');
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordCopied, setPasswordCopied] = useState(false);

  // Error/Notice modal
  const [errorMessage, setErrorMessage] = useState('');

  // Promote confirmation modal (disabled - 1:1 admin constraint)
  // const [confirmPromoteTarget, setConfirmPromoteTarget] = useState<Staff | null>(null);

  // Reset Password
  const [resetPasswordTarget, setResetPasswordTarget] = useState<Staff | null>(null);
  // Form error (shown inside modal)
  const [formError, setFormError] = useState('');
  // v1.4 기존 계정 초대 — Add Staff 400(EMAIL_IN_USE + canInvite) 에서 잇거나 헤더 버튼으로 연다.
  const [inviteOffer, setInviteOffer] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invitePreset, setInvitePreset] = useState<{ email?: string; permissions?: string[] }>({});
  const [inviteNotice, setInviteNotice] = useState('');
  const [panelKey, setPanelKey] = useState(0);
  // 연결 계정(Staff 모자) — 권한 수정 · 연결 해제(RA 는 자기 매장 Staff 모자만, 서버가 판정)
  const [linkedEditTarget, setLinkedEditTarget] = useState<Staff | null>(null);
  const [linkedPerms, setLinkedPerms] = useState<string[]>([]);
  const [linkedError, setLinkedError] = useState('');
  const [linkedSaving, setLinkedSaving] = useState(false);
  const [unlinkTarget, setUnlinkTarget] = useState<Staff | null>(null);
  // 내 매장 PIN(연결 관리자 본인) — PUT /api/auth/context-pin (2026-11-13 hat-admin-pin §2.4-2·§2.7)
  const [myPinOpen, setMyPinOpen] = useState(false);
  const [myPin, setMyPin] = useState('');
  const [myPinError, setMyPinError] = useState('');
  const [myPinBusy, setMyPinBusy] = useState(false);
  // 같은 창으로 «다른 연결 관리자 PIN 새로 정하기»(2026-12-11 admin-sets-hat-pin §3.1) — null = 내 PIN, 아니면 그 줄.
  const [pinTarget, setPinTarget] = useState<Staff | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  // 직원 삭제 — DELETE /api/users/:id (서버: RA 는 자기 매장 role=Staff 만 · 2026-11-13 버튼이 없던 것 붙임)
  const [removeTarget, setRemoveTarget] = useState<Staff | null>(null);
  const [removing, setRemoving] = useState(false);

  const fetchStaff = useCallback(async () => {
    setListError('');
    try {
      const restaurantId = user?.restaurantId;
      const token = getAuthToken();
      const headers = { 'Authorization': `Bearer ${token}` };

      // include_contexts=1 — 승인으로 이 매장 직원이 된 연결 계정도 같은 목록에(RA 만 의미, 서버가 다른 역할엔 무시).
      const usersResponse = await fetch('/api/users?include_contexts=1', { headers });

      if (!usersResponse.ok) {
        // Surface a useful message instead of silently showing an empty list.
        // Common causes: 403 (role guard), restaurant_id missing on user.
        let detail = `Failed to load staff (${usersResponse.status})`;
        try {
          const body = await usersResponse.json();
          if (body?.error) detail = body.error;
          else if (body?.message) detail = body.message;
        } catch { /* keep default */ }
        setListError(detail);
        setStaffList([]);
        return;
      }

      const usersData = await usersResponse.json();
      const usersArray = usersData.data || usersData;

      const restaurantStaff = usersArray.filter((u: any) => {
        return u.restaurant_id === restaurantId || u.restaurant_id?.toString() === restaurantId?.toString();
      });

      const transformedStaff: Staff[] = restaurantStaff.map((u: any) => ({
        id: u.id.toString(),
        // Staff ID 는 내부적으로 매장 prefix(r5:)로 네임스페이스됨 — 화면엔 벗겨서 표시.
        username: stripStaffNs(u.username),
        loginId: u.access_kind === 'context' ? undefined : (u.username || undefined),
        name: u.full_name || stripStaffNs(u.username) || 'Unknown',
        email: u.email,
        phone: u.phone || '',
        role: u.role,
        department: u.department || '',
        pin_code: u.pin_code || null,
        company_name: u.company_name || '',
        restaurantId: u.restaurant_id?.toString(),
        status: 'active' as const,
        accessKind: u.access_kind === 'context' ? 'context' as const : 'native' as const,
        contextId: u.context_id ?? undefined,
        linkedAdmin: !!u.linked_admin,
        hasPin: !!u.has_pin,
        isSelf: !!u.is_self,
        joinDate: u.createdAt ? new Date(u.createdAt).toISOString().split('T')[0] : '',
        permissions: (() => {
          let p = u.permissions;
          if (!p) return [];
          // Unwrap nested JSON strings (e.g. double/triple stringified)
          for (let i = 0; i < 5 && typeof p === 'string'; i++) {
            try { p = JSON.parse(p); } catch { return []; }
          }
          if (Array.isArray(p)) return p.filter((x: any) => typeof x === 'string' && x.length > 1);
          return [];
        })()
      }));

      setStaffList(transformedStaff);
    } catch (e) {
      setListError(e instanceof Error ? e.message : 'Failed to load staff');
      setStaffList([]);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      fetchStaff();
    } else {
      setStaffList([]);
    }
  }, [user, fetchStaff]);

  // 승인·회수 즉시 반영 — 다른 관리자·다른 탭에서 처리해도 매장 룸 신호로 다시 읽는다(300ms 로 묶음).
  const canManageRequests = user?.role === 'Restaurant Admin' || user?.role === 'System Admin';
  useEffect(() => {
    if (!canManageRequests) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onStore = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { fetchStaff(); }, 300);
    };
    window.addEventListener('context-store-changed', onStore);
    return () => {
      window.removeEventListener('context-store-changed', onStore);
      if (timer) clearTimeout(timer);
    };
  }, [canManageRequests, fetchStaff]);

  const filteredStaff = staffList.filter(staff => {
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!staff.name.toLowerCase().includes(q) &&
          !(staff.email && staff.email.toLowerCase().includes(q)) &&
          !staff.department.toLowerCase().includes(q)) {
        return false;
      }
    }
    if (roleFilter && staff.role !== roleFilter) return false;
    return true;
  });

  const stats = {
    total: staffList.length,
    active: staffList.filter(s => s.status === 'active').length,
    admins: staffList.filter(s => s.role === 'Restaurant Admin').length,
    staff: staffList.filter(s => s.role === 'Staff').length,
  };

  // === Add Modal ===
  const handleOpenAddModal = () => {
    setNewStaff({
      username: '',
      name: '',
      email: '',
      phone: '',
      role: 'Staff',
      department: '',
      company_name: '',
      pin_code: '',
      permissions: []
    });
    setFormError('');
    setInviteOffer(false);
    setShowAddModal(true);
  };

  // 출퇴근 화면에서 «직원 추가» 로 넘어온 경우(?add=1&from=attendance) — 추가 창을 바로 열고, 위에 «출퇴근으로 돌아가기» 를 둔다.
  // 출퇴근은 이 화면에 추가된 직원만 대상이라 두 화면을 잇는다 (2026-10-20 Irene).
  const navigate = useNavigate();
  const { restaurantId: routeRestaurantId } = useParams<{ restaurantId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const fromAttendance = searchParams.get('from') === 'attendance';
  const attendanceUrl = `/restaurant/${routeRestaurantId || user?.restaurantId}/attendance`;
  useEffect(() => {
    if (searchParams.get('add') !== '1') return;
    handleOpenAddModal();
    const next = new URLSearchParams(searchParams);
    next.delete('add');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleCloseAddModal = () => {
    setShowAddModal(false);
    setFormError('');
    setInviteOffer(false);
  };

  const handleAddInputChange = (field: string, value: string) => {
    setNewStaff(prev => ({ ...prev, [field]: value }));
    if (formError) setFormError('');
    if (inviteOffer) setInviteOffer(false);
  };

  const openInvite = (preset: { email?: string; permissions?: string[] } = {}) => {
    setInviteNotice('');
    setInvitePreset(preset);
    setInviteOpen(true);
  };

  // Add Staff 에서 «이미 계정이 있는 이메일» → 같은 이메일·고른 권한으로 초대 창.
  const handleInviteFromAdd = () => {
    const preset = { email: (newStaff.email || '').trim(), permissions: [...newStaff.permissions] };
    handleCloseAddModal();
    openInvite(preset);
  };

  const handleInviteSent = () => {
    setInviteOpen(false);
    setInviteNotice(t('staff:staffPage.inviteSent'));
    setPanelKey(k => k + 1); // 패널 «보낸 초대» 다시 읽기
  };

  // === 연결 계정: 권한 수정 · 연결 해제 ===
  const openLinkedEdit = (staff: Staff) => {
    setLinkedEditTarget(staff);
    setLinkedPerms([...staff.permissions]);
    setLinkedError('');
    setLinkedSaving(false);
  };

  const saveLinkedPerms = async () => {
    if (!linkedEditTarget || linkedSaving || linkedPerms.length === 0) return;
    setLinkedSaving(true);
    setLinkedError('');
    try {
      const res = await fetch(`/api/users/${linkedEditTarget.id}/contexts/${linkedEditTarget.contextId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({ permissions: linkedPerms })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.success === false) {
        setLinkedError(body?.message || body?.error || 'Failed to update permissions');
        setLinkedSaving(false);
        return;
      }
      setLinkedEditTarget(null);
      setLinkedSaving(false);
      await fetchStaff();
    } catch (e) {
      setLinkedError((e as Error).message);
      setLinkedSaving(false);
    }
  };

  const executeUnlink = async () => {
    const target = unlinkTarget;
    if (!target || unlinking) return;
    setUnlinking(true);
    try {
      const res = await fetch(`/api/users/${target.id}/contexts/${target.contextId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${getAuthToken()}` }
      });
      const body = await res.json().catch(() => ({}));
      setUnlinkTarget(null);
      setUnlinking(false);
      if (!res.ok || body?.success === false) {
        setErrorMessage(body?.message || body?.error || 'Failed to unlink');
        return;
      }
      await fetchStaff();
    } catch (e) {
      setUnlinkTarget(null);
      setUnlinking(false);
      setErrorMessage((e as Error).message);
    }
  };

  const executeRemove = async () => {
    const target = removeTarget;
    if (!target || removing) return;
    setRemoving(true);
    try {
      const res = await fetch(`/api/users/${target.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${getAuthToken()}` }
      });
      const body = await res.json().catch(() => ({}));
      setRemoveTarget(null);
      setRemoving(false);
      if (!res.ok || body?.success === false) {
        // 서버 원문(DB 오류 글자 등)은 띄우지 않는다 — code 로 문구를 고른다(2026-12-20 staff-remove §3-9)
        const code = body?.code || body?.error?.code;
        setErrorMessage(
          code === 'STAFF_CLOCKED_IN' ? t('staff:staffPage.removeBlockedClockedIn')
            : code === 'STAFF_LINKED_ELSEWHERE' ? t('staff:staffPage.removeBlockedLinked')
              : t('staff:staffPage.removeFailed')
        );
        return;
      }
      await fetchStaff();
    } catch (e) {
      setRemoveTarget(null);
      setRemoving(false);
      console.error('[Staff] remove failed:', e);
      setErrorMessage(t('staff:staffPage.removeFailed'));
    }
  };

  // 추가·수정 저장 실패 안내 — 서버가 준 code 로 고른다. 서버 원문(영어·DB 오류 글자)은 띄우지 않는다 (2026-12-27)
  const saveErrorText = (body: any): string => {
    const fieldLabels: Record<string, string> = {
      username: t('staff:staffPage.staffIdUsername'),
      full_name: t('staff:staffPage.fullName', 'Full Name'),
      email: t('staff:staffPage.email', 'Email'),
      phone: t('staff:staffPage.phone'),
      department: t('staff:staffPage.department'),
      company_name: t('staff:staffPage.companyName'),
    };
    switch (body?.code) {
      case 'FIELD_TOO_LONG':
        return fieldLabels[body.field] && body.max
          ? fieldTooLongText(t, fieldLabels[body.field], body.max, body.length)
          : t('common:fieldLimit.generic', 'A field is too long. Please shorten it and save again.');
      case 'PIN_IN_USE': return t('staff:staffPage.myPinInUse', 'This PIN is already used in this store. Choose another.');
      case 'STAFF_ID_IN_USE':
      case 'EMAIL_AND_STAFF_ID_IN_USE': return t('staff:staffPage.errStaffIdInUse', 'This Staff ID is already used in this store. Choose another.');
      case 'EMAIL_IN_USE': return t('staff:staffPage.errEmailInUse', 'Another account already uses this email.');
      case 'EMAIL_DOMAIN_INVALID': return t('staff:staffPage.errEmailDomain', 'This email address cannot receive mail. Check the part after @.');
      case 'STAFF_LIMIT_REACHED': return t('staff:staffPage.errStaffLimit', { defaultValue: 'Your plan allows up to {{limit}} staff, including the admin. Remove someone or upgrade the plan.', limit: body.limit });
      case 'ROLE_NOT_ALLOWED': return t('staff:staffPage.errRoleNotAllowed', 'You can only add accounts with the Staff role here.');
      default: return t('staff:staffPage.errSaveFailed', 'Could not save this staff member. Please try again.');
    }
  };

  const handleSubmitStaff = async () => {
    if (!newStaff.username || newStaff.username.trim() === '') {
      setFormError(t('staff:staffPage.errStaffId', "Staff ID (Username) is required."));
      return;
    }
    if (!newStaff.name || newStaff.name.trim() === '') {
      setFormError(t('staff:staffPage.errFullName', "Full Name is required."));
      return;
    }
    // 2026-06-03: 직원 이메일 선택(사번+PIN 로그인). 입력 시 형식만 검증.
    const emailVal = (newStaff.email || '').trim();
    if (emailVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
      setFormError(t('staff:staffPage.errEmail', "Please enter a valid email address (or leave it blank)."));
      return;
    }
    if (!newStaff.pin_code || newStaff.pin_code.length !== 4) {
      setFormError(t('staff:staffPage.errPinRequired', "A 4-digit PIN code is required for POS cashier switch."));
      return;
    }

    try {
      const restaurantId = user?.restaurantId;
      const staffUserData: Record<string, any> = {
        username: newStaff.username.trim(),
        email: emailVal || null,
        role: newStaff.role,
        full_name: newStaff.name.trim(),
        restaurant_id: parseInt(restaurantId?.toString() || '0'),
        phone: newStaff.phone ? newStaff.phone.trim() : null,
        department: newStaff.department ? newStaff.department.trim() : null,
        company_name: newStaff.company_name ? newStaff.company_name.trim() : null,
        pin_code: newStaff.pin_code,
        permissions: newStaff.role === 'Staff' ? newStaff.permissions : []
      };

      const token = getAuthToken();
      const response = await fetch('/api/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(staffUserData)
      });

      if (response.ok) {
        const result = await response.json();
        await fetchStaff();

        const generatedPw = result.generatedPassword;
        handleCloseAddModal();
        if (generatedPw) {
          setTempLoginId(result.data?.username || '');
          setTempPassword(generatedPw);
          setShowPasswordModal(true);
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        // v1.4: 이미 계정이 있는 이메일(RA) → 서버가 canInvite 를 준다. 같은 자리에서 «초대» 로 잇는다.
        if (errorData.code === 'EMAIL_IN_USE' && errorData.canInvite) {
          setFormError(t('staff:staffPage.emailExistsInvite'));
          setInviteOffer(true);
        } else {
          setFormError(saveErrorText(errorData));
        }
      }
    } catch (error) {
      console.error('[Staff] save failed:', error);
      setFormError(saveErrorText(null));
    }
  };

  // === Edit Modal ===
  const handleOpenEditModal = (staff: Staff) => {
    setEditingStaff(staff);
    setEditForm({
      name: staff.name,
      email: staff.email,
      phone: staff.phone,
      department: staff.department,
      company_name: staff.company_name || '',
      pin_code: staff.pin_code || '',
      permissions: [...staff.permissions]
    });
    setFormError('');
    setShowEditModal(true);
  };

  const handleCloseEditModal = () => {
    setShowEditModal(false);
    setEditingStaff(null);
    setFormError('');
  };

  const handleEditInputChange = (field: string, value: string) => {
    setEditForm(prev => ({ ...prev, [field]: value }));
    if (formError) setFormError('');
  };

  const handleUpdateStaff = async () => {
    if (!editingStaff) return;

    if (!editForm.name || editForm.name.trim() === '') {
      setFormError(t('staff:staffPage.errFullName', "Full Name is required."));
      return;
    }
    const editEmailVal = (editForm.email || '').trim();
    if (editEmailVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editEmailVal)) {
      setFormError(t('staff:staffPage.errEmail', "Please enter a valid email address (or leave it blank)."));
      return;
    }
    if (editForm.pin_code && editForm.pin_code.length !== 4) {
      setFormError(t('staff:staffPage.errPin4', "PIN code must be exactly 4 digits."));
      return;
    }

    try {
      const updateData: Record<string, any> = {
        full_name: editForm.name.trim(),
        email: editEmailVal || null,
        phone: editForm.phone ? editForm.phone.trim() : null,
        department: editForm.department ? editForm.department.trim() : null,
        company_name: editForm.company_name ? editForm.company_name.trim() : null,
      };

      if (editForm.pin_code) {
        updateData.pin_code = editForm.pin_code;
      }

      // Staff 역할이면 permissions 업데이트
      if (editingStaff.role === 'Staff') {
        updateData.permissions = editForm.permissions;
      }

      const token = getAuthToken();
      const response = await fetch(`/api/users/${editingStaff.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(updateData)
      });

      if (response.ok) {
        await fetchStaff();
        handleCloseEditModal();
      } else {
        setFormError(saveErrorText(await response.json().catch(() => ({}))));
      }
    } catch (error) {
      console.error('[Staff] save failed:', error);
      setFormError(saveErrorText(null));
    }
  };

  // === Promote === (disabled - 1:1 admin constraint prevents promotion)

  // === Reset Password ===
  const executeResetPassword = async () => {
    const staff = resetPasswordTarget;
    if (!staff) return;
    setResetPasswordTarget(null);

    try {
      const token = getAuthToken();
      const response = await fetch(`/api/users/${staff.id}/reset-password`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        const result = await response.json();
        if (result.tempPassword) {
          setTempLoginId(staff.loginId || '');
          setTempPassword(result.tempPassword);
          setShowPasswordModal(true);
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        const msg = errorData?.message || errorData?.error?.message || (typeof errorData?.error === 'string' ? errorData.error : '');
        setErrorMessage(msg || 'Failed to reset password');
      }
    } catch (error) {
      setErrorMessage((error as Error).message);
    }
  };

  const getInitials = (name: string) => {
    // 글자·숫자로 시작하는 낱말만 — «Aina (test staff)» 가 «A(» 로 보였다
    return name.split(/\s+/).map(word => (word.match(/[A-Za-z0-9\u00C0-\u024F\uAC00-\uD7A3\u4E00-\u9FFF]/) || [''])[0]).join('').toUpperCase().slice(0, 2) || '?';
  };

  return (
    <>
      <StaffContainer>
        <Header>
          <Title>{t('staff:staffPage.restaurantStaff')}</Title>
          <ActionSection>
            {user?.role === 'Restaurant Admin' && (
              <Button variant="secondary" onClick={() => openInvite()}>
                {t('staff:staffPage.inviteExisting')}
              </Button>
            )}
            <Button variant="primary" onClick={handleOpenAddModal}>
              {t('staff:staffPage.addStaff')}
            </Button>
          </ActionSection>
        </Header>

        {/* 역할 추가 요청 (멀티 로그인 v1.3) — 이 매장 Staff 요청만(서버 범위). 이 페이지는 BG/FG/매니저도 열므로 RA·SA 일 때만. */}
        {(user?.role === 'Restaurant Admin' || user?.role === 'System Admin') && <ContextRequestsPanel key={panelKey} scope="restaurant" onChanged={fetchStaff} />}

        {/* 직원 계정·PIN 안내 — 직원 추가 → 로그인 아이디·임시 비밀번호 전달 → PIN/아이디로 로그인 (2026-12-06 Irene) */}
        {(user?.role === 'Restaurant Admin' || user?.role === 'System Admin') && (
          <div style={{ marginBottom: 16 }}>
            <StaffLoginGuide variant="admin" restaurantId={user?.restaurantId} />
          </div>
        )}

        <Content>
          {fromAttendance && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: '#F5F3FF', border: '1px solid #DDD6FE', color: '#4C1D95', padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14, lineHeight: 1.5 }}>
              <div style={{ flex: 1, minWidth: 220 }}>{t('staff:staffPage.attendanceLinkHelp')}</div>
              <Button variant="secondary" onClick={() => navigate(attendanceUrl)}>{t('staff:staffPage.backToAttendance')}</Button>
            </div>
          )}
          {inviteNotice && (
            <div style={{ fontSize: 14, color: '#1F2937', marginBottom: 12 }}>{inviteNotice}</div>
          )}
          {listError && (
            <div style={{
              background: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#B91C1C',
              padding: '12px 16px',
              borderRadius: 8,
              marginBottom: 16,
              fontSize: 14,
              lineHeight: 1.5
            }}>
              <strong>Couldn't load staff:</strong> {listError}
            </div>
          )}
          <StatsGrid>
            <StatCard color="#059669">
              <StatValue>{stats.total}</StatValue>
              <StatLabel>{t('staff:staffPage.totalStaff')}</StatLabel>
            </StatCard>
            <StatCard color="#7C3AED">
              <StatValue>{stats.active}</StatValue>
              <StatLabel>{t('staff:staffPage.activeStaff')}</StatLabel>
            </StatCard>
            <StatCard color="#DC2626">
              <StatValue>{stats.admins}</StatValue>
              <StatLabel>{t('staff:staffPage.admins')}</StatLabel>
            </StatCard>
            <StatCard color="#2563EB">
              <StatValue>{stats.staff}</StatValue>
              <StatLabel>{t('staff:staffPage.staffMembers')}</StatLabel>
            </StatCard>
          </StatsGrid>

          <FilterBar>
            <SearchInput
              type="text"
              placeholder={t('staff:ui.staff.searchPh')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoComplete="off"
            />
            <FilterSelect
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="">{t('staff:staffPage.allRoles')}</option>
              <option value="Restaurant Admin">{t('staff:staffPage.restaurantAdmin')}</option>
              <option value="Staff">{t('staff:staffPage.staff')}</option>
            </FilterSelect>
          </FilterBar>

          <DataTableContainer>
            {filteredStaff.length === 0 ? (
              <EmptyState>
                <div style={{ fontSize: '16px', fontWeight: '600', marginBottom: '8px' }}>
                  {t('staff:staffPage.noStaff', "No staff found")}
                </div>
                <div style={{ fontSize: '14px' }}>
                  {t('staff:staffPage.noStaffHint', "Add staff members to manage your restaurant team")}
                </div>
              </EmptyState>
            ) : (
              <DataTable data-card-upto="1280">
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('staff:staffPage.staffMember')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('staff:staffPage.role')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('staff:staffPage.department')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('staff:staffPage.pin')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('staff:staffPage.permissions')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="center">{t('staff:staffPage.status')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="right">{t('staff:staffPage.actions')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {filteredStaff.map(staff => (
                    <DataTableRow key={staff.id}>
                      <DataTableCell data-label={t('staff:staffPage.staffMember')}>
                        <StaffInfo>
                          <StaffAvatar role={staff.role}>
                            {getInitials(staff.name)}
                          </StaffAvatar>
                          <StaffDetails>
                            <StaffName>
                              {staff.name}
                              {staff.accessKind === 'context' && (
                                <DataTableStatus variant="info" style={{ marginLeft: 8 }} title={staff.linkedAdmin ? t('staff:staffPage.linkedAdminHint', 'Restaurant admin linked from another store.') : t('staff:staffPage.linkedNoPin')}>
                                  {t('staff:staffPage.linkedAccount')}
                                </DataTableStatus>
                              )}
                            </StaffName>
                            {staff.loginId && (
                              <StaffMeta>
                                {t('staff:staffPage.loginId', 'Login ID')}: <span style={{ fontFamily: 'monospace', color: '#0A2540', fontWeight: 600 }}>{staff.loginId}</span>
                              </StaffMeta>
                            )}
                            <StaffMeta>{staff.email}</StaffMeta>
                          </StaffDetails>
                        </StaffInfo>
                      </DataTableCell>

                      <DataTableCell data-label={t('staff:staffPage.role')} align="center">
                        <RoleBadge role={staff.role}>
                          {getRoleDisplayName(staff.role, t)}
                        </RoleBadge>
                      </DataTableCell>

                      <DataTableCell data-label={t('staff:staffPage.department')} align="center">
                        <span style={{ fontSize: '14px', color: '#4B5563' }}>
                          {staff.department || '—'}
                        </span>
                      </DataTableCell>

                      <DataTableCell data-label={t('staff:staffPage.pin')} align="center">
                        <span
                          style={{ fontSize: '14px', color: '#4B5563', fontFamily: 'monospace', letterSpacing: '2px' }}
                          title={staff.accessKind === 'context' && !staff.linkedAdmin ? t('staff:staffPage.linkedNoPin') : undefined}
                        >
                          {(staff.accessKind === 'context' ? staff.hasPin : staff.pin_code) ? '****' : '—'}
                        </span>
                      </DataTableCell>

                      <DataTableCell data-label={t('staff:staffPage.permissions')} align="center">
                        {staff.role === 'Restaurant Admin' ? (
                          <PermissionTag style={{ background: '#FEE2E2', color: '#DC2626' }}>{t('staff:staffPage.fullAccess')}</PermissionTag>
                        ) : staff.permissions.length === 0 ? (
                          <span style={{ fontSize: '12px', color: '#6B7280' }}>{t('staff:staffPage.noPermissions')}</span>
                        ) : (
                          <PermissionTags>
                            {staff.permissions.map(p => (
                              <PermissionTag key={p}>
                                {t(`staff:ui.perm.${p}`, { defaultValue: [...WORK_ACCESS, ...MENU_GROUPS].find(g => g.key === p)?.label.split(' — ')[0].split(' (')[0] || p })}
                              </PermissionTag>
                            ))}
                          </PermissionTags>
                        )}
                      </DataTableCell>

                      <DataTableCell data-label={t('staff:staffPage.status')} align="center">
                        <StatusBadge active={staff.status === 'active'}>
                          {statusLabel(t, staff.status)}
                        </StatusBadge>
                      </DataTableCell>

                      <DataTableCell data-label="" align="right" mobileFullWidth>
                        {staff.linkedAdmin && staff.isSelf && (
                          <ActionGroup>
                            <IconButton onClick={() => { setPinTarget(null); setMyPin(''); setMyPinError(''); setMyPinOpen(true); }} data-testid="staff-set-my-pin">
                              {staff.hasPin ? t('staff:staffPage.changeMyPin', 'Change my PIN') : t('staff:staffPage.setMyPin', 'Set my PIN')}
                            </IconButton>
                          </ActionGroup>
                        )}
                        {staff.linkedAdmin && !staff.isSelf && staff.contextId != null && user?.role === 'Restaurant Admin' && (
                          <ActionGroup>
                            <IconButton onClick={() => { setPinTarget(staff); setMyPin(''); setMyPinError(''); setMyPinOpen(true); }} data-testid="staff-set-linked-admin-pin">
                              {t('staff:staffPage.setNewPin', 'Set new PIN')}
                            </IconButton>
                          </ActionGroup>
                        )}
                        {staff.accessKind === 'context' && !staff.linkedAdmin && canManageRequests && staff.contextId != null && (
                          <ActionGroup>
                            <IconButton onClick={() => openLinkedEdit(staff)}>
                              {t('staff:staffPage.editPermissions')}
                            </IconButton>
                            <IconButton onClick={() => setUnlinkTarget(staff)}>
                              {t('staff:staffPage.unlink')}
                            </IconButton>
                          </ActionGroup>
                        )}
                        {staff.accessKind !== 'context' && <ActionGroup>
                          <IconButton onClick={() => handleOpenEditModal(staff)}>
                            {t('common:button.edit')}
                          </IconButton>
                          {staff.role === 'Staff' && (
                            <IconButton onClick={() => setResetPasswordTarget(staff)}>
                              {t('staff:ui.staff.resetPw')}
                            </IconButton>
                          )}
                          {staff.role === 'Staff' && canManageRequests && String(staff.id) !== String(user?.id) && (
                            <IconButton variant="delete" onClick={() => setRemoveTarget(staff)} data-testid="staff-remove">
                              {t('staff:staffPage.remove', 'Remove')}
                            </IconButton>
                          )}
                        </ActionGroup>}
                      </DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            )}
          </DataTableContainer>
        </Content>

        {/* ===== Add Staff Modal (Portal) ===== */}
        <Modal
          isOpen={showAddModal}
          onClose={handleCloseAddModal}
          title={t('staff:staffPage.addTitle', "Add New Staff Member")}
          size="large"
          footer={
            <>
              <ModalButton variant="secondary" onClick={handleCloseAddModal}>{t('staff:staffPage.cancel')}</ModalButton>
              <ModalButton variant="primary" onClick={handleSubmitStaff}>{t('staff:staffPage.addStaff')}</ModalButton>
            </>
          }
        >
          {formError && (
            <StickyError>
              <FormSaveError message={formError} />
              {inviteOffer && (
                <ModalButton variant="secondary" onClick={handleInviteFromAdd}>{t('staff:staffPage.inviteSend')}</ModalButton>
              )}
            </StickyError>
          )}
          <FormRow>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.staffIdUsername')} *</FormLabel>
              <FormInput
                type="text"
                value={newStaff.username}
                onChange={(e) => handleAddInputChange('username', e.target.value)}
                placeholder={t('staff:staffPage.staffIdPlaceholder', "Enter unique staff ID")}
                autoComplete="off"
              />
              <div style={{ fontSize: '12px', color: '#4B5563', marginTop: '4px' }}>
                {t('staff:staffPage.pwAutoGen', "A strong password will be auto-generated")}
              </div>
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.fullName', "Full Name")} *</FormLabel>
              <FormInput
                type="text"
                value={newStaff.name}
                onChange={(e) => handleAddInputChange('name', e.target.value)}
                placeholder={t('staff:staffPage.fullNamePlaceholder', "Enter full name")}
                autoComplete="off"
              />
            </FormGroup>
          </FormRow>

          <FormRow>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.email', "Email")}</FormLabel>
              <FormInput
                type="email"
                value={newStaff.email}
                onChange={(e) => handleAddInputChange('email', e.target.value)}
                placeholder={t('staff:staffPage.emailPlaceholder', "Optional \u2014 staff log in with Staff ID + PIN")}
                autoComplete="off"
              />
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.phone')}</FormLabel>
              <PhoneInput
                value={newStaff.phone}
                onChange={(value) => handleAddInputChange('phone', value)}
              />
            </FormGroup>
          </FormRow>

          <FormRow>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.role')}</FormLabel>
              <FormSelect
                value={newStaff.role}
                onChange={(e) => handleAddInputChange('role', e.target.value)}
              >
                <option value="Staff">{t('staff:staffPage.staff')}</option>
                <option value="Restaurant Admin">{t('staff:staffPage.restaurantAdmin')}</option>
              </FormSelect>
              <div style={{ marginTop: '8px', padding: '10px 12px', background: '#F5F3FF', borderLeft: '3px solid #635BFF', borderRadius: '6px', fontSize: '12px', color: '#374151', lineHeight: 1.5 }}>
                {newStaff.role === 'Staff'
                  ? t('staff:staffPage.roleHintStaff', 'Staff can take and cancel orders, manage tables, view live orders. Cannot remove orders, change menu items, or modify store settings.')
                  : t('staff:staffPage.roleHintAdmin', 'Restaurant Admin has full access: remove orders, edit menu and recipes, change store settings, manage staff, view all reports.')}
              </div>
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.department')}</FormLabel>
              <FormInput
                type="text"
                value={newStaff.department}
                onChange={(e) => handleAddInputChange('department', e.target.value)}
                placeholder={t('staff:staffPage.departmentPlaceholder', "e.g. Operations, Kitchen, Service")}
                autoComplete="off"
              />
            </FormGroup>
          </FormRow>

          <FormRow>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.companyName')}</FormLabel>
              <FormInput
                type="text"
                value={newStaff.company_name}
                onChange={(e) => handleAddInputChange('company_name', e.target.value)}
                placeholder={t('staff:staffPage.companyPlaceholder', "Enter company name")}
                autoComplete="off"
              />
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('staff:staffPage.pinCode4Digits')} *</FormLabel>
              <FormInput
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={newStaff.pin_code}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^0-9]/g, '');
                  handleAddInputChange('pin_code', val);
                }}
                placeholder={t('staff:staffPage.pinPlaceholder', "e.g. 1234")}
                style={{ letterSpacing: '8px', fontSize: '18px', textAlign: 'center', fontFamily: 'monospace' }}
                autoComplete="off"
              />
              <div style={{ fontSize: '12px', color: '#4B5563', marginTop: '4px' }}>
                {t('staff:staffGuide.pinHintFull', 'Staff sign in with this PIN on store devices, switch cashier on the POS and clock in on the Time Clock. Must be different from other staff in this store.')}
              </div>
            </FormGroup>
          </FormRow>

          {/* Menu Access - Staff 역할일 때만 표시 */}
          {newStaff.role === 'Staff' && (
            <StaffPermissionPicker
              value={newStaff.permissions}
              onChange={(updated) => setNewStaff(prev => ({ ...prev, permissions: updated }))}
            />
          )}
        </Modal>

        {/* ===== Edit Staff Modal (Portal) ===== */}
        <Modal
          isOpen={showEditModal}
          onClose={handleCloseEditModal}
          title={t('staff:staffPage.editTitle', 'Edit Staff: {{name}}', { name: editingStaff?.name || '' })}
          size="large"
          footer={
            <>
              <ModalButton variant="secondary" onClick={handleCloseEditModal}>{t('staff:staffPage.cancel')}</ModalButton>
              <ModalButton variant="primary" onClick={handleUpdateStaff}>{t('staff:staffPage.updateStaff')}</ModalButton>
            </>
          }
        >
          {editingStaff && (
            <>
              {formError && <StickyError><FormSaveError message={formError} /></StickyError>}
              <FormRow>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.staffIdUsername')}</FormLabel>
                  <FormInput
                    type="text"
                    value={editingStaff.username}
                    disabled
                    style={{ backgroundColor: '#F1F4F8', color: '#4B5563' }}
                  />
                  {editingStaff.loginId && (
                    <div style={{ fontSize: '12px', color: '#4B5563', marginTop: '4px' }}>
                      {t('staff:staffPage.loginId', 'Login ID')}: <span style={{ fontFamily: 'monospace', color: '#0A2540', fontWeight: 600 }}>{editingStaff.loginId}</span> — {t('staff:staffPage.loginIdHint', 'type this exactly on the sign-in screen')}
                    </div>
                  )}
                </FormGroup>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.role')}</FormLabel>
                  <FormInput
                    type="text"
                    value={editingStaff.role}
                    disabled
                    style={{ backgroundColor: '#F1F4F8', color: '#4B5563' }}
                  />
                </FormGroup>
              </FormRow>

              <FormRow>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.fullName', "Full Name")} *</FormLabel>
                  <FormInput
                    type="text"
                    value={editForm.name}
                    onChange={(e) => handleEditInputChange('name', e.target.value)}
                    placeholder={t('staff:staffPage.fullNamePlaceholder', "Enter full name")}
                    autoComplete="off"
                  />
                </FormGroup>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.email', "Email")}</FormLabel>
                  <FormInput
                    type="email"
                    value={editForm.email || ''}
                    onChange={(e) => handleEditInputChange('email', e.target.value)}
                    placeholder={t('staff:staffPage.emailPlaceholder', "Optional \u2014 staff log in with Staff ID + PIN")}
                    autoComplete="off"
                  />
                </FormGroup>
              </FormRow>

              <FormRow>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.phone')}</FormLabel>
                  <PhoneInput
                    value={editForm.phone}
                    onChange={(value) => handleEditInputChange('phone', value)}
                  />
                </FormGroup>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.department')}</FormLabel>
                  <FormInput
                    type="text"
                    value={editForm.department}
                    onChange={(e) => handleEditInputChange('department', e.target.value)}
                    placeholder={t('staff:staffPage.departmentPlaceholder', "e.g. Operations, Kitchen, Service")}
                    autoComplete="off"
                  />
                </FormGroup>
              </FormRow>

              <FormRow>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.companyName')}</FormLabel>
                  <FormInput
                    type="text"
                    value={editForm.company_name}
                    onChange={(e) => handleEditInputChange('company_name', e.target.value)}
                    placeholder={t('staff:staffPage.companyPlaceholder', "Enter company name")}
                    autoComplete="off"
                  />
                </FormGroup>
                <FormGroup>
                  <FormLabel>{t('staff:staffPage.pinCode4Digits')}</FormLabel>
                  <FormInput
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={editForm.pin_code}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9]/g, '');
                      handleEditInputChange('pin_code', val);
                    }}
                    placeholder={editingStaff.pin_code ? '****' : t('staff:staffPage.pinNew', "Enter new PIN")}
                    style={{ letterSpacing: '8px', fontSize: '18px', textAlign: 'center', fontFamily: 'monospace' }}
                    autoComplete="off"
                  />
                  <div style={{ fontSize: '12px', color: '#4B5563', marginTop: '4px' }}>
                    {t('staff:staffPage.pinKeep', "Leave empty to keep current PIN")}
                  </div>
                </FormGroup>
              </FormRow>

              {/* Menu Access - Staff 역할일 때만 표시 */}
              {editingStaff.role === 'Staff' && (
                <StaffPermissionPicker
                  value={editForm.permissions}
                  onChange={(updated) => setEditForm(prev => ({ ...prev, permissions: updated }))}
                />
              )}
            </>
          )}
        </Modal>

        {/* ===== Generated Password Modal (Portal) ===== */}
        <Modal
          isOpen={showPasswordModal}
          onClose={() => setShowPasswordModal(false)}
          title={t('staff:staffPage.pwGenTitle', "Password Generated")}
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
                {passwordCopied ? t('staff:staffPage.copied', "Copied!") : t('staff:staffPage.copyPw', "Copy Password")}
              </ModalButton>
              <ModalButton variant="primary" onClick={() => setShowPasswordModal(false)}>
                {t('staff:staffPage.done', 'Done')}
              </ModalButton>
            </>
          }
        >
          <div style={{ marginBottom: '20px', fontSize: '14px', color: '#4B5563' }}>
            {t('staff:staffPage.pwShare', "Please share this password with the staff member. They should change it after first login.")}
          </div>
          {tempLoginId && (
            <div style={{
              background: '#F1F4F8',
              border: '1px solid #C7CED6',
              borderRadius: '8px',
              padding: '16px',
              textAlign: 'center',
              marginBottom: '12px'
            }}>
              <div style={{ fontSize: '12px', color: '#4B5563', marginBottom: '8px', fontWeight: 600 }}>
                {t('staff:staffPage.loginId', 'Login ID')}
              </div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#0A2540', fontFamily: 'monospace', letterSpacing: '1px', userSelect: 'all' as const }}>
                {tempLoginId}
              </div>
              <div style={{ fontSize: '12px', color: '#4B5563', marginTop: '6px' }}>
                {t('staff:staffPage.loginIdHint', 'type this exactly on the sign-in screen')}
              </div>
            </div>
          )}
          <div style={{
            background: '#F1F4F8',
            border: '1px solid #C7CED6',
            borderRadius: '8px',
            padding: '16px',
            textAlign: 'center',
            marginBottom: '16px'
          }}>
            <div style={{ fontSize: '12px', color: '#4B5563', marginBottom: '8px', fontWeight: 600 }}>
              {t('staff:staffPage.tempPw', "Temporary Password")}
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
            {t('staff:staffPage.pwOnce', "This password will not be shown again. Please copy it now.")}
          </div>
        </Modal>

        {/* ===== Error/Notice Modal (Portal) ===== */}
        <Modal
          isOpen={!!errorMessage}
          onClose={() => setErrorMessage('')}
          title="Notice"
          size="small"
          footer={
            <ModalButton variant="primary" onClick={() => setErrorMessage('')}>{t('staff:staffPage.ok')}</ModalButton>
          }
        >
          <div style={{ fontSize: '14px', color: '#1F2937' }}>
            {errorMessage}
          </div>
        </Modal>

        {/* ===== Reset Password Confirmation Modal (Portal) ===== */}
        <Modal
          isOpen={!!resetPasswordTarget}
          onClose={() => setResetPasswordTarget(null)}
          title={t('staff:staffPage.resetTitle', "Reset Password")}
          size="small"
          footer={
            <>
              <ModalButton variant="secondary" onClick={() => setResetPasswordTarget(null)}>{t('staff:staffPage.cancel')}</ModalButton>
              <ModalButton variant="primary" onClick={executeResetPassword}>{t('staff:staffPage.reset')}</ModalButton>
            </>
          }
        >
          <div style={{ fontSize: '14px', color: '#1F2937' }}>
            {t('staff:staffPage.resetConfirm', 'Reset the password for {{name}}?', { name: resetPasswordTarget?.name || '' })}
          </div>
          {resetPasswordTarget?.loginId && (
            <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '8px' }}>
              {t('staff:staffPage.loginId', 'Login ID')}: <span style={{ fontFamily: 'monospace', color: '#0A2540', fontWeight: 600 }}>{resetPasswordTarget.loginId}</span>
            </div>
          )}
          <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '8px' }}>
            {t('staff:staffPage.resetNote', "A new password will be generated. The current password will no longer work.")}
          </div>
        </Modal>

        {/* ===== 기존 계정 초대 (v1.4) ===== */}
        <InviteExistingStaffModal
          isOpen={inviteOpen}
          onClose={() => setInviteOpen(false)}
          presetEmail={invitePreset.email}
          presetPermissions={invitePreset.permissions}
          onSent={handleInviteSent}
        />

        {/* ===== 연결 계정 권한 수정 — 남의 계정이라 이름·이메일·PIN 은 안 보인다 ===== */}
        <Modal
          isOpen={!!linkedEditTarget}
          onClose={() => setLinkedEditTarget(null)}
          title={`${t('staff:staffPage.editPermissions')}: ${linkedEditTarget?.name || ''}`}
          size="large"
          footer={
            <>
              <ModalButton variant="secondary" onClick={() => setLinkedEditTarget(null)}>{t('staff:staffPage.cancel')}</ModalButton>
              <ModalButton variant="primary" onClick={saveLinkedPerms} disabled={linkedSaving || linkedPerms.length === 0}>
                {t('staff:staffPage.updateStaff')}
              </ModalButton>
            </>
          }
        >
          <div style={{ fontSize: 13, color: '#4B5563', marginBottom: 12 }}>{t('staff:staffPage.linkedNoPin')}</div>
          <StaffPermissionPicker value={linkedPerms} onChange={setLinkedPerms} />
          {linkedPerms.length === 0 && (
            <div style={{ fontSize: 12, color: '#4B5563', marginTop: 6 }}>{t('staff:staffPage.invitePickOne')}</div>
          )}
          {linkedError && <ModalWarning>{linkedError}</ModalWarning>}
        </Modal>

        {/* ===== 연결 해제 확인 ===== */}
        <Modal
          isOpen={!!unlinkTarget}
          onClose={() => setUnlinkTarget(null)}
          title={t('staff:staffPage.unlink')}
          size="small"
          footer={
            <>
              <ModalButton variant="secondary" onClick={() => setUnlinkTarget(null)}>{t('staff:staffPage.cancel')}</ModalButton>
              <ModalButton variant="danger" onClick={executeUnlink} disabled={unlinking}>{t('staff:staffPage.unlink')}</ModalButton>
            </>
          }
        >
          <div style={{ fontSize: 14, color: '#1F2937' }}>
            <strong>{unlinkTarget?.name}</strong> — {t('staff:staffPage.unlinkConfirm')}
          </div>
        </Modal>

        {/* ===== 직원 삭제 확인 ===== */}
        <Modal
          isOpen={!!removeTarget}
          onClose={() => setRemoveTarget(null)}
          title={t('staff:staffPage.removeTitle', 'Remove staff')}
          size="small"
          footer={
            <>
              <ModalButton variant="secondary" onClick={() => setRemoveTarget(null)}>{t('staff:staffPage.cancel')}</ModalButton>
              <ModalButton variant="danger" onClick={executeRemove} disabled={removing} data-testid="staff-remove-confirm">{t('staff:staffPage.remove', 'Remove')}</ModalButton>
            </>
          }
        >
          <div style={{ fontSize: 14, color: '#1F2937' }}>
            <strong>{removeTarget?.name}</strong> — {t('staff:staffPage.removeConfirm')}
          </div>
        </Modal>

        {/* ===== 내 매장 PIN (연결 관리자 본인 · 2026-11-13 hat-admin-pin) ===== */}
        <Modal
          isOpen={myPinOpen}
          onClose={() => setMyPinOpen(false)}
          title={pinTarget
            ? t('staff:staffPage.newPinTitle', 'Set new PIN for {{name}}', { name: pinTarget.name })
            : t('staff:staffPage.myPinTitle', 'My PIN for this store')}
          size="small"
          footer={
            <>
              <ModalButton variant="secondary" onClick={() => setMyPinOpen(false)}>{t('staff:staffPage.cancel')}</ModalButton>
              <ModalButton
                variant="primary"
                disabled={myPinBusy || !/^\d{4}$/.test(myPin)}
                data-testid="staff-my-pin-save"
                onClick={async () => {
                  setMyPinBusy(true); setMyPinError('');
                  try {
                    // 내 PIN = 본인 경로 · 남의 연결 관리자 = 관리자 «새로 정하기» 경로(서버가 매장·역할·세션을 판정)
                    const url = pinTarget
                      ? `/api/users/${pinTarget.id}/contexts/${pinTarget.contextId}/pin`
                      : '/api/auth/context-pin';
                    const r = await fetch(url, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
                      body: JSON.stringify({ pin_code: myPin }),
                    });
                    const body = await r.json().catch(() => ({} as any));
                    if (!r.ok || !body?.success) {
                      const code = body?.error?.code || body?.code;
                      setMyPinError(code === 'PIN_IN_USE' ? t('staff:staffPage.myPinInUse', 'This PIN is already used in this store. Choose another.')
                        : code === 'PIN_SESSION' ? (pinTarget
                          ? t('staff:staffPage.newPinPinSession', 'You signed in with a PIN. Sign in with your email or username to set a PIN.')
                          : t('staff:staffPage.myPinPinSession', 'You signed in with a PIN. Sign in with your email or username to change your PIN.'))
                        : t('staff:staffPage.myPinFailed', 'Could not save the PIN. Please try again.'));
                      return;
                    }
                    setMyPinOpen(false);
                    fetchStaff();
                  } finally { setMyPinBusy(false); }
                }}
              >{t('staff:staffPage.myPinSave', 'Save PIN')}</ModalButton>
            </>
          }
        >
          <div style={{ fontSize: 14, color: '#1F2937', lineHeight: 1.6, marginBottom: 12 }}>
            {pinTarget
              ? t('staff:staffPage.newPinBody', 'Enter a new 4-digit PIN for this admin at this store. Their current PIN stops working. This change is recorded with your name.')
              : t('staff:staffPage.myPinBody', 'Use this 4-digit PIN on this store\'s devices to sign in as restaurant admin. It works only in this store.')}
          </div>
          <FormGroup>
            <FormLabel>{t('staff:staffPage.myPinLabel', 'PIN (4 digits)')}</FormLabel>
            <FormInput
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={myPin}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMyPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              data-testid="staff-my-pin-input"
            />
          </FormGroup>
          {myPinError && <ModalWarning>{myPinError}</ModalWarning>}
        </Modal>

        {/* Promote modal removed - 1:1 admin constraint */}
      </StaffContainer>
    </>
  );
};

export default StaffPage;
