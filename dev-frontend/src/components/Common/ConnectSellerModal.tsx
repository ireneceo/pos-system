/**
 * ConnectSellerModal — ingredient 카드의 "Connect supplier" 또는 "+ Add another seller"
 * CTA에서 호출. 페이지 이동 없이 inline 으로 catalog 검색 + 선택 + 매핑.
 *
 * Props:
 *   - open: 표시 여부
 *   - ingredient: { id, name, unit } — 매핑할 대상
 *   - buyerApiBase: '/api/restaurants/5' | '/api/brands/1' | '/api/foodcourts/7'
 *   - onClose: 닫기
 *   - onConnected: 매핑 성공 후 호출 (parent 가 재조회)
 *
 * Backend:
 *   POST `${buyerApiBase}/ingredients/from-catalog`
 *   body: { supplier_product_id | brand_product_id | foodcourt_product_id, existing_ingredient_id, unit_conversion? }
 */
import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { getAuthToken } from '../../utils/auth';
import { defaultLinkConversion, sellerOrderUnitOf, formatQuantity } from '../../utils/unitConversion';

const Backdrop = styled.div`
  position: fixed; inset: 0; background: rgba(15,23,42,0.55);
  display: flex; align-items: center; justify-content: center; z-index: 1000;
`;
const Panel = styled.div`
  background: white; border-radius: 12px; max-width: 640px; width: 92%;
  max-height: 80vh; display: flex; flex-direction: column;
  box-shadow: 0 10px 40px rgba(0,0,0,0.2);
`;
const Header = styled.div`
  padding: 20px 24px 12px; border-bottom: 1px solid #C7CED6;
  h3 { margin: 0 0 4px; font-size: 18px; color: #0A2540; }
  p { margin: 0; color: #475569; font-size: 13px; }
`;
const SearchBar = styled.div`
  padding: 12px 24px; border-bottom: 1px solid #C7CED6;
  input {
    width: 100%; box-sizing: border-box; padding: 8px 12px; border: 1px solid #C7CED6; border-radius: 6px;
    font-size: 14px; color: #0A2540;
    &:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
  }
`;
const List = styled.div`
  flex: 1; overflow-y: auto; padding: 8px 12px;
`;
const Item = styled.button<{ $selected?: boolean }>`
  display: flex; align-items: center; justify-content: space-between;
  width: 100%; padding: 10px 12px; margin: 4px 0;
  background: ${p => p.$selected ? '#EEF2FF' : 'white'};
  border: 1px solid ${p => p.$selected ? '#C7D2FE' : '#C7CED6'};
  border-radius: 8px; cursor: pointer; text-align: left;
  font-family: inherit;
  &:hover { border-color: #635BFF; background: #F8F7FF; }
`;
const Badge = styled.span<{ $type: 'supplier' | 'brand' | 'foodcourt' }>`
  display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
  font-size: 10px; font-weight: 700; margin-right: 8px;
  background: ${p => p.$type === 'brand' ? '#EDE9FE' : p.$type === 'foodcourt' ? '#FCE7F3' : '#DCFCE7'};
  color: ${p => p.$type === 'brand' ? '#6D28D9' : p.$type === 'foodcourt' ? '#9D174D' : '#166534'};
`;
const Footer = styled.div`
  padding: 16px 24px; border-top: 1px solid #C7CED6;
  display: flex; gap: 8px; justify-content: flex-end; align-items: center;
`;
const Btn = styled.button<{ $variant?: 'primary' | 'ghost' | 'amber' }>`
  padding: 8px 16px; border-radius: 6px; font-weight: 600; cursor: pointer; font-family: inherit;
  background: ${p => p.$variant === 'primary' ? '#635BFF' : p.$variant === 'amber' ? '#FEF3C7' : '#F1F5F9'};
  color: ${p => p.$variant === 'primary' ? 'white' : p.$variant === 'amber' ? '#92400E' : '#475569'};
  border: 1px solid ${p => p.$variant === 'primary' ? '#635BFF' : p.$variant === 'amber' ? '#FDE68A' : '#E2E8F0'};
  &:disabled { background: #64748B; border-color: #64748B; cursor: not-allowed; }
`;
const ConvRow = styled.div`
  padding: 12px 24px; background: #F1F4F8; border-top: 1px solid #C7CED6;
  display: flex; flex-direction: column; gap: 8px;
  label { font-size: 12px; color: #475569; font-weight: 600; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  input { padding: 6px 10px; border: 1px solid #C7D2FE; border-radius: 6px; font-size: 14px; width: 100px; }
  .note { font-size: 11px; color: #475569; }
`;

