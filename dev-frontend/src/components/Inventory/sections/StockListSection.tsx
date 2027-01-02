import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  Button,
  Table,
  MobileLabel,
  MobileValue,
  MobileGrid,
  ActionButtons,
  EmptyState,
} from '../../UI';
import { FilterBar, SearchInput, FilterSelect } from '../../Common/FilterComponents';
import {
  SectionTitle,
  StockItemImage,
  StockItemInfo,
  StockItemDetails,
  StockItemCode,
  SettingsButton,
  IngredientName,
  BrandTag,
  IngredientMeta,
  InventoryTableHeader,
  InventoryTableRow,
  EditableStock,
  InlineStockInput,
  OrderInput,
  OrderButton,
  DeleteButton,
  EditButton, PrepTag} from '../styles';
import { formatCurrency } from '../../../utils/currency';
import { formatStock, formatDate, categoryLabel } from '../utils';
import VerdictBadge from '../VerdictBadge';
import { stockVerdict, StockVerdict, FILTER_TO_VERDICT } from '../stockVerdict';
import {
  InventoryMode,
  IngredientStock,
  GeneralStockItem,
  UnifiedStockItem,
  StockItemType,
  DeleteTarget,
} from '../types';
import { SuggestionRow } from '../hooks/useBulkOrder';
// 폰 요약 카드(2026-11-30 Fable 설계 .claude/fable-design-20261130-mobile-sales-stock-products.md §4)
import useIsPhone from '../../../hooks/useIsPhone';
import MobileListCard, {
  MobileCardList, MobileCardRow, MobileCardTitle, MobileCardValue, MobileCardTags, MobileTag, MobileTagTone,
  MobileDetailLine, MobileButtonRow,
} from '../../UI/MobileListCard';
import OverflowMenu from '../../UI/OverflowMenu';
import FilterSheetButton from '../../UI/FilterSheetButton';
import { useVerdictLabel } from '../VerdictBadge';
import { useManagerAccess } from '../../../hooks/useManagerAccess';

type StockTypeFilter = 'all' | 'ingredients' | 'general_stock';
type StatusFilter = string;

interface InlineEditApi {
  editingStockId: number | null;
  editingStockValue: string;
  setEditingStockValue: (v: string) => void;
  editingStockType: StockItemType;
  start: (id: number, currentValue: number, type: StockItemType) => void;
  handleKeyDown: (e: React.KeyboardEvent, id: number) => void;
  save: (id: number) => void;
}

interface Props {
  mode: InventoryMode;
  restaurantId?: number;
  inventory: IngredientStock[];
  generalStockInventory: GeneralStockItem[];
  selectedCurrency: string;

  // Filters
  stockTypeFilter: StockTypeFilter;
  setStockTypeFilter: (v: StockTypeFilter) => void;
  searchTerm: string;
  setSearchTerm: (v: string) => void;
  statusFilter: StatusFilter;
  setStatusFilter: (v: StatusFilter) => void;
  categoryFilter: string;
  setCategoryFilter: (v: string) => void;

  // Order input state
  orderQuantities: { [key: string]: string };
  setOrderQuantities: React.Dispatch<React.SetStateAction<{ [key: string]: string }>>;
  onOrder: (item: UnifiedStockItem) => void;
  setOrderQuantity: (v: string) => void;

  // Inline edit
  inlineEdit: InlineEditApi;

  // General stock actions
  onAddGeneralStock: () => void;
  onGeneralStockReceive: (item: GeneralStockItem) => void;
  onEditGeneralStock: (item: GeneralStockItem) => void;

  // Ingredient actions
  onReceive: (ingredient: IngredientStock) => void;
  /** 준비 재료 «만들기» — 준비 재료 행에서만 쓰인다 (2026-09-17) */
  onProduce?: (ingredient: IngredientStock) => void;
  onWaste: (ingredient: IngredientStock) => void;
  onSettings: (ingredient: IngredientStock) => void;

  // Delete
  onDelete: (target: DeleteTarget) => void;

  // 재고 관리 켜기/끄기 — 이 화면 안에서 처리한다(끄면 사라져 다시 못 켜던 것 해소).
  showUntracked?: boolean;
  setShowUntracked?: (v: boolean) => void;

  // Sprint 5: bulk selection + suggestions
  suggestionsById?: Map<number, SuggestionRow>;
  /** 발주 전망 «기준 없음» 품목 id (서버 summary 와 같은 판정) */
  noBasisIds?: Set<number>;
  /** 숫자를 안 정한(자동) 품목의 발주 기준 — «발주 기준» 칸 «자동 · n» (2026-11-10) */
  autoLevels?: Map<number, number>;
  /** 발주 전망을 읽었는가 — 못 읽었으면 판정이 옛 필드로 떨어진다(stockVerdict) */
  suggestionsLoaded?: boolean;
  selectedIds?: Set<number>;
  onToggleSelect?: (id: number) => void;

  // 공급처 연결을 이 목록 안에서 바로 (2026-11-03 Irene «여기서 바로 바로 연결하게 해줘. 이동시키지 말고»)
  //   있으면 «Link» 가 다른 화면으로 가지 않고 연결 창을 연다. 없으면(매장 모드) 종전대로.
  onLinkSupplier?: (ingredient: IngredientStock) => void;
  /** 카탈로그에 없는 업체 — 외부 공급업체 상품으로 만들어 바로 연결 */
  onCreateSupplierProduct?: (ingredient: IngredientStock) => void;
}

/**
 * «발주 기준» 칸 — 정함: «5 kg» · 자동: «자동 · 24 kg» · 없음: «미정 · 정하기». 누르면 그 품목 설정 창 (2026-11-10 §2-4)
 */
