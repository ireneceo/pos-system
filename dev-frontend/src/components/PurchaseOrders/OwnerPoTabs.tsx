import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { TabContainer, Tab } from '../UI/Tabs';
import { getAuthToken } from '../../utils/auth';
import { useAuth } from '../../contexts/AuthContext';

/**
 * 오너 발주 «승인 전 / 승인 완료» 탭 띠 (2026-10-22 Fable 설계 owner-po-approval-revoke §1-4).
 * 새 표를 만들지 않는다 — 승인 화면(PO Approvals)과 발주내역(Order History) 두 화면 위에 같은 띠를 얹어
 * 경로 이동으로 오간다. «승인 완료» = 발주내역 화면 그대로(?approved=1 → «승인 완료만» 켜진 채).
 */
interface OwnerPoTabsProps {
  /** 'none' = 아무 탭도 강조 안 함 — 제너럴의 발주 내역은 «전체 목록» 이라 «승인 완료» 가 아니다(2026-12-30) */
  active: 'pending' | 'approved' | 'standing' | 'rules' | 'none';
  /** 부모가 이미 아는 승인 대기 수(승인 화면). 없으면 /api/badge-counts 의 poApprovals 를 읽는다. */
  pendingCount?: number;
  /** 바뀌면 배지 수를 다시 읽는다(승인취소 뒤 등). */
  refreshKey?: number;
}

const OwnerPoTabs: React.FC<OwnerPoTabsProps> = ({ active, pendingCount, refreshKey }) => {
  const { t } = useTranslation('purchaseOrders');
  const navigate = useNavigate();
  const { user } = useAuth();
  // 브랜드 제너럴도 같은 띠를 쓴다 — 승인 화면 주소와 마지막 탭(예외 규칙 없음 → 스위치만)만 다르다
  const brandMode = user?.role === 'Brand General';
  const approvalsPath = brandMode ? '/pos/purchase-orders/approvals' : '/pos/owner/po-approvals';
  const [badge, setBadge] = useState<number | null>(null);

  useEffect(() => {
    if (pendingCount != null) return;
    let alive = true;
    fetch('/api/badge-counts', { headers: { Authorization: `Bearer ${getAuthToken()}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive && d && d.success) setBadge(Number(d.data?.poApprovals) || 0); })
      .catch(() => { /* 배지 없이 탭만 */ });
    return () => { alive = false; };
  }, [pendingCount, refreshKey]);

  const n = pendingCount != null ? pendingCount : badge;
  return (
    <TabContainer>
      <Tab type="button" active={active === 'pending'} onClick={() => navigate(approvalsPath)}>
        {t('ownerApprovals.tabPending')}{n != null && n > 0 ? ` (${n})` : ''}
      </Tab>
      <Tab type="button" active={active === 'approved'} onClick={() => navigate('/pos/purchase-orders/history?approved=1')}>
        {t('ownerApprovals.tabApproved')}
      </Tab>
      {/* 정기 발주 — 틀 승인·진행 (2026-10-22 recurring-po §8-3) */}
      <Tab type="button" active={active === 'standing'} onClick={() => navigate('/pos/purchase-orders/recurring')}>
        {t('recurring.tabStanding')}
      </Tab>
      {/* 승인 예외 규칙 — 오너가 «묻지 말고 바로 보내» 를 정한다 (2026-11-01 §G-7-6 ①) */}
      <Tab type="button" active={active === 'rules'} onClick={() => navigate(`${approvalsPath}?view=rules`)}>
        {brandMode ? t('brandApproval.tab') : t('approvalRules.tab', 'Approval rules')}
      </Tab>
    </TabContainer>
  );
};

export default OwnerPoTabs;
