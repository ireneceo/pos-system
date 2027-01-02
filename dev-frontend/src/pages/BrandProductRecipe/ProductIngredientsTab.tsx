import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { EmptyState, IconButton } from '../../components/UI/TableComponents';
import SellerPackSizeModal, { SellerPackSizeTarget } from '../../components/Common/SellerPackSizeModal';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import { SearchInput, FilterSelect } from '../../components/Common/FilterComponents';
import { DataTableStatus } from '../../components/UI/DataTable';
import ListControlsBar from '../../components/Common/ListControlsBar';
import SortDropdown, { SortKey, sortItems } from '../../components/Common/SortDropdown';
import { Modal, ModalButton, FormGroup as UIFormGroup, FormLabel, FormInput, FormSelect, FormRow as UIFormRow } from '../../components/UI/Modal';
import ConfirmModal from '../../components/ConfirmModal';
import { recipeNameLines } from '../../utils/stockErrorText';
import SearchableSelect from '../../components/Common/SearchableSelect';
import SimilarNameDialog, { SimilarCandidate, candidatesFrom409 } from '../../components/UI/SimilarNameDialog';
import RegisterExternalSupplierModal from '../../components/Common/RegisterExternalSupplierModal';
import ConnectSellerModal from '../../components/Common/ConnectSellerModal';
import RegisterAsProductModal from '../../components/Common/RegisterAsProductModal';
import { fetchAPI } from '../../utils/api';
import ImageUploadDropzone from '../../components/Common/ImageUploadDropzone';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import { formatCurrency, getCurrencySymbol } from '../../utils/currency';
import { sellerSpecLabel, stockSpecLabel, PACKAGE_UNIT_SUGGESTIONS, withCurrentUnit, buyBasisOf, buyBasisSpecText, linkSizeCheckText, sellerOrderUnitOf } from '../../utils/unitConversion';

import { getAuthToken } from '../../utils/auth';
import { useStore } from '../../contexts/StoreContext';
import { formatDate } from '../../utils/dateFormat';
import { useManagerAccess } from '../../hooks/useManagerAccess';
interface ProductIngredientsTabProps {
  brandId?: number | null;
  onCountChange?: (count: number) => void;
  categoryRefreshKey?: number;
}

interface Category {
  id: number;
  name: string;
  emoji: string | null;
}

interface Ingredient {
  id: number;
  /** 이 재고아이템을 이미 프로덕트로 팔고 있으면 그 프로덕트 (서버가 연결 컬럼을 읽어 내려준다). */
  sold_as_product?: { id: number; name: string } | null;
  code: string;
  name: string;
  created_at?: string;
  category_id: number | null;
  category?: Category;
  image_url: string | null;
  unit: string;
  base_quantity: number;
  package_unit?: string | null;
  package_quantity?: number | null;
  unit_cost: number;
  supplier_name: string | null;
  supplier_id: number | null;
  min_stock: number;
  min_order: number;
  current_stock: number;
  is_active: boolean;
  sellers?: Array<{
    id: number;
    seller_product_id?: number;
    seller_type: 'supplier' | 'brand' | 'foodcourt';
    seller_entity_id: number | null;
    seller_name?: string;
    // 공급업체 자체 판매품목명·SKU (공급업체 타입만 값 있음; brand/foodcourt는 null)
    seller_product_name?: string | null;
    seller_product_sku?: string | null;
    // 판매 상품 규격 — 칩에 «10 kg/BOX» 한 줄로 (서버 routes/product-ingredients.js include=sellers)
    seller_unit?: string | null;
    base_quantity?: number | string | null;
    seller_package_unit?: string | null;
    order_mode?: string | null;
    unit_price?: number;
    unit_conversion?: number | string | null;
    conversion_status?: 'ok' | 'needs_confirm';
    conversion_suggested?: number | null;
    is_preferred?: boolean;
  }>;
}

// 재고아이템 ↔ 공급업체 상품 매핑 (발주 연결). 이 매핑이 있어야 발주(PO)에서 주문 가능.
interface SellerSource {
  id: number;
  seller_type: 'supplier' | 'system_admin' | 'brand' | 'foodcourt';
  seller_entity_id: number | null;
  seller_product_id: number;
  // 공급업체 자체 판매품목명·SKU (공급업체 타입만 값 있음; brand/system_admin는 null → 폴백)
  seller_product_name?: string | null;
  seller_product_sku?: string | null;
  // 판매 상품 규격 «10 kg/BOX» (서버 routes/product-ingredients.js seller-sources)
  seller_unit?: string | null;
  base_quantity?: number | string | null;
  seller_package_unit?: string | null;
  order_mode?: string | null;
  unit_price: number;
  unit_conversion: number;
  // 「1 판매단위 = 몇 재고단위」 확인 상태 — 서버 판정(services/sellerLinkConversion)
  conversion_status?: 'ok' | 'needs_confirm';
  conversion_confirmed_at?: string | null;
  conversion_suggested?: number | null;
  min_order_quantity: number;
  lead_time_days: number;
  is_preferred: boolean;
}

// /api/supplier-catalog 응답 row (NewPurchaseOrderPage fetchCatalog 와 동일 shape)
interface CatalogRow {
  id: number;
  name: string;
  sku?: string | null;
  unit?: string | null;
  unit_price: number;
  category_name?: string | null;
  supplier?: { id: number; name: string; seller_type?: 'supplier' | 'brand' | 'foodcourt' } | null;
}

const IngredientsGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
  gap: 20px;
  margin-top: 24px;
`;

const IngredientCard = styled.div<{ isActive?: boolean }>`
  background: white;
  border-radius: 12px;
  border: 1px solid #C7CED6;
  padding: 20px;
  transition: all 0.2s;
  opacity: ${props => props.isActive ? 1 : 0.6};
  cursor: pointer;
  display: flex;
  flex-direction: column;

  &:hover {
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
    transform: translateY(-2px);
    border-color: #635BFF;
  }
`;

const IngredientImageContainer = styled.div`
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 8px 8px 0 0;
  overflow: hidden;
  background: #F4F6F9;
  display: flex;
  align-items: center;
  justify-content: center;
`;

const IngredientImage = styled.img`
  width: 100%;
  height: 100%;
  object-fit: cover;
`;

const IngredientHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
`;

const IngredientName = styled.h3`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 4px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-word;
`;

const IngredientCategoryBadge = styled.div`
  display: inline-block;
  padding: 4px 8px;
  background: #F0F4FF;
  color: #635BFF;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.5px;
`;

// 2026-09-01(Q5): 재고추적 토글 UI 제거 — 스위치 자체를 없앴다(항상 추적).

const IngredientInfo = styled.div`
  margin: 12px 0;
  flex: 1;
`;

const InfoRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid #F1F4F8;

  &:last-child {
    border-bottom: none;
  }
`;

const InfoLabel = styled.span`
  font-size: 12px;
  color: #4B5563;
`;

const InfoValue = styled.span`
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
`;

const IngredientActions = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: auto;
  padding-top: 16px;
`;

/* 한 줄에 다 넣으면 긴 라벨('Also sell as product')이 카드 밖으로 튀어나온다
   (2026-09-04 Irene: "버튼이 튀어나가"). 버튼이 5개가 되면서 각자 1/5 폭이 됐던 것.
   → 두 줄로 나눈다: 위=이 항목 자체를 다루는 것, 아래=바깥과 잇는 것(라벨이 길다). */
const ActionRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  /* ⛔ 자식에 min-width 를 주지 말 것. flex 아이템은 기본 min-width:auto(=내용폭)이라
     그 상태여야 "안 들어가면 다음 줄" 이 된다. min-width:0 을 주면 줄바꿈 대신 축소가 일어나
     글자가 잘린다 — 1366px 에서 두 번 그렇게 실패했다(2026-09-04).
     grid(auto-fit)로 바꿨을 때는 잘림은 없어졌지만 1366 에서 Delete 가 혼자 반폭으로 남아
     카드가 550px 로 늘었다. 결국 내용폭 기준 flex 줄바꿈이 정답. */
  > * { flex: 1 1 auto; }
`;

const ActionButton = styled.button<{ variant?: 'primary' | 'secondary' | 'danger' }>`
  flex: 1;
  padding: 8px 10px;
  border-radius: 6px;
  /* ⛔ min-width:0 · overflow:hidden · text-overflow:ellipsis 를 넣지 말 것.
     셋 다 flex 아이템의 min-width:auto 를 무력화해 **줄바꿈 대신 축소**가 일어나고,
     그 결과 라벨이 잘린다(2026-09-04 1366px 에서 11/11 카드). 넘침 방지는 ActionRow 의
     flex-wrap 이 맡는다. */
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.15s;

  ${props => {
    switch (props.variant) {
      case 'primary':
        return `
          background: #635BFF;
          color: white;
          border: 1px solid #635BFF;
          &:hover {
            background: #4F46E5;
            transform: translateY(-1px);
          }
        `;
      case 'danger':
        return `
          background: #FEF2F2;
          border: 1px solid #EF4444;
          color: #EF4444;
          &:hover {
            background: #FEE2E2;
            transform: translateY(-1px);
          }
        `;
      default:
        return `
          background: #F4F6F9;
          border: 1px solid #C7CED6;
          color: #4B5563;
          &:hover {
            border-color: #635BFF;
            color: #635BFF;
            background: #F4F3FF;
            transform: translateY(-1px);
          }
        `;
    }
  }}

  &:active {
    transform: translateY(0);
  }
`;

const ButtonGroup = styled.div`
  display: flex;
  gap: 12px;
  justify-content: flex-end;
  margin-top: 8px;
`;


const EmptyTitle = styled.h3`
  font-size: 20px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 8px;
`;

const EmptyDescription = styled.p`
  font-size: 14px;
  color: #4B5563;
  margin-bottom: 24px;
