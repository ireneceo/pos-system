/**
 * 주문용 상품 링크 — 공급업체·브랜드 공용 카드
 * 설계: docs/BUYER_FREE_TIER_DESIGN.md §5-6 (Irene 2026-09-12)
 *
 * **자리**: 판매자의 «상품» 화면 맨 위. 자기 상품을 보는 곳에 그 상품을 남에게 보여 주는
 * 링크가 함께 있어야 «보면 바로 안다». 회사 정보(상호·주소·계좌)에 두면 아무도 못 찾는다
 * (2026-09-12 Irene 지적으로 옮김).
 *
 * 모양은 매장의 «모바일 주문 링크» 카드와 같은 것을 쓴다 — 주소 칸 + 복사 + QR.
 * 판매자 종류마다 다른 화면을 만들지 않는다.
 */
import React, { useCallback, useEffect, useState } from 'react';
import useIsPhone from '../../hooks/useIsPhone';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { getAuthToken } from '../../utils/auth';
import { StandardSelect } from '../UI/SelectComponents';
import { Button } from '../UI/Button';

type SellerType = 'supplier' | 'brand';

interface Props {
  sellerType: SellerType;
  /** 브랜드는 링크가 브랜드 1곳에 붙는다. 여러 브랜드를 가진 오너는 대표 브랜드 기준. */
  disabled?: boolean;
}

const Card = styled.div`
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 10px;
  padding: 16px 18px;
  margin-bottom: 16px;
`;

const SummaryRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
`;

const SummaryLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex-wrap: wrap;
`;

const SummaryUrl = styled.span`
  font-family: monospace;
  font-size: 13px;
  color: #374151;
  background: #F8F9FC;
  border: 1px solid #E5E7EB;
  border-radius: 6px;
  padding: 4px 8px;
  max-width: 420px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Row = styled.div`
  display: flex;
  gap: 20px;
  align-items: flex-start;
  flex-wrap: wrap;
`;

const Left = styled.div`
  flex: 1;
  min-width: 280px;
`;

const CardTitle = styled.h3`
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 600;
  color: #111827;
`;

const Hint = styled.p`
  margin: 0 0 12px;
  font-size: 13px;
  color: #6B7280;
  line-height: 1.5;
`;

const FieldLabel = styled.label`
  display: block;
  font-size: 12px;
  font-weight: 500;
  color: #4B5563;
  margin: 10px 0 4px;
`;

const Input = styled.input`
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
`;

const UrlInput = styled(Input)`
  font-family: monospace;
  font-size: 13px;
  background: #F8F9FC;
`;

const Actions = styled.div`
  display: flex;
  gap: 8px;
  margin-top: 10px;
  flex-wrap: wrap;
`;

const QRBox = styled.div`
  padding: 10px;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  background: white;
`;

const Empty = styled.div`
  font-size: 13px;
  color: #6B7280;
`;

const Saved = styled.span`
  font-size: 12px;
  color: #059669;
  margin-left: 8px;
`;

const ErrorText = styled.span`
  font-size: 12px;
  color: #EF4444;
  margin-left: 8px;
