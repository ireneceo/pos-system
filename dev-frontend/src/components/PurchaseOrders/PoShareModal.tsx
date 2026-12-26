/**
 * PoShareModal — 발주 목록 줄의 «공유» 창: 왓츠앱 · 카톡·다른 앱 · 이메일 (2026-12-26)
 *
 * Irene «왓츠앱이랑 다른 앱으로 내용 공유하는게 승인완료한 것에도 나와야 하는데 승인했을 때 한번만 되고 나머지는 안나와».
 *
 * 왜 창인가: 목록 응답에는 품목·업체 연락처가 없다. 누른 뒤 서버를 기다렸다가 왓츠앱을 열면 팝업 차단에 걸리고,
 * 휴대폰 공유하기 창도 «방금 누름» 이 있어야 열린다(utils/appShare). → 글 재료를 먼저 받아 두고 두 번째 누름에서 바로 연다.
 * 글은 상세·승인 화면과 같은 빌더(utils/poShare). 여기서 새로 만들지 않는다.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../UI/Modal';
import { ThemedButton } from '../Theme/ThemedButton';
import { getAuthToken } from '../../utils/auth';
import { formatQuantity } from '../../utils/unitConversion';
import { sharePoViaWhatsApp, sharePoViaEmail, poShareText, SharePO } from '../../utils/poShare';
import { shareTextViaApps } from '../../utils/appShare';

interface Props {
  poId: number;
  poNumber?: string | null;
  sellerName?: string | null;
  /** 오너가 «전체 매장» 보기에서 열 때 그 줄의 매장으로 주소를 맞춘다 */
  scopeUrl?: (url: string) => string;
  onClose: () => void;
}

export default function PoShareModal({ poId, poNumber, sellerName, scopeUrl, onClose }: Props) {
  const { t } = useTranslation(['purchaseOrders', 'common']);
  const [detail, setDetail] = useState<SharePO | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  const url = `/api/purchase-orders/${poId}`;
  const scopedUrl = scopeUrl ? scopeUrl(url) : url;
  useEffect(() => {
    let alive = true;
    setDetail(null);
    setFailed(false);
    (async () => {
      try {
        const res = await fetch(scopedUrl, { headers: { Authorization: `Bearer ${getAuthToken()}` } });
        const j = await res.json();
        if (!alive) return;
        // 품목 없는 글(«(none)»)이 업체에 나가지 않게 — 품목까지 받아야 단추를 켠다
        if (res.ok && j?.success && j.data?.items?.length) setDetail(j.data);
        else setFailed(true);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [scopedUrl]);

  const shareApps = async () => {
    if (!detail) return;
    const r = await shareTextViaApps(poShareText(detail, formatQuantity), detail.po_number || undefined);
    if (r === 'copied') setNotice({ text: t('share.copied') as string });
    else if (r === 'failed') setNotice({ text: t('share.failed') as string, error: true });
    else setNotice(null);
  };

  const shareEmail = () => {
    if (!detail) return;
    setNotice(sharePoViaEmail(detail, formatQuantity) ? null : { text: t('detail.noEmail') as string, error: true });
  };

  return (
    <Modal isOpen onClose={onClose} size="small" title={t('share.modalTitle', 'Share order') as string}>
      <div style={{ fontSize: 14, color: '#0A2540', fontWeight: 600, marginBottom: 16, wordBreak: 'break-word' }}>
        {[poNumber, sellerName].filter(Boolean).join(' · ')}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <ThemedButton variant="outline" disabled={!detail}
          onClick={() => { if (detail) { setNotice(null); sharePoViaWhatsApp(detail, formatQuantity); } }}>
          {t('detail.actions.whatsapp')}
        </ThemedButton>
        <ThemedButton variant="outline" disabled={!detail} onClick={shareApps}>
          {t('share.apps')}
        </ThemedButton>
        <ThemedButton variant="outline" disabled={!detail} onClick={shareEmail}>
          {t('detail.actions.email')}
        </ThemedButton>
      </div>
      {failed && (
        <div role="alert" style={{ fontSize: 13, color: '#DC2626', marginTop: 12, lineHeight: 1.6 }}>
          {t('share.loadFailed', 'Could not load this order. Please close and try again.')}
        </div>
      )}
      {notice && (
        <div role="status" style={{ fontSize: 13, color: notice.error ? '#DC2626' : '#065F46', marginTop: 12, lineHeight: 1.6 }}>
          {notice.text}
        </div>
      )}
    </Modal>
  );
}