interface CatalogItem {
  id: number;
  name: string;
  sku?: string | null;
  unit?: string | null;
  base_quantity?: number | string | null;   // 규격 — 1 주문단위에 든 양(45 g/pack 의 45)
  package_unit?: string | null;
  order_mode?: string | null;
  unit_price: number;
  supplier?: { id?: number; name?: string; seller_type?: 'supplier' | 'brand' | 'foodcourt' } | null;
  category_name?: string | null;
}

interface Props {
  open: boolean;
  ingredient: { id: number; name: string; unit?: string | null } | null;
  /**
   * 연결 대상의 종류. 생략하면 'ingredient' — 기존 호출부 동작 그대로.
   * 2026-09-02(P3-②): 레시피 없는 프로덕트도 재고아이템이라 공급처를 붙일 수 있어야 한다.
   * 종류에 따라 **보내는 키와 엔드포인트가 다르다** — 여기 한 곳에서만 갈라진다.
   *   ingredient          → `${buyerApiBase}/ingredients/from-catalog` + existing_ingredient_id
   *   product             → 같은 엔드포인트 + existing_product_id           (RA products)
   *   product_ingredient  → /api/product-ingredients/from-catalog + existing_product_ingredient_id (BG)
   *   brand_product       → /api/product-ingredients/from-catalog + existing_brand_product_id      (BG)
   */
  targetKind?: 'ingredient' | 'product_ingredient' | 'product' | 'brand_product';
  buyerApiBase: string; // e.g. '/api/restaurants/5'
  /** BG 가 primary 가 아닌 자기 브랜드로 작업할 때 buyer 스코프를 명시 ('?entity_type=brand&entity_id=2').
   *  없으면 서버가 primary 브랜드 카탈로그(=다른 계약)를 돌려준다. */
  buyerScopeQS?: string;
  onClose: () => void;
  onConnected: () => void;
}

/**
 * 환산 기본값 — «판매자 1 주문단위 = 내 재고 몇 단위» (2026-10-05 Fable 설계 §4-B).
 * 옛 detectConversion 은 기준양을 무시해 «45 g/pack» 을 g 재료에 1 로 연결했다(1팩 입고 = +1 g).
 * 규칙은 utils/unitConversion.ts `defaultLinkConversion` 하나 — 서버 deriveLinkConversion 과 같은 답.
 * 무게로 주문(measure)은 기준양이 1 이라 단위비만 남는다.
 */
function linkConversionOf(sel: CatalogItem, ingUnit: string): { auto: number | null; orderUnit: string } {
  const sellerUnit = sel.unit || '';
  const orderUnit = sellerOrderUnitOf({ seller_unit: sel.unit, base_quantity: sel.base_quantity ?? 1,
    seller_package_unit: sel.package_unit, order_mode: sel.order_mode }, sellerUnit) || sellerUnit;
  if (!ingUnit || !sellerUnit) return { auto: 1, orderUnit };
  const base = sel.order_mode === 'measure' ? 1 : (Number(sel.base_quantity) > 0 ? Number(sel.base_quantity) : 1);
  return { auto: defaultLinkConversion(base, sellerUnit, ingUnit), orderUnit };
}