`;


const ImagePreview = styled.div`
  width: 100%;
  height: 150px;
  border: 2px dashed #C7CED6;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: pointer;
  transition: all 0.2s;
  background: #F9FAFB;

  &:hover {
    border-color: #635BFF;
    background: #F4F3FF;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
`;

const ImagePlaceholder = styled.div`
  text-align: center;
  color: #6B7280;
  font-size: 13px;
`;

const StockBadge = styled.span<{ status: 'normal' | 'low' | 'out' }>`
  display: inline-block;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  background: ${props => {
    if (props.status === 'out') return '#FEE2E2';
    if (props.status === 'low') return '#FEF3C7';
    return '#ECFDF5';
  }};
  color: ${props => {
    if (props.status === 'out') return '#DC2626';
    if (props.status === 'low') return '#D97706';
    return '#059669';
  }};
`;

/** 재고아이템을 지울 수 없을 때 서버가 알려 주는 «쓰는 곳» 한 줄 (`DELETE /api/product-ingredients/:id` → error.uses) */
interface IngredientUse {
  type: 'product_recipe' | 'product_option' | 'brand_recipe' | 'store_stock' | 'seller_link'
    | 'purchase_order' | 'brand_product_direct' | 'menu_direct';
  id: number;
  name: string | null;
  brandId?: number;
  mirrorBrandId?: number;
  restaurantId?: number;
  restaurantName?: string | null;
  productId?: number;
  count?: number;
  stock?: number;
  unit?: string;
  status?: string;
}

// «다른 재료로 바꾸고 삭제» 로 옮길 수 있는 사용처 — 서버 routes/product-ingredients.js SWITCHABLE_USES 와 같은 목록
const SWITCHABLE_USES = new Set<IngredientUse['type']>(['brand_recipe', 'product_recipe', 'product_option']);

const ProductIngredientsTab: React.FC<ProductIngredientsTabProps> = ({ brandId, onCountChange, categoryRefreshKey }) => {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation(['brand', 'common', 'ingredients']);
  const { defaultCurrency } = useBrandCurrency();
  const { operationSettings } = useStore();
  const [infoModal, setInfoModal] = useState<{ open: boolean; title: string; message: string }>({ open: false, title: '', message: '' });
  const navigate = useNavigate();
  // 삭제가 막혔을 때 «어디서 쓰는지» 를 보여주고 그 자리로 보내 준다 (2026-09-12 · Irene 「연결된 레시피 보러가기」)
  //   서버(`DELETE /api/product-ingredients/:id`)가 `error.uses` 로 사용처를 이름까지 실어 준다.
  const [deleteBlocked, setDeleteBlocked] = useState<{ open: boolean; name: string; uses: IngredientUse[]; id?: number | null }>({ open: false, name: '', uses: [] });
  // 다른 재료로 바꾸고 삭제 (2026-10-11 Fable 판정 fable-verdict-20261011-stock-item-replace-on-delete §3-1 · F8-2)
  //   Irene «이런거 연결된 재고아이템 삭제할 때 다른 재고아이템이나 프로덕트로 연결 교체하기 기능을 만들면 안돼?»
  //   막힘 사유가 **전부 레시피 줄**(브랜드 레시피·프로덕트 레시피·상품 옵션)이면 막힘 창 대신 이 창을 바로 연다
  //   (2026-10-16 Irene «여기서 다른 재고아이템으로 변경하게 해줘. 검색해서 선택해서 대체하게 해줘야지. 이렇게 다 오픈해서 뭘 하라는 거야?»).
  //   레시피 줄은 옮기기만 한다(수량·단위 그대로). 서버가 미리보기·적용·막기를 정한다.
  const [replaceState, setReplaceState] = useState<{ open: boolean; id: number | null; name: string; target: string | null; showInactive: boolean;
    sellOptions: any[]; preview: any | null; blockReasons: any[]; busy: boolean; done: boolean; uses: IngredientUse[] }>({
    open: false, id: null, name: '', target: null, showInactive: false, sellOptions: [], preview: null, blockReasons: [], busy: false, done: false, uses: [] });
  const [selectedCurrency, setSelectedCurrency] = useState<string>('RM');
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  // 비슷한 이름이 이미 있을 때(서버 409 SIMILAR_EXISTS) — 2026-10-11 similar-name-guard · Irene «이거 있는데 그래도 만들거면 만들어»
  const [similar, setSimilar] = useState<{ open: boolean; candidates: SimilarCandidate[] }>({ open: false, candidates: [] });
  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [showModal, setShowModal] = useState(false);
  const [editingIngredient, setEditingIngredient] = useState<Ingredient | null>(null);

  // 「1 □ 받으면 재고 □ 늘어남」 고치기 — 저장 = 확인. 매장 재료 화면과 같은 창·같은 규칙.
  const [packSizeTarget, setPackSizeTarget] = useState<SellerPackSizeTarget | null>(null);

  const savePackSize = async (target: SellerPackSizeTarget, value: number) => {
    if (!editingIngredient) return;
    const res = await fetchAPI(`/api/product-ingredients/${editingIngredient.id}/seller-sources/${target.id}`, {
      method: 'PUT',
      body: JSON.stringify({ unit_conversion: value }),
    });
    if (!res?.success) throw new Error(res?.message || 'Failed to save');
    await loadSellerSources(editingIngredient.id);
    return res;
  };

  const [saving, setSaving] = useState(false);
  const [viewMode, setViewMode] = useState<'compact' | 'image'>(() => {
    const saved = localStorage.getItem('brandIngredientsViewMode');
    return saved === 'image' ? 'image' : 'compact';
  });
  const [detailIngredient, setDetailIngredient] = useState<Ingredient | null>(null);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [linkedItems, setLinkedItems] = useState<{recipes: any[]; products: any[]}>({ recipes: [], products: [] });
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; ingredientId: number | null; ingredientName: string }>({
    isOpen: false,
    ingredientId: null,
    ingredientName: ''
  });
  const [formData, setFormData] = useState({
    name: '',
    category_id: '',
    image_url: '',
    unit: '',
    base_quantity: '1',
    package_unit: '',
    package_quantity: '1',
    unit_cost: '0',
    supplier_name: '',
    supplier_id: '' as string | number,
    min_stock: '0',
    min_order: '0',
    current_stock: '0'
  });

  // 2026-09-02(P3-③) 두 입구를 RA 재료 화면과 **같은 공유 부품**으로 연다.
  //   그전까지 BG 재고 화면에는 외부공급업체 등록 입구가 아예 없었다(RA 에만 있었다).
  const [extTarget, setExtTarget] = useState<Ingredient | null>(null);
  // 이미 카탈로그에 있는 공급업체 상품을 **고르기만** 하는 입구 — 지금까지 이 화면엔 «만들어 연결» 밖에
  // 없어서, 있는 상품을 고르려면 발주 화면까지 가야 했다(2026-09-15 Irene).
  const [pickSellerTarget, setPickSellerTarget] = useState<Ingredient | null>(null);
  // 새 재고아이템 창 — 저장 뒤 바로 열 공급업체 상품 창(연결 / 새로 만들기)
  const [afterCreate, setAfterCreate] = useState<null | 'connect' | 'external'>(null);
  const [sellAsProductTarget, setSellAsProductTarget] = useState<Ingredient | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  // ── Supplier Products (seller-sources) — 발주 연결용 매핑 (editing existing item only) ──
  const [sellerSources, setSellerSources] = useState<SellerSource[]>([]);
  const [catalog, setCatalog] = useState<CatalogRow[]>([]);
  // 카탈로그가 상한에 잘렸는지 — 서버가 `meta.truncated` 로 알려 준다.
  //   2026-09-05: 상한 200 에 운영 289건이 걸려 89건이 **조용히** 빠져 있었다(Irene 신고의 원인).
  //   상한은 남기되(무한 목록 방지) 잘리면 반드시 화면에 보이게 한다.
  const [catalogMeta, setCatalogMeta] = useState<{ total: number; shown: number; truncated: boolean } | null>(null);
  const [sourceForm, setSourceForm] = useState<{ seller_product_id: number | null; unit_price: string; unit_conversion: string; is_preferred: boolean }>({
    seller_product_id: null,
    unit_price: '',
    unit_conversion: '1',
    is_preferred: false
  });
  const [savingSource, setSavingSource] = useState(false);

  useEffect(() => {
    if (defaultCurrency) {
      setSelectedCurrency(defaultCurrency);
    }
  }, [defaultCurrency]);

  // 사용처 이름표 — 막힘 창과 바꾸기 창이 같이 쓴다
  const labelOfUse = (u: IngredientUse) => (u.type === 'product_recipe' ? t('brand:productIngredientsTab.useProductRecipe', 'Product recipe')
    : u.type === 'product_option' ? t('brand:productIngredientsTab.useProductOption', 'Product option')
    : u.type === 'brand_recipe' ? t('brand:productIngredientsTab.useBrandRecipe', 'Brand recipe')
    : u.type === 'store_stock' ? t('brand:productIngredientsTab.useStoreStock', 'Store inventory')
    : u.type === 'purchase_order' ? t('brand:productIngredientsTab.usePurchaseOrder', 'Purchase order')
    : u.type === 'brand_product_direct' ? t('brand:productIngredientsTab.useBrandProductDirect', 'Product (stock item linked directly)')
    : u.type === 'menu_direct' ? t('brand:productIngredientsTab.useMenuDirect', 'Store menu (stock item linked directly)')
    : t('brand:productIngredientsTab.useStoreSellerLink', 'Supplier link added by the store ({{count}})', { count: u.count || 0 }));

  const openReplace = async (from: { id?: number | null; name: string; uses: IngredientUse[] }) => {
    const base = { open: true, id: from.id ?? null, name: from.name, target: null, showInactive: false,
      sellOptions: [] as any[], preview: null, blockReasons: [] as any[], busy: true, done: false, uses: from.uses };
    setDeleteBlocked({ open: false, name: '', uses: [] });
    setReplaceState(base);
    try {
      const res: any = await fetchAPI('/api/brand-products');
      const list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
      setReplaceState((p) => ({ ...p, sellOptions: list, busy: false }));
    } catch {
      setReplaceState((p) => ({ ...p, busy: false }));
    }
  };

  // 서버 미리보기/적용 — fetchAPI 는 실패 본문(사유 목록)을 버리므로 직접 fetch 한다
  const runReplace = async (dryRun: boolean) => {
    if (!replaceState.id || !replaceState.target) return;
    const [kind, rawId] = replaceState.target.split(':');
    const target = kind === 'bp' ? { brand_product_id: Number(rawId) } : { product_ingredient_id: Number(rawId) };
    setReplaceState((p) => ({ ...p, busy: true, blockReasons: [] }));
    try {
      const res = await fetch(`/api/product-ingredients/${replaceState.id}/replace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({ target, dry_run: dryRun })
      });
      const j = await res.json().catch(() => ({ success: false }));
      if (j.success) {
        setReplaceState((p) => ({ ...p, busy: false, preview: j.data, done: !dryRun }));
        if (!dryRun) fetchData();
      } else {
        const err: any = j.error || {};
        setReplaceState((p) => ({ ...p, busy: false, preview: null,
          blockReasons: Array.isArray(err.uses) && err.uses.length ? err.uses : [{ reason: err.message || j.message || 'Failed' }] }));
      }
    } catch (e: any) {
      setReplaceState((p) => ({ ...p, busy: false, blockReasons: [{ reason: e?.message || 'Network error' }] }));
    }
  };

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const [ingredientsRes, categoriesRes] = await Promise.all([
        fetchAPI('/api/product-ingredients?include=sellers'),
        fetchAPI('/api/product-ingredient-categories')
      ]);

      if (ingredientsRes.success) {
        setIngredients(ingredientsRes.data || []);
        onCountChange?.(ingredientsRes.data?.length || 0);
      }
      if (categoriesRes.success) {
        setCategories(categoriesRes.data || []);
      }
    } catch (error) {
      console.error('Failed to fetch data:', error);
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    fetchData();
  }, [fetchData, categoryRefreshKey]);

  const handleOpenModal = (ingredient?: Ingredient) => {
    setSellerSources([]);
    setSourceForm({ seller_product_id: null, unit_price: '', unit_conversion: '1', is_preferred: false });
    if (ingredient) {
      setEditingIngredient(ingredient);
      // 기존 아이템 — 발주 연결 매핑 + 카탈로그 로드
      loadSellerSources(ingredient.id);
      loadCatalog();
      setFormData({
        name: ingredient.name,
        category_id: ingredient.category_id?.toString() || '',
        image_url: ingredient.image_url || '',
        unit: ingredient.unit,
        base_quantity: ingredient.base_quantity.toString(),
        package_unit: ingredient.package_unit || '',
        package_quantity: (ingredient.package_quantity ?? 1).toString(),
        // 소수 둘째 자리로 보인다(DB 4자리) — 손대지 않으면 저장 때 보내지 않는다(2026-10-15 Fable D6)
        unit_cost: Number(ingredient.unit_cost).toFixed(2),
        supplier_name: ingredient.supplier_name || '',
        supplier_id: ingredient.supplier_id || '',
        min_stock: ingredient.min_stock.toString(),
        min_order: ingredient.min_order.toString(),
        current_stock: ingredient.current_stock.toString()
      });
    } else {
      setEditingIngredient(null);
      setFormData({
        name: '',
        category_id: '',
        image_url: '',
        unit: '',
        base_quantity: '1',
      package_unit: '',
      package_quantity: '1',
        package_unit: '',
        package_quantity: '1',
        unit_cost: '0',
        supplier_name: '',
        supplier_id: '',
        min_stock: '0',
        min_order: '0',
        current_stock: '0'
      });
    }
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setAfterCreate(null);
    setEditingIngredient(null);
    setSellerSources([]);
    setSourceForm({ seller_product_id: null, unit_price: '', unit_conversion: '1', is_preferred: false });
    setFormData({
      name: '',
      category_id: '',
      image_url: '',
      unit: '',
      base_quantity: '1',
      package_unit: '',
      package_quantity: '1',
      unit_cost: '0',
      supplier_name: '',
      supplier_id: '',
      min_stock: '0',
      min_order: '0',
      current_stock: '0'
    });
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData({ ...formData, image_url: reader.result as string });
      };
      reader.readAsDataURL(file);
    }
  };

  // ── Supplier Products (seller-sources) ──
  const loadSellerSources = useCallback(async (ingredientId: number) => {
    try {
      const res = await fetchAPI(`/api/product-ingredients/${ingredientId}/seller-sources`);
      setSellerSources(res?.success && Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      console.error('Failed to load seller sources:', error);
      setSellerSources([]);
    }
  }, []);

  // 발주 카탈로그 (구매 가능한 공급업체 상품) — NewPurchaseOrderPage fetchCatalog 와 동일 소스
  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetchAPI('/api/supplier-catalog');
      setCatalog(res?.success && Array.isArray(res.data) ? res.data : []);
      setCatalogMeta(res?.meta && res.meta.truncated ? res.meta : null);
    } catch (error) {
      console.error('Failed to load supplier catalog:', error);
      setCatalog([]);
      setCatalogMeta(null);
    }
  }, []);

  // 매핑 추가 (POST). 성공 시 목록만 재조회 (success toast 없음).
  const handleAddSellerSource = async () => {
    if (!editingIngredient || !sourceForm.seller_product_id) return;
    const picked = catalog.find(c => c.id === sourceForm.seller_product_id);
    if (!picked) return;
    const price = parseFloat(sourceForm.unit_price);
    if (!(price >= 0)) {
      setInfoModal({ open: true, title: 'Unit Price Required', message: 'Enter a valid unit price (≥ 0).' });
      return;
    }
    try {
      setSavingSource(true);
      const res = await fetchAPI(`/api/product-ingredients/${editingIngredient.id}/seller-sources`, {
        method: 'POST',
        body: JSON.stringify({
          seller_type: picked.supplier?.seller_type || 'supplier',
          seller_entity_id: picked.supplier?.id ?? null,
          seller_product_id: picked.id,
          unit_price: price,
          unit_conversion: parseFloat(sourceForm.unit_conversion) || 1,
          is_preferred: sourceForm.is_preferred
        })
      });
      if (res?.success) {
        setSourceForm({ seller_product_id: null, unit_price: '', unit_conversion: '1', is_preferred: false });
        await loadSellerSources(editingIngredient.id);
      } else {
        setInfoModal({ open: true, title: 'Add Failed', message: res?.message || 'Failed to add supplier product.' });
      }
    } catch (error) {
      console.error('Failed to add seller source:', error);
      setInfoModal({ open: true, title: 'Add Failed', message: 'Failed to add supplier product. Please try again.' });
    } finally {
      setSavingSource(false);
    }
  };

  // 매핑 삭제 (DELETE). 성공 시 목록만 재조회.
  const handleDeleteSellerSource = async (mappingId: number) => {
    if (!editingIngredient) return;
    try {
      const res = await fetchAPI(`/api/product-ingredients/${editingIngredient.id}/seller-sources/${mappingId}`, {
        method: 'DELETE'
      });
      if (res?.success) {
        await loadSellerSources(editingIngredient.id);
      } else {
        setInfoModal({ open: true, title: 'Remove Failed', message: res?.message || 'Failed to remove supplier product.' });
      }
    } catch (error) {
      console.error('Failed to delete seller source:', error);
      setInfoModal({ open: true, title: 'Remove Failed', message: 'Failed to remove supplier product. Please try again.' });
    }
  };

  const handleSave = async (force = false) => {
    if (!formData.name.trim() || !formData.unit.trim()) {
      setInfoModal({ open: true, title: 'Required Fields', message: 'Name and Unit are required.' });
      return;
    }

    try {
      setSaving(true);
      const url = editingIngredient
        ? `/api/product-ingredients/${editingIngredient.id}`
        : '/api/product-ingredients';
      const method = editingIngredient ? 'PUT' : 'POST';

      // 직접 fetch — fetchAPI 는 실패 본문(비슷한 이름 후보)을 버린다
      const raw = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({
          ...(force ? { force: true } : {}),
          name: formData.name,
          category_id: formData.category_id ? parseInt(formData.category_id) : null,
          image_url: formData.image_url || null,
          unit: formData.unit,
          base_quantity: parseFloat(formData.base_quantity) || 1,
          // 기준단위를 안 고르면 취급단위와 같다는 뜻 — 서버·화면 모두 `package_unit ?? unit` 으로 읽는다
          package_unit: formData.package_unit || null,
          package_quantity: parseFloat(formData.package_quantity) || 1,
          ...(editingIngredient && formData.unit_cost === Number(editingIngredient.unit_cost).toFixed(2) ? {} : { unit_cost: parseFloat(formData.unit_cost) || 0 }),
          min_stock: parseFloat(formData.min_stock) || 0,
          min_order: parseFloat(formData.min_order) || 0,
          current_stock: parseFloat(formData.current_stock) || 0
        })
      });
      const response: any = await raw.json().catch(() => ({ success: false }));
      if (raw.status === 409 && (response?.error?.code === 'SIMILAR_EXISTS' || response?.code === 'SIMILAR_EXISTS')) {
        setSimilar({ open: true, candidates: candidatesFrom409(response) });
        return;
      }

      // 수정 창에서 재고 수량을 바꿨으면 장부가 남는 adjust-stock 으로 따로 반영(PUT 은 수량을 안 받는다 — 2026-10-08)
      if (response.success && editingIngredient
          && Math.round(((parseFloat(formData.current_stock) || 0) - (Number(editingIngredient.current_stock) || 0)) * 100) !== 0) {
        await fetchAPI(`/api/product-ingredients/${editingIngredient.id}/adjust-stock`, {
          method: 'POST',
          body: JSON.stringify({ new_quantity: parseFloat(formData.current_stock) || 0, transaction_type: 'adjustment', reason: 'Edited in stock item form' })
        });
      }

      if (response.success) {
        // 새로 만들었고 «저장 뒤 공급업체 상품» 을 골랐으면 그 창을 바로 연다(카드 버튼과 같은 창)
        const created = !editingIngredient && response?.data?.id ? response.data as Ingredient : null;
        const next = afterCreate;
        handleCloseModal();
        fetchData();
        if (created && next === 'connect') setPickSellerTarget(created);
        if (created && next === 'external') setExtTarget(created);
      } else {
        const err: any = response.error;
        setInfoModal({ open: true, title: 'Save Failed', message: (typeof err === 'string' ? err : err?.message) || response.message || 'Failed to save ingredient. Please try again.' });
      }
    } catch (error) {
      console.error('Failed to save ingredient:', error);
      setInfoModal({ open: true, title: 'Save Failed', message: 'Failed to save ingredient. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  // 활성/비활성 토글. 서버가 거울(브랜드 재료)까지 같이 따라오게 한다(F2 동기화).
  //   레시피가 쓰면 서버가 409 로 쓰는 레시피를 알려 준다 → 확인 창 → 확인하면 끈다(D86). fetchAPI 는 실패 본문을 버려 직접 읽는다.
  const [turnOffAsk, setTurnOffAsk] = useState<{ item: Ingredient; recipes: { name: string }[] } | null>(null);
  const handleToggleActive = async (ingredient: Ingredient, confirmed = false) => {
    setTogglingId(ingredient.id);
    const failed = (message: string) => setInfoModal({ open: true, title: t('ingredients:stock.toggleFailedTitle') as string, message });
    try {
      const res = await fetch(`/api/product-ingredients/${ingredient.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({ is_active: ingredient.is_active === false, ...(confirmed ? { confirm_in_recipes: true } : {}) })
      });
      const j = await res.json().catch(() => null);
      if (j?.success) await fetchData();
      else if (j?.error?.code === 'IN_USE_BY_RECIPES' && !confirmed) setTurnOffAsk({ item: ingredient, recipes: j.error.recipes || [] });
      else failed(t('ingredients:item.toggleFailedBody') as string);
    } catch {
      failed(t('ingredients:item.networkBody') as string);
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteClick = (ingredient: Ingredient) => {
    setDeleteConfirm({
      isOpen: true,
      ingredientId: ingredient.id,
      ingredientName: ingredient.name
    });
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirm.ingredientId) return;

    try {
      // ⚠ 공용 `fetchAPI` 는 실패 응답을 `new Error(...)` 로 바꿔 **본문을 버린다** — 사유가 객체(`error.uses`)면
      //   «[object Object]» 만 남아 «어디서 쓰는지» 를 보여줄 수 없다(2026-09-12 실브라우저에서 확인).
      //   공용 헬퍼는 전 화면이 쓰므로 건드리지 않고, 이 호출만 직접 받아 본문을 읽는다.
      const token = getAuthToken();
      const res = await fetch(`/api/product-ingredients/${deleteConfirm.ingredientId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      const response = await res.json().catch(() => ({ success: false }));

      if (response.success) {
        fetchData();
      } else if (response.error && Array.isArray(response.error.uses) && response.error.uses.length) {
        // 쓰는 곳이 남아 있다 — 문장 하나로 닫지 않고 목록 + «보러가기» 로 안내한다
        const blockedInfo = { open: true, name: deleteConfirm.ingredientName, uses: response.error.uses as IngredientUse[], id: deleteConfirm.ingredientId };
        if (blockedInfo.uses.length > 0 && blockedInfo.uses.every((u) => SWITCHABLE_USES.has(u.type))) openReplace(blockedInfo);
        else setDeleteBlocked(blockedInfo);
      } else {
        const err: any = response.error;
        setInfoModal({
          open: true,
          title: 'Delete Failed',
          message: (typeof err === 'string' ? err : err?.message) || 'Failed to delete ingredient. Please try again.'
        });
      }
    } catch (error) {
      console.error('Failed to delete ingredient:', error);
      setInfoModal({ open: true, title: 'Delete Failed', message: 'Failed to delete ingredient. Please try again.' });
    } finally {
      setDeleteConfirm({ isOpen: false, ingredientId: null, ingredientName: '' });
    }
  };

  const handleDeleteCancel = () => {
    setDeleteConfirm({ isOpen: false, ingredientId: null, ingredientName: '' });
  };

  const getStockStatus = (ingredient: Ingredient): 'normal' | 'low' | 'out' => {
    // 2026-09-01(Q5): 재고추적 스위치 제거 — 항상 재고 기준으로 본다
    if (ingredient.current_stock <= 0) return 'out';
    if (ingredient.current_stock <= ingredient.min_stock) return 'low';
    return 'normal';
  };

  // sortItems 의 제약(Item.category 는 문자열·숫자)과 우리 Ingredient(category 가 객체)가 어긋나
  // 결과 타입이 Item[] 으로 좁혀지고, 그 뒤 필드 접근이 전부 타입 오류가 된다(기존 부채).
  // 정렬 동작은 그대로 두고 **결과 타입만** 제자리로 돌린다 — 공용 부품을 건드리면 전 화면이 영향받는다.
  const filteredIngredients: Ingredient[] = sortItems(ingredients.filter(item => {
    // ⚠ `code`·`name` 이 비어 있을 수 있다 — 그때 `.toLowerCase()` 가 화면을 통째로 죽인다.
    //   2026-09-04 실제로 그랬다: 이관이 만든 재고아이템 35건에 code 가 없어 **검색창에 입력하는 순간**
    //   "Something went wrong" 이 떴다. 데이터는 채웠지만, 값이 비었다고 화면이 죽어서는 안 된다.
    const q = searchTerm.toLowerCase();
    const matchesSearch = String(item.name || '').toLowerCase().includes(q) ||
                         String(item.code || '').toLowerCase().includes(q);
    const matchesCategory = categoryFilter === 'all' ||
                           (item.category_id?.toString() === categoryFilter);
    return matchesSearch && matchesCategory;
  }) as any, sortKey) as unknown as Ingredient[];

  const filterCategories = [
    { id: 'all', name: 'All Categories' },
    ...categories.map(c => ({ id: c.id.toString(), name: c.name }))
  ];

  if (loading) {
    return (
      <EmptyState>
        <EmptyTitle>{'Loading...'}</EmptyTitle>
      </EmptyState>
    );
  }

  return (
    <>
      <ListControlsBar>
        <SearchInput
          type="text"
          placeholder={t('brand:ui.brandIngredients.searchPh')}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <FilterSelect
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          {filterCategories.map(cat => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </FilterSelect>
        <SortDropdown value={sortKey} onChange={setSortKey} />
        <div data-controls-trailing>
          <div style={{ display: 'flex', background: '#F1F4F8', borderRadius: '6px', padding: '2px' }}>
            <button onClick={() => { setViewMode('compact'); localStorage.setItem('brandIngredientsViewMode', 'compact'); }} style={{ padding: '5px 14px', minHeight: '32px', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', background: viewMode === 'compact' ? 'white' : 'transparent', color: viewMode === 'compact' ? '#0A2540' : '#4B5563', boxShadow: viewMode === 'compact' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none' }}>
              {t('brand:productRecipesTab.viewCompact')}
            </button>
            <button onClick={() => { setViewMode('image'); localStorage.setItem('brandIngredientsViewMode', 'image'); }} style={{ padding: '5px 14px', minHeight: '32px', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', background: viewMode === 'image' ? 'white' : 'transparent', color: viewMode === 'image' ? '#0A2540' : '#4B5563', boxShadow: viewMode === 'image' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none' }}>
              {t('brand:productRecipesTab.viewImage')}
            </button>
          </div>
          {canWrite && (<ThemedButton variant="primary" onClick={() => handleOpenModal()}>
            {t('brand:ui.brandIngredients.newItem')}
          </ThemedButton>)}
        </div>
      </ListControlsBar>

      {filteredIngredients.length === 0 ? (
        <EmptyState>
          <EmptyTitle>{'No ingredients found'}</EmptyTitle>
          <EmptyDescription>
            {searchTerm || categoryFilter !== 'all'
              ? 'Try adjusting your filters'
              : 'Add ingredients to use in your product recipes'}
          </EmptyDescription>
          {!searchTerm && categoryFilter === 'all' && (
            canWrite && <ThemedButton
              variant="primary"
              onClick={() => handleOpenModal()}
            >
              Create First Ingredient
            </ThemedButton>
          )}
        </EmptyState>
      ) : (
        <IngredientsGrid>
          {filteredIngredients.map(ingredient => (
            <IngredientCard key={ingredient.id} isActive={ingredient.is_active} onClick={() => {
              setDetailIngredient(ingredient);
              setShowDetailModal(true);
              setLinkedItems({ recipes: [], products: [] });
              const token = getAuthToken();
              fetch(`/api/product-ingredients/${ingredient.id}/usage`, {
                headers: { 'Authorization': `Bearer ${token}` }
              }).then(r => r.json()).then(data => {
                if (data.success) setLinkedItems(data.data);
              }).catch(() => {});
            }}>
              {viewMode === 'image' && ingredient.image_url && (
                <IngredientImageContainer>
                  <IngredientImage src={ingredient.image_url} alt={ingredient.name} />
                </IngredientImageContainer>
              )}
              <IngredientHeader>
                <div>
                  <IngredientName>
                    {ingredient.name}
                  </IngredientName>
                  <IngredientCategoryBadge>
                    {ingredient.category?.emoji} {ingredient.category?.name || t('common:statusExtra.uncategorized')}
                  </IngredientCategoryBadge>
                </div>
              </IngredientHeader>

              <IngredientInfo>
                {/* 단위 다섯 칸 — docs/TRADE_STRUCTURE.md §2-2.
                    `1 pack = 2000 g · RM 93 / pack (RM 0.0465 / g)` 한 줄로 보여준다.
                    기준단위가 아직 안 채워진 행(사람이 정할 것)은 취급단위로 폴백하고 '미확정' 을 붙인다. */}
                <InfoRow>
                  <InfoLabel>{t('brand:productIngredientsTab.pricePerPackage')}</InfoLabel>
                  <InfoValue>{formatCurrency(Number(ingredient.unit_cost), selectedCurrency)}</InfoValue>
                </InfoRow>
                {(() => {
                  const baseQty = Number(ingredient.base_quantity || 1);
                  const pending = !ingredient.package_unit;
                  const perUsage = baseQty > 0 ? Number(ingredient.unit_cost) / baseQty : null;
                  return (
                    <InfoRow>
                      <InfoLabel>{t('brand:productIngredientsTab.baseQty')}</InfoLabel>
                      <InfoValue>
                        {/* 규격 한 줄 «2000 g/pack» — 판매 상품·발주와 같은 함수 (2026-09-11 Irene 「모든 아이템 정보에 다 똑같이」) */}
                        {/* 공급업체 1곳이면 «1 kg = 1,000 g»(구매 기준 · 2026-12-12 Fable 설계) */}
                        {buyBasisSpecText(buyBasisOf(ingredient, ingredient.sellers)) || stockSpecLabel(ingredient)}
                        {pending && <span style={{ color: '#9CA3AF', marginLeft: 6 }}>({t('brand:productIngredientsTab.pendingSpec')})</span>}
                        {perUsage != null && perUsage > 0 && (
                          <span style={{ color: '#6B7280', marginLeft: 6 }}>
                            · {formatCurrency(perUsage, selectedCurrency)} / {ingredient.unit}
                          </span>
                        )}
                      </InfoValue>
                    </InfoRow>
                  );
                })()}
                {/* 발주처(seller) 연결 — 재고 품목 ↔ 공급업체 상품 매핑(읽기전용). seller-source 섹션에서 관리. */}
                {(() => {
                  const sellers = Array.isArray(ingredient.sellers) ? ingredient.sellers : [];
                  if (sellers.length === 0) return null;
                  return (
                    <InfoRow>
                      <InfoLabel>{'Sellers'}</InfoLabel>
                      <InfoValue style={{ display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'flex-end' }}>
                        {sellers.map(s => (
                          <span key={s.id} style={{
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                            padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 600,
                            background: s.seller_type === 'brand' ? '#EDE9FE' : s.seller_type === 'foodcourt' ? '#FCE7F3' : '#DCFCE7',
                            color: s.seller_type === 'brand' ? '#6D28D9' : s.seller_type === 'foodcourt' ? '#9D174D' : '#166534'
                          }}>
                            {s.seller_type === 'brand' ? 'BRAND' : s.seller_type === 'foodcourt' ? 'FC' : 'SUP'}
                            {s.seller_name ? ` · ${s.seller_name}` : ''}
                            {s.seller_product_name ? ` · ${s.seller_product_name}` : ''}
                            {s.seller_product_sku ? ` · SKU: ${s.seller_product_sku}` : ''}
                            {s.seller_unit ? ` · ${sellerSpecLabel(s)}` : ''}
                            {s.unit_price != null ? ` · ${formatCurrency(Number(s.unit_price), selectedCurrency)}` : ''}
                          </span>
                        ))}
                        {sellers.map(s => {
                          const check = linkSizeCheckText(s, ingredient.unit);
                          return check ? (
                            <DataTableStatus key={`size-${s.id}`} variant="warning" data-testid={`link-size-check-${s.id}`}>
                              {check} · {t('brand:productIngredientsTab.packSizeNeedsConfirm', '확인 필요')}
                            </DataTableStatus>
                          ) : null;
                        })}
                      </InfoValue>
                    </InfoRow>
                  );
                })()}
                {ingredient.code && (
                  <InfoRow>
                    <InfoLabel>{t('brand:productIngredientsTab.code')}</InfoLabel>
                    <InfoValue>{ingredient.code}</InfoValue>
                  </InfoRow>
                )}
                {/* 등록일 — 스톡아이템 관리용(2026-10-23 Irene «스톡아이템 리스트에 등록한 날짜로 알려줘 … 모든 역할에»). 매장 타임존 기준. */}
                {ingredient.created_at && (
                  <InfoRow>
                    <InfoLabel>{t('ingredients:stock.addedOn', 'Added on')}</InfoLabel>
                    <InfoValue>{formatDate(ingredient.created_at, operationSettings?.timeZone)}</InfoValue>
                  </InfoRow>
                )}
                {/* 이 재고아이템을 쓰는 레시피 — 프로덕트 레시피 + (거울 경유) 브랜드 레시피
                    (2026-09-12 · Irene 「스톡아이템에 연결된 프로덕트레시피와 연결된 브랜드레시피를 다 표시되게 해줘」).
                    지우려 할 때만 알려 주면 늦다 — 같은 재료로 바꿔 끼우려면 «어디서 쓰는지» 가 먼저다. */}
                {Array.isArray((ingredient as any).used_in_recipes) && (ingredient as any).used_in_recipes.length > 0 && (
                  <InfoRow>
                    <InfoLabel>{t('brand:productIngredientsTab.usedInRecipes', 'Recipes')}</InfoLabel>
                    <InfoValue style={{ display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'flex-end' }}>
                      {(ingredient as any).used_in_recipes.map((u: IngredientUse) => (
                        <span
                          key={`${u.type}-${u.id}`}
                          role="button"
                          onClick={(e: React.MouseEvent) => {
                            e.stopPropagation();
                            navigate(u.type === 'brand_recipe'
                              ? `/pos/recipes?brandId=${u.brandId ?? ''}&search=${encodeURIComponent(u.name || '')}`
                              : `/pos/brand-product-recipes?search=${encodeURIComponent(u.name || '')}`);
                          }}
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer',
                            padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 600,
                            background: u.type === 'brand_recipe' ? '#EDE9FE' : '#E0F2FE',
                            color: u.type === 'brand_recipe' ? '#6D28D9' : '#075985'
                          }}
                        >
                          {u.type === 'brand_recipe'
                            ? t('brand:productIngredientsTab.useBrandRecipe', 'Brand recipe')
                            : t('brand:productIngredientsTab.useProductRecipe', 'Product recipe')}
                          {u.name ? ` · ${u.name}` : ''}
                        </span>
                      ))}
                    </InfoValue>
                  </InfoRow>
                )}
                <InfoRow>
                  <InfoLabel>{t('brand:productIngredientsTab.stock')}</InfoLabel>
                  <StockBadge status={getStockStatus(ingredient)}>
                    {ingredient.current_stock} {ingredient.unit}
                    {/* 포장 환산은 기준양이 실제로 다를 때만 (1 pack = 1 g 같은 무의미한 괄호를 안 띄운다) */}
                    {ingredient.package_unit && Number(ingredient.base_quantity) > 1 && (
                      <span style={{ opacity: 0.7 }}>
                        {' '}({(Number(ingredient.current_stock) / Number(ingredient.base_quantity) * Number(ingredient.package_quantity || 1)).toFixed(2)} {ingredient.package_unit})
                      </span>
                    )}
                  </StockBadge>
                </InfoRow>
              </IngredientInfo>


              <IngredientActions>
                {canWrite && (<ActionRow>
                  <ActionButton
                    variant="secondary"
                    onClick={(e: React.MouseEvent) => { e.stopPropagation(); handleOpenModal(ingredient); }}
                  >
                    {t('common:button.edit')}
                  </ActionButton>
                  {/* 활성/비활성 — 2026-09-04 신설. 그전에는 화면에 이 버튼이 없어
                      **꺼진 재고아이템을 되살릴 방법이 아예 없었다**
                      (Irene: "활성/비활성 버튼도 없고만 어디서 하라는 거야?").
                      끄기는 삭제가 아니다 — 레시피·발주 이력이 붙어 있어 지울 수 없는 것을 목록에서 내리는 것. */}
                  <ActionButton
                    variant="secondary"
                    disabled={togglingId === ingredient.id}
                    data-testid={`stock-toggle-${ingredient.id}`}
                    onClick={(e: React.MouseEvent) => { e.stopPropagation(); handleToggleActive(ingredient); }}
                  >
                    {togglingId === ingredient.id
                      ? '…'
                      : (ingredient.is_active === false ? t('brand:categoryTabCommon.activate') : t('brand:categoryTabCommon.deactivate'))}
                  </ActionButton>
                  <ActionButton
                    variant="danger"
                    onClick={(e: React.MouseEvent) => { e.stopPropagation(); handleDeleteClick(ingredient); }}
                  >
                    {t('common:button.delete')}
                  </ActionButton>
                </ActionRow>)}
                <ActionRow>
                  {/* 솔루션 미가입 외부공급업체 상품으로 등록 — RA 재료 화면과 같은 부품 */}
                  {/* 있는 상품 «고르기» 와 없는 상품 «만들어 연결» 은 다른 일이라 버튼도 둘이다.
                      예전엔 «External supplier» 하나뿐이라, 이름은 업체 등록처럼 읽히는데 실제로는
                      상품을 만들어 연결하는 것이었다(2026-09-15 Irene 「공급업체 상품연결이 떠야 하는 거 아니야?」). */}
                  {canWrite && (<ActionButton
                    variant="secondary"
                    onClick={(e: React.MouseEvent) => { e.stopPropagation(); setPickSellerTarget(ingredient); }}
                  >
                    {t('ingredients:stock.pickSellerProduct', { defaultValue: 'Link supplier product' })}
                  </ActionButton>)}
                  {canWrite && (<ActionButton
                    variant="secondary"
                    onClick={(e: React.MouseEvent) => { e.stopPropagation(); setExtTarget(ingredient); }}
                  >
                    {t('ingredients:stock.createSellerProduct', { defaultValue: 'Create supplier product' })}
                  </ActionButton>)}
                  {/* 그대로 파는 물건이면 브랜드 프로덕트로도 등록 — 재고는 이 아이템 한 곳에만 남는다.
                      이미 붙은 프로덕트가 있으면 버튼 대신 그 사실을 보여준다 — 예전엔 계속 떠서
                      누르면 같은 이름 프로덕트가 하나 더 생겼다(2026-09-15 실측). */}
                  {ingredient.sold_as_product ? (
                    <span style={{ fontSize: 12, color: '#4B5563', alignSelf: 'center' }}>
                      {t('ingredients:stock.alreadyProduct', { defaultValue: 'Sold as' })}: {ingredient.sold_as_product.name}
                    </span>
                  ) : (
                    canWrite && <ActionButton
                      variant="secondary"
                      onClick={(e: React.MouseEvent) => { e.stopPropagation(); setSellAsProductTarget(ingredient); }}
                    >
                      {t('ingredients:stock.alsoSellAsProduct', { defaultValue: 'Also sell as product' })}
                    </ActionButton>
                  )}
                </ActionRow>
              </IngredientActions>
            </IngredientCard>
          ))}
        </IngredientsGrid>
      )}

      {/* 경로② — 이 재고를 외부공급업체 상품으로 등록 (RA 재료 화면과 같은 공유 부품) */}
      <ConnectSellerModal
        open={!!pickSellerTarget}
        ingredient={pickSellerTarget ? { id: pickSellerTarget.id, name: pickSellerTarget.name, unit: pickSellerTarget.unit } : null}
        targetKind="product_ingredient"
        buyerApiBase={brandId ? `/api/brands/${brandId}` : '/api/brands/0'}
        buyerScopeQS={brandId ? `?entity_type=brand&entity_id=${brandId}` : ''}
        onClose={() => setPickSellerTarget(null)}
        onConnected={() => { setPickSellerTarget(null); fetchData(); }}
      />
      <RegisterExternalSupplierModal
        target={extTarget ? { id: extTarget.id, name: extTarget.name, unit: extTarget.unit, base_quantity: (extTarget as any).base_quantity, package_unit: (extTarget as any).package_unit, package_quantity: (extTarget as any).package_quantity } : null}
        targetKind="product_ingredient"
        buyerApiBase={brandId ? `/api/brands/${brandId}` : ''}
        buyerScopeQS={brandId ? `?entity_type=brand&entity_id=${brandId}` : ''}
        onClose={() => setExtTarget(null)}
        onRegistered={() => { fetchData(); }}
      />
      {/* 경로③ — 그대로 파는 브랜드 프로덕트로도 등록 (판매가 필수 · 서버가 재고 ×1 레시피 생성) */}
      <RegisterAsProductModal
        target={sellAsProductTarget ? { id: sellAsProductTarget.id, name: sellAsProductTarget.name, unit: sellAsProductTarget.unit } : null}
        endpoint={sellAsProductTarget ? `/api/product-ingredients/${sellAsProductTarget.id}/register-as-product` : ''}
        brandId={brandId ?? null}
        onClose={() => setSellAsProductTarget(null)}
        onRegistered={() => { fetchData(); }}
      />

      <Modal
        isOpen={showModal}
        onClose={handleCloseModal}
        title={editingIngredient ? 'Edit Stock Item' : 'New Stock Item'}
        size="medium"
      >
        <form onSubmit={(e) => { e.preventDefault(); handleSave(); }} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <ImageUploadDropzone
            value={formData.image_url || ''}
            onChange={(url) => setFormData({ ...formData, image_url: url })}
            label="Image"
            helpText="Drag & drop or click to upload (auto-compressed)"
          />

          <UIFormRow>
            <UIFormGroup>
              <FormLabel>{t('brand:productIngredientsTab.stockItemName')} *</FormLabel>
              <FormInput
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g., Chicken Breast"
                required
              />
            </UIFormGroup>
            <UIFormGroup>
              <FormLabel>{'Category'}</FormLabel>
              <FormSelect
                value={formData.category_id}
                onChange={(e) => setFormData({ ...formData, category_id: e.target.value })}
              >
                <option value="">{'Select category...'}</option>
                {categories.map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {cat.emoji} {cat.name}
                  </option>
                ))}
              </FormSelect>
            </UIFormGroup>
          </UIFormRow>

          {/* 단위 다섯 칸 (docs/TRADE_STRUCTURE.md §2-2) — 취급단위·취급 기준숫자 / 기준단위·기준양 / 가격 */}
          <div style={{ fontSize: 12, color: '#6B7280', margin: '4px 0 8px' }}>
            {t('brand:productIngredientsTab.unitHelp')}
          </div>
          <UIFormRow>
            <UIFormGroup>
              <FormLabel>{t('brand:productIngredientsTab.baseQty')} *</FormLabel>
              <FormInput
                type="number"
                step="0.01"
                min="0.01"
                value={formData.base_quantity}
                onChange={(e) => setFormData({ ...formData, base_quantity: e.target.value })}
                placeholder="1"
                required
              />
            </UIFormGroup>
            <UIFormGroup>
              <FormLabel>{t('brand:productIngredientsTab.usageUnit')} *</FormLabel>
              <FormSelect
                value={formData.unit}
                onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                required
              >
                <option value="">{t('brand:productIngredientsTab.selectUnit')}</option>
                <option value="kg">kg</option>
                <option value="g">g</option>
                <option value="L">L</option>
                <option value="ml">ml</option>
                <option value="piece">piece</option>
                <option value="pack">pack</option>
                <option value="can">can</option>
                <option value="bottle">bottle</option>
              </FormSelect>
            </UIFormGroup>
          </UIFormRow>

          <UIFormRow>
            <UIFormGroup>
              <FormLabel>{t('brand:productIngredientsTab.packageQty')}</FormLabel>
              <FormInput
                type="number"
                step="0.01"
                min="0.01"
                value={formData.package_quantity}
                onChange={(e) => setFormData({ ...formData, package_quantity: e.target.value })}
                placeholder="1"
              />
            </UIFormGroup>
            <UIFormGroup>
              <FormLabel>{t('brand:productIngredientsTab.packageUnit')}</FormLabel>
              <FormSelect
                value={formData.package_unit}
                onChange={(e) => setFormData({ ...formData, package_unit: e.target.value })}
              >
                <option value="">{t('brand:productIngredientsTab.selectUnit')}</option>
                {/* 포장 종류 전부 — 판매 상품 폼 제안 목록과 같은 어휘(서버 ENUM utils/stockUnits.js, 2026-10-15 Irene «카톤도 … 팩킹 종류 다») */}
                {withCurrentUnit(PACKAGE_UNIT_SUGGESTIONS, formData.package_unit).map((u) => <option key={u} value={u}>{u}</option>)}
              </FormSelect>
            </UIFormGroup>
          </UIFormRow>

          <UIFormRow>
            <UIFormGroup>
              <FormLabel>{t('brand:productIngredientsTab.pricePerPackage')} ({getCurrencySymbol(selectedCurrency)}) *</FormLabel>
              <FormInput
                type="number"
                step="0.01"
                min="0"
                value={formData.unit_cost}
                onChange={(e) => setFormData({ ...formData, unit_cost: e.target.value })}
                placeholder="0.00"
                required
              />
              {/* 기준숫자만 고치면 서버가 원가를 새 기준에 맞춘다(services/costSync.saveWithSpecCost) */}
              {editingIngredient && Number(editingIngredient.unit_cost) > 0
                && formData.unit_cost === Number(editingIngredient.unit_cost).toFixed(2)
                && parseFloat(formData.base_quantity) > 0 && parseFloat(formData.base_quantity) !== Number(editingIngredient.base_quantity || 1) && (
                <div style={{ fontSize: 12, color: '#B45309', marginTop: 4 }}>{t('brand:productIngredientsTab.costFollowsBase', { unit: formData.unit })}</div>
              )}
            </UIFormGroup>
            <UIFormGroup>
              <FormLabel>{t('brand:productIngredientsTab.minStock')}</FormLabel>
              <FormInput
                type="number"
                value={formData.min_stock}
                onChange={(e) => setFormData({ ...formData, min_stock: e.target.value })}
                placeholder="0"
              />
            </UIFormGroup>
          </UIFormRow>

          {/* Supplier Products (발주 연결) — 기존 아이템 편집 시에만. 매핑이 있어야 발주(PO)에서 주문 가능. */}
          {editingIngredient && (
            <div style={{ borderTop: '1px solid #E5E7EB', paddingTop: '16px' }}>
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540', marginBottom: '4px' }}>
                Supplier Products
              </div>
              <div style={{ fontSize: '12px', color: '#6B7280', marginBottom: '12px' }}>
                Map this item to a supplier's catalog product so you can order it on a purchase order.
              </div>

              {sellerSources.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
                  {sellerSources.map(src => {
                    const cat = catalog.find(c => c.id === src.seller_product_id && (c.supplier?.seller_type || 'supplier') === src.seller_type);
                    const sellerName = cat?.supplier?.name || (src.seller_type === 'system_admin' ? 'System Admin' : 'Supplier');
                    return (
                      <div key={src.id} style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
                        padding: '10px 12px', background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: '8px'
                      }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '13px', fontWeight: 600, color: '#0A2540' }}>{sellerName}</span>
                            {src.is_preferred && (
                              <span style={{ fontSize: '10px', fontWeight: 700, color: '#166534', background: '#DCFCE7', padding: '2px 8px', borderRadius: '999px' }}>
                                PREFERRED
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>
                            {src.seller_product_name || cat?.name || `Product #${src.seller_product_id}`}
                            {src.seller_product_sku ? ` · SKU: ${src.seller_product_sku}` : ''}
                            {src.seller_unit ? ` · ${sellerSpecLabel(src)}` : ''}
                            {' · '}{formatCurrency(Number(src.unit_price), selectedCurrency)}
                            {/* 「×24」 대신 「1 box → 24 piece」 — 읽으면 뜻이 바로 보인다(2026-09-17) */}
                            {src.seller_unit && editingIngredient?.unit
                              ? ` · 1 ${sellerOrderUnitOf(src, editingIngredient.unit)} → ${Number(src.unit_conversion ?? 1)} ${editingIngredient.unit}`
                              : ''}
                            {src.conversion_status === 'needs_confirm' && (
                              <span style={{ color: '#B45309', fontWeight: 700 }}>
                                {` · ${t('brand:productIngredientsTab.packSizeNeedsConfirm', '확인 필요')}`}
                              </span>
                            )}
                          </div>
                        </div>
                        {src.seller_unit && editingIngredient?.unit && (
                          <IconButton
                            type="button"
                            variant="edit"
                            onClick={() => setPackSizeTarget({
                              id: src.id,
                              sellerName,
                              sellerProductName: src.seller_product_name,
                              sellerUnit: sellerOrderUnitOf(src, editingIngredient.unit),
                              stockUnit: editingIngredient.unit,
                              value: Number(src.unit_conversion ?? 1),
                              suggested: src.conversion_suggested ?? null,
                            })}
                            title={t('brand:productIngredientsTab.packSizeEdit', '받으면 재고가 얼마나 느는지 고치기') as string}
                            aria-label={t('brand:productIngredientsTab.packSizeEdit', '받으면 재고가 얼마나 느는지 고치기') as string}
                          >
                            ✎
                          </IconButton>
                        )}
                        <IconButton
                          type="button"
                          variant="delete"
                          onClick={() => handleDeleteSellerSource(src.id)}
                          title="Remove supplier product"
                          aria-label="Remove supplier product"
                        >
                          ✕
                        </IconButton>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ fontSize: '13px', color: '#6B7280', marginBottom: '16px' }}>
                  No supplier product linked yet.
                </div>
              )}

              <div style={{ background: '#F4F6F9', borderRadius: '8px', padding: '12px' }}>
                <UIFormGroup>
                  <FormLabel>Add supplier product</FormLabel>
                  {catalogMeta && (
                    <div style={{ fontSize: '12px', color: '#B45309', marginBottom: '6px' }}>
                      {t('brand:productIngredients.catalogTruncated', {
                        shown: catalogMeta.shown, total: catalogMeta.total,
                        defaultValue: '{{shown}} of {{total}} products loaded — older items are not in this list yet.'
                      })}
                    </div>
                  )}
                  <SearchableSelect
                    options={catalog.map(c => ({
                      value: c.id,
                      label: c.name,
                      subLabel: [c.supplier?.name, c.sku ? `SKU: ${c.sku}` : null, c.unit ? c.unit : null].filter(Boolean).join(' · ') || undefined
                    }))}
                    value={sourceForm.seller_product_id}
                    onChange={(val) => {
                      const picked = catalog.find(c => c.id === val);
                      setSourceForm(prev => ({
                        ...prev,
                        seller_product_id: (val as number) || null,
                        // 카탈로그 단가를 기본 unit_price 로 prefill (편집 가능)
                        unit_price: picked ? String(picked.unit_price ?? '') : prev.unit_price
                      }));
                    }}
                    placeholder="Search catalog products..."
                    noOptionsMessage="No catalog products found"
                  />
                </UIFormGroup>

                <UIFormRow style={{ marginTop: '12px' }}>
                  <UIFormGroup>
                    <FormLabel>Unit Price ({getCurrencySymbol(selectedCurrency)})</FormLabel>
                    <FormInput
                      type="number"
                      step="0.01"
                      min="0"
                      value={sourceForm.unit_price}
                      onChange={(e) => setSourceForm(prev => ({ ...prev, unit_price: e.target.value }))}
                      placeholder="0.00"
                    />
                  </UIFormGroup>
                  <UIFormGroup>
                    <FormLabel>{t('brand:productIngredientsTab.unitConversion')}</FormLabel>
                    <FormInput
                      type="number"
                      step="0.001"
                      min="0.001"
                      value={sourceForm.unit_conversion}
                      onChange={(e) => setSourceForm(prev => ({ ...prev, unit_conversion: e.target.value }))}
                      placeholder="1"
                    />
                  </UIFormGroup>
                </UIFormRow>

                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', fontSize: '13px', color: '#0A2540', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={sourceForm.is_preferred}
                    onChange={(e) => setSourceForm(prev => ({ ...prev, is_preferred: e.target.checked }))}
                    style={{ margin: 0 }}
                  />
                  Preferred supplier for this item
                </label>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
                  <ModalButton
                    type="button"
                    variant="primary"
                    onClick={handleAddSellerSource}
                    disabled={savingSource || !sourceForm.seller_product_id}
                  >
                    {savingSource ? 'Adding...' : 'Add supplier product'}
                  </ModalButton>
                </div>
              </div>
            </div>
          )}

          {/* 새로 만들 때도 공급업체 상품 연결·등록을 고른다(2026-11-10 Irene «스톡아이템에서도 공급업체 상품으로 등록하게 해줘.
              서로 상호 등록 가능하게») — 공급업체 쪽 «Add to my items» 의 거울. 새 경로 없음: 저장 뒤 카드의 같은 창을 바로 연다. */}
          {!editingIngredient && (
            <div style={{ borderTop: '1px solid #E5E7EB', paddingTop: '16px' }}>
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#0A2540', marginBottom: '8px' }}>
                {t('ingredients:stock.afterCreateTitle', 'Supplier product')}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {([
                  ['connect', t('ingredients:stock.pickSellerProduct', { defaultValue: 'Link supplier product' })],
                  ['external', t('ingredients:stock.createSellerProduct', { defaultValue: 'Create supplier product' })],
                ] as const).map(([key, label]) => {
                  const on = afterCreate === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setAfterCreate(on ? null : key)}
                      style={{
                        padding: '6px 12px', borderRadius: 6,
                        background: on ? '#EEF2FF' : '#fff',
                        border: `1px solid ${on ? '#635BFF' : '#C7CED6'}`,
                        color: on ? '#3730A3' : '#4B5563',
                        fontSize: 13, fontWeight: 600, cursor: 'pointer'
                      }}
                    >
                      {on ? '✓ ' : ''}{label}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: 12, color: '#4B5563', marginTop: 6 }}>
                {t('ingredients:stock.afterCreateHint', 'Pick one — it opens right after the stock item is saved.')}
              </div>
            </div>
          )}

          <ButtonGroup>
            <ModalButton type="button" variant="secondary" onClick={handleCloseModal}>
              Cancel
            </ModalButton>
            <ModalButton type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : (editingIngredient ? 'Update Stock Item' : 'Create Stock Item')}
            </ModalButton>
          </ButtonGroup>
        </form>
      </Modal>

      <ConfirmModal
        isOpen={deleteConfirm.isOpen}
        title="Delete Ingredient"
        message={`Are you sure you want to delete "${deleteConfirm.ingredientName}"? This action cannot be undone.`}
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
        confirmText="Delete"
        cancelText="Cancel"
        type="danger"
      />

      {/* Detail Modal */}
      {showDetailModal && detailIngredient && (
        <Modal isOpen={showDetailModal} onClose={() => setShowDetailModal(false)} title={detailIngredient.name} size="medium">
          {detailIngredient.image_url && (
            <div style={{ width: '100%', aspectRatio: '300/180', borderRadius: '8px', overflow: 'hidden', marginBottom: '16px', background: '#F4F6F9' }}>
              <img src={detailIngredient.image_url} alt={detailIngredient.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#635BFF', background: '#F0F4FF', padding: '3px 8px', borderRadius: '4px' }}>
              {detailIngredient.category_name || t('common:statusExtra.uncategorized')}
            </span>
          </div>

          <div style={{ fontSize: '16px', fontWeight: 600, color: '#0A2540', marginBottom: '16px' }}>
            Unit Cost: {Number(detailIngredient.unit_cost).toFixed(2)} / {detailIngredient.unit}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', marginBottom: '16px' }}>
            <div style={{ padding: '10px', background: '#F9FAFB', borderRadius: '8px', textAlign: 'center' }}>
              <div style={{ fontSize: '11px', color: '#4B5563', marginBottom: '3px' }}>{'Base Qty'}</div>
              <div style={{ fontSize: '14px', fontWeight: 600 }}>{Number(detailIngredient.base_quantity || 1)} {detailIngredient.unit}</div>
            </div>
            <div style={{ padding: '10px', background: '#F9FAFB', borderRadius: '8px', textAlign: 'center' }}>
              <div style={{ fontSize: '11px', color: '#4B5563', marginBottom: '3px' }}>{'Current Stock'}</div>
              <div style={{ fontSize: '14px', fontWeight: 600 }}>{`${Number(detailIngredient.current_stock || 0).toFixed(1)} ${detailIngredient.unit}`}</div>
            </div>
            <div style={{ padding: '10px', background: '#F9FAFB', borderRadius: '8px', textAlign: 'center' }}>
              <div style={{ fontSize: '11px', color: '#4B5563', marginBottom: '3px' }}>{'Min Stock'}</div>
              <div style={{ fontSize: '14px', fontWeight: 600 }}>{`${Number(detailIngredient.min_stock || 0)} ${detailIngredient.unit}`}</div>
            </div>
          </div>

          {detailIngredient.supplier_name && (
            <div style={{ marginBottom: '16px', fontSize: '13px', color: '#4B5563' }}>
              Supplier: <span style={{ color: '#0A2540', fontWeight: 500 }}>{detailIngredient.supplier_name}</span>
            </div>
          )}

          {/* Connected recipes/products */}
          <div style={{ padding: '12px', background: '#F0F4FF', borderRadius: '8px', border: '1px solid #DBEAFE', marginBottom: '16px' }}>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#1E40AF', marginBottom: '8px' }}>{'Used In'}</div>
            {linkedItems.recipes.length === 0 && linkedItems.products.length === 0 ? (
              <div style={{ fontSize: '13px', color: '#4B5563' }}>{'Not linked to any recipe or product yet.'}</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {linkedItems.recipes.map((r: any) => (
                  <div key={'r' + r.id} style={{ fontSize: '13px', color: '#1E40AF' }}>
                    <span style={{ fontSize: '11px', background: '#EFF6FF', padding: '1px 6px', borderRadius: '3px', marginRight: '6px' }}>{'Recipe'}</span>
                    {r.name}
                  </div>
                ))}
                {linkedItems.products.map((p: any) => (
                  <div key={'p' + p.id} style={{ fontSize: '13px', color: '#059669' }}>
                    <span style={{ fontSize: '11px', background: '#ECFDF5', padding: '1px 6px', borderRadius: '3px', marginRight: '6px' }}>{'Product'}</span>
                    {p.name}
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* 레시피가 쓰는 재고아이템 끄기 — 쓰는 레시피를 보여 주고 확인하면 끈다 (2027-01-02 D86) */}
      <ConfirmModal
        isOpen={turnOffAsk !== null}
        title={t('ingredients:stock.turnOffTitle') as string}
        message={turnOffAsk ? t('ingredients:stock.turnOffInRecipes', { name: turnOffAsk.item.name, recipes: recipeNameLines(turnOffAsk.recipes, t) }) as string : ''}
        onConfirm={() => { const item = turnOffAsk?.item; setTurnOffAsk(null); if (item) handleToggleActive(item, true); }}
        onCancel={() => setTurnOffAsk(null)}
        confirmText={t('ingredients:stock.deactivate') as string}
        cancelText={t('common:cancel') as string}
        type="warning"
      />
      <ConfirmModal
        isOpen={infoModal.open}
        title={infoModal.title}
        message={infoModal.message}
        onConfirm={() => setInfoModal({ open: false, title: '', message: '' })}
        onCancel={() => setInfoModal({ open: false, title: '', message: '' })}
        confirmText="OK"
        type="info"
        singleButton
      />

      {/* 지울 수 없을 때 — 사유만 말하지 않고 «어디서 쓰는지» 를 보여주고 그 자리로 보낸다
          (2026-09-12 · Irene 「연결 끊고 지울건지 아니면 연결된 레시피 보러가기 할 수 있게 안내해줘야해」).
          레시피 줄을 여기서 대신 지우지는 않는다 — 남의 브랜드 레시피를 건드리는 되돌리기 어려운 일이라 그 화면에서 하게 한다. */}
      <Modal
        isOpen={deleteBlocked.open}
        onClose={() => setDeleteBlocked({ open: false, name: '', uses: [] })}
        title={t('brand:productIngredientsTab.deleteBlockedTitle', 'Still in use — cannot delete')}
        size="small"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ fontSize: '13px', color: '#4B5563', lineHeight: 1.6 }}>
            {t('brand:productIngredientsTab.deleteBlockedIntro', '"{{name}}" is still used in the places below. Open each one and remove it there, then delete this stock item.', { name: deleteBlocked.name })}
          </div>
          {deleteBlocked.uses.some((u) => SWITCHABLE_USES.has(u.type)) && (
            <div style={{ fontSize: '12px', color: '#B45309', lineHeight: 1.6 }}>
              {t('brand:productIngredientsTab.deleteBlockedMixedNote', 'Recipes and options can be switched to another item in one go — clear the other places first, then delete again.')}
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {deleteBlocked.uses.map((u, i) => {
              const label = labelOfUse(u);
              const target = u.type === 'brand_recipe'
                ? `/pos/recipes?brandId=${u.brandId ?? u.mirrorBrandId ?? ''}&search=${encodeURIComponent(u.name || '')}`
                : u.type === 'product_recipe' ? `/pos/brand-product-recipes?search=${encodeURIComponent(u.name || '')}`
                : u.type === 'product_option' ? `/pos/brand-products?search=${encodeURIComponent(u.name || '')}`
                : u.type === 'brand_product_direct' ? `/pos/brand-products?search=${encodeURIComponent(u.name || '')}`
                : u.type === 'purchase_order' ? `/pos/purchase-orders/${u.id}`
                : u.type === 'store_stock' && u.restaurantId ? `/restaurant/${u.restaurantId}/inventory`
                : u.type === 'seller_link' && u.restaurantId ? `/restaurant/${u.restaurantId}/ingredients`
                : u.type === 'menu_direct' && u.restaurantId ? `/restaurant/${u.restaurantId}/menu`
                : null;
              // 두 번째 줄 — 그 자리에서 무엇을 해야 하는지가 보이게(2026-10-09 Fable 판정 §5-B).
              //   «Shared copy in another brand» 는 다른 브랜드의 사본 레시피일 때만 맞는 말이다 — 매장 재고 줄에 붙이던 것은 틀린 안내였다.
              const note = u.type === 'store_stock'
                ? t('brand:productIngredientsTab.useStoreStockNote', '{{store}} · stock {{stock}} {{unit}} — count it to 0 there first', { store: u.name || `#${u.restaurantId}`, stock: u.stock ?? 0, unit: u.unit || '' })
                : u.type === 'seller_link'
                  ? t('brand:productIngredientsTab.useStoreSellerLinkNote', 'The store can remove this link on its stock items screen')
                : u.type === 'purchase_order'
                  ? t('brand:productIngredientsTab.usePurchaseOrderNote', 'Order history is kept — use Deactivate instead of Delete')
                : u.type === 'menu_direct'
                  ? (u.restaurantName || null)
                : u.type === 'brand_recipe' && u.mirrorBrandId != null && Number(u.mirrorBrandId) !== Number(brandId)
                  ? t('brand:productIngredientsTab.useSharedNote', 'Shared copy in another brand')
                : null;
              const title = u.type === 'store_stock' || u.type === 'seller_link' ? (u.name || `#${u.restaurantId}`) : (u.name || `#${u.id}`);
              return (
                <div key={`${u.type}-${u.id}-${i}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', border: '1px solid #C7CED6', borderRadius: '6px', padding: '10px 12px' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '11px', color: '#6B7280' }}>{label}</div>
                    <div style={{ fontSize: '13px', color: '#0A2540', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {title}
                    </div>
                    {note && (
                      <div style={{ fontSize: '11px', color: '#B45309' }}>{note}</div>
                    )}
                  </div>
                  {target ? (
                    <ModalButton type="button" variant="secondary" onClick={() => navigate(target)}>
                      {t('brand:productIngredientsTab.openPlace', 'Open')}
                    </ModalButton>
                  ) : (
                    <span style={{ fontSize: '11px', color: '#6B7280', whiteSpace: 'nowrap' }}>
                      {t('brand:productIngredientsTab.noLinkHere', 'Manage it on this screen')}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>

            <ModalButton type="button" variant="primary" onClick={() => setDeleteBlocked({ open: false, name: '', uses: [] })}>
              {t('common:close', 'Close')}
            </ModalButton>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={replaceState.open}
        onClose={() => setReplaceState((p) => ({ ...p, open: false }))}
        title={t('brand:productIngredientsTab.replaceTitle', 'Switch recipes to another item, then delete')}
        size="small"
      >
        {(() => {
          // 고를 수 있는 것 = 같은 주인의 다른 재고아이템 + 판매 상품(물건). 상품이 직접 가리키는 재고아이템은 숨기고 상품을 보인다(R4).
          const soldIds = new Set((replaceState.sellOptions || []).filter((bp: any) => bp.is_active !== false && bp.product_ingredient_id).map((bp: any) => Number(bp.product_ingredient_id)));
          const inc = (active: any) => replaceState.showInactive || active !== false;
          const options = [
            ...(replaceState.sellOptions || []).filter((bp: any) => bp.product_kind !== 'service' && inc(bp.is_active)).map((bp: any) => ({
              value: `bp:${bp.id}`, label: bp.name,
              subLabel: `${t('brand:productIngredientsTab.replaceKindProduct', 'Product (what you sell)')}${bp.is_active === false ? ' · ' + t('brand:productIngredientsTab.replaceInactive', 'inactive') : ''}`
            })),
            ...ingredients.filter((si: any) => si.id !== replaceState.id && !soldIds.has(Number(si.id)) && inc(si.is_active)).map((si: any) => ({
              value: `pi:${si.id}`, label: si.name,
              subLabel: `${t('brand:productIngredientsTab.replaceKindStock', 'Stock item')}${si.is_active === false ? ' · ' + t('brand:productIngredientsTab.replaceInactive', 'inactive') : ''}`
            }))
          ];
          const pv = replaceState.preview;
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ fontSize: '13px', color: '#4B5563', lineHeight: 1.6 }}>
                {t('brand:productIngredientsTab.replaceIntroInUse', '"{{name}}" is still used in {{count}} place(s) below, so it cannot just be deleted. Search and pick the item to use instead — they all switch to it (amounts stay the same), then "{{name}}" is deleted.', { name: replaceState.name, count: replaceState.uses.length })}
              </div>
              {!replaceState.done && (
                <>
                  <SearchableSelect
                    options={options}
                    value={replaceState.target}
                    onChange={(v) => setReplaceState((p) => ({ ...p, target: (v as string) || null, preview: null, blockReasons: [] }))}
                    placeholder={t('brand:productIngredientsTab.replacePick', 'Search the item to use instead...') as string}
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#4B5563' }}>
                    <input type="checkbox" checked={replaceState.showInactive}
                      onChange={(e) => setReplaceState((p) => ({ ...p, showInactive: e.target.checked }))} />
                    {t('brand:productIngredientsTab.replaceShowInactive', 'Show inactive items too')}
                  </label>
                </>
              )}
              {!replaceState.done && replaceState.uses.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '180px', overflowY: 'auto', border: '1px solid #C7CED6', borderRadius: '6px', padding: '8px 10px' }}>
                  {replaceState.uses.map((u, i) => (
                    <div key={`${u.type}-${u.id}-${i}`} style={{ display: 'flex', gap: '8px', fontSize: '12px', lineHeight: 1.5, minWidth: 0 }}>
                      <span style={{ color: '#6B7280', whiteSpace: 'nowrap' }}>{labelOfUse(u)}</span>
                      <span style={{ color: '#0A2540', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name || `#${u.id}`}</span>
                    </div>
                  ))}
                </div>
              )}
              {(replaceState.blockReasons || []).length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ fontSize: '12px', color: '#B91C1C', fontWeight: 600 }}>
                    {t('brand:productIngredientsTab.replaceBlocked', 'Cannot switch automatically — nothing was changed:')}
                  </div>
                  {(replaceState.blockReasons || []).map((e: any, i: number) => (
                    <div key={i} style={{ fontSize: '12px', color: '#4B5563', border: '1px solid #C7CED6', borderRadius: '6px', padding: '8px 10px' }}>
                      {e.type && SWITCHABLE_USES.has(e.type) ? <span style={{ color: '#6B7280' }}>{labelOfUse(e)} · </span> : null}
                      {e.name ? <strong style={{ color: '#0A2540' }}>{e.name}</strong> : null}{e.name && e.reason ? ' — ' : ''}{e.reason || e.type}
                    </div>
                  ))}
                </div>
              )}
              {pv && Array.isArray(pv.moved) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ fontSize: '12px', color: '#0A2540', fontWeight: 600 }}>
                    {replaceState.done
                      ? t('brand:productIngredientsTab.replaceDone', 'Done — recipes switched and the stock item was deleted.')
                      : t('brand:productIngredientsTab.replacePreview', 'Preview — nothing is changed until you confirm:')}
                  </div>
                  {pv.moved.length === 0 && (
                    <div style={{ fontSize: '12px', color: '#4B5563' }}>{t('brand:productIngredientsTab.replaceNoLines', 'No recipe lines to move.')}</div>
                  )}
                  {pv.moved.map((m: any, i: number) => (
                    <div key={i} style={{ fontSize: '12px', color: '#4B5563', border: '1px solid #C7CED6', borderRadius: '6px', padding: '8px 10px', lineHeight: 1.6 }}>
                      {m.kind === 'product_recipe'
                        ? t('brand:productIngredientsTab.replaceMovedProductRecipe', 'Product recipes: {{count}} line(s) → "{{to}}"', { count: m.lines, to: m.toName })
                        : m.kind === 'product_option'
                          ? t('brand:productIngredientsTab.replaceMovedOption', 'Product options: {{count}} line(s) → "{{to}}"', { count: m.lines, to: m.toName })
                          : t('brand:productIngredientsTab.replaceMovedLine', '{{count}} recipe line(s) → "{{to}}"', { count: m.lines, to: m.toName })}
                      {m.unitInherited ? ` · ${t('brand:productIngredientsTab.replaceUnitInherited', 'unit taken over')}` : ''}
                      {m.cost ? <div style={{ color: '#6B7280' }}>{t('brand:productIngredientsTab.replaceCost', 'Cost {{from}} → {{to}}', { from: m.cost.loser, to: m.cost.winnerAfter })}</div> : null}
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <ModalButton type="button" variant="secondary" onClick={() => setReplaceState((p) => ({ ...p, open: false }))}>
                  {t('common:close', 'Close')}
                </ModalButton>
                {!replaceState.done && (pv ? (
                  <ModalButton type="button" variant="danger" disabled={replaceState.busy} onClick={() => runReplace(false)}>
                    {t('brand:productIngredientsTab.replaceApply', 'Switch & delete')}
                  </ModalButton>
                ) : (
                  <ModalButton type="button" variant="primary" disabled={replaceState.busy || !replaceState.target} onClick={() => runReplace(true)}>
                    {t('brand:productIngredientsTab.replaceCheck', 'Preview')}
                  </ModalButton>
                ))}
              </div>
            </div>
          );
        })()}
      </Modal>

      <SimilarNameDialog
        isOpen={similar.open}
        candidates={similar.candidates}
        actionLabel={(c) => (c.kind === 'brand_product' ? (t('common:similarName.useProductInstead', 'Use this product') as string)
          : c.kind === 'stock_item' ? (t('common:similarName.useOpen', 'Open this') as string) : null)}
        onUse={(c) => {
          setSimilar({ open: false, candidates: [] });
          handleCloseModal();
          if (c.kind === 'stock_item') { setSearchTerm(c.name); return; }
          // 이미 파는 상품 — 재고아이템을 만들지 않는다(9/4 규칙). 레시피에서 상품을 고르면 된다.
          setInfoModal({ open: true, title: c.name, message: t('common:similarName.productInsteadInfo', '"{{name}}" is already a product you sell. Don\'t create a stock item for it — pick the product in recipes instead.', { name: c.name }) as string });
        }}
        onCreateAnyway={() => { setSimilar({ open: false, candidates: [] }); handleSave(true); }}
        onCancel={() => setSimilar({ open: false, candidates: [] })}
        createLabel={editingIngredient ? (t('common:similarName.saveAnyway', 'Save anyway') as string) : undefined}
        busy={saving}
      />

      <SellerPackSizeModal
        target={packSizeTarget}
        onClose={() => setPackSizeTarget(null)}
        onSave={savePackSize}
      />
    </>
  );
};

export default ProductIngredientsTab;