const ReorderAtCell: React.FC<{ level: number; auto?: number; unit: string; onEdit: () => void }> = ({ level, auto, unit, onEdit }) => {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation(['inventory']);
  const btn: React.CSSProperties = { background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit' };
  if (level > 0) {
    return (
      <button disabled={!canWrite} type="button" onClick={onEdit} title={t('inventory:reorderAt.edit', 'Change the reorder number') as string}
        style={{ ...btn, color: '#0A2540', fontWeight: 600, fontSize: 14 }}>
        {formatStock(level)} {unit}
      </button>
    );
  }
  if (auto != null && auto > 0) {
    return (
      <button disabled={!canWrite} type="button" onClick={onEdit} title={t('inventory:reorderAt.autoHint', 'Estimated from the last 28 days of use. Set your own number in the item settings.') as string}
        style={{ ...btn, color: '#4B5563', fontSize: 13 }}>
        {t('inventory:reorderAt.auto', { defaultValue: 'Auto · {{qty}} {{unit}}', qty: formatStock(auto), unit })}
      </button>
    );
  }
  return (
    <span style={{ fontSize: 13, color: '#6B7280' }}>
      {t('inventory:reorderAt.notSet', 'Not set')}
      {canWrite && ' · '}
      {canWrite && (<button type="button" onClick={onEdit} style={{ ...btn, color: '#635BFF', fontWeight: 600, textDecoration: 'underline' }}>
        {t('inventory:reorderAt.set', 'Set')}
      </button>)}
    </span>
  );
};

const StockListSection: React.FC<Props> = ({
  mode,
  restaurantId,
  inventory,
  generalStockInventory,
  selectedCurrency,
  stockTypeFilter,
  setStockTypeFilter,
  searchTerm,
  setSearchTerm,
  statusFilter,
  setStatusFilter,
  categoryFilter,
  setCategoryFilter,
  orderQuantities,
  setOrderQuantities,
  onOrder,
  setOrderQuantity,
  inlineEdit,
  onAddGeneralStock,
  onGeneralStockReceive,
  onEditGeneralStock,
  onReceive,
  onProduce,
  onWaste,
  onSettings,
  onDelete,
  showUntracked,
  setShowUntracked,
  suggestionsById,
  noBasisIds,
  autoLevels,
  suggestionsLoaded = false,
  selectedIds,
  onToggleSelect,
  onLinkSupplier,
  onCreateSupplierProduct,
}) => {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const canOrder = useManagerAccess().canEditAny(['operations', 'products']); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation(['inventory', 'common']);

  // 공급업체 필터 — «우리가 어느 공급업체를 쓰는지» 를 목록에서 바로 좁혀 본다.
  //   'all' = 전부 · '__none__' = 연결 없음(발주 불가) · 그 밖 = 그 공급업체 이름
  const [supplierFilter, setSupplierFilter] = React.useState('all');
  const namesOf = (i: IngredientStock): string[] =>
    (i.seller_source_names && i.seller_source_names.length > 0)
      ? i.seller_source_names
      : ((i.seller_source_name || i.supplier_name) ? [String(i.seller_source_name || i.supplier_name)] : []);
  const isLinked = (i: IngredientStock): boolean =>
    i.has_seller_source !== undefined ? !!i.has_seller_source : namesOf(i).length > 0;
  const supplierOptions = React.useMemo(() => {
    const count = new Map<string, number>();
    inventory.forEach(i => { if (isLinked(i)) namesOf(i).forEach(n => count.set(n, (count.get(n) || 0) + 1)); });
    return Array.from(count.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inventory]);
  const unlinkedCount = React.useMemo(() => inventory.filter(i => !isLinked(i)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inventory]);
  const matchesSupplier = (i: IngredientStock) =>
    supplierFilter === 'all' ? true
      : supplierFilter === '__none__' ? !isLinked(i)
      : isLinked(i) && namesOf(i).includes(supplierFilter);

  // 카테고리 목록 — 지금 보고 있는 재고에서 실제로 쓰이는 것만(빈 카테고리는 안 띄운다).
  const categories = React.useMemo(() => {
    const set = new Set<string>();
    inventory.forEach(i => { if (i.category) set.add(i.category); });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [inventory]);

  // 상태 판정은 한 함수(stockVerdict — 2026-11-10 Fable 설계 §2-1). 배지·필터·띠 숫자가 같은 답을 낸다.
  //   필터 값은 기존 fs_* 그대로(아침 알림 ?filter=fs_out 링크 보존). 일반재고도 같은 판정으로 걸린다.
  const verdictOfIngredient = (item: IngredientStock): StockVerdict =>
    stockVerdict(item, suggestionsById?.get(item.id), noBasisIds, suggestionsLoaded, true);
  const verdictOfGeneral = (item: GeneralStockItem): StockVerdict =>
    stockVerdict(item, undefined, undefined, false, false);
  const matchesVerdict = (v: StockVerdict) => {
    if (statusFilter === 'all') return true;
    const want = FILTER_TO_VERDICT[statusFilter];
    // «주문함 · 오는 중» 은 어느 필터에도 넣지 않는다 — 띠 숫자 = 걸린 행 수(Fable 게이트 후속 2026-11-10). 전체 보기에서 배지로 보인다.
    return want ? want.includes(v) : true;
  };

  const filteredInventory = inventory.filter(item => {
    const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase());
    const verdict = verdictOfIngredient(item);
    // 꺼진 품목은 검색 결과에 넣지 않는다 (2026-12-30 Irene) — 검색어 없는 «전체» 에서만 «꺼짐» 으로 보인다
    if (verdict === 'off' && searchTerm.trim()) return false;
    const matchesStatus = matchesVerdict(verdict);
    const matchesCategory = categoryFilter === 'all' || item.category === categoryFilter;
    return matchesSearch && matchesStatus && matchesCategory && matchesSupplier(item);
  });
  const filteredGeneral = generalStockInventory.filter(item => {
    const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = matchesVerdict(verdictOfGeneral(item));
    return matchesSearch && matchesStatus;
  });

  // 발주 누름 — 표와 폰 카드가 같은 함수(글자 그대로 옮김)
  const orderGeneral = (item: GeneralStockItem) => {
    // min_order 는 «0.00» 같은 글자로 와서 String(... || 1) 이 «0.00» 이 됐다 → 눌러도 아무 일 없음(2026-11-10 실브라우저 실측)
    const qty = orderQuantities[`gs_${item.id}`] || (parseFloat(String(item.min_order)) > 0 ? String(item.min_order) : '1');
    if (qty && parseFloat(qty) > 0) {
      onOrder({
        id: item.id,
        name: item.name,
        code: item.code,
        image_url: item.image_url,
        category: item.category,
        current_stock: item.current_stock,
        min_stock: item.min_stock,
        min_order: item.min_order || 0,
        unit: item.stock_unit || item.unit,
        unit_cost: item.unit_cost,
        supplier_name: item.supplier_name,
        stock_status: item.stock_status,
        last_stock_take_at: item.last_stock_take_at,
        item_type: 'general_stock',
      });
      setOrderQuantity(qty);
    }
  };
  const orderIngredient = (item: IngredientStock, sugg: SuggestionRow | undefined) => {
    // 칸에 보이는 숫자(직접 고친 값 → 제안 수량 → 최소 주문 → 1)를 그대로 쓴다.
    //   예전엔 제안 수량이 칸에 보이는데도 min_order «0.00»(글자) 을 읽어 눌러도 아무 일이 없었다(2026-11-10 실브라우저 실측).
    const shown = orderQuantities[item.id] || (sugg && Number(sugg.suggested_qty) > 0 ? String(sugg.suggested_qty) : '');
    const qty = shown || (parseFloat(String(item.min_order)) > 0 ? String(item.min_order) : '1');
    if (qty && parseFloat(qty) > 0) {
      onOrder({
        id: item.id,
        name: item.name,
        code: item.code,
        image_url: item.image_url,
        category: item.category,
        current_stock: item.current_stock,
        min_stock: item.min_stock,
        min_order: item.min_order || 0,
        unit: item.unit,
        unit_cost: item.unit_cost,
        supplier_name: item.supplier_name,
        stock_status: item.stock_status,
        last_stock_take_at: item.last_stock_take_at,
        item_type: 'ingredient',
        avg_daily_usage: item.avg_daily_usage,
        prediction_confidence: item.prediction_confidence,
      });
      setOrderQuantity(qty);
    }
  };

  // ── 폰(≤768px) 카드 ──
  const isPhone = useIsPhone();
  const verdictLabel = useVerdictLabel();
  const [openKeys, setOpenKeys] = React.useState<Set<string>>(new Set());
  const toggleOpen = (k: string) => setOpenKeys(prev => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const verdictTone = (v: StockVerdict): MobileTagTone =>
    v === 'out' ? 'danger' : v === 'order_now' || v === 'soon' ? 'warn' : v === 'ok' ? 'success' : v === 'incoming' ? 'info' : 'neutral';
  const verdictAccent = (v: StockVerdict) => (v === 'out' ? 'danger' as const : v === 'order_now' || v === 'soon' ? 'warn' as const : 'none' as const);
  const qtyColor = (v: StockVerdict) => (v === 'out' ? '#B91C1C' : v === 'order_now' ? '#B45309' : v === 'soon' ? '#854D0E' : '#0A2540');
  const phoneFilterCount = (stockTypeFilter !== 'all' ? 1 : 0) + (categoryFilter !== 'all' ? 1 : 0)
    + (supplierFilter !== 'all' ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0) + (showUntracked ? 1 : 0);
  const clearPhoneFilters = () => {
    setStockTypeFilter('all'); setCategoryFilter('all'); setSupplierFilter('all'); setStatusFilter('all');
    if (setShowUntracked) setShowUntracked(false);
  };
  const setNumberTag = (onEdit: () => void) => (
    <button disabled={!canWrite}
      type="button"
      onClick={(e) => { e.stopPropagation(); onEdit(); }}
      data-testid="phone-set-reorder"
      style={{ background: 'none', border: 'none', padding: '11px 0', margin: '-11px 0', cursor: 'pointer', display: 'inline-flex' }}
    >
      <MobileTag $tone="neutral">{t('inventory:verdict.noLevel', 'No reorder number')} · <span style={{ color: '#635BFF', marginLeft: 4, textDecoration: 'underline' }}>{t('inventory:phone.set', 'Set')}</span></MobileTag>
    </button>
  );
  const reorderLine = (level: number, auto: number | undefined, unit: string, onEdit: () => void) => (
    level > 0
      ? <span style={{ fontSize: 12, color: '#4B5563' }}>{t('inventory:reorderAt.phone', { defaultValue: 'Reorder at {{qty}} {{unit}}', qty: formatStock(level), unit })}</span>
      : auto && auto > 0
        ? <span style={{ fontSize: 12, color: '#4B5563' }}>{t('inventory:reorderAt.phoneAuto', { defaultValue: 'Reorder at ~{{qty}} {{unit}} (auto)', qty: formatStock(auto), unit })}</span>
        : (canWrite && <button type="button" onClick={(e) => { e.stopPropagation(); onEdit(); }} style={{ background: 'none', border: 'none', padding: '12px 0', margin: '-12px 0', minHeight: 44, color: '#635BFF', fontSize: 12, fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>
            {t('inventory:reorderAt.setNumber', 'Set reorder number')}
          </button>)
  );
  const stockEditor = (id: number, value: number, unit: string, type: StockItemType) => (
    inlineEdit.editingStockId === id && inlineEdit.editingStockType === type ? (
      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
        <InlineStockInput
          type="number"
          step="0.01"
          value={inlineEdit.editingStockValue}
          onChange={(e) => inlineEdit.setEditingStockValue(e.target.value)}
          onKeyDown={(e) => inlineEdit.handleKeyDown(e, id)}
          onBlur={() => inlineEdit.save(id)}
          autoFocus
        />
        <span style={{ fontSize: '13px', color: '#4B5563' }}>{unit}</span>
      </div>
    ) : (
      <EditableStock style={canWrite ? undefined : { pointerEvents: 'none' }} onClick={() => inlineEdit.start(id, value, type)}>
        <span style={{ fontWeight: 600, color: '#0A2540' }}>{formatStock(value)}</span>
        <span style={{ fontSize: '13px', color: '#4B5563' }}>{unit}</span>
      </EditableStock>
    )
  );
  const menuClose = t('common:close', 'Close') as string;
  const moreLabel = t('inventory:phone.more', 'More actions') as string;

  const renderGeneralCard = (item: GeneralStockItem) => {
    const v = verdictOfGeneral(item);
    const key = `gs_${item.id}`;
    const unit = item.stock_unit || item.unit;
    return (
      <MobileListCard
        key={`general-stock-${item.id}`}
        data-testid={`phone-stock-gs-${item.id}`}
        expanded={openKeys.has(key)}
        onToggle={() => toggleOpen(key)}
        accent={verdictAccent(v)}
        expandedContent={(
          <>
            {item.code && <MobileDetailLine><span>{t('inventory:phone.code', 'Code')}</span><span>{item.code}</span></MobileDetailLine>}
            <MobileDetailLine><span>{t('inventory:phone.category', 'Category')}</span><span>{categoryLabel(item.category, t)}</span></MobileDetailLine>
            <MobileDetailLine><span>{t('inventory:stockList.colCurrentStock', 'Current Stock')}</span><span>{stockEditor(item.id, item.current_stock, unit, 'general_stock')}</span></MobileDetailLine>
            <MobileDetailLine><span>{t('inventory:stockList.colUnitCost', 'Unit Cost')}</span><span>{formatCurrency(item.unit_cost, selectedCurrency)}</span></MobileDetailLine>
            <MobileDetailLine><span>{t('inventory:stockList.colSupplier', 'Supplier')}</span><span>{item.supplier_name || '-'}</span></MobileDetailLine>
            <MobileDetailLine><span>{t('inventory:stockList.colLastStockTake', 'Last Stock Take')}</span><span>{formatDate(item.last_stock_take_at)}</span></MobileDetailLine>
            {canOrder && (<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 13, color: '#4B5563', whiteSpace: 'nowrap' }}>{t('inventory:phone.orderQty', 'Order qty')}</span>
              <OrderInput
                type="number" min="0" step="1"
                aria-label={t('inventory:phone.orderQty', 'Order qty') as string}
                value={orderQuantities[`gs_${item.id}`] || ''}
                onChange={(e) => setOrderQuantities(prev => ({ ...prev, [`gs_${item.id}`]: e.target.value }))}
                placeholder={String(item.min_order || 1)}
                style={{ minHeight: 44, height: 44, boxSizing: 'border-box' }}
              />
              <OrderButton onClick={() => orderGeneral(item)} style={{ minHeight: 44, height: 44 }}>{t('inventory:stockList.order', 'Order')}</OrderButton>
            </div>)}
            {canWrite && (<MobileButtonRow style={{ flexWrap: 'nowrap' }}>
              <Button variant="primary" onClick={() => onGeneralStockReceive(item)} style={{ flex: 1, minWidth: 0 }}>{t('inventory:stockList.receive', 'Receive')}</Button>
              <Button variant="secondary" onClick={() => onEditGeneralStock(item)} style={{ flex: 1 }}>{t('inventory:stockList.edit', 'Edit')}</Button>
              <OverflowMenu
                presentation="sheet" triggerSize={44} ariaLabel={moreLabel} triggerTitle={moreLabel}
                sheetTitle={item.name} closeLabel={menuClose}
                items={[{ id: 'delete', label: t('inventory:phone.delete', 'Delete') as string, variant: 'destructive', onClick: () => onDelete({ type: 'general_stock', id: item.id, name: item.name }) }]}
              />
            </MobileButtonRow>)}
          </>
        )}
      >
        <MobileCardRow>
          <MobileCardTitle $lines={2}>{item.name}</MobileCardTitle>
          <MobileCardValue $size={18} $color={qtyColor(v)}>{formatStock(item.current_stock)} <span style={{ fontSize: 13, fontWeight: 600 }}>{unit}</span></MobileCardValue>
        </MobileCardRow>
        <MobileCardTags>
          {v === 'no_basis' && !(Number(item.min_stock) > 0)
            ? setNumberTag(() => onEditGeneralStock(item))
            : <>
                <MobileTag $tone={verdictTone(v)}>{verdictLabel(v)}</MobileTag>
                {reorderLine(Number(item.min_stock) || 0, undefined, unit, () => onEditGeneralStock(item))}
              </>}
        </MobileCardTags>
      </MobileListCard>
    );
  };

  const renderIngredientCard = (item: IngredientStock) => {
    const sugg = suggestionsById?.get(item.id);
    const hasMapping = item.has_seller_source !== undefined ? item.has_seller_source : (!!sugg && !!sugg.seller_type);
    const canBulkSelect = canOrder && !!sugg && !!sugg.seller_type;
    const isChecked = selectedIds?.has(item.id) || false;
    const v = verdictOfIngredient(item);
    const key = `in_${item.id}`;
    const needsLink = !hasMapping || (item.seller_source_all_off && onLinkSupplier);
    return (
      <MobileListCard
        key={item.id}
        data-testid={`phone-stock-${item.id}`}
        expanded={openKeys.has(key)}
        onToggle={() => toggleOpen(key)}
        accent={verdictAccent(v)}
        dimmed={item.is_active === false}
        expandedContent={(
          <>
            <MobileDetailLine>
              <span>{item.code || categoryLabel(item.category, t)}</span>
              <span>
                {item.code ? `${categoryLabel(item.category, t)} · ` : ''}
                {(sugg && sugg.daily_usage !== undefined ? sugg.daily_usage : (parseFloat(String(item.avg_daily_usage)) || 0)).toFixed(2)} {t('inventory:stockList.perDay', '{{unit}}/day', { unit: item.unit })}
              </span>
            </MobileDetailLine>
            {item.source_recipe_id && item.source_recipe_name && (
              <MobileDetailLine><span>{t('inventory:prepTag', '준비 재료')}</span><span>{t('inventory:prepSource', '레시피: {{name}}', { name: item.source_recipe_name })}</span></MobileDetailLine>
            )}
            <MobileDetailLine><span>{t('inventory:stockList.colCurrentStock', 'Current Stock')}</span><span>{stockEditor(item.id, item.current_stock, item.unit, 'ingredient')}</span></MobileDetailLine>
            {Number(item.on_order_quantity) > 0 && (
              <MobileDetailLine><span>{t('inventory:phone.incoming', 'Incoming')}</span><span>{t('inventory:stockList.incoming', '{{qty}} {{unit}} incoming', { qty: formatStock(item.on_order_quantity), unit: item.unit })}</span></MobileDetailLine>
            )}
            {sugg && !!sugg.committed && (
              <MobileDetailLine><span>{t('inventory:phone.storeOrders', 'Store orders')}</span><span>{t('inventory:foresight.committedLine', { defaultValue: 'Store orders waiting: {{qty}} {{unit}}', qty: sugg.committed, unit: item.unit })}</span></MobileDetailLine>
            )}
            <MobileDetailLine><span>{t('inventory:stockList.colUnitCost', 'Unit Cost')}</span><span>{formatCurrency(item.unit_cost, selectedCurrency)}</span></MobileDetailLine>
            <MobileDetailLine>
              <span>{t('inventory:stockList.colSupplier', 'Supplier')}</span>
              <span>
                {sugg && sugg.seller_name ? sugg.seller_name
                  : hasMapping && namesOf(item).length > 0 ? `${namesOf(item)[0]}${namesOf(item).length > 1 ? ` +${namesOf(item).length - 1}` : ''}`
                  : t('inventory:supplierFilter.none', 'No supplier linked')}
                {item.seller_source_all_off && <div style={{ color: '#991B1B', fontSize: 12, fontWeight: 600 }}>{t('inventory:sellerOff', 'Supplier or product turned off — relink')}</div>}
              </span>
            </MobileDetailLine>
            <MobileDetailLine><span>{t('inventory:stockList.colLastStockTake', 'Last Stock Take')}</span><span>{formatDate(item.last_stock_take_at)}</span></MobileDetailLine>
            {sugg && (sugg.in_staging_order_qty || 0) > 0 && (
              <Link to="/pos/purchase-orders/staging" style={{ fontSize: 12, color: '#6B7280', textDecoration: 'underline' }}>
                {t('inventory:toStaging.rowChip', { defaultValue: 'In Pending POs · {{qty}} {{unit}}', qty: formatStock(sugg.in_staging_order_qty || 0), unit: sugg.order_unit || '' })}
              </Link>
            )}
            {item.is_active === false ? (
              <span style={{ fontSize: 12, color: '#6B7280' }}>{t('inventory:verdict.offHint', 'Turn it on in Product & Recipe › Stock Items to order')}</span>
            ) : needsLink ? (
              canWrite && <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <OrderButton
                  onClick={() => { if (onLinkSupplier) onLinkSupplier(item); else window.location.href = '/pos/purchase-orders'; }}
                  style={{ background: '#F1F4F8', color: '#374151', borderColor: '#C7CED6', minHeight: 44, height: 44 }}
                >
                  {t('inventory:linkSupplier', 'Link')}
                </OrderButton>
                {onCreateSupplierProduct && (
                  <button type="button" onClick={() => onCreateSupplierProduct(item)}
                    style={{ background: 'transparent', border: 'none', color: '#635BFF', fontSize: 13, fontWeight: 600, cursor: 'pointer', padding: 0, minHeight: 44, textDecoration: 'underline' }}>
                    {t('inventory:newSupplierProduct', 'New supplier')}
                  </button>
                )}
              </div>
            ) : (
              canOrder && <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {canBulkSelect && onToggleSelect && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 44, fontSize: 12, color: '#4B5563' }}>
                    <input type="checkbox" checked={isChecked} onChange={() => onToggleSelect(item.id)}
                      aria-label={t('inventory:stockList.selectForBulk', 'Select {{name}} for bulk order', { name: item.name }) as string}
                      style={{ width: 20, height: 20, accentColor: '#635BFF' }} />
                  </label>
                )}
                <span style={{ fontSize: 13, color: '#4B5563', whiteSpace: 'nowrap' }}>{t('inventory:phone.orderQty', 'Order qty')}</span>
                <OrderInput
                  type="number" min="0" step="1"
                  aria-label={t('inventory:phone.orderQty', 'Order qty') as string}
                  value={orderQuantities[item.id] || (sugg ? String(sugg.suggested_qty) : '')}
                  onChange={(e) => setOrderQuantities(prev => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder={String(item.min_order || 1)}
                  style={{ minHeight: 44, height: 44, boxSizing: 'border-box' }}
                />
                <OrderButton onClick={() => orderIngredient(item, sugg)} style={{ minHeight: 44, height: 44 }}>{t('inventory:stockList.order', 'Order')}</OrderButton>
              </div>
            )}
            {canWrite && (<MobileButtonRow style={{ flexWrap: 'nowrap' }}>
              {item.source_recipe_id ? (
                <Button variant="primary" onClick={() => onProduce && onProduce(item)} style={{ flex: 1, minWidth: 0, padding: '0 6px' }}>{t('inventory:produce.title', '만들기')}</Button>
              ) : (
                <Button variant="primary" onClick={() => onReceive(item)} style={{ flex: 1, minWidth: 0, padding: '0 6px' }}>{t('inventory:stockList.receive', 'Receive')}</Button>
              )}
              <Button variant="danger-outline" onClick={() => onWaste(item)} style={{ flex: 1, minWidth: 0, padding: '0 6px' }}>{t('inventory:stockList.waste', 'Waste')}</Button>
              <Button variant="secondary" onClick={() => onSettings(item)} style={{ flex: 1, minWidth: 0, padding: '0 6px' }}>{t('inventory:stockList.settings', 'Settings')}</Button>
              {!item.is_brand_shared && (
                <OverflowMenu
                  presentation="sheet" triggerSize={44} ariaLabel={moreLabel} triggerTitle={moreLabel}
                  sheetTitle={item.name} closeLabel={menuClose}
                  items={[{ id: 'delete', label: t('inventory:phone.delete', 'Delete') as string, variant: 'destructive', onClick: () => onDelete({ type: 'ingredient', id: item.id, name: item.name }) }]}
                />
              )}
            </MobileButtonRow>)}
          </>
        )}
      >
        <MobileCardRow>
          <MobileCardTitle $lines={2}>{item.name}</MobileCardTitle>
          <MobileCardValue $size={18} $color={qtyColor(v)}>{formatStock(item.current_stock)} <span style={{ fontSize: 13, fontWeight: 600 }}>{item.unit}</span></MobileCardValue>
        </MobileCardRow>
        <MobileCardTags>
          {v === 'no_basis' && !(Number(item.min_stock) > 0) && !(autoLevels?.get(item.id))
            ? setNumberTag(() => onSettings(item))
            : <>
                <MobileTag $tone={verdictTone(v)}>{verdictLabel(v, sugg && sugg.status === 'soon' ? sugg.days_of_cover : null)}</MobileTag>
                {reorderLine(Number(item.min_stock) || 0, autoLevels?.get(item.id), item.unit, () => onSettings(item))}
              </>}
          {!hasMapping && item.is_active !== false && <span style={{ fontSize: 12, color: '#6B7280' }}>{t('inventory:phone.noSupplier', 'No supplier')}</span>}
        </MobileCardTags>
      </MobileListCard>
    );
  };

  const typeSelect = (
        <FilterSelect
          value={stockTypeFilter}
          onChange={(e) => setStockTypeFilter(e.target.value as StockTypeFilter)}
          style={{ minWidth: '140px' }}
        >
          <option value="all">{t('inventory:stockList.allItems', 'All Items')}</option>
          <option value="ingredients">{t('inventory:stockList.ingredients', 'Ingredients')}</option>
          <option value="general_stock">{t('inventory:stockList.generalStock', 'General Stock')}</option>
        </FilterSelect>
  );
  const categorySelect = categories.length > 0 ? (
          <FilterSelect
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{ minWidth: '160px' }}
          >
            <option value="all">{t('inventory:stockList.allCategories', 'All Categories')}</option>
            {categories.map(c => <option key={c} value={c}>{categoryLabel(c, t)}</option>)}
          </FilterSelect>
  ) : null;
  const supplierSelect = (supplierOptions.length > 0 || unlinkedCount > 0) ? (
          <FilterSelect
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            style={{ minWidth: '170px' }}
            aria-label={t('inventory:supplierFilter.label', 'Supplier') as string}
          >
            <option value="all">{t('inventory:supplierFilter.all', 'All Suppliers')}</option>
            {supplierOptions.map(([n, c]) => <option key={n} value={n}>{n} ({c})</option>)}
            {unlinkedCount > 0 && (
              <option value="__none__">{t('inventory:supplierFilter.none', 'No supplier linked')} ({unlinkedCount})</option>
            )}
          </FilterSelect>
  ) : null;
  const statusSelect = (
        <FilterSelect
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">{t('inventory:statusFilter.all', 'All statuses')}</option>
          <option value="fs_out">{t('inventory:statusFilter.out', 'Out of stock')}</option>
          <option value="fs_order_now">{t('inventory:statusFilter.orderNow', 'Order now')}</option>
          <option value="fs_soon">{t('inventory:statusFilter.soon', 'Running low')}</option>
          <option value="fs_no_basis">{t('inventory:statusFilter.noLevel', 'No reorder number')}</option>
        </FilterSelect>
  );
  const untrackedToggle = setShowUntracked ? (
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#4B5563', cursor: 'pointer', minHeight: isPhone ? 44 : undefined }}>
                <input
                  type="checkbox"
                  checked={!!showUntracked}
                  onChange={(e) => setShowUntracked(e.target.checked)}
                  style={{ width: isPhone ? 20 : 16, height: isPhone ? 20 : 16, cursor: 'pointer', accentColor: '#635BFF' }}
                />
                {t('inventory:stockList.showUntracked', 'Show items not tracked')}
              </label>
  ) : null;

  // ── 폰: 검색 한 줄 + «Filters (n)» · 목록 제목 줄 오른쪽 «+ Add» · 카드 목록 ──
  if (isPhone) {
    const showGeneral = (stockTypeFilter === 'all' || stockTypeFilter === 'general_stock') && generalStockInventory.length > 0;
    const showIngredients = stockTypeFilter === 'all' || stockTypeFilter === 'ingredients';
    return (
      <div data-testid="stock-list-phone">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <SearchInput
            type="text"
            placeholder={t('inventory:stockList.search', 'Search...') as string}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ minWidth: 0, maxWidth: 'none', flex: 1 }}
          />
          <FilterSheetButton activeCount={phoneFilterCount} onClear={clearPhoneFilters} data-testid="stock-list-filters">
            {typeSelect}
            {categorySelect}
            {supplierSelect}
            {statusSelect}
            {untrackedToggle}
          </FilterSheetButton>
          {canWrite && (<Button
            variant="primary"
            onClick={onAddGeneralStock}
            aria-label={t('inventory:stockList.addGeneralStock', 'Add General Stock') as string}
            title={t('inventory:stockList.addGeneralStock', 'Add General Stock') as string}
            style={{ minHeight: 44, minWidth: 44, padding: 0, fontSize: 22, lineHeight: 1 }}
          >
            +
          </Button>)}
        </div>
        <div style={{ fontSize: 14, fontWeight: 700, color: '#0A2540', margin: '2px 0 6px' }}>
          {showIngredients
            ? t('inventory:stockList.ingredientsCount', 'Ingredients ({{n}})', { n: filteredInventory.length })
            : t('inventory:stockList.generalStockCount', 'General Stock ({{n}})', { n: filteredGeneral.length })}
        </div>
        {showIngredients && (
          filteredInventory.length === 0 ? (
            <EmptyState>
              {inventory.length === 0 ? t('inventory:stockList.noIngredients', 'No ingredients found') : t('inventory:stockList.noMatching', 'No matching ingredients')}
            </EmptyState>
          ) : (
            <MobileCardList>{filteredInventory.map(renderIngredientCard)}</MobileCardList>
          )
        )}
        {showGeneral && (
          <>
            {showIngredients && (
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0A2540', margin: '16px 0 8px' }}>
                {t('inventory:stockList.generalStockCount', 'General Stock ({{n}})', { n: filteredGeneral.length })}
              </div>
            )}
            <MobileCardList>{filteredGeneral.map(renderGeneralCard)}</MobileCardList>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <FilterBar>
        <FilterSelect
          value={stockTypeFilter}
          onChange={(e) => setStockTypeFilter(e.target.value as StockTypeFilter)}
          style={{ minWidth: '140px' }}
        >
          <option value="all">{t('inventory:stockList.allItems', 'All Items')}</option>
          <option value="ingredients">{t('inventory:stockList.ingredients', 'Ingredients')}</option>
          <option value="general_stock">{t('inventory:stockList.generalStock', 'General Stock')}</option>
        </FilterSelect>
        <SearchInput
          type="text"
          placeholder={t('inventory:stockList.search', 'Search...') as string}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        {categories.length > 0 && (
          <FilterSelect
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{ minWidth: '160px' }}
          >
            <option value="all">{t('inventory:stockList.allCategories', 'All Categories')}</option>
            {categories.map(c => <option key={c} value={c}>{categoryLabel(c, t)}</option>)}
          </FilterSelect>
        )}
        {(supplierOptions.length > 0 || unlinkedCount > 0) && (
          <FilterSelect
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            style={{ minWidth: '170px' }}
            aria-label={t('inventory:supplierFilter.label', 'Supplier') as string}
          >
            <option value="all">{t('inventory:supplierFilter.all', 'All Suppliers')}</option>
            {supplierOptions.map(([n, c]) => <option key={n} value={n}>{n} ({c})</option>)}
            {unlinkedCount > 0 && (
              <option value="__none__">{t('inventory:supplierFilter.none', 'No supplier linked')} ({unlinkedCount})</option>
            )}
          </FilterSelect>
        )}
        <FilterSelect
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">{t('inventory:statusFilter.all', 'All statuses')}</option>
          <option value="fs_out">{t('inventory:statusFilter.out', 'Out of stock')}</option>
          <option value="fs_order_now">{t('inventory:statusFilter.orderNow', 'Order now')}</option>
          <option value="fs_soon">{t('inventory:statusFilter.soon', 'Running low')}</option>
          <option value="fs_no_basis">{t('inventory:statusFilter.noLevel', 'No reorder number')}</option>
        </FilterSelect>
        {canWrite && (<Button
          variant="primary"
          onClick={onAddGeneralStock}
          style={{ marginLeft: 'auto' }}
        >
          {t('inventory:stockList.addGeneralStock', 'Add General Stock')}
        </Button>)}
      </FilterBar>

      {(stockTypeFilter === 'all' || stockTypeFilter === 'general_stock') && generalStockInventory.length > 0 && (
        <>
          {stockTypeFilter === 'all' && (
            <SectionTitle>
              {t('inventory:stockList.generalStockCount', 'General Stock ({{n}})', { n: generalStockInventory.filter(item => {
                const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase());
                const matchesStatus = matchesVerdict(verdictOfGeneral(item));
                return matchesSearch && matchesStatus;
              }).length })}
            </SectionTitle>
          )}
          <Table style={{ marginBottom: '24px' }}>
            <InventoryTableHeader columns="2.5fr 1fr 1fr 1fr 1fr 1fr 1fr 150px 260px">
              <span className="col-info">{t('inventory:stockList.colItem', 'Item')}</span>
              <span>{t('inventory:stockList.colStatus', 'Status')}</span>
              <span>{t('inventory:stockList.colCurrentStock', 'Current Stock')}</span>
              <span className="col-min">{t('inventory:reorderAt.column', 'Reorder at')}</span>
              <span className="col-cost">{t('inventory:stockList.colUnitCost', 'Unit Cost')}</span>
              <span className="col-supplier">{t('inventory:stockList.colSupplier', 'Supplier')}</span>
              <span className="col-last">{t('inventory:stockList.colLastStockTake', 'Last Stock Take')}</span>
              <span>{t('inventory:stockList.colOrder', 'Order')}</span>
              <span className="col-action">{t('inventory:stockList.colActions', 'Actions')}</span>
            </InventoryTableHeader>
            {generalStockInventory
              .filter(item => {
                const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase());
                const matchesStatus = matchesVerdict(verdictOfGeneral(item));
                return matchesSearch && matchesStatus;
              })
              .map(item => (
                <InventoryTableRow key={`general-stock-${item.id}`} columns="2.5fr 1fr 1fr 1fr 1fr 1fr 1fr 150px 260px">
                  <MobileGrid>
                    <MobileValue className="col-info">
                      <MobileLabel>{t('inventory:stockList.colItem', 'Item')}</MobileLabel>
                      <StockItemInfo>
                        {/* 사진이 없으면 자리표시 네모를 그리지 않는다 — 빈 회색 박스가
                            무엇인지 알 수 없는 데다, 좁은 이름 칸을 52px 씩 잡아먹었다. */}
                        {item.image_url && (
                          <StockItemImage>
                            <img src={item.image_url} alt={item.name} />
                          </StockItemImage>
                        )}
                        <StockItemDetails>
                          <IngredientName>
                            {item.name}
                            {item.is_brand_shared && (
                              <BrandTag title={t('inventory:brandSharedHint', 'Stock item defined by your brand') as string}>
                                {t('inventory:brandShared', 'Brand')}
                              </BrandTag>
                            )}
                            {/* 준비 재료 — 사는 게 아니라 만드는 것. 어디서 나오는지(레시피)를 같이 보여준다 */}
                            {item.source_recipe_id && (
                              <PrepTag title={t('inventory:prepTagHint', '레시피로 만드는 재료입니다. 발주가 아니라 «만들기» 로 재고를 늘립니다') as string}>
                                {t('inventory:prepTag', '준비 재료')}
                              </PrepTag>
                            )}
                          </IngredientName>
                          {item.source_recipe_id && item.source_recipe_name && (
                            <StockItemCode>
                              {t('inventory:prepSource', '레시피: {{name}}', { name: item.source_recipe_name })}
                            </StockItemCode>
                          )}
                          {item.code && <StockItemCode>{item.code}</StockItemCode>}
                          <IngredientMeta>{categoryLabel(item.category, t)}</IngredientMeta>
                        </StockItemDetails>
                      </StockItemInfo>
                    </MobileValue>
                    <MobileValue>
                      <MobileLabel>{t('inventory:stockList.colStatus', 'Status')}</MobileLabel>
                      <VerdictBadge verdict={verdictOfGeneral(item)} />
                    </MobileValue>
                    <MobileValue>
                      <MobileLabel>{t('inventory:stockList.colCurrentStock', 'Current Stock')}</MobileLabel>
                      {inlineEdit.editingStockId === item.id && inlineEdit.editingStockType === 'general_stock' ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <InlineStockInput
                            type="number"
                            step="0.01"
                            value={inlineEdit.editingStockValue}
                            onChange={(e) => inlineEdit.setEditingStockValue(e.target.value)}
                            onKeyDown={(e) => inlineEdit.handleKeyDown(e, item.id)}
                            onBlur={() => inlineEdit.save(item.id)}
                            autoFocus
                          />
                          <span style={{ fontSize: '13px', color: '#4B5563' }}>{item.stock_unit}</span>
                        </div>
                      ) : (
                        <EditableStock style={canWrite ? undefined : { pointerEvents: 'none' }} onClick={() => inlineEdit.start(item.id, item.current_stock, 'general_stock')}>
                          <span style={{ fontWeight: 600, color: '#0A2540' }}>{formatStock(item.current_stock)}</span>
                          <span style={{ fontSize: '13px', color: '#4B5563' }}>{item.stock_unit}</span>
                        </EditableStock>
                      )}
                    </MobileValue>
                    <MobileValue className="col-min">
                      <MobileLabel>{t('inventory:reorderAt.column', 'Reorder at')}</MobileLabel>
                      <ReorderAtCell
                        level={Number(item.min_stock) || 0}
                        unit={item.stock_unit || item.unit}
                        onEdit={() => onEditGeneralStock(item)}
                      />
                    </MobileValue>
                    <MobileValue className="col-cost">
                      <MobileLabel>{t('inventory:stockList.colUnitCost', 'Unit Cost')}</MobileLabel>
                      <div style={{ color: '#0A2540' }}>
                        {formatCurrency(item.unit_cost, selectedCurrency)}
                      </div>
                    </MobileValue>
                    <MobileValue className="col-supplier">
                      <MobileLabel>{t('inventory:stockList.colSupplier', 'Supplier')}</MobileLabel>
                      <div style={{ color: item.supplier_name ? '#0A2540' : '#6B7280', fontSize: '13px' }}>
                        {item.supplier_name || '-'}
                      </div>
                    </MobileValue>
                    <MobileValue className="col-last">
                      <MobileLabel>{t('inventory:stockList.colLastStockTake', 'Last Stock Take')}</MobileLabel>
                      <div style={{ color: '#4B5563' }}>
                        {formatDate(item.last_stock_take_at)}
                      </div>
                    </MobileValue>
                  </MobileGrid>
                  {canOrder && (<div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <OrderInput
                      type="number"
                      min="0"
                      step="1"
                      value={orderQuantities[`gs_${item.id}`] || ''}
                      onChange={(e) => setOrderQuantities(prev => ({
                        ...prev,
                        [`gs_${item.id}`]: e.target.value,
                      }))}
                      placeholder={String(item.min_order || 1)}
                    />
                    <OrderButton onClick={() => orderGeneral(item)}>
                      {t('inventory:stockList.order', 'Order')}
                    </OrderButton>
                  </div>)}
                  {canWrite && (<ActionButtons>
                    <Button
                      variant="primary"
                      onClick={() => onGeneralStockReceive(item)}
                      style={{ padding: '6px 12px', fontSize: '13px' }}
                    >
                      {t('inventory:stockList.receive', 'Receive')}
                    </Button>
                    <EditButton onClick={() => onEditGeneralStock(item)}>
                      {t('inventory:stockList.edit', 'Edit')}
                    </EditButton>
                    <DeleteButton onClick={() => onDelete({ type: 'general_stock', id: item.id, name: item.name })}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M18 6L6 18M6 6l12 12" />
                      </svg>
                    </DeleteButton>
                  </ActionButtons>)}
                </InventoryTableRow>
              ))}
          </Table>
        </>
      )}

      {(stockTypeFilter === 'all' || stockTypeFilter === 'ingredients') && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            {stockTypeFilter === 'all' && <SectionTitle>{t('inventory:stockList.ingredientsCount', 'Ingredients ({{n}})', { n: filteredInventory.length })}</SectionTitle>}
            {/* 재고를 세지 않는 항목까지 함께 보여 주는 스위치.
                끄면 목록에서 사라지므로, 다시 켜려면 이 화면에서 볼 수 있어야 한다. */}
            {setShowUntracked && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#4B5563', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={!!showUntracked}
                  onChange={(e) => setShowUntracked(e.target.checked)}
                  style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#635BFF' }}
                />
                {t('inventory:stockList.showUntracked', 'Show items not tracked')}
              </label>
            )}
          </div>
          {filteredInventory.length === 0 ? (
            <EmptyState>
              <div style={{ fontSize: '16px', fontWeight: '600', marginBottom: '8px' }}>
                {inventory.length === 0 ? t('inventory:stockList.noIngredients', 'No ingredients found') : t('inventory:stockList.noMatching', 'No matching ingredients')}
              </div>
              <div style={{ fontSize: '14px', marginBottom: '16px' }}>
                {inventory.length === 0
                  ? mode === 'brand'
                    ? t('inventory:stockList.emptyHintBrand', 'Add ingredients with "Track in Inventory" enabled in the Product Ingredients page first.')
                    : t('inventory:stockList.emptyHintStore', 'Add ingredients in the Ingredients page first.')
                  : t('inventory:stockList.emptyHintFilter', 'Try adjusting your search or filter.')}
              </div>
              {inventory.length === 0 && (
                canWrite && <Button
                  variant="primary"
                  onClick={() => window.location.href = mode === 'brand'
                    ? '/brand/product-recipe?tab=ingredients'
                    : `/restaurant/${restaurantId}/recipe-management?tab=ingredients`}
                >
                  {mode === 'brand' ? t('inventory:stockList.goToProductIngredients', 'Go to Product Ingredients') : t('inventory:stockList.goToIngredients', 'Go to Ingredients')}
                </Button>
              )}
            </EmptyState>
          ) : (
            <Table>
              <InventoryTableHeader columns="36px 3.5fr 0.9fr 1fr 1fr 0.9fr 1.1fr 0.9fr 150px 260px" $withCheckbox>
                <span></span>
                <span className="col-info">{t('inventory:stockList.colIngredient', 'Ingredient')}</span>
                <span>{t('inventory:stockList.colStatus', 'Status')}</span>
                <span>{t('inventory:stockList.colCurrentStock', 'Current Stock')}</span>
                <span className="col-min">{t('inventory:reorderAt.column', 'Reorder at')}</span>
                <span className="col-cost">{t('inventory:stockList.colUnitCost', 'Unit Cost')}</span>
                <span className="col-supplier">{t('inventory:stockList.colSupplier', 'Supplier')}</span>
                <span className="col-last">{t('inventory:stockList.colLastStockTake', 'Last Stock Take')}</span>
                <span>{t('inventory:stockList.colOrder', 'Order')}</span>
                <span className="col-action">{t('inventory:stockList.colActions', 'Actions')}</span>
              </InventoryTableHeader>
              {filteredInventory.map(item => {
                const sugg = suggestionsById?.get(item.id);
                // 발주 가능 = 공급처가 연결돼 있는가. **재고가 부족한가와 다른 질문이다.**
                // 예전엔 `sugg`(재고부족 발주제안) 유무로 판정해, 최소치를 안 정한 품목은
                // 연결이 멀쩡해도 "No supplier linked" 로 뜨고 주문 칸이 통째로 사라졌다
                // (운영 실측 2026-08-25: BG 285건 · 매장 77건이 연결돼 있는데 발주 불가로 보임).
                // has_seller_source 가 없는 옛 응답에서는 종전대로 제안 유무로 떨어진다.
                const hasMapping = item.has_seller_source !== undefined
                  ? item.has_seller_source
                  : (!!sugg && !!sugg.seller_type);
                // 일괄발주 체크박스는 **부족분 담기** 기능이라 제안이 있어야 의미가 있다 — 그대로 둔다.
                const canBulkSelect = canOrder && !!sugg && !!sugg.seller_type;
                const isChecked = selectedIds?.has(item.id) || false;
                return (
                <InventoryTableRow
                  key={item.id}
                  columns="36px 3.5fr 0.9fr 1fr 1fr 0.9fr 1.1fr 0.9fr 150px 260px" $withCheckbox
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {canBulkSelect && onToggleSelect ? (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => onToggleSelect(item.id)}
                        aria-label={t('inventory:stockList.selectForBulk', 'Select {{name}} for bulk order', { name: item.name }) as string}
                        style={{ width: 18, height: 18, cursor: 'pointer', accentColor: '#635BFF' }}
                      />
                    ) : (
                      <span style={{ width: 18, height: 18, display: 'inline-block' }} />
                    )}
                  </div>
                  <MobileGrid>
                    <MobileValue className="col-info">
                      <MobileLabel>{t('inventory:stockList.colIngredient', 'Ingredient')}</MobileLabel>
                      <StockItemInfo>
                        {/* 사진이 없으면 자리표시 네모를 그리지 않는다 — 빈 회색 박스가
                            무엇인지 알 수 없는 데다, 좁은 이름 칸을 52px 씩 잡아먹었다. */}
                        {item.image_url && (
                          <StockItemImage>
                            <img src={item.image_url} alt={item.name} />
                          </StockItemImage>
                        )}
                        <StockItemDetails>
                          <IngredientName>
                            {item.name}
                            {item.is_brand_shared && (
                              <BrandTag title={t('inventory:brandSharedHint', 'Stock item defined by your brand') as string}>
                                {t('inventory:brandShared', 'Brand')}
                              </BrandTag>
                            )}
                            {/* 준비 재료 — 사는 게 아니라 만드는 것. 어디서 나오는지(레시피)를 같이 보여준다 */}
                            {item.source_recipe_id && (
                              <PrepTag title={t('inventory:prepTagHint', '레시피로 만드는 재료입니다. 발주가 아니라 «만들기» 로 재고를 늘립니다') as string}>
                                {t('inventory:prepTag', '준비 재료')}
                              </PrepTag>
                            )}
                          </IngredientName>
                          {item.source_recipe_id && item.source_recipe_name && (
                            <StockItemCode>
                              {t('inventory:prepSource', '레시피: {{name}}', { name: item.source_recipe_name })}
                            </StockItemCode>
                          )}
                          {item.code && <StockItemCode>{item.code}</StockItemCode>}
                          <IngredientMeta>
                            {categoryLabel(item.category, t)} • {(sugg && sugg.daily_usage !== undefined ? sugg.daily_usage : (parseFloat(String(item.avg_daily_usage)) || 0)).toFixed(2)} {t('inventory:stockList.perDay', '{{unit}}/day', { unit: item.unit })}
                            {sugg && sugg.usage_source === 'ledger' && <> ({t('inventory:foresight.last28d', '28d')})</>}
                          </IngredientMeta>
                          {sugg && !!sugg.committed && (
                            <IngredientMeta>
                              {t('inventory:foresight.committedLine', { defaultValue: 'Store orders waiting: {{qty}} {{unit}}', qty: sugg.committed, unit: item.unit })}
                            </IngredientMeta>
                          )}
                        </StockItemDetails>
                      </StockItemInfo>
                    </MobileValue>
                    <MobileValue>
                      <MobileLabel>{t('inventory:stockList.colStatus', 'Status')}</MobileLabel>
                      <VerdictBadge verdict={verdictOfIngredient(item)} days={sugg && sugg.status === 'soon' ? sugg.days_of_cover : null} />
                      {/* 이미 발주 대기(안 보낸 초안)에 담긴 양 — 상태는 그대로, 중립색 링크만 (2026-11-10 Fable §2-3) */}
                      {sugg && (sugg.in_staging_order_qty || 0) > 0 && (
                        <Link
                          to="/pos/purchase-orders/staging"
                          onClick={(e) => e.stopPropagation()}
                          style={{ display: 'block', marginTop: 4, fontSize: 12, color: '#6B7280', textDecoration: 'underline', whiteSpace: 'nowrap' }}
                        >
                          {t('inventory:toStaging.rowChip', { defaultValue: 'In Pending POs · {{qty}} {{unit}}', qty: formatStock(sugg.in_staging_order_qty || 0), unit: sugg.order_unit || '' })}
                        </Link>
                      )}
                    </MobileValue>
                    <MobileValue>
                      <MobileLabel>{t('inventory:stockList.colCurrentStock', 'Current Stock')}</MobileLabel>
                      {inlineEdit.editingStockId === item.id && inlineEdit.editingStockType === 'ingredient' ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <InlineStockInput
                            type="number"
                            step="0.01"
                            value={inlineEdit.editingStockValue}
                            onChange={(e) => inlineEdit.setEditingStockValue(e.target.value)}
                            onKeyDown={(e) => inlineEdit.handleKeyDown(e, item.id)}
                            onBlur={() => inlineEdit.save(item.id)}
                            autoFocus
                          />
                          <span style={{ fontSize: '13px', color: '#4B5563' }}>{item.unit}</span>
                        </div>
                      ) : (
                        <EditableStock style={canWrite ? undefined : { pointerEvents: 'none' }} onClick={() => inlineEdit.start(item.id, item.current_stock, 'ingredient')}>
                          <span style={{ fontWeight: 600, color: '#0A2540' }}>{formatStock(item.current_stock)}</span>
                          <span style={{ fontSize: '13px', color: '#4B5563' }}>{item.unit}</span>
                        </EditableStock>
                      )}
                      {Number(item.on_order_quantity) > 0 && (
                        <div
                          title={(item.on_order_delivery_date ? t('inventory:stockList.expectedDelivery', 'Expected delivery: {{date}}', { date: formatDate(item.on_order_delivery_date) }) : t('inventory:stockList.onOrder', 'On order — already purchased')) as string}
                          style={{ display: 'inline-block', marginTop: 4, fontSize: 10, padding: '1px 6px',
                            background: '#E0F2FE', color: '#075985', borderRadius: 999, fontWeight: 600 }}
                        >
                          ↧ {t('inventory:stockList.incoming', '{{qty}} {{unit}} incoming', { qty: formatStock(item.on_order_quantity), unit: item.unit })}
                        </div>
                      )}
                    </MobileValue>
                    <MobileValue className="col-min">
                      <MobileLabel>{t('inventory:reorderAt.column', 'Reorder at')}</MobileLabel>
                      <ReorderAtCell
                        level={Number(item.min_stock) || 0}
                        auto={autoLevels?.get(item.id)}
                        unit={item.unit}
                        onEdit={() => onSettings(item)}
                      />
                    </MobileValue>
                    <MobileValue className="col-cost">
                      <MobileLabel>{t('inventory:stockList.colUnitCost', 'Unit Cost')}</MobileLabel>
                      <div style={{ color: '#0A2540' }}>
                        {formatCurrency(item.unit_cost, selectedCurrency)}
                      </div>
                    </MobileValue>
                    <MobileValue className="col-supplier">
                      <MobileLabel>{t('inventory:stockList.colSupplier', 'Supplier')}</MobileLabel>
                      {sugg && sugg.seller_name ? (
                        <div>
                          <div style={{ color: '#0A2540', fontSize: '13px', fontWeight: 600 }}>
                            {sugg.seller_name}
                          </div>
                          <div style={{ display: 'inline-block', marginTop: 2, fontSize: 10, padding: '1px 6px',
                            background: '#FEF3C7', color: '#92400E', borderRadius: 999, fontWeight: 600 }}>
                            ↓ {sugg.suggested_qty} {sugg.order_unit || sugg.unit}
                          </div>
                        </div>
                      ) : hasMapping && namesOf(item).length > 0 ? (
                        // 연결된 공급처 이름 — 대표 먼저, 여럿이면 «+N» (2026-11-03 Irene «어느 공급업체를 쓰는지 리스트에서 바로»).
                        // seller_source_names = 실제 연결(ingredient_seller_products), supplier_name = 쓰기중단 레거시라 맨 뒤.
                        <div>
                          <div
                            style={{ color: '#0A2540', fontSize: '13px', fontWeight: 600 }}
                            title={namesOf(item).join(', ')}
                          >
                            {namesOf(item)[0]}
                            {namesOf(item).length > 1 && (
                              <span style={{ color: '#4B5563', fontWeight: 500 }}> +{namesOf(item).length - 1}</span>
                            )}
                          </div>
                          {item.seller_source_all_off && (
                            <div style={{ display: 'inline-block', marginTop: 2, fontSize: 10, padding: '1px 6px',
                              background: '#FEE2E2', color: '#991B1B', borderRadius: 999, fontWeight: 600 }}>
                              {t('inventory:sellerOff', 'Supplier or product turned off — relink')}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span style={{ display: 'inline-block', padding: '1px 6px', background: '#F1F4F8', color: '#6B7280', borderRadius: 999, fontWeight: 600, fontSize: 10 }}>
                          {t('inventory:stockList.noMapping', 'No mapping')}
                        </span>
                      )}
                    </MobileValue>
                    <MobileValue className="col-last">
                      <MobileLabel>{t('inventory:stockList.colLastStockTake', 'Last Stock Take')}</MobileLabel>
                      <div style={{ color: '#4B5563' }}>
                        {formatDate(item.last_stock_take_at)}
                      </div>
                    </MobileValue>
                  </MobileGrid>
                  {/* 공급처가 연결되지 않은 품목은 발주 자체가 불가능하다. 예전에는 연결된 것과
                      똑같이 수량칸+Order 버튼을 그려서, 눌러야 "No supplier mapping" 을 보고
                      알 수 있었다 — 목록만 봐서는 무엇을 발주할 수 있는지 구분이 안 됐다.
                      버튼을 비활성으로 두지 않고(비활성 금지 규칙), 연결하러 가는 행동을 준다. */}
                  {item.is_active === false ? (
                    // 꺼진 재고아이템 — 서버 발주 판정이 세지 않는다. 발주 칸 대신 어디서 켜는지만 알린다(2026-11-10)
                    <span style={{ fontSize: 12, color: '#6B7280' }}>
                      {t('inventory:verdict.offHint', 'Turn it on in Product & Recipe › Stock Items to order')}
                    </span>
                  ) : (!hasMapping || (item.seller_source_all_off && onLinkSupplier)) ? (
                    // 연결이 없거나, 연결된 판매 상품이 전부 삭제·판매중지면 발주가 안 된다 → 그 자리에서 연결.
                    //   onLinkSupplier 가 있으면(브랜드 모드) 창이 이 목록 위에 열리고, 연결하면 목록을 다시 불러
                    //   같은 행이 곧바로 수량칸+Order 로 바뀐다(2026-11-03 Irene «이동시키지 말고 · 발주도 바로바로»).
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {!hasMapping && (
                        <span style={{ fontSize: 12, color: '#6B7280', whiteSpace: 'nowrap' }}>
                          {t('inventory:supplierFilter.none', 'No supplier linked')}
                        </span>
                      )}
                      {canWrite && (<OrderButton
                        onClick={() => {
                          if (onLinkSupplier) onLinkSupplier(item);
                          else window.location.href = '/pos/purchase-orders';
                        }}
                        style={{ background: '#F1F4F8', color: '#374151', borderColor: '#C7CED6' }}
                      >
                        {t('inventory:linkSupplier', 'Link')}
                      </OrderButton>)}
                      {onCreateSupplierProduct && (
                        canWrite && <button
                          type="button"
                          onClick={() => onCreateSupplierProduct(item)}
                          style={{ background: 'transparent', border: 'none', color: '#635BFF', fontSize: 12,
                            fontWeight: 600, cursor: 'pointer', padding: 0, textDecoration: 'underline' }}
                        >
                          {t('inventory:newSupplierProduct', 'New supplier')}
                        </button>
                      )}
                    </div>
                  ) : (
                  canOrder && <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <OrderInput
                      type="number"
                      min="0"
                      step="1"
                      value={orderQuantities[item.id] || (sugg ? String(sugg.suggested_qty) : '')}
                      onChange={(e) => setOrderQuantities(prev => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))}
                      placeholder={String(item.min_order || 1)}
                    />
                    <OrderButton onClick={() => orderIngredient(item, sugg)}>
                      {t('inventory:stockList.order', 'Order')}
                    </OrderButton>
                  </div>
                  )}
                  {canWrite && (<ActionButtons>
                    {/* 준비 재료(출처 = 레시피)는 사는 게 아니라 만드는 것이라 «입고» 대신 «만들기».
                        2026-09-17 Fable 판정 — 누르면 원재료가 빠지고 이 재료가 들어온다. */}
                    {item.source_recipe_id ? (
                      <Button
                        variant="primary"
                        onClick={() => onProduce && onProduce(item)}
                        style={{ padding: '6px 12px', fontSize: '13px' }}
                      >
                        {t('inventory:produce.title', '만들기')}
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        onClick={() => onReceive(item)}
                        style={{ padding: '6px 12px', fontSize: '13px' }}
                      >
                        {t('inventory:stockList.receive', 'Receive')}
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      onClick={() => onWaste(item)}
                      style={{ padding: '6px 12px', fontSize: '13px' }}
                    >
                      {t('inventory:stockList.waste', 'Waste')}
                    </Button>
                    {/* 재료 **정의**(이름·단위·공급처·삭제)는 브랜드 소유 → 매장에서 못 고친다.
                        하지만 **PAR 설정**(최소재고·리드타임·사용량)은 매장별이다 — 지점마다 회전율이
                        달라 발주점이 같을 수 없다(프랜차이즈 표준). Settings 는 브랜드 재료에도 연다. */}
                    <SettingsButton onClick={() => onSettings(item)}>
                      {t('inventory:stockList.settings', 'Settings')}
                    </SettingsButton>
                    {!item.is_brand_shared && (
                    <DeleteButton onClick={() => onDelete({ type: 'ingredient', id: item.id, name: item.name })}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M18 6L6 18M6 6l12 12" />
                      </svg>
                    </DeleteButton>
                    )}
                  </ActionButtons>)}
                </InventoryTableRow>
                );
              })}
            </Table>
          )}
        </>
      )}
    </>
  );
};

export default StockListSection;