export default function ConnectSellerModal({ open, ingredient, targetKind = 'ingredient', buyerApiBase, buyerScopeQS = '', onClose, onConnected }: Props) {
  const { t } = useTranslation('purchaseOrders');
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<CatalogItem | null>(null);
  const [conversion, setConversion] = useState<string>('1');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 매핑된 seller_product_id 목록 (제외)
  const [alreadyMappedIds, setAlreadyMappedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    setSelected(null); setSearch(''); setError(null);
  }, [open, ingredient?.id]);

  // 목록은 창을 열 때 한 번 받고 검색은 받은 목록에서 바로 거른다 (2026-12-30).
  //   글자마다 서버를 다시 부르던 때는 늦게 온 앞 글자의 답이 뒤 글자의 답을 덮어써 결과가 비거나 틀렸다.
  // 브랜드 재고아이템은 소유자 것 → 소유자의 모든 브랜드 계약에서 고른다(owner_brands — 서버 저장 문과 같은 범위).
  const ownerWide = targetKind === 'product_ingredient' || targetKind === 'brand_product';
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    setLoading(true); setItems([]); setLoadFailed(false);
    const scopeParams = buyerScopeQS ? buyerScopeQS.replace(/^\?/, '') : '';
    const qs = [ownerWide ? 'owner_brands=1' : '', scopeParams].filter(Boolean).join('&');
    fetch(`/api/supplier-catalog${qs ? `?${qs}` : ''}`, { headers: { Authorization: `Bearer ${getAuthToken()}` }, signal: ctrl.signal })
      .then(r => r.json())
      .then(j => {
        if (ctrl.signal.aborted) return;
        if (!j?.success || !Array.isArray(j.data)) { setLoadFailed(true); return; }
        setItems(j.data);
      })
      .catch(() => { if (!ctrl.signal.aborted) setLoadFailed(true); })
      .finally(() => { if (!ctrl.signal.aborted) setLoading(false); });
    return () => ctrl.abort();
  }, [open, buyerScopeQS, ownerWide]);

  // Fetch already-mapped seller_product ids of this target.
  // 종류마다 "내 목록" 이 다르다 — 재료는 ingredients, 프로덕트는 stock-products.
  // 목록을 잘못 고르면 **이미 연결된 상품이 다시 후보로 뜬다**(중복 링크).
  useEffect(() => {
    if (!open || !ingredient?.id) return;
    const token = getAuthToken();
    const listUrl =
      targetKind === 'product' ? `${buyerApiBase}/stock-products`
      : targetKind === 'brand_product' ? '/api/product-ingredients/stock-products'
      : targetKind === 'product_ingredient' ? '/api/product-ingredients?include=sellers'
      : `${buyerApiBase}/ingredients?include=sellers`;
    fetch(listUrl, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json())
      .then(j => {
        const me = (j?.data || []).find((i: any) => i.id === ingredient.id);
        const set = new Set<string>();
        // 재료 목록은 sellers, 프로덕트 목록은 sellerSources 로 내려온다(둘 다 같은 원소 모양).
        ([...(me?.sellers || []), ...(me?.sellerSources || [])]).forEach((s: any) => set.add(`${s.seller_type}:${s.seller_product_id}`));
        setAlreadyMappedIds(set);
      })
      .catch(() => setAlreadyMappedIds(new Set()));
  }, [open, ingredient?.id, buyerApiBase, targetKind]);

  // Auto-detect conversion when selected changes
  useEffect(() => {
    if (!selected || !ingredient) return;
    const conv = linkConversionOf(selected, ingredient.unit || '');
    setConversion(conv.auto != null ? String(conv.auto) : '');
  }, [selected, ingredient]);

  const conversionInfo = useMemo(() => {
    if (!selected || !ingredient) return null;
    const conv = linkConversionOf(selected, ingredient.unit || '');
    const ingUnit = ingredient.unit || '?';
    const note = conv.auto != null
      ? `1 ${conv.orderUnit} = ${formatQuantity(conv.auto)} ${ingUnit}`
      : (t('connect.conversionIncompatible', '{{a}} ↔ {{b}}: cannot convert automatically — enter it (1 {{a}} = ? {{b}})',
          { a: conv.orderUnit || '?', b: ingUnit }) as string);
    return { ...conv, note };
  }, [selected, ingredient, t]);

  // 낱말 순서와 상관없이 모두 들어 있으면 맞음(이름·SKU·공급업체·카테고리). NFKC = 맥에서 넣은 풀어쓴 한글·전각도 같은 글자로.
  const { filtered, linkedMatches } = useMemo(() => {
    const norm = (v: unknown) => String(v ?? '').normalize('NFKC').toLowerCase();
    const words = norm(search).split(/\s+/).filter(Boolean);
    const matched = items.filter(i => {
      const text = norm([i.name, i.sku, i.supplier?.name, i.category_name].filter(Boolean).join(' '));
      return words.every(w => text.includes(w));
    });
    const free = matched.filter(i => !alreadyMappedIds.has(`${i.supplier?.seller_type || 'supplier'}:${i.id}`));
    return { filtered: free, linkedMatches: matched.length - free.length };
  }, [items, search, alreadyMappedIds]);

  if (!open || !ingredient) return null;

  const submit = async (asSeparate?: boolean) => {
    if (!selected) return;
    setBusy(true); setError(null);
    try {
      const sellerType = (selected.supplier as any)?.seller_type || 'supplier';
      const body: any = sellerType === 'brand' ? { brand_product_id: selected.id }
        : sellerType === 'foodcourt' ? { foodcourt_product_id: selected.id }
        : { supplier_product_id: selected.id };
      if (!asSeparate) {
        // 연결 대상 키 — 넷 중 하나만 보낸다(서버 stockTarget 이 둘 이상이면 400).
        const targetBodyKey =
          targetKind === 'product' ? 'existing_product_id'
          : targetKind === 'brand_product' ? 'existing_brand_product_id'
          : targetKind === 'product_ingredient' ? 'existing_product_ingredient_id'
          : 'existing_ingredient_id';
        body[targetBodyKey] = ingredient.id;
        const conv = parseFloat(conversion);
        if (!Number.isFinite(conv) || conv <= 0) {
          setError(t('connect.invalidConversion') as string);
          setBusy(false); return;
        }
        body.unit_conversion = conv;
      }
      const token = getAuthToken();
      const endpoint = (targetKind === 'product_ingredient' || targetKind === 'brand_product')
        ? '/api/product-ingredients/from-catalog'
        : `${buyerApiBase}/ingredients/from-catalog`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body)
      });
      const j = await res.json();
      if (!res.ok || !j.success) {
        setError(j?.message || (t('connect.failed') as string));
        setBusy(false); return;
      }
      onConnected();
      onClose();
    } catch (e: any) {
      setError(t('connect.failed') as string);
    } finally {
      setBusy(false);
    }
  };

  const isIncompatible = conversionInfo && conversionInfo.auto == null;

  // Portal to body — 표준 Modal(components/UI/Modal)도 body portal 이라, 인라인 렌더 시
  // 편집 모달 뒤로 깔리던 문제(같은 z-index 1000) 방지. portal 끼리는 렌더 순서로 위에 뜸.
  return ReactDOM.createPortal((
    <Backdrop onClick={onClose}>
      <Panel onClick={(e) => e.stopPropagation()}>
        <Header>
          <h3>{t('connect.title', 'Connect supplier product')}</h3>
          <p>
            <strong>{ingredient.name}</strong> ({ingredient.unit || '—'}) —{' '}
            {t('connect.help', 'Pick a catalog item to link as a seller for this ingredient.')}
          </p>
        </Header>
        <SearchBar>
          <input
            type="text"
            placeholder={t('connect.searchPlaceholder', 'Search catalog by name, supplier, category...') as string}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoFocus
          />
        </SearchBar>
        <List>
          {loading ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#475569', fontSize: 13 }}>
              {t('connect.loading', 'Loading catalog…')}
            </div>
          ) : loadFailed ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#B91C1C', fontSize: 13 }}>
              {t('connect.loadFailed', 'Could not load the catalog. Close this window and try again.')}
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#475569', fontSize: 13 }}>
              {linkedMatches > 0
                ? t('connect.allMapped', 'All matching items are already linked.')
                : t('connect.noResults', 'No catalog items found.')}
            </div>
          ) : (
            filtered.map(it => {
              const stype = (it.supplier?.seller_type || 'supplier') as 'supplier' | 'brand' | 'foodcourt';
              const isSel = selected?.id === it.id && (selected?.supplier?.seller_type || 'supplier') === stype;
              return (
                <Item key={`${stype}-${it.id}`} type="button" $selected={isSel} onClick={() => setSelected(it)}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: '#0A2540' }}>
                      <Badge $type={stype}>{t(`connect.sellerType.${stype}`)}</Badge>
                      {it.name}
                    </div>
                    <div style={{ fontSize: 12, color: '#4B5563' }}>
                      {it.supplier?.name || '—'}{it.sku ? ` · SKU: ${it.sku}` : ''}{it.category_name ? ` · ${it.category_name}` : ''} · {it.unit || '—'}
                    </div>
                  </div>
                  {/* 가격 0 인 카탈로그 상품 — 그대로 연결하면 그 0 이 재료 원가로 복사돼 굳는다
                      (운영 실측 2026-09-02: 단가 0 링크 100건, 그중 99건은 재료 원가도 0).
                      막지는 않고 **보이게** 한다. 가격은 사용자만 안다. */}
                  <div style={{ fontSize: 14, fontWeight: 700, color: Number(it.unit_price) > 0 ? '#635BFF' : '#92400E', whiteSpace: 'nowrap' }}>
                    {Number(it.unit_price) > 0
                      ? `RM${Number(it.unit_price).toFixed(2)}`
                      : t('connect.priceNotSet', '가격 미입력 — 원가가 0 으로 들어갑니다')}
                  </div>
                </Item>
              );
            })
          )}
        </List>

        {selected && (
          <ConvRow>
            <label>
              {t('connect.conversion', 'Unit conversion')}: 1 {conversionInfo?.orderUnit || selected.unit || '?'} ={' '}
              <input
                type="number"
                step="0.001"
                min="0.001"
                value={conversion}
                onChange={(e) => setConversion(e.target.value)}
                disabled={!!(conversionInfo && conversionInfo.auto != null && !isIncompatible)}
              />
              {' '}{ingredient.unit || '?'}
            </label>
            {conversionInfo?.note && (
              <div className="note" style={{ color: isIncompatible ? '#92400E' : '#475569' }}>
                {conversionInfo.note}
              </div>
            )}
          </ConvRow>
        )}

        {error && (
          <div style={{ padding: '8px 24px', color: '#B91C1C', fontSize: 12, background: '#FEE2E2', borderTop: '1px solid #FECACA' }}>
            {error}
          </div>
        )}

        <Footer>
          <Btn type="button" $variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel', 'Cancel')}
          </Btn>
          {isIncompatible && targetKind === 'ingredient' && (
            <Btn type="button" $variant="amber" onClick={() => submit(true)} disabled={busy || !selected}>
              {t('connect.asSeparate', '+ Add as separate ingredient')}
            </Btn>
          )}
          <Btn type="button" $variant="primary" onClick={() => submit(false)} disabled={busy || !selected || !parseFloat(conversion)}>
            {busy ? t('connect.connecting', 'Connecting…') : t('connect.connect', 'Connect')}
          </Btn>
        </Footer>
      </Panel>
    </Backdrop>
  ), document.body);
}
