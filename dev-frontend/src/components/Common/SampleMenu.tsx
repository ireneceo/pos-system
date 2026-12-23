// 예시 메뉴 — 빈 매장이 눌렀을 때만 넣고(useSampleMenu), 들어 있는 동안 대시보드에서 한 번에 뺀다(SampleMenuNotice). D58
import React, { useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { getAuthToken } from '../../utils/auth';
import { Button } from '../UI/Button';
import ConfirmModal from '../ConfirmModal';

export function useSampleMenu(restaurantId: string | number) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const call = async (method: 'POST' | 'DELETE'): Promise<{ ok: boolean }> => {
    if (busy) return { ok: false };
    setBusy(true);
    setFailed(false);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/restaurants/${restaurantId}/sample-menu`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
      });
      if (!res.ok) setFailed(true);
      return { ok: res.ok };
    } catch {
      setFailed(true);
      return { ok: false };
    } finally {
      setBusy(false);
    }
  };

  return { busy, failed, add: () => call('POST'), remove: () => call('DELETE') };
}

interface NoticeProps {
  restaurantId: string | number;
  onRemoved: () => void;
}

export const SampleMenuNotice: React.FC<NoticeProps> = ({ restaurantId, onRemoved }) => {
  const { t } = useTranslation(['onboarding', 'common']);
  const { busy, failed, remove } = useSampleMenu(restaurantId);
  const [asking, setAsking] = useState(false);

  const confirm = async () => {
    setAsking(false);
    const result = await remove();
    if (result.ok) onRemoved();
  };

  return (
    <Notice>
      <NoticeText role="status">
        {failed ? t('onboarding:sample.failed') : t('onboarding:sample.notice')}
      </NoticeText>
      <Button variant="secondary" size="small" disabled={busy} onClick={() => setAsking(true)}>
        {t('onboarding:sample.remove')}
      </Button>
      <ConfirmModal
        isOpen={asking}
        type="warning"
        title={t('onboarding:sample.remove')}
        message={t('onboarding:sample.removeConfirm')}
        confirmText={t('onboarding:sample.remove')}
        cancelText={t('common:button.cancel')}
        onConfirm={confirm}
        onCancel={() => setAsking(false)}
      />
    </Notice>
  );
};

const Notice = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 16px;
  margin-bottom: 16px;
  background: white;
  border: 1px solid #E0E7FF;
  border-radius: 8px;
`;

const NoticeText = styled.span`
  flex: 1 1 220px;
  font-size: 14px;
  line-height: 1.5;
  color: #0A2540;
`;