`;

const SellerShopLinkCard: React.FC<Props> = ({ sellerType, disabled }) => {
  const { t } = useTranslation(['common']);
  const [slug, setSlug] = useState('');
  const [savedSlug, setSavedSlug] = useState('');
  const [salesAccess, setSalesAccess] = useState<'contract_required' | 'open'>('contract_required');
  // 손님에게 보이는 «가게 이름». 비우면 회사명이 대신 쓰인다.
  // 링크 하나가 회사 전체 상품을 보여 주므로 브랜드 이름 하나가 뜨면 오해가 생긴다
  // (2026-09-12 Irene: GIT Consulting 링크인데 브랜드 «with MIN» 이 떴다).
  const [displayName, setDisplayName] = useState('');
  const [savedDisplayName, setSavedDisplayName] = useState('');
  const [fallbackName, setFallbackName] = useState('');
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  // 기본은 **접힘**. 상품 화면 맨 위를 차지하지 않게 한다(2026-09-12 Irene 「접어둘래?」).
  // 접힌 줄에서도 링크와 복사 버튼은 바로 쓸 수 있어야 한다 —
  // 「만들면 링크가 복사하게 붙어줘야지」.
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // 폰(≤768px) — 접힌 상자를 한 줄로(2026-11-30 Fable 설계 §5-2 · 250px → 한 줄)
  const isPhone = useIsPhone();

  const readUrl = sellerType === 'supplier' ? '/api/supplier/company' : '/api/brands/company-info';
  const writeUrl = sellerType === 'supplier' ? '/api/supplier/company' : '/api/brands/company-info';

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = getAuthToken();
        const res = await fetch(readUrl, { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json();
        if (cancelled || !res.ok) return;
        // 판매자마다 응답 모양이 다르다 — 공급업체는 { data }, 브랜드는 최상위.
        // 한쪽만 보면 «저장했는데 링크가 사라짐» 이 된다(2026-09-12 Irene 신고).
        const d = (json && (json.data || json)) || {};
        setSlug(d.shop_slug || '');
        setSavedSlug(d.shop_slug || '');
        setSalesAccess(d.operation_settings?.sales_access === 'open' ? 'open' : 'contract_required');
        const dn = d.operation_settings?.shop_display_name || '';
        setDisplayName(dn);
        setSavedDisplayName(dn);
        setFallbackName(d.company_name || d.name || '');
      } catch {
        /* 못 읽어도 화면은 뜬다 — 링크 칸이 비어 보일 뿐이다 */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [readUrl]);

  const save = useCallback(async (body: any) => {
    setStatus('idle');
    setErrorMsg('');
    try {
      const token = getAuthToken();
      // ⚠ 실패 본문(사유)을 읽어야 한다 — 공용 fetchAPI 는 본문을 버린다
      //   ([[reference_fetchapi_drops_error_body]]). 그래서 여기서는 직접 fetch 한다.
      const res = await fetch(writeUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus('error');
        setErrorMsg(json?.message || json?.error?.message || '');
        return false;
      }
      setStatus('saved');
      return true;
    } catch {
      setStatus('error');
      return false;
    }
  }, [writeUrl]);

  const saveSlug = async () => {
    const ok = await save({ shop_slug: slug.trim() || null });
    if (ok) {
      // 서버가 규칙대로 다듬은 값을 다시 읽어 그대로 보여 준다(대문자·기호가 정리된다)
      try {
        const token = getAuthToken();
        const res = await fetch(readUrl, { headers: { Authorization: `Bearer ${token}` } });
        const json = await res.json();
        const v = ((json && (json.data || json)) || {}).shop_slug || '';
        setSlug(v);
        setSavedSlug(v);
      } catch { setSavedSlug(slug.trim()); }
    }
  };

  const saveDisplayName = async () => {
    const v = displayName.trim();
    const ok = await save({ operation_settings: { shop_display_name: v || null } });
    if (ok) setSavedDisplayName(v);
  };

  const saveAccess = async (value: 'contract_required' | 'open') => {
    setSalesAccess(value);
    await save({ operation_settings: { sales_access: value } });
  };

  const url = savedSlug ? `${window.location.origin}/shop/${savedSlug}` : '';
  const qrId = `shop-link-qr-${sellerType}`;

  const copy = async () => {
    if (!url) return;
    // 클립보드 API 는 거절될 수 있다(권한 거부·비보안 출처·구형 브라우저).
    // 그때 조용히 아무 일도 안 일어나면 사용자는 «복사가 안 된다»고만 느낀다 →
    // 되는 방법으로 한 번 더 시도하고, 성공했을 때만 «복사됨» 을 보여 준다.
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch { /* 아래 대체 방법으로 */ }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch { ok = false; }
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  if (loading) return null;

  if (isPhone && !open) {
    return (
      <Card style={{ padding: '4px 4px 4px 12px', marginBottom: 4 }} data-testid="shop-link-phone">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#111827' }}>{t('common:shopLink.title')}</div>
            {url && <div style={{ fontSize: 12, color: '#6B7280', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={url}>{url}</div>}
          </div>
          {url && (
            <Button variant="secondary" size="small" type="button" onClick={copy} style={{ minHeight: 44 }}>
              {copied ? t('common:shopLink.copied') : t('common:shopLink.copy')}
            </Button>
          )}
          {!(disabled && !url) && (<Button variant="secondary" size="small" type="button" onClick={() => setOpen(true)} style={{ minHeight: 44 }}>
            {url ? t('common:shopLink.expand') : `${t('common:shopLink.create')} ›`}
          </Button>)}
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <SummaryRow>
        <SummaryLeft>
          <CardTitle style={{ margin: 0 }}>{t('common:shopLink.title')}</CardTitle>
          {url ? (
            <>
              <SummaryUrl title={url}>{url}</SummaryUrl>
              <Button variant="secondary" size="small" type="button" onClick={copy}>
                {copied ? t('common:shopLink.copied') : t('common:shopLink.copy')}
              </Button>
              {/* 접힌 줄에서도 바로 열어 본다 — 새 창으로(지금 보던 화면을 잃지 않게).
                  noopener: 열린 창이 이 화면을 건드리지 못하게 하는 안전장치 */}
              <Button
                variant="secondary"
                size="small"
                type="button"
                onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
              >
                {t('common:shopLink.open')}
              </Button>
            </>
          ) : (
            <Empty>{t('common:shopLink.empty')}</Empty>
          )}
        </SummaryLeft>
        {!(disabled && !url) && (<Button variant="secondary" size="small" type="button" onClick={() => setOpen(o => !o)}>
          {open ? t('common:shopLink.collapse') : (url ? t('common:shopLink.expand') : t('common:shopLink.create'))}
        </Button>)}
      </SummaryRow>

      {open && (
      <Row style={{ marginTop: 16 }}>
        <Left>
          <CardTitle>{t('common:shopLink.title')}</CardTitle>
          <Hint>{t('common:shopLink.hint')}</Hint>

          <FieldLabel>{t('common:shopLink.displayNameLabel')}</FieldLabel>
          <Input
            type="text"
            value={displayName}
            disabled={disabled}
            onChange={e => setDisplayName(e.target.value)}
            onBlur={() => { if (displayName.trim() !== savedDisplayName) void saveDisplayName(); }}
            placeholder={fallbackName || (t('common:shopLink.displayNamePlaceholder') as string)}
          />
          <Hint style={{ margin: '6px 0 0' }}>
            {t('common:shopLink.displayNameHint', { name: fallbackName })}
          </Hint>

          <FieldLabel>{t('common:shopLink.nameLabel')}</FieldLabel>
          <Input
            type="text"
            value={slug}
            disabled={disabled}
            onChange={e => setSlug(e.target.value)}
            onBlur={() => { if (slug.trim() !== savedSlug) void saveSlug(); }}
            placeholder={t('common:shopLink.placeholder') as string}
          />
          {status === 'saved' && <Saved>{t('common:shopLink.saved')}</Saved>}
          {status === 'error' && <ErrorText>{errorMsg || t('common:shopLink.saveFailed')}</ErrorText>}

          <FieldLabel>{t('common:shopLink.urlLabel')}</FieldLabel>
          {url ? (
            <>
              <UrlInput readOnly value={url} />
              <Actions>
                <Button variant="secondary" size="small" type="button" onClick={copy}>
                  {copied ? t('common:shopLink.copied') : t('common:shopLink.copy')}
                </Button>
                <Button
                  variant="secondary"
                  size="small"
                  type="button"
                  onClick={() => {
                    const canvas = document.getElementById(qrId) as HTMLCanvasElement | null;
                    if (!canvas) return;
                    const a = document.createElement('a');
                    a.href = canvas.toDataURL('image/png');
                    a.download = `shop-link-qr.png`;
                    a.click();
                  }}
                >PNG</Button>
                <Button variant="secondary" size="small" type="button" onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>
                  {t('common:shopLink.open')}
                </Button>
              </Actions>
            </>
          ) : (
            <Empty>{t('common:shopLink.empty')}</Empty>
          )}

          <FieldLabel>{t('common:salesAccess.title')}</FieldLabel>
          <StandardSelect
            value={salesAccess}
            disabled={disabled}
            onChange={e => { void saveAccess(e.target.value as 'contract_required' | 'open'); }}
          >
            <option value="contract_required">{t('common:salesAccess.contract_required')}</option>
            <option value="open">{t('common:salesAccess.open')}</option>
          </StandardSelect>
          <Hint style={{ margin: '6px 0 0' }}>
            {salesAccess === 'open'
              ? t('common:salesAccess.openHint')
              : t('common:salesAccess.contract_requiredHint')}
            {sellerType === 'brand' ? ' ' + t('common:salesAccess.franchiseNote') : ''}
          </Hint>
        </Left>

        {url && (
          <QRBox>
            <QRCodeCanvas id={qrId} value={url} size={110} level="H" includeMargin style={{ display: 'none' }} />
            <QRCodeSVG value={url} size={110} level="H" includeMargin />
          </QRBox>
        )}
      </Row>
      )}
    </Card>
  );
};

export default SellerShopLinkCard;
