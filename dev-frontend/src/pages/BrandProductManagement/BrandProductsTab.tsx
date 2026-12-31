import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { parseMinOrderQty, OrderMode, PACKAGE_UNIT_SUGGESTIONS, CONTENT_UNIT_OPTIONS, withCurrentUnit, sellerSpecLabel, stockSpecLabel, formatQuantity } from '../../utils/unitConversion';
import { formatUnitPrice } from '../../utils/currency';
import { marginStateOf } from '../../utils/productMargin';
import { getErrorMessage } from '../../utils/apiError';
import styled from 'styled-components';
import { EmptyState } from '../../components/UI/TableComponents';

import { StatusBadge } from '../../components/UI/CommonStyles';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import { FilterBar, SearchInput, FilterSelect } from '../../components/Common/FilterComponents';
import SortDropdown, { SortKey, sortItems } from '../../components/Common/SortDropdown';
import { Modal, ModalButton, FormGroup as UIFormGroup, FormLabel, FormInput, FormSelect, FormTextArea, FormRow } from '../../components/UI/Modal';
import FormSaveError, { CharsLeft, charLength, fieldTooLongText } from '../../components/UI/FormSaveError';
import ImageUploadDropzone from '../../components/Common/ImageUploadDropzone';
import ConfirmModal from '../../components/ConfirmModal';
import SimilarNameDialog, { SimilarCandidate, candidatesFrom409 } from '../../components/UI/SimilarNameDialog';
import SearchableSelect from '../../components/Common/SearchableSelect';
import ConnectSellerModal from '../../components/Common/ConnectSellerModal';
import { SellerSpecSummary, useSellerSpecCopy } from '../../components/Common/SellerProductSpecGuide';
import RegisterExternalSupplierModal from '../../components/Common/RegisterExternalSupplierModal';
import { useTranslation } from 'react-i18next';
// 폰 요약 카드(2026-11-30 Fable 설계 .claude/fable-design-20261130-mobile-sales-stock-products.md §5)
import useIsPhone from '../../hooks/useIsPhone';
import MobileListCard, {
  MobileCardList, MobileCardRow, MobileCardTitle, MobileCardValue, MobileCardMeta, MobileCardTags, MobileTag,
  MobileDetailLine, MobileButtonRow,
} from '../../components/UI/MobileListCard';
import OverflowMenu from '../../components/UI/OverflowMenu';
import FilterSheetButton from '../../components/UI/FilterSheetButton';

import { getAuthToken } from '../../utils/auth';
import { pickableStock } from '../../utils/activeStock';
import { useManagerAccess } from '../../hooks/useManagerAccess';

// DB 칸 길이(brand_products.name·sku) — 서버도 같은 수로 막는다(utils/fieldLimits.js, 400 FIELD_TOO_LONG)
const NAME_MAX = 255;
const SKU_MAX = 100;

// 상품 종류 — 재고 상품 / 주문제작 / 서비스·기타 (2026-09-13 · models/BrandProduct.js ENUM 과 같은 값)
type ProductKind = 'stock' | 'made_to_order' | 'service';
interface Brand {
  id: number;
  name: string;
  code: string;
}

interface BrandProductsTabProps {
  brands: Brand[];
  onCountChange: (count: number) => void;
  categoryRefreshKey?: number;
  optionRefreshKey?: number;
}

interface Category {
  id: number;
  name: string;
  emoji: string | null;
}

interface OptionGroup {
  id: number;
  name: string;
  is_required: boolean;
  min_selections: number;
  max_selections: number;
}

interface ProductRecipe {
  id: number;
  name: string;
  total_ingredient_cost: number;
  category?: { name: string; emoji?: string };
}

interface SetMenuItem {
  productId: number;
  name: string;
  quantity: number;
}

interface Product {
  id: number;
  category_id: number | null;
  category?: Category;
  name: string;
  description: string | null;
  sku: string | null;
  unit: string | null;
  base_quantity: number;
  package_unit?: string | null;
  // 주문 방식 — 구매자가 "몇 개"로 담을지 "몇 kg"로 담을지. 없으면 'pack'(기존 동작).
  order_mode?: OrderMode;
  // 상품 종류 — 재고 상품 / 주문제작 / 서비스·기타. 없으면 'stock'(기존 동작). 2026-09-13
  product_kind?: ProductKind;
  unit_price: number;
  min_order_quantity: number;
  image_url: string | null;
  emoji: string | null;
  is_active: boolean;
  is_set_menu: boolean;
  set_items: SetMenuItem[] | null;
  set_display_order: number;
  product_recipe_id: number | null;
  productRecipe?: ProductRecipe;
  // 재고아이템 다이렉트 (docs/TRADE_STRUCTURE.md §2-1) — 레시피와 둘 중 하나만 채워진다.
  product_ingredient_id?: number | null;
  stockItem?: { id: number; name: string; unit: string; base_quantity?: number | string; package_unit?: string | null; package_quantity?: number | string | null; unit_cost: number; current_stock?: number | string } | null;
  /** 재고 연결 없이 이미 팔린 재고 상품 — 팔려도 어떤 재고도 안 준다(서버 utils/unlinkedSoldProducts) */
  sold_without_stock?: boolean;
  sort_order: number;
  brands?: Brand[];
  optionGroups?: OptionGroup[];
}

const ProductsGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
  gap: 20px;
  margin-top: 24px;
`;

const ProductCard = styled.div<{ isActive?: boolean }>`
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

const ProductHeader = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 12px;
`;

const ProductImage = styled.div<{ src?: string | null }>`
  width: 60px;
  height: 60px;
  border-radius: 8px;
  background: ${props => props.src ? `url(${props.src}) center/cover` : '#F1F4F8'};
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  font-size: 28px;
`;

const ProductInfo = styled.div`
  flex: 1;
  min-width: 0;
`;

const ProductName = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin: 0 0 4px 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-word;
`;

const ProductSku = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-bottom: 4px;
`;

const ProductCategory = styled.div`
  display: inline-block;
  padding: 4px 8px;
  background: #F0F4FF;
  color: #635BFF;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
`;

const ProductDetails = styled.div`
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid #C7CED6;
`;

const DetailRow = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-bottom: 8px;
  font-size: 14px;

  &:last-child {
    margin-bottom: 0;
  }
`;

const DetailLabel = styled.span`
  color: #4B5563;
`;

/* 연결 배지 자리 — 남는 폭 안에서만 자란다. 이름이 길면 배지 안에서 말줄임되고
   행 전체가 밀리지 않는다. 전체 이름은 마우스를 올리면 title 로 보인다. */
const LinkBadgeSlot = styled.span`
  min-width: 0;
  max-width: 70%;
  display: inline-flex;
  justify-content: flex-end;

  > * {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

const DetailValue = styled.span`
  color: #0A2540;
  font-weight: 500;
`;

const PriceValue = styled.span`
  color: #059669;
  font-weight: 600;
  font-size: 16px;
`;

const CardSpacer = styled.div`
  flex: 1;
  min-height: 12px;
`;

const ProductActions = styled.div`
  display: flex;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid #C7CED6;
`;

const ActionButton = styled.button<{ variant?: 'danger' }>`
  flex: 1;
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid ${props => props.variant === 'danger' ? '#FEE2E2' : '#C7CED6'};
  background: ${props => props.variant === 'danger' ? '#FEF2F2' : '#F9FAFB'};
  color: ${props => props.variant === 'danger' ? '#DC2626' : '#1F2937'};
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    background: ${props => props.variant === 'danger' ? '#FEE2E2' : '#F1F4F8'};
    border-color: ${props => props.variant === 'danger' ? '#FECACA' : '#6B7280'};
  }
`;


const EmptyTitle = styled.h4`
  font-size: 18px;
  font-weight: 600;
  color: #1F2937;
  margin: 0 0 8px 0;
`;

const EmptyDescription = styled.p`
  font-size: 14px;
  color: #4B5563;
  margin: 0 0 20px 0;
`;

const BadgeContainer = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
`;

const Badge = styled.span<{ color?: string }>`
  display: inline-block;
  padding: 2px 8px;
  background: ${props => props.color || '#C7CED6'};
  color: #1F2937;
  border-radius: 4px;
  font-size: 11px;
`;

const BrandBadge = styled(Badge)`
  background: #DBEAFE;
  color: #1E40AF;
`;

const OptionBadge = styled(Badge)`
  background: #C7CED6;
  color: #1F2937;
`;

const SetBadge = styled.span`
  display: inline-block;
  padding: 2px 8px;
  background: #667eea;
  color: white;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  margin-left: 6px;
`;

const SetItemsSummary = styled.div`
  font-size: 11px;
  color: #667eea;
  margin-top: 4px;
  line-height: 1.4;
`;

const CopyButton = styled.button`
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid #C7CED6;
  background: #F9FAFB;
  color: #1F2937;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  &:hover { background: #F1F4F8; border-color: #6B7280; }
`;

const ToggleButton = styled.button<{ isActive: boolean }>`
  padding: 8px 12px;
  border-radius: 6px;
  border: 1px solid ${props => props.isActive ? '#D1FAE5' : '#FEE2E2'};
  background: ${props => props.isActive ? '#ECFDF5' : '#FEF2F2'};
  color: ${props => props.isActive ? '#059669' : '#DC2626'};
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  &:hover {
    background: ${props => props.isActive ? '#D1FAE5' : '#FEE2E2'};
  }
`;

const CheckboxLabel = styled.label`
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #1F2937;
  cursor: pointer;
`;

const CheckboxGroup = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px;
  background: #F9FAFB;
  border-radius: 8px;
  max-height: 200px;
  overflow-y: auto;
`;

const CheckboxItem = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;

  &:hover {
    border-color: #635BFF;
  }

  input:checked + span {
    color: #635BFF;
    font-weight: 500;
  }
`;

const OrderModeRow = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`;

const OrderModeOption = styled.label<{ $active: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border: 1px solid ${(p) => (p.$active ? '#635BFF' : '#E5E7EB')};
  background: ${(p) => (p.$active ? '#F5F3FF' : '#FFFFFF')};
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
  font-weight: ${(p) => (p.$active ? 600 : 400)};
  color: ${(p) => (p.$active ? '#4C42E6' : '#374151')};
  transition: border-color 0.15s, background 0.15s;

  input { accent-color: #635BFF; margin: 0; cursor: pointer; }

  &:hover { border-color: #635BFF; }
`;

const OrderModeHint = styled.div`
  margin-top: 6px;
  font-size: 12px;
  color: #6B7280;
`;


const BrandProductsTab: React.FC<BrandProductsTabProps> = ({
  brands,
  onCountChange,
  categoryRefreshKey,
  optionRefreshKey
}) => {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation('brand');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [optionGroups, setOptionGroups] = useState<OptionGroup[]>([]);
  const [productRecipes, setProductRecipes] = useState<ProductRecipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  // 활성/비활성 필터 — 기본은 '활성만'. 비활성 프로덕트가 섞여 보이면
  // 지금 파는 것이 무엇인지 목록에서 바로 안 보인다(2026-09-04 Irene 요청).
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'all'>('active');
  const [showModal, setShowModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);
  const [infoModal, setInfoModal] = useState<{ open: boolean; title: string; message: string }>({ open: false, title: '', message: '' });

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    sku: '',
    unit: '',
    base_quantity: '1',
    package_unit: '',
    order_mode: 'pack' as OrderMode,
    // 상품 종류 — 기본 '재고 상품'(종전 동작). 2026-09-13
    product_kind: 'stock' as ProductKind,
    unit_price: '',
    current_stock: 0,
    min_order_quantity: '1',
    category_id: '',
    image_url: '',
    emoji: '',
    is_active: true,
    is_set_menu: false,
    set_items: [] as SetMenuItem[],
    set_display_order: '0',
    product_recipe_id: null as number | null,
    // 재고아이템 다이렉트 — 초기값에 없어 formData 타입에서 통째로 빠져 있었다(타입 검사 미실행이라
    // 드러나지 않았다). 여기 없으면 아래 setFormData·읽기가 전부 타입 오류가 된다. 2026-09-15
    product_ingredient_id: null as number | null,
    distribution_mode: 'specific_brands' as 'all' | 'specific_brands' | 'specific_restaurants' | 'external_buyers',
    brand_ids: [] as number[],
    restaurant_ids: [] as number[],
    option_group_ids: [] as number[]
  });
  // 등록 폼의 «구매자가 보는 문장»·칸 설명 — 공급업체 폼과 같은 한 벌(2026-10-05 Fable 설계 §4-C)
  const specCopy = useSellerSpecCopy(formData);
  const [restaurants, setRestaurants] = useState<Array<{ id: number; name: string; brand_name?: string }>>([]);
  const [setMenuSearchQuery, setSetMenuSearchQuery] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // 판매가 빠진 것만 걸러 보기(요약 줄의 숫자 클릭). 건수는 거르기 전 기준으로 유지된다.
  const [showMissingPriceOnly, setShowMissingPriceOnly] = useState(false);
  const [productIngredientsList, setProductIngredientsList] = useState<{id: number; name: string; unit: string; base_quantity?: number; package_unit?: string | null; package_quantity?: number | null; unit_cost: number; current_stock: number; is_active?: boolean}[]>([]);
  // 재고아이템 목록 — 상품 창이 그 원가·재고를 보여 주고 고친다(저장 뒤 다시 읽어 수정 창이 새 값을 본다).
  const fetchStockItems = useCallback(async () => {
    try {
      const token = getAuthToken();
      const piRes = await fetch('/api/product-ingredients', { headers: { 'Authorization': `Bearer ${token}` } });
      if (piRes.ok) {
        const piData = await piRes.json();
        setProductIngredientsList((Array.isArray(piData.data) ? piData.data : Array.isArray(piData) ? piData : []).map((pi: any) => ({
          id: pi.id, name: pi.name, unit: pi.unit,
          base_quantity: Number(pi.base_quantity) || 1, package_unit: pi.package_unit || null,
          package_quantity: pi.package_quantity != null ? Number(pi.package_quantity) : null,
          unit_cost: Number(pi.unit_cost || 0), current_stock: Number(pi.current_stock || 0), is_active: pi.is_active
        })));
      }
    } catch (e) { console.error('Failed to fetch product ingredients:', e); }
  }, []);

  const getToken = useCallback(() => getAuthToken(), []);

  const fetchProducts = useCallback(async () => {
    try {
      const token = getToken();
      const response = await fetch('/api/brand-products', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();

      if (data.success) {
        setProducts(data.data);
        onCountChange(data.data.length);
      }
    } catch (error) {
      console.error('Failed to fetch products:', error);
    }
  }, [getToken, onCountChange]);

  const fetchCategories = useCallback(async () => {
    try {
      const token = getToken();
      const response = await fetch('/api/brand-product-categories', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();

      if (data.success) {
        setCategories(data.data);
      }
    } catch (error) {
      console.error('Failed to fetch categories:', error);
    }
  }, [getToken]);

  const fetchOptionGroups = useCallback(async () => {
    try {
      const token = getToken();
      const response = await fetch('/api/brand-product-option-groups', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();

      if (data.success) {
        setOptionGroups(data.data);
      }
    } catch (error) {
      console.error('Failed to fetch option groups:', error);
    }
  }, [getToken]);

  const fetchProductRecipes = useCallback(async () => {
    try {
      const token = getToken();
      const response = await fetch('/api/product-recipes', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();

      if (data.success) {
        setProductRecipes(data.data || []);
      }
    } catch (error) {
      console.error('Failed to fetch product recipes:', error);
    }
  }, [getToken]);

  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      await Promise.all([fetchProducts(), fetchCategories(), fetchOptionGroups(), fetchProductRecipes()]);
      // Fetch product ingredients for direct linking
      await fetchStockItems();
      // Fetch restaurants of BG's brands (for specific_restaurants distribution)
      try {
        const token = getAuthToken();
        const restRes = await fetch('/api/brand-products/restaurants', { headers: { 'Authorization': `Bearer ${token}` } });
        if (restRes.ok) {
          const rd = await restRes.json();
          setRestaurants(rd.data || []);
        }
      } catch (e) { console.error('Failed to fetch restaurants:', e); }
      setLoading(false);
    };
    loadData();
  }, [fetchProducts, fetchCategories, fetchOptionGroups, fetchProductRecipes, fetchStockItems]);

  useEffect(() => {
    if (categoryRefreshKey !== undefined) {
      fetchCategories();
    }
  }, [categoryRefreshKey, fetchCategories]);

  useEffect(() => {
    if (optionRefreshKey !== undefined) {
      fetchOptionGroups();
    }
  }, [optionRefreshKey, fetchOptionGroups]);

  const handleOpenModal = (product?: Product) => {
    // 창을 열 때마다 초기화 — 지난번 체크가 남아 재고아이템이 조용히 또 만들어지면 안 된다.
    setCreateStockItem(false);
    setSiCategoryTouched(false);
    setStockDup({ open: false, productId: null, candidates: [] });
    if (product) {
      setEditingProduct(product);
      setFormData({
        name: product.name,
        description: product.description || '',
        sku: product.sku || '',
        unit: product.unit || '',
        base_quantity: (product.base_quantity || 1).toString(),
        package_unit: product.package_unit || '',
        order_mode: (product.order_mode || 'pack') as OrderMode,
        product_kind: ((product as any).product_kind || 'stock') as ProductKind,
        unit_price: product.unit_price.toString(),
        current_stock: Number((product as any).current_stock) || 0,
        min_order_quantity: product.min_order_quantity.toString(),
        category_id: product.category_id?.toString() || '',
        image_url: product.image_url || '',
        emoji: product.emoji || '',
        is_active: product.is_active,
        is_set_menu: product.is_set_menu || false,
        set_items: product.set_items || [],
        set_display_order: (product.set_display_order || 0).toString(),
        // (auto) 로 판정하던 것을 컬럼으로 바꿨다 — 자동 레시피 자체를 없앴다(TRADE_STRUCTURE §2-1).
        product_recipe_id: product.product_recipe_id || null,
        product_ingredient_id: product.product_ingredient_id || null,
        distribution_mode: (product as any).distribution_mode || 'specific_brands',
        brand_ids: product.brands?.map(b => b.id) || [],
        restaurant_ids: (product as any).restaurants?.map((r: any) => r.id) || [],
        option_group_ids: product.optionGroups?.map(og => og.id) || []
      });
      // 자동 레시피에서 재료를 되읽던 블록 삭제 — 이제 연결은 컬럼 하나다.
    } else {
      setEditingProduct(null);
      setFormData({
        name: '',
        description: '',
        sku: '',
        unit: '',
        base_quantity: '1',
        package_unit: '',
        order_mode: 'pack' as OrderMode,
        product_kind: 'stock' as ProductKind,
        unit_price: '',
    current_stock: 0,
        min_order_quantity: '1',
        // 첫 카테고리를 미리 고르지 않는다 — 안 바꾸고 저장하면 엉뚱한 분류로 보고서에 잡혔다(2026-10-07 «Alcohol» 3건).
        category_id: '',
        image_url: '',
        emoji: '',
        is_active: true,
        is_set_menu: false,
        set_items: [],
        set_display_order: '0',
        product_recipe_id: null,
        product_ingredient_id: null,
        distribution_mode: 'specific_brands',
        brand_ids: [],
        restaurant_ids: [],
        option_group_ids: []
      });
    }
    setSetMenuSearchQuery('');
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditingProduct(null);
    setFormError(null);
  };

  // 중복 확인 대화: 서버가 409 SIMILAR_EXISTS 를 주면 사용자가 결정한다.
  // "그래도 새로 등록"을 고르면 같은 요청을 force:true 로 재전송한다.
  // ── 왜 필요한가 ────────────────────────────────────────────────────────
  // 2026-08-22 백엔드에 소프트 중복 가드가 들어갔는데 화면이 force 를 안 보내,
  // 괄호 안 설명만 다른 **정당한 변형**(종이볼 L/M/S, 850CC vs 780CC)을 아예 등록할 수
  // 없었다. 사용자에게는 원인 모를 실패로 보였다.
  // 2026-10-11: 이름 목록 확인창 → 공용 SimilarNameDialog(재고아이템까지 가로질러 · 줄마다 이유·«이걸로 쓰기»)
  const [similarConfirm, setSimilarConfirm] = useState<{
    open: boolean; candidates: SimilarCandidate[]; retry: null | (() => void);
  }>({ open: false, candidates: [], retry: null });

  // 프로덕트 창에서 **재고아이템까지 한 번에** (2026-09-15 Irene 「각각 등록하고 연결하고 뭐하는 짓이냐고」).
  // ⛔ 자동 생성 금지 — 이 체크를 켰을 때만 만든다. 프로덕트 저장이 재고아이템을 자동 복제하던 것이
  //    2026-06-08·07-05 의 «같은 물건 두 줄» 사고였다(레시피는 옛 줄, 발주·재고는 새 줄).
  const [createStockItem, setCreateStockItem] = useState(false);
  const [stockDup, setStockDup] = useState<{
    open: boolean; productId: number | null; candidates: { id: number; name: string; unit?: string }[];
  }>({ open: false, productId: null, candidates: [] });

  // 원가·재고는 **재고아이템 한 곳**에 산다 — 상품 창은 그 칸을 보여 주고 고친다(두 번째 저장소가 아니다).
  //   새 재고아이템(체크) = 원가·개시 재고를 같이 만든다 · 연결된 재고아이템 = 그 값을 읽고, 바뀐 것만 그쪽에 쓴다.
  //   2026-10-22 Fable 설계 D1·D2 (.claude/fable-design-20261021-product-form-cost-stock.md)
  // 새 재고아이템의 재고 카테고리 — 만드는 순간 한 번만 정한다(docs/TRADE_STRUCTURE.md ⑫ · 2026-11-01 Fable).
  //   '' = 없음 · 'new' = «‹상품 카테고리› 로 새로 만들기»(서버가 같은 이름을 찾아 다시 쓰고 없으면 만든다) · 숫자 = 기존 재고 카테고리.
  //   기본값 = 상품 카테고리와 같은 이름(공백·대소문자 무시)의 재고 카테고리, 없으면 'new'. 사람이 고르면 그 값을 지킨다.
  const [stockCategories, setStockCategories] = useState<{ id: number; name: string; emoji?: string | null }[]>([]);
  const [siCategory, setSiCategory] = useState('');
  const [siCategoryTouched, setSiCategoryTouched] = useState(false);
  const productCategoryName = useMemo(() => {
    const c = categories.find(cat => String(cat.id) === String(formData.category_id));
    return c ? String(c.name || '').trim() : '';
  }, [categories, formData.category_id]);
  const sameNameStockCategory = useMemo(() => {
    const key = productCategoryName.toLowerCase();
    return key ? stockCategories.find(c => String(c.name || '').trim().toLowerCase() === key) || null : null;
  }, [productCategoryName, stockCategories]);
  useEffect(() => {
    if (!showModal || !createStockItem) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/product-ingredient-categories?is_active=true', { headers: { Authorization: `Bearer ${getAuthToken()}` } });
        const data = await res.json().catch(() => null);
        if (!cancelled && data?.success) setStockCategories(Array.isArray(data.data) ? data.data : []);
      } catch (e) { console.error('Failed to fetch stock item categories:', e); }
    })();
    return () => { cancelled = true; };
  }, [showModal, createStockItem]);
  useEffect(() => {
    // 사람이 고른 값은 지킨다 — 단 'new' 는 상품 카테고리를 따라간다(같은 이름이 생기면 그것으로).
    if (siCategoryTouched && siCategory !== 'new') return;
    setSiCategory(sameNameStockCategory ? String(sameNameStockCategory.id) : (productCategoryName ? 'new' : ''));
  }, [siCategoryTouched, siCategory, sameNameStockCategory, productCategoryName]);
  const [siCost, setSiCost] = useState('0');
  const [siStock, setSiStock] = useState('0');
  const [siOrig, setSiOrig] = useState<{ cost: number; stock: number } | null>(null);
  useEffect(() => {
    if (!showModal) return;
    const si = formData.product_ingredient_id
      ? productIngredientsList.find(i => i.id === formData.product_ingredient_id)
      : null;
    if (si) {
      setSiCost(String(si.unit_cost || 0));
      setSiStock(String(si.current_stock || 0));
      setSiOrig({ cost: Number(si.unit_cost) || 0, stock: Number(si.current_stock) || 0 });
    } else {
      setSiCost('0');
      setSiStock('0');
      setSiOrig(null);
    }
  }, [showModal, formData.product_ingredient_id, productIngredientsList]);

  // 「어디서 사 오나」 — 같은 창에서 이어서 연결한다(재고아이템 화면으로 나갔다 오지 않게).
  // 연결 자체는 기존 창(ConnectSellerModal)과 기존 경로(/api/product-ingredients/from-catalog)를
  // 그대로 쓴다 — 여기서 두 번째 연결 경로를 만들지 않는다.
  const [connectSeller, setConnectSeller] = useState<{ id: number; name: string; unit?: string | null } | null>(null);
  // 카탈로그에 아직 없는 공급업체 상품은 여기서 만들어 붙인다 — 재고아이템 화면과 같은 부품·같은 경로.
  const [createSeller, setCreateSeller] = useState<{ id: number; name: string; unit?: string | null; base_quantity?: number | string | null; package_unit?: string | null; package_quantity?: number | string | null } | null>(null);

  /**
   * 한 창에서 **파는 기준 · 사는 기준**을 나란히 (2026-09-15 Irene 「주문할 때 쓰는 기준 단위 … 이게 제일 중요해」).
   *
   * 두 숫자는 원래 다른 화면에 살았다 — 파는 기준은 이 프로덕트, 사는 기준은 재고아이템에 붙은
   * 공급처(ingredient_seller_products). 같이 못 봐서 마진이 맞는지 화면에서 알 수 없었다.
   * 읽기만 한다 — 여기서 값을 만들거나 고치지 않는다.
   */
  const [buySpec, setBuySpec] = useState<{
    seller_product_name?: string | null; unit_price?: number; unit_conversion?: number;
    seller_unit?: string | null; base_quantity?: number | null; seller_package_unit?: string | null;
  } | null>(null);

  useEffect(() => {
    const siId = formData.product_ingredient_id;
    if (!showModal || !siId) { setBuySpec(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const token = getToken();
        const res = await fetch(`/api/product-ingredients/${siId}/seller-sources`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const j = await res.json();
        if (!cancelled) setBuySpec(j?.success && Array.isArray(j.data) && j.data.length ? j.data[0] : null);
      } catch { if (!cancelled) setBuySpec(null); }
    })();
    return () => { cancelled = true; };
  }, [showModal, formData.product_ingredient_id]);

  /** 저장된 프로덕트에 재고아이템을 붙인다. 같은 이름이 있으면 **먼저 보여주고** 사람이 고른다. */
  const linkStockItem = useCallback(async (productId: number, body: any): Promise<boolean> => {
    const token = getToken();
    const res = await fetch(`/api/brand-products/${productId}/stock-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => null);
    if (data?.success) return true;
    if (res.status === 409 && data?.code === 'DUPLICATE_STOCK_ITEM') {
      setStockDup({ open: true, productId, candidates: data?.data?.candidates || [] });
      return false;
    }
    setFormError(getErrorMessage(data, 'Product saved, but the stock item could not be created'));
    return false;
  }, []);

  /**
   * 재고아이템의 원가·재고 두 칸 — 새로 만들 때(B)와 연결된 것(C)이 같은 칸을 쓴다(Fable 설계 D1 상태표).
   * 원가는 기준양 전체 값(§2-2)이라 라벨에 규격을 박는다(«500 g/pack 의 원가»). 재고는 재고아이템 단위(취급단위)로 센다.
   */
  const renderStockItemFields = (mode: 'new' | 'linked', item: { name?: string; unit?: string | null; base_quantity?: number | string | null; package_unit?: string | null; package_quantity?: number | string | null }) => {
    // 포장 이름이 비면 기준양이 1 이 아닐 때 «pack»(Fable D1 — 「500 g/g」 처럼 같은 말이 겹치지 않게)
    const bq = Number(item.base_quantity) || 1;
    const spec = stockSpecLabel({ ...item, package_unit: item.package_unit || (bq !== 1 ? 'pack' : null) }) || `1 ${item.unit || ''}`;
    const unitLabel = item.unit || '';
    const selfStock = Number((editingProduct as any)?.current_stock) || 0;
    return (
      <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {selfStock > 0 && (
          <OrderModeHint style={{ color: '#B45309' }}>
            {t('products.selfStockWillClear', {
              defaultValue: 'This product has its own stock of {{qty}}. Saving sets it to 0 (recorded) — stock is then counted on the stock item. Enter the stock item quantity below.',
              qty: selfStock
            })}
          </OrderModeHint>
        )}
        {mode === 'new' && (
          <UIFormGroup style={{ marginBottom: 0 }}>
            <FormLabel>{t('products.siCategoryLabel', { defaultValue: 'Stock item category' })}</FormLabel>
            <FormSelect
              value={siCategory}
              onChange={(e) => { setSiCategoryTouched(true); setSiCategory(e.target.value); }}
            >
              <option value="">{t('products.siCategoryNone', { defaultValue: 'No category' })}</option>
              {productCategoryName && !sameNameStockCategory && (
                <option value="new">{t('products.siCategoryCreateSame', { defaultValue: 'Create “{{name}}”', name: productCategoryName })}</option>
              )}
              {stockCategories.map(c => (
                <option key={c.id} value={String(c.id)}>{c.emoji ? `${c.emoji} ` : ''}{c.name}</option>
              ))}
            </FormSelect>
            <OrderModeHint>
              {t('products.siCategoryHint', { defaultValue: 'Set once when the stock item is created. Changing the product category later does not change it.' })}
            </OrderModeHint>
          </UIFormGroup>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
          <UIFormGroup style={{ marginBottom: 0 }}>
            <FormLabel>{t('products.siCostLabel', { defaultValue: 'Cost of {{spec}} (RM)', spec })}</FormLabel>
            <FormInput type="number" step="0.01" min="0" value={siCost} onChange={(e) => setSiCost(e.target.value)} placeholder="0.00" />
            <OrderModeHint>
              {buySpec
                ? t('products.siCostHintSupplier', { defaultValue: 'Follows the supplier price (We buy line). A value changed here is replaced when the supplier changes the price.' })
                : t('products.siCostHintNone', { defaultValue: 'What you pay for {{spec}}. Leave 0 and the supplier price comes in when you connect a supplier below.', spec })}
            </OrderModeHint>
          </UIFormGroup>
          {formData.product_kind === 'stock' && (
            <UIFormGroup style={{ marginBottom: 0 }}>
              <FormLabel>
                {mode === 'new'
                  ? t('products.siOpeningStockLabel', { defaultValue: 'Opening stock ({{unit}})', unit: unitLabel })
                  : t('products.siCurrentStockLabel', { defaultValue: 'Current stock ({{unit}})', unit: unitLabel })}
              </FormLabel>
              <FormInput type="number" step="any" min="0" value={siStock} onChange={(e) => setSiStock(e.target.value)} placeholder="0" />
              <OrderModeHint>
                {mode === 'new'
                  ? t('products.siOpeningStockHint', { defaultValue: 'Counted on the new stock item in {{unit}}.', unit: unitLabel })
                  : t('products.siCurrentStockHint', { defaultValue: 'Counted on stock item «{{name}}». A change adds an adjustment line to its stock history.', name: item.name || '' })}
              </OrderModeHint>
              {/* 재고는 취급단위(g)로 센다 — 포장 수로 알고 적는 실수를 막는 환산 줄(계산만 · 저장 0, 2026-10-22 Fable D6) */}
              {bq > 1 && (parseFloat(siStock) || 0) > 0 && (
                <OrderModeHint style={{ color: '#0A2540', fontWeight: 600 }}>
                  {t('products.siStockInPacks', {
                    defaultValue: '= {{packs}} {{pkg}}',
                    packs: formatQuantity(Math.round(((parseFloat(siStock) || 0) / bq) * 100) / 100),
                    pkg: item.package_unit || 'pack'
                  })}
                </OrderModeHint>
              )}
            </UIFormGroup>
          )}
        </div>
      </div>
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    await submitProduct(false);
  };

  const fieldLabel = (k: 'name' | 'sku') => (k === 'name'
    ? t('products.nameLabel', 'Product name') : t('products.skuLabel', 'SKU')) as string;

  // linkStockItemId: 비슷한 이름 창에서 «이 재고아이템을 그대로 팔기»를 고른 경우 — 그 재고아이템을 연결해 등록한다(TRADE_STRUCTURE §2-1)
  const submitProduct = async (force: boolean, linkStockItemId?: number) => {
    setFormError(null);

    if (!formData.name.trim()) {
      setFormError(t('products.nameRequired', 'Enter a product name.') as string);
      return;
    }
    const tooLong = ([['name', NAME_MAX], ['sku', SKU_MAX]] as const).find(([k, max]) => charLength(formData[k]) > max);
    if (tooLong) {
      setFormError(fieldTooLongText(t, fieldLabel(tooLong[0]), tooLong[1], charLength(formData[tooLong[0]])));
      return;
    }
    if (!formData.unit) {
      setFormError(t('products.unitRequired', 'Choose a unit.') as string);
      return;
    }

    // 상품 자체 재고(A)는 재고아이템 없이 그대로 파는 재고 상품일 때만 싣는다. 새 재고아이템(B)·연결(C)이면
    // 재고는 재고아이템에서 센다 — 싣지 않아야 서버가 연결 시점에 «self stock cleared» 로 비운다(Fable D2).
    const selfStockMode = !linkStockItemId && !formData.product_recipe_id && !formData.product_ingredient_id
      && !createStockItem && formData.product_kind === 'stock';
    const numOrZero = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };

    setIsSubmitting(true);

    try {
      const token = getToken();
      const method = editingProduct ? 'PUT' : 'POST';
      const url = editingProduct
        ? `/api/brand-products/${editingProduct.id}`
        : '/api/brand-products';

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: formData.name.trim(),
          description: formData.description.trim() || null,
          sku: formData.sku.trim() || null,
          unit: formData.unit || null,
          base_quantity: parseFloat(formData.base_quantity) || 1,
          // 기준단위(포장) — 빈 값은 서버가 null 로 저장 (utils/poLineSpec.normalizePackageUnit)
          package_unit: formData.package_unit.trim(),
          order_mode: formData.order_mode,
          product_kind: formData.product_kind,
          unit_price: parseFloat(formData.unit_price) || 0,
          current_stock: selfStockMode ? (Number(formData.current_stock) || 0) : undefined,
          min_order_quantity: parseMinOrderQty(formData.min_order_quantity),
          category_id: formData.category_id ? parseInt(formData.category_id) : null,
          image_url: formData.image_url || null,
          emoji: formData.emoji || null,
          is_active: formData.is_active,
          is_set_menu: formData.is_set_menu,
          set_items: formData.is_set_menu ? formData.set_items : null,
          set_display_order: parseInt(formData.set_display_order) || 0,
          product_recipe_id: linkStockItemId ? null : formData.product_recipe_id,
          distribution_mode: formData.distribution_mode,
          brand_ids: formData.distribution_mode === 'specific_brands' ? formData.brand_ids : [],
          restaurant_ids: formData.distribution_mode === 'specific_restaurants' ? formData.restaurant_ids : [],
          option_group_ids: formData.option_group_ids,
          // 레시피 또는 재고아이템, 둘 중 하나만 보낸다 (서버가 둘 다 오면 400 LINK_EXCLUSIVE).
          product_ingredient_id: linkStockItemId || (formData.product_recipe_id ? null : (formData.product_ingredient_id || null)),
          // 사용자가 "그래도 새로 등록"을 고른 경우에만 실린다. 하드 중복(SKU·이름 완전일치)은
          // force 로도 통과하지 않는다 — 그건 되돌릴 수 없이 명백한 중복이기 때문.
          ...(force ? { force: true } : {})
        })
      });

      const data = await response.json();

      if (data.success) {
        setSimilarConfirm({ open: false, candidates: [], retry: null });
        // 재고아이템까지 한 번에 — 체크를 켠 경우만. 같은 이름이 있으면 창을 닫지 않고 먼저 물어본다.
        const savedId = data.data?.id || editingProduct?.id;
        if (createStockItem && savedId && !linkStockItemId && !formData.product_ingredient_id && !formData.product_recipe_id) {
          const ok = await linkStockItem(savedId, {
            name: formData.name.trim(),
            unit: formData.unit || null,
            base_quantity: parseFloat(formData.base_quantity) || 1,
            unit_cost: numOrZero(siCost),
            ...(formData.product_kind === 'stock' ? { current_stock: numOrZero(siStock) } : {}),
            ...(siCategory === 'new' && productCategoryName ? { category_name: productCategoryName }
              : /^\d+$/.test(siCategory) ? { category_id: Number(siCategory) } : {})
          });
          if (!ok) { fetchProducts(); fetchStockItems(); return; }
        }
        // 연결된 재고아이템(C) — 바뀐 칸만 그 재고아이템에 쓴다. 원가는 재고아이템 수정과 같은 길(PUT),
        // 재고는 장부 조정(adjust-stock). 비슷한 이름 창에서 «기존 것 쓰기»로 고른 경우는 남의 값을 덮지 않는다.
        const linkedId = !linkStockItemId ? formData.product_ingredient_id : null;
        if (linkedId && siOrig) {
          const fail: string[] = [];
          const nextCost = numOrZero(siCost);
          if (Math.round(nextCost * 10000) !== Math.round(siOrig.cost * 10000)) {
            const r = await fetch(`/api/product-ingredients/${linkedId}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ unit_cost: nextCost })
            }).then(x => x.json()).catch(() => null);
            if (!r?.success) fail.push(t('products.siCostFailed', { defaultValue: 'cost' }) as string);
          }
          const nextStock = numOrZero(siStock);
          if (formData.product_kind === 'stock' && Math.round(nextStock * 100) !== Math.round(siOrig.stock * 100)) {
            const r = await fetch(`/api/product-ingredients/${linkedId}/adjust-stock`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ new_quantity: nextStock, transaction_type: 'adjustment', reason: 'Edited in product form' })
            }).then(x => x.json()).catch(() => null);
            if (!r?.success) fail.push(t('products.siStockFailed', { defaultValue: 'stock' }) as string);
          }
          if (fail.length) {
            setFormError(t('products.siSaveFailed', {
              defaultValue: 'Product saved, but the stock item {{what}} could not be updated',
              what: fail.join(', ')
            }) as string);
            fetchProducts(); fetchStockItems();
            return;
          }
        }
        handleCloseModal();
        fetchProducts();
        fetchStockItems();
      } else if (response.status === 409 && data?.error?.code === 'SIMILAR_EXISTS') {
        // 차단이 아니라 확인이다 — 사람이 "같은 물건인지" 판단한다.
        setSimilarConfirm({ open: true, candidates: candidatesFrom409(data), retry: () => submitProduct(true) });
      } else if (response.status === 409 && data?.error?.existing) {
        // 하드 중복 — 이미 있는 상품이 무엇인지 이름·SKU 로 알려 준다(막연한 실패 금지).
        const ex = data.error.existing;
        setFormError(
          `${data.error.message || 'Already exists.'} — "${ex.name}"${ex.sku ? ` (SKU ${ex.sku})` : ''}`
        );
      } else if (data?.error?.code === 'FIELD_TOO_LONG') {
        const { field, max, length } = data.error;
        setFormError(field === 'name' || field === 'sku'
          ? fieldTooLongText(t, fieldLabel(field), max, length)
          : t('common:fieldLimit.generic', 'A field is too long. Please shorten it and save again.') as string);
      } else {
        setFormError(getErrorMessage(data, t('products.saveFailed', 'Could not save the product. Please try again.') as string));
      }
    } catch (error) {
      console.error('Failed to save product:', error);
      setFormError(t('products.saveFailed', 'Could not save the product. Please try again.') as string);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyProduct = async (product: Product, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const token = getToken();
      const response = await fetch(`/api/brand-products/${product.id}/copy`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();
      if (data.success) {
        fetchProducts();
      } else {
        alert(getErrorMessage(data, 'Failed to copy product'));
      }
    } catch (error) {
      console.error('Failed to copy product:', error);
    }
  };

  const handleToggleActive = async (product: Product, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const token = getToken();
      const response = await fetch(`/api/brand-products/${product.id}/toggle-active`, {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();
      if (data.success) {
        fetchProducts();
      }
    } catch (error) {
      console.error('Failed to toggle product:', error);
    }
  };

  // Set menu helpers
  const handleAddSetMenuItem = (menuItemId: number) => {
    const menuItem = products.find(p => p.id === menuItemId);
    if (!menuItem || menuItem.is_set_menu) return;

    const existing = formData.set_items.find(item => item.productId === menuItemId);
    if (existing) {
      setFormData(prev => ({
        ...prev,
        set_items: prev.set_items.map(item =>
          item.productId === menuItemId ? { ...item, quantity: item.quantity + 1 } : item
        )
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        set_items: [...prev.set_items, { productId: menuItemId, name: menuItem.name, quantity: 1 }]
      }));
    }
  };

  const handleRemoveSetMenuItem = (productId: number) => {
    setFormData(prev => ({
      ...prev,
      set_items: prev.set_items.filter(item => item.productId !== productId)
    }));
  };

  const handleUpdateSetMenuItemQuantity = (productId: number, delta: number) => {
    setFormData(prev => ({
      ...prev,
      set_items: prev.set_items.map(item => {
        if (item.productId === productId) {
          const newQuantity = Math.max(1, item.quantity + delta);
          return { ...item, quantity: newQuantity };
        }
        return item;
      })
    }));
  };

  const handleDeleteClick = (product: Product, e: React.MouseEvent) => {
    e.stopPropagation();
    setProductToDelete(product);
    setDeleteModalOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!productToDelete) return;

    try {
      const token = getToken();
      const response = await fetch(`/api/brand-products/${productToDelete.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      const data = await response.json();

      if (data.success) {
        setDeleteModalOpen(false);
        setProductToDelete(null);
        fetchProducts();
      } else {
        setInfoModal({ open: true, title: t('brand:brandProductsTab.deleteFailedTitle', 'Delete Failed'), message: getErrorMessage(data, t('brand:brandProductsTab.deleteFailedMessage', 'Failed to delete product.')) });
      }
    } catch (error) {
      console.error('Failed to delete product:', error);
      setInfoModal({ open: true, title: t('brand:brandProductsTab.deleteFailedTitle', 'Delete Failed'), message: t('brand:brandProductsTab.deleteFailedMessage', 'Failed to delete product.') });
    }
  };

  const handleBrandToggle = (brandId: number) => {
    setFormData(prev => ({
      ...prev,
      brand_ids: prev.brand_ids.includes(brandId)
        ? prev.brand_ids.filter(id => id !== brandId)
        : [...prev.brand_ids, brandId]
    }));
  };

  const handleOptionGroupToggle = (ogId: number) => {
    setFormData(prev => ({
      ...prev,
      option_group_ids: prev.option_group_ids.includes(ogId)
        ? prev.option_group_ids.filter(id => id !== ogId)
        : [...prev.option_group_ids, ogId]
    }));
  };

  // Filter products
  const filteredProducts = sortItems(products.filter(product => {
    const matchesSearch = product.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         (product.sku && product.sku.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesCategory = categoryFilter === 'all' || product.category_id?.toString() === categoryFilter;
    const matchesBrand = brandFilter === 'all' || product.brands?.some(b => b.id.toString() === brandFilter);
    const matchesStatus = statusFilter === 'all'
      || (statusFilter === 'active' ? product.is_active !== false : product.is_active === false);
    return matchesSearch && matchesCategory && matchesBrand && matchesStatus;
  }), sortKey);

  // ── 폰(≤768px) ── 요약 카드 + Filters 창 (PC 는 그대로)
  const isPhone = useIsPhone();
  const [openProductIds, setOpenProductIds] = useState<Set<number>>(new Set());
  const toggleProductOpen = (id: number) => setOpenProductIds(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const noEvent = { stopPropagation: () => {} } as unknown as React.MouseEvent;

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>
        {t('productsTab.loading')}
      </div>
    );
  }

  const categorySelectEl = (
          <FilterSelect
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">{t('productsTab.allCategories')}</option>
            {categories.map(cat => (
              <option key={cat.id} value={cat.id.toString()}>
                {cat.emoji} {cat.name}
              </option>
            ))}
          </FilterSelect>
  );
  const brandSelectEl = (
          <FilterSelect
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
          >
            <option value="all">{t('productsTab.allBrands')}</option>
            {brands.map(brand => (
              <option key={brand.id} value={brand.id.toString()}>
                {brand.name}
              </option>
            ))}
          </FilterSelect>
  );
  const statusSelectEl = (
          <FilterSelect
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'inactive' | 'all')}
          >
            <option value="active">{t('productsTab.activeOnly', { defaultValue: 'Active only' })}</option>
            <option value="inactive">{t('productsTab.inactiveOnly', { defaultValue: 'Inactive only' })}</option>
            <option value="all">{t('productsTab.allStatuses', { defaultValue: 'All statuses' })}</option>
          </FilterSelect>
  );

  /** 폰 카드 문제 꼬리표 — 판정은 PC 카드와 같은 marginStateOf · 연결 칸 그대로 */
  const phoneProblemTags = (product: Product) => {
    const tags: React.ReactNode[] = [];
    const noPrice = !product.unit_price || Number(product.unit_price) === 0;
    if (noPrice) tags.push(<MobileTag key="np" $tone="danger">{t('brand:ui.brandProducts.noPrice')}</MobileTag>);
    if (!product.product_ingredient_id && !product.product_recipe_id) tags.push(<MobileTag key="nl" $tone="warn">{product.sold_without_stock ? t('brand:ui.brandProducts.stockNotReduced') : t('common:link.notLinked', { defaultValue: 'Not linked' })}</MobileTag>);
    const ms = marginStateOf(product);
    if (ms.kind === 'noCost') tags.push(<MobileTag key="nc" $tone="warn">{t('brand:products.marginNoCost', { defaultValue: '원가 없음' })}</MobileTag>);
    if (ms.kind === 'noConvert') tags.push(<MobileTag key="cv" $tone="warn">{t('brand:products.marginNoConvert', { defaultValue: '단위 환산 불가' })}</MobileTag>);
    if (ms.kind === 'loss') tags.push(<MobileTag key="ls" $tone="danger">{t('brand:products.marginLoss', { defaultValue: '역마진' })}</MobileTag>);
    if (ms.kind === 'thin') tags.push(<MobileTag key="th" $tone="warn">{t('brand:products.marginThin', { defaultValue: '마진 적음' })}</MobileTag>);
    if (tags.length === 0 && (ms.kind === 'ok')) {
      tags.push(<span key="ok" style={{ fontSize: 12, color: '#6B7280' }}>{t('brand:products.margin', { defaultValue: '마진' })} {(ms.rate * 100).toFixed(0)}%</span>);
    }
    return tags;
  };
  const marginText = (product: Product) => {
    const ms = marginStateOf(product);
    return ms.kind === 'ok' || ms.kind === 'thin' || ms.kind === 'loss' ? `RM ${ms.margin.toFixed(2)} (${(ms.rate * 100).toFixed(0)}%)` : '—';
  };
  const shownProducts = (showMissingPriceOnly ? filteredProducts.filter((p: any) => !p.unit_price || Number(p.unit_price) === 0) : filteredProducts) as unknown as Product[];

  return (
    <div>
      {isPhone ? (
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }} data-testid="products-phone-toolbar">
        <SearchInput
          type="text"
          placeholder={t('productsTab.searchPlaceholder')}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          style={{ minWidth: 0, maxWidth: 'none', flex: 1 }}
        />
        <FilterSheetButton
          activeCount={(categoryFilter !== 'all' ? 1 : 0) + (brandFilter !== 'all' ? 1 : 0) + (statusFilter !== 'active' ? 1 : 0) + (sortKey !== 'newest' ? 1 : 0)}
          onClear={() => { setCategoryFilter('all'); setBrandFilter('all'); setStatusFilter('active'); setSortKey('newest'); }}
          data-testid="products-filters"
        >
          {categorySelectEl}
          {brandSelectEl}
          {statusSelectEl}
          <SortDropdown value={sortKey} onChange={setSortKey} />
        </FilterSheetButton>
        {canWrite && (<ThemedButton onClick={() => handleOpenModal()} style={{ flexShrink: 0, minHeight: 44, whiteSpace: 'nowrap' }}>
          + {t('brand:productsTab.phoneAdd', { defaultValue: 'Add' })}
        </ThemedButton>)}
      </div>
      ) : (
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '24px' }}>
        <FilterBar style={{ marginBottom: 0 }}>
          <SearchInput
            type="text"
            placeholder={t('productsTab.searchPlaceholder')}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          <FilterSelect
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">{t('productsTab.allCategories')}</option>
            {categories.map(cat => (
              <option key={cat.id} value={cat.id.toString()}>
                {cat.emoji} {cat.name}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
          >
            <option value="all">{t('productsTab.allBrands')}</option>
            {brands.map(brand => (
              <option key={brand.id} value={brand.id.toString()}>
                {brand.name}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'inactive' | 'all')}
          >
            <option value="active">{t('productsTab.activeOnly', { defaultValue: 'Active only' })}</option>
            <option value="inactive">{t('productsTab.inactiveOnly', { defaultValue: 'Inactive only' })}</option>
            <option value="all">{t('productsTab.allStatuses', { defaultValue: 'All statuses' })}</option>
          </FilterSelect>
          <SortDropdown value={sortKey} onChange={setSortKey} />
        </FilterBar>
        {canWrite && (<ThemedButton onClick={() => handleOpenModal()} style={{ flexShrink: 0 }}>
          {t('productsTab.addProduct')}
        </ThemedButton>)}
      </div>
      )}

      {(() => {
        const noPrice = filteredProducts.filter((p: any) => !p.unit_price || Number(p.unit_price) === 0).length;
        if (!noPrice) return null;
        return (
          <div style={{
            display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
            margin: '0 0 12px', padding: '10px 14px', borderRadius: '8px',
            background: '#F9FAFB', border: '1px solid #E5E7EB', fontSize: '13px', color: '#4B5563'
          }}>
            <span>Missing information</span>
            <button
              type="button"
              onClick={() => setShowMissingPriceOnly(v => !v)}
              style={{
                border: showMissingPriceOnly ? '1px solid #DC2626' : '1px solid #E5E7EB',
                background: showMissingPriceOnly ? '#FEE2E2' : '#FFFFFF',
                color: '#B91C1C', borderRadius: '999px', padding: '3px 10px',
                fontSize: '12px', fontWeight: 600, cursor: 'pointer'
              }}
            >
              No price {noPrice}
            </button>
          </div>
        );
      })()}

      {filteredProducts.length === 0 ? (
        <EmptyState>
          <EmptyTitle>
            {searchTerm || categoryFilter !== 'all' || brandFilter !== 'all'
              ? t('productsTab.noProductsFound')
              : t('productsTab.noProductsYet')}
          </EmptyTitle>
          <EmptyDescription>
            {searchTerm || categoryFilter !== 'all' || brandFilter !== 'all'
              ? t('common:emptyState.adjustFilters', 'Try adjusting your search or filter criteria.')
              : t('productsTab.startBuilding')}
          </EmptyDescription>
          {!searchTerm && categoryFilter === 'all' && brandFilter === 'all' && (
            canWrite && <ThemedButton onClick={() => handleOpenModal()}>{t('productsTab.addProduct')}</ThemedButton>
          )}
        </EmptyState>
      ) : isPhone ? (
        <MobileCardList data-testid="products-phone-list">
          {shownProducts.map(product => {
            const tags = phoneProblemTags(product);
            const noPrice = !product.unit_price || Number(product.unit_price) === 0;
            const notLinked = !product.product_ingredient_id && !product.product_recipe_id;
            const ms = marginStateOf(product);
            const accent = noPrice || ms.kind === 'loss' ? 'danger' as const : (notLinked || ms.kind === 'noCost' || ms.kind === 'noConvert') ? 'warn' as const : 'none' as const;
            const active = product.is_active !== false;
            return (
              <MobileListCard
                key={product.id}
                data-testid={`phone-product-${product.id}`}
                expanded={openProductIds.has(product.id)}
                onToggle={() => toggleProductOpen(product.id)}
                accent={accent}
                dimmed={!active}
                expandedContent={(
                  <>
                    {product.name.length > 28 && <div style={{ fontSize: 14, fontWeight: 700, color: '#0A2540', wordBreak: 'break-word' }}>{product.name}</div>}
                    <MobileDetailLine><span>{t('brand:products.margin', { defaultValue: '마진' })}</span><span>{marginText(product)}</span></MobileDetailLine>
                    <MobileDetailLine>
                      <span>{t('brand:ui.brandProducts.linked')}</span>
                      <span>
                        {product.product_ingredient_id
                          ? `${t('common:link.stockItemDirect', { defaultValue: 'Stock Item (direct)' })}${product.stockItem?.name ? ` · ${product.stockItem.name}` : ''}`
                          : product.product_recipe_id
                            ? `${t('common:link.recipe', { defaultValue: 'Recipe' })}: ${product.productRecipe?.name || product.product_recipe_id}`
                            : product.sold_without_stock
                              ? `${t('brand:ui.brandProducts.stockNotReduced')} · ${t('brand:ui.brandProducts.stockNotReducedHint')}`
                              : t('common:link.notLinked', { defaultValue: 'Not linked' })}
                      </span>
                    </MobileDetailLine>
                    {product.unit && (
                      <MobileDetailLine><span>{t('brand:brandProductsTab.unit')}</span><span>{sellerSpecLabel({ seller_unit: product.unit, base_quantity: product.base_quantity, seller_package_unit: product.package_unit, order_mode: product.order_mode })}</span></MobileDetailLine>
                    )}
                    <MobileDetailLine><span>{t('brand:brandProductsTab.minOrder')}</span><span>{product.min_order_quantity}</span></MobileDetailLine>
                    {product.brands && product.brands.length > 0 && (
                      <MobileDetailLine><span>{t('productsTab.allBrands')}</span><span>{product.brands.map(b => b.name).join(', ')}</span></MobileDetailLine>
                    )}
                    {product.is_set_menu && product.set_items && product.set_items.length > 0 && (
                      <MobileDetailLine><span>SET</span><span>{product.set_items.map(si => `${si.name} x${si.quantity}`).join(', ')}</span></MobileDetailLine>
                    )}
                    {canWrite && (<MobileButtonRow>
                      <ThemedButton onClick={() => handleOpenModal(product)} style={{ flex: 1 }}>{t('common:button.edit')}</ThemedButton>
                      <OverflowMenu
                        presentation="sheet"
                      triggerSize={44}
                      ariaLabel={t('brand:productsTab.phoneMore', { defaultValue: 'More actions' }) as string}
                      sheetTitle={product.name}
                      closeLabel={t('common:close', 'Close') as string}
                      items={[
                        { id: 'edit', label: t('common:button.edit') as string, onClick: () => handleOpenModal(product) },
                        { id: 'copy', label: t('common:button.copy') as string, onClick: () => handleCopyProduct(product, noEvent) },
                        { id: 'delete', label: t('common:button.delete') as string, variant: 'destructive', onClick: () => handleDeleteClick(product, noEvent) },
                      ]}
                    />
                    </MobileButtonRow>)}
                  </>
                )}
              >
                <MobileCardRow style={{ alignItems: 'flex-start' }}>
                  <div style={{ display: 'flex', gap: 10, minWidth: 0, flex: 1 }}>
                    {(product.image_url || product.emoji) && (
                      <div aria-hidden="true" style={{
                        width: 44, height: 44, borderRadius: 8, flexShrink: 0, fontSize: 22,
                        background: product.image_url ? `url(${product.image_url}) center/cover` : '#F1F4F8',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>{!product.image_url && product.emoji}</div>
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <MobileCardTitle title={product.name}>{product.name}{product.is_set_menu ? ' · SET' : ''}</MobileCardTitle>
                      <MobileCardMeta>
                        {[product.sku, product.category?.name].filter(Boolean).join(' · ')}
                        {!active && ` · ${t('common:status.inactive')}`}
                      </MobileCardMeta>
                    </div>
                  </div>
                  <MobileCardValue $color={noPrice ? '#B91C1C' : undefined}>RM {(Number(product.unit_price) || 0).toFixed(2)}</MobileCardValue>
                </MobileCardRow>
                <MobileCardRow>
                  <MobileCardTags>{tags}</MobileCardTags>
                  <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex' }}>
                    <button disabled={!canWrite}
                      type="button"
                      role="switch"
                      aria-checked={active}
                      aria-label={(active ? t('common:status.active') : t('common:status.inactive')) as string}
                      onClick={(e) => handleToggleActive(product, e)}
                      data-testid={`phone-product-toggle-${product.id}`}
                      style={{ width: 52, height: 44, margin: '-10px 0', border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', flexShrink: 0 }}
                    >
                      <span aria-hidden="true" style={{ position: 'relative', width: 40, height: 24, borderRadius: 999, background: active ? '#10B981' : '#C7CED6', transition: 'background 0.15s' }}>
                        <span style={{ position: 'absolute', top: 3, left: active ? 19 : 3, width: 18, height: 18, borderRadius: '50%', background: 'white', transition: 'left 0.15s', boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }} />
                      </span>
                    </button>
                  </span>
                </MobileCardRow>
              </MobileListCard>
            );
          })}
        </MobileCardList>
      ) : (
        <ProductsGrid>
          {(showMissingPriceOnly ? filteredProducts.filter((p: any) => !p.unit_price || Number(p.unit_price) === 0) : filteredProducts).map(product => (
            <ProductCard
              key={product.id}
              isActive={product.is_active}
              onClick={() => handleOpenModal(product)}
            >
              <ProductHeader>
                <ProductImage src={product.image_url}>
                  {!product.image_url && (product.emoji || '📦')}
                </ProductImage>
                <ProductInfo>
                  <ProductName>
                    {product.name}
                    {product.is_set_menu && <SetBadge>{'SET'}</SetBadge>}
                  </ProductName>
                  {product.sku && <ProductSku>SKU: {product.sku}</ProductSku>}
                  {product.category && (
                    <ProductCategory>
                      {product.category.emoji} {product.category.name}
                    </ProductCategory>
                  )}
                  {product.is_set_menu && product.set_items && product.set_items.length > 0 && (
                    <SetItemsSummary>
                      Set: {product.set_items.map(si => `${si.name} x${si.quantity}`).join(', ')}
                    </SetItemsSummary>
                  )}
                </ProductInfo>
              </ProductHeader>

              <ProductDetails>
                <DetailRow>
                  <DetailLabel>{t('brand:brandProductsTab.unitPrice')}</DetailLabel>
                  <PriceValue>RM {(Number(product.unit_price) || 0).toFixed(2)}</PriceValue>
                </DetailRow>
                {/* 마진 — 공급업체 가격(또는 레시피 원가)과 비교한 금액. 무엇이 비었는지 구분해 말한다. */}
                {(() => {
                  const ms = marginStateOf(product);
                  if (ms.kind === 'noLink') return null;        // 아래 Linked 행이 이미 경고한다
                  if (ms.kind === 'noConvert') return (
                    <DetailRow>
                      <DetailLabel>{t('brand:products.margin', { defaultValue: '마진' })}</DetailLabel>
                      <StatusBadge status="warning" size="small"
                        title={t('brand:products.marginNoConvertHint', {
                          defaultValue: '판매 단위({{from}})와 원가 단위({{to}})를 서로 바꿀 수 없어 마진을 계산할 수 없습니다',
                          from: ms.fromUnit || '-', to: ms.toUnit || '-' }) as string}>
                        {t('brand:products.marginNoConvert', { defaultValue: '단위 환산 불가' })}
                      </StatusBadge>
                    </DetailRow>
                  );
                  if (ms.kind === 'noCost') return (
                    <DetailRow>
                      <DetailLabel>{t('brand:products.margin', { defaultValue: '마진' })}</DetailLabel>
                      <StatusBadge status="warning" size="small"
                        title={t('brand:products.marginNoCostHint', { defaultValue: '연결된 곳의 원가가 0이라 마진을 계산할 수 없습니다 — 공급업체 가격을 넣어 주세요' }) as string}>
                        {t('brand:products.marginNoCost', { defaultValue: '원가 없음' })}
                      </StatusBadge>
                    </DetailRow>
                  );
                  if (ms.kind === 'noPrice') return (
                    <DetailRow>
                      <DetailLabel>{t('brand:products.margin', { defaultValue: '마진' })}</DetailLabel>
                      <StatusBadge status="error" size="small"
                        title={t('brand:products.marginNoPriceHint', { defaultValue: '원가 RM {{cost}} 인데 판매가가 비어 있습니다', cost: ms.cost.toFixed(2) }) as string}>
                        {t('brand:products.marginNoPrice', { defaultValue: '판매가 없음' })}
                      </StatusBadge>
                    </DetailRow>
                  );
                  const label = `RM ${ms.margin.toFixed(2)} (${(ms.rate * 100).toFixed(0)}%)`;
                  const hint = t('brand:products.marginHint', {
                    defaultValue: '판매가 RM {{price}} − 원가 RM {{cost}} ({{base}}{{unit}} 기준)',
                    price: (Number(product.unit_price) || 0).toFixed(2), cost: ms.cost.toFixed(2),
                    base: Number(product.base_quantity) || 1, unit: product.unit || ''
                  }) as string;
                  return (
                    <DetailRow>
                      <DetailLabel>{t('brand:products.margin', { defaultValue: '마진' })}</DetailLabel>
                      {ms.kind === 'loss' ? (
                        <StatusBadge status="error" size="small" title={hint}>
                          {t('brand:products.marginLoss', { defaultValue: '역마진' })} {label}
                        </StatusBadge>
                      ) : ms.kind === 'thin' ? (
                        <StatusBadge status="warning" size="small" title={hint}>
                          {t('brand:products.marginThin', { defaultValue: '마진 적음' })} {label}
                        </StatusBadge>
                      ) : (
                        <DetailValue title={hint}>{label}</DetailValue>
                      )}
                    </DetailRow>
                  );
                })()}
                {/* 무엇에 연결됐는지 목록에서 바로 보이게 (2026-09-04 Irene 요청).
                    규칙: **프로덕트는 레시피 또는 재고아이템(직접) 둘 중 하나에 연결된다.**
                    판정은 컬럼으로 한다 — `product_ingredient_id` 가 있으면 재고아이템 다이렉트,
                    `product_recipe_id` 가 있으면 레시피, 둘 다 없으면 미연결. 이름으로 판정하던 것은
                    자동 레시피와 함께 없앴다 (docs/TRADE_STRUCTURE.md §2-1).
                    아무 데도 안 붙은 것은 눈에 띄어야 한다 — 팔리는데 재고가 안 빠지는 상태다. */}
                <DetailRow>
                  <DetailLabel>{t('brand:ui.brandProducts.linked')}</DetailLabel>
                  {/* 연결된 이름(포장재는 이름이 아주 길다)이 배지에 그대로 들어가면
                      space-between 행을 밀어 카드 레이아웃이 무너진다(2026-09-04 Irene).
                      → 배지는 이름을 자르고, 전체 이름은 title 로 띄운다. */}
                  {product.product_ingredient_id ? (
                    <LinkBadgeSlot title={product.stockItem?.name || ''}>
                      <StatusBadge status="success" size="small">
                        {t('common:link.stockItemDirect', { defaultValue: 'Stock Item (direct)' })}
                      </StatusBadge>
                    </LinkBadgeSlot>
                  ) : product.product_recipe_id ? (
                    <LinkBadgeSlot title={product.productRecipe?.name || String(product.product_recipe_id)}>
                      <StatusBadge status="success" size="small">
                        {`${t('common:link.recipe', { defaultValue: 'Recipe' })}: ${product.productRecipe?.name || product.product_recipe_id}`}
                      </StatusBadge>
                    </LinkBadgeSlot>
                  ) : (
                    <StatusBadge status="warning" size="small">{product.sold_without_stock ? t('brand:ui.brandProducts.stockNotReduced') : t('common:link.notLinked', { defaultValue: 'Not linked' })}</StatusBadge>
                  )}
                </DetailRow>
                {product.sold_without_stock && (
                  <div style={{ fontSize: 12, color: '#B45309', margin: '-4px 0 8px' }}>{t('brand:ui.brandProducts.stockNotReducedHint')}</div>
                )}
                {/* 판매가가 비어 있으면 눈에 보이게 — 운영 실측 109개 중 39개가 0 이었다.
                    0 원으로 팔리는 게 아니라 아직 안 넣은 것이라, 목록에서 바로 골라낼 수 있어야 한다. */}
                {(!product.unit_price || Number(product.unit_price) === 0) && (
                  <DetailRow>
                    <span />
                    <StatusBadge status="error" size="small">{t('brand:ui.brandProducts.noPrice')}</StatusBadge>
                  </DetailRow>
                )}
                {product.unit && (
                  <DetailRow>
                    <DetailLabel>{t('brand:brandProductsTab.unit')}</DetailLabel>
                    {/* 규격 한 줄 «10 kg/BOX» (2026-09-11 Irene 「1kg/pack 이런식으로」) */}
                    <DetailValue>{sellerSpecLabel({ seller_unit: product.unit, base_quantity: product.base_quantity, seller_package_unit: product.package_unit, order_mode: product.order_mode })}</DetailValue>
                  </DetailRow>
                )}
                <DetailRow>
                  <DetailLabel>{t('brand:brandProductsTab.minOrder')}</DetailLabel>
                  <DetailValue>{product.min_order_quantity}</DetailValue>
                </DetailRow>
              </ProductDetails>

              {product.brands && product.brands.length > 0 && (
                <BadgeContainer>
                  {product.brands.map(brand => (
                    <BrandBadge key={brand.id}>{brand.name}</BrandBadge>
                  ))}
                </BadgeContainer>
              )}

              {product.optionGroups && product.optionGroups.length > 0 && (
                <BadgeContainer>
                  {product.optionGroups.map(og => (
                    <OptionBadge key={og.id}>{og.name}</OptionBadge>
                  ))}
                </BadgeContainer>
              )}

              <CardSpacer />
              <ProductActions onClick={(e) => e.stopPropagation()}>
                {canWrite && (<ActionButton onClick={() => handleOpenModal(product)}>
                  {t('common:button.edit')}
                </ActionButton>)}
                {canWrite && (<CopyButton onClick={(e) => handleCopyProduct(product, e)}>
                  {t('common:button.copy')}
                </CopyButton>)}
                {canWrite && (<ToggleButton isActive={product.is_active} onClick={(e) => handleToggleActive(product, e)}>
                  {product.is_active ? t('common:status.active') : t('common:status.inactive')}
                </ToggleButton>)}
                {canWrite && (<ActionButton variant="danger" onClick={(e) => handleDeleteClick(product, e)}>
                  {t('common:button.delete')}
                </ActionButton>)}
              </ProductActions>
            </ProductCard>
          ))}
        </ProductsGrid>
      )}

      {/* Add/Edit Modal */}
      {showModal && (
        <Modal
          isOpen={showModal}
          onClose={handleCloseModal}
          title={editingProduct ? t('productsTab.editProduct') : t('productsTab.addProduct')}
          maxWidth="700px"
        >
          <form onSubmit={handleSubmit}>
            <fieldset disabled={!canWrite} style={{ display: 'contents' }}>
            <FormRow>{/* ≤640px 에서 한 칸(2026-11-30 설계 §5-3) */}
              <UIFormGroup>
                <FormLabel>Name *</FormLabel>
                <FormInput
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Product name"
                  required
                  aria-describedby="bp-name-left"
                  aria-invalid={charLength(formData.name) > NAME_MAX}
                  style={charLength(formData.name) > NAME_MAX ? { borderColor: '#DC2626' } : undefined}
                />
                <CharsLeft id="bp-name-left" value={formData.name} max={NAME_MAX} />
              </UIFormGroup>

              <UIFormGroup>
                <FormLabel>{'SKU'}</FormLabel>
                <FormInput
                  type="text"
                  value={formData.sku}
                  onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                  placeholder="Product code"
                />
              </UIFormGroup>
            </FormRow>

            <UIFormGroup>
              <FormLabel>{'Category'}</FormLabel>
              <FormSelect
                value={formData.category_id}
                onChange={(e) => setFormData({ ...formData, category_id: e.target.value })}
              >
                <option value="">{'No category'}</option>
                {categories.map(cat => (
                  <option key={cat.id} value={cat.id.toString()}>
                    {cat.emoji} {cat.name}
                  </option>
                ))}
              </FormSelect>
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{'Description'}</FormLabel>
              <FormTextArea
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Product description"
                rows={2}
              />
            </UIFormGroup>

            {/*
              판매 규격 — 판매자가 생각하는 순서로 채운다(2026-10-05 Fable 설계 §4-C · Irene 「완전 쉽게 알 수 없어?」):
                주문 방식 → 한 묶음 규격 → 가격 → 최소 주문 → 상품 종류 → 현재 재고.
              맨 위 문장(구매자가 보는 것)은 칸을 바꾸면 즉시 갱신된다. 정식 명칭(§2-2)은 그대로, 설명만 붙인다.
              문구·규칙 = components/Common/SellerProductSpecGuide (공급업체 폼과 같은 한 벌).
            */}
            <SellerSpecSummary title={specCopy.summaryTitle} text={specCopy.summary} />

            {/* 1. 주문 방식 — 구매자가 «몇 개» 로 담을지 «몇 kg» 로 담을지 */}
            <UIFormGroup>
              <FormLabel>{t('products.fields.orderMode', 'Order Method')}</FormLabel>
              <OrderModeHint style={{ marginTop: 0, marginBottom: 6 }}>{specCopy.orderModeQuestion}</OrderModeHint>
              <OrderModeRow role="radiogroup" aria-label={t('products.fields.orderMode', 'Order Method') as string}>
                {(['pack', 'measure'] as OrderMode[]).map((mode) => (
                  <OrderModeOption key={mode} $active={formData.order_mode === mode}>
                    <input
                      type="radio"
                      name="brand_order_mode"
                      value={mode}
                      checked={formData.order_mode === mode}
                      onChange={() => setFormData({ ...formData, order_mode: mode })}
                    />
                    <span>
                      {mode === 'pack'
                        ? t('products.orderMode.pack', 'By count (pack / box)')
                        : t('products.orderMode.measure', 'By weight or volume (kg, g, L, ml)')}
                    </span>
                  </OrderModeOption>
                ))}
              </OrderModeRow>
            </UIFormGroup>

            {/* 2. 한 묶음 규격 — [취급 기준숫자 45] [취급단위 g] 가 [기준단위(포장) pack] 하나 → «1 pack = 45 g».
                무게로 주문하면 kg 자체가 주문 단위라 기준숫자·포장 칸을 접는다. */}
            <UIFormGroup>
              <FormLabel>{specCopy.specTitle}</FormLabel>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
                {formData.order_mode !== 'measure' && (
                  <UIFormGroup>
                    <FormLabel>{specCopy.baseQuantityLabel} *</FormLabel>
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
                )}
                <UIFormGroup>
                  <FormLabel>{specCopy.unitLabel} *</FormLabel>
                  <FormSelect
                    value={formData.unit}
                    onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                    required
                  >
                    <option value="">{t('common:sellerProduct.fields.selectUnit', 'Select unit')}</option>
                    {/* 내용물 단위만(kg·g·L·ml·piece). 포장 이름은 기준단위(포장) 칸 — 옛 상품의 값은 그대로 남긴다.
                        서비스는 파는 단위가 시간이라 'hour' 를 더한다(2026-09-13 · Irene 「단위가 시간이거든」).
                        재고 상품에는 넣지 않는다 — 매장 재고 단위 목록(8개 고정)에 없는 값이라 재고로 넘어갈 수 없다. */}
                    {withCurrentUnit(
                      formData.product_kind === 'service' ? [...CONTENT_UNIT_OPTIONS, 'hour'] : CONTENT_UNIT_OPTIONS,
                      formData.unit
                    ).map(u => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </FormSelect>
                </UIFormGroup>
                {formData.order_mode !== 'measure' && (
                  <UIFormGroup>
                    {/* 기준단위(포장) — 매장이 발주할 때 수량에 붙는 단위 «10 kg/BOX × 3 BOX» (2026-09-11 Irene). 자유 입력. */}
                    <FormLabel>{t('products.fields.packageUnit', 'Package Unit')}</FormLabel>
                    <FormInput
                      type="text"
                      list="brand-package-unit-options"
                      maxLength={50}
                      value={formData.package_unit}
                      onChange={(e) => setFormData({ ...formData, package_unit: e.target.value })}
                      placeholder={t('products.fields.packageUnitPlaceholder', 'e.g. box, pack, bottle') as string}
                    />
                    <datalist id="brand-package-unit-options">
                      {PACKAGE_UNIT_SUGGESTIONS.map((u) => <option key={u} value={u} />)}
                    </datalist>
                  </UIFormGroup>
                )}
              </div>
              {formData.order_mode !== 'measure' && <OrderModeHint>{specCopy.specHint}</OrderModeHint>}
              {specCopy.specPreview && (
                <OrderModeHint style={{ color: '#0A2540', fontWeight: 600 }}>{specCopy.specPreview}</OrderModeHint>
              )}
            </UIFormGroup>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
              {/* 3. 가격 — 무엇 1개의 가격인지 라벨에 박는다(«1 pack 가격») + 내용물 기준 단가 */}
              <UIFormGroup>
                <FormLabel>{specCopy.priceLabel} *</FormLabel>
                <FormInput
                  type="number"
                  step="0.01"
                  min="0"
                  value={formData.unit_price}
                  onChange={(e) => setFormData({ ...formData, unit_price: e.target.value })}
                  placeholder="0.00"
                  required
                />
                <OrderModeHint>{specCopy.priceMeaning}</OrderModeHint>
              </UIFormGroup>

              {/* 4. 최소 주문 — 하한(그 위로는 1개씩). 서버가 구매자 경로에서 막는다(utils/poMinOrder.js) */}
              <UIFormGroup>
                <FormLabel>{specCopy.minLabel}</FormLabel>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FormInput
                    type="number"
                    min={formData.order_mode === 'measure' ? '0.01' : '1'}
                    step={formData.order_mode === 'measure' ? '0.01' : '1'}
                    value={formData.min_order_quantity}
                    onChange={(e) => setFormData({ ...formData, min_order_quantity: e.target.value })}
                  />
                  {specCopy.orderUnit && <span style={{ fontSize: '13px', color: '#4B5563', whiteSpace: 'nowrap' }}>{specCopy.orderUnit}</span>}
                </div>
                <OrderModeHint>{specCopy.minHint}</OrderModeHint>
              </UIFormGroup>
            </div>

            {/*
              5. 상품 종류 (2026-09-13 · Irene 「주문제작 / 서비스·기타 이렇게 나눠져야」).
              «재고를 세는가»와 «배송이 있는가»는 다른 축이라 셋으로 나눈다.
                재고 상품   재고 셈 · 배송 함 (기본 = 종전 동작)
                주문제작    재고 안 셈 · 배송 함
                서비스/기타 재고 안 셈 · 배송 없음 → 판매자가 «완료 처리» 하면 끝
            */}
            <UIFormGroup>
              <FormLabel>{t('products.fields.kind', 'Product type')}</FormLabel>
              <OrderModeRow role="radiogroup" aria-label={t('products.fields.kind', 'Product type') as string}>
                {(['stock', 'made_to_order', 'service'] as ProductKind[]).map((kind) => (
                  <OrderModeOption key={kind} $active={formData.product_kind === kind}>
                    <input
                      type="radio"
                      name="brand_product_kind"
                      value={kind}
                      checked={formData.product_kind === kind}
                      onChange={() => setFormData({ ...formData, product_kind: kind })}
                    />
                    <span>
                      {kind === 'stock'
                        ? t('products.fields.kindStock', 'Stocked goods')
                        : kind === 'made_to_order'
                          ? t('products.fields.kindMadeToOrder', 'Made to order')
                          : t('products.fields.kindService', 'Service / other')}
                    </span>
                  </OrderModeOption>
                ))}
              </OrderModeRow>
              <OrderModeHint>
                {formData.product_kind === 'stock'
                  ? t('products.fields.kindStockHint', 'Counted in stock and shipped — the usual case.')
                  : formData.product_kind === 'made_to_order'
                    ? t('products.fields.kindMadeToOrderHint', 'No stock is kept; made when an order comes in, then shipped.')
                    : t('products.fields.kindServiceHint', 'No stock and no delivery — mark it complete when the work is done.')}
              </OrderModeHint>
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{'Product Image'}</FormLabel>
              <ImageUploadDropzone
                value={formData.image_url}
                onChange={(url) => setFormData({ ...formData, image_url: url || '' })}
                label=""
                helpText="Upload a product image (max 2MB)"
              />
            </UIFormGroup>

            <UIFormGroup>
              <CheckboxLabel>
                <input
                  type="checkbox"
                  checked={formData.is_set_menu}
                  onChange={(e) => setFormData({ ...formData, is_set_menu: e.target.checked, set_items: e.target.checked ? formData.set_items : [] })}
                />
                Set Menu (bundle multiple products)
              </CheckboxLabel>
            </UIFormGroup>

            {formData.is_set_menu && (
              <UIFormGroup>
                <FormLabel>Set Items *</FormLabel>
                {formData.set_items.length > 0 && (
                  <div style={{ marginBottom: '12px' }}>
                    {formData.set_items.map(item => (
                      <div key={item.productId} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 12px', background: '#F9FAFB', borderRadius: '6px', marginBottom: '4px' }}>
                        <span style={{ flex: 1, fontSize: '14px' }}>{item.name}</span>
                        <button type="button" onClick={() => handleUpdateSetMenuItemQuantity(item.productId, -1)} style={{ width: '28px', height: '28px', border: '1px solid #6B7280', borderRadius: '4px', background: 'white', cursor: 'pointer' }}>-</button>
                        <span style={{ minWidth: '24px', textAlign: 'center', fontWeight: 600 }}>{item.quantity}</span>
                        <button type="button" onClick={() => handleUpdateSetMenuItemQuantity(item.productId, 1)} style={{ width: '28px', height: '28px', border: '1px solid #6B7280', borderRadius: '4px', background: 'white', cursor: 'pointer' }}>+</button>
                        <button type="button" onClick={() => handleRemoveSetMenuItem(item.productId)} style={{ color: '#DC2626', background: 'none', border: 'none', cursor: 'pointer', fontSize: '16px' }}>x</button>
                      </div>
                    ))}
                  </div>
                )}
                <FormInput
                  type="text"
                  placeholder="Search products to add..."
                  value={setMenuSearchQuery}
                  onChange={(e) => setSetMenuSearchQuery(e.target.value)}
                  style={{ marginBottom: '8px' }}
                />
                <div style={{ maxHeight: '200px', overflowY: 'auto', background: '#F9FAFB', borderRadius: '8px', padding: '8px' }}>
                  {products
                    .filter(p => !p.is_set_menu && (editingProduct ? p.id !== editingProduct.id : true))
                    .filter(p => !setMenuSearchQuery || p.name.toLowerCase().includes(setMenuSearchQuery.toLowerCase()) || (p.sku && p.sku.toLowerCase().includes(setMenuSearchQuery.toLowerCase())))
                    .map(p => (
                      <div
                        key={p.id}
                        onClick={() => handleAddSetMenuItem(p.id)}
                        style={{
                          padding: '8px 12px', cursor: 'pointer', borderRadius: '6px', marginBottom: '2px',
                          background: formData.set_items.some(si => si.productId === p.id) ? '#EEF2FF' : 'white',
                          border: '1px solid #C7CED6', fontSize: '13px',
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                        }}
                      >
                        <span>{p.emoji || '📦'} {p.sku ? `${p.sku} ` : ''}{p.name}</span>
                        <span style={{ color: '#4B5563' }}>RM {(Number(p.unit_price) || 0).toFixed(2)}</span>
                      </div>
                    ))
                  }
                </div>
              </UIFormGroup>
            )}

            <UIFormGroup>
              <FormLabel>{t('brandProducts.distribution.label', { defaultValue: 'Distribution Scope' })}</FormLabel>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 0' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="distmode"
                    checked={formData.distribution_mode === 'all'}
                    onChange={() => setFormData(prev => ({ ...prev, distribution_mode: 'all' }))}
                  />
                  <span><strong>{t('brandProducts.distribution.allTitle', { defaultValue: 'All franchises' })}</strong> — {t('brandProducts.distribution.allDesc', { defaultValue: 'Automatically available to every franchise across all my brands' })}</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="distmode"
                    checked={formData.distribution_mode === 'specific_brands'}
                    onChange={() => setFormData(prev => ({ ...prev, distribution_mode: 'specific_brands' }))}
                  />
                  <span><strong>{t('brandProducts.distribution.brandsTitle', { defaultValue: 'Specific brands only' })}</strong> — {t('brandProducts.distribution.brandsDesc', { defaultValue: 'All franchises in the selected brands' })}</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="distmode"
                    checked={formData.distribution_mode === 'specific_restaurants'}
                    onChange={() => setFormData(prev => ({ ...prev, distribution_mode: 'specific_restaurants' }))}
                  />
                  <span><strong>{t('brandProducts.distribution.restaurantsTitle', { defaultValue: 'Specific restaurants only' })}</strong> — {t('brandProducts.distribution.restaurantsDesc', { defaultValue: 'Only the selected franchises can order' })}</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="distmode"
                    checked={formData.distribution_mode === 'external_buyers'}
                    onChange={() => setFormData(prev => ({ ...prev, distribution_mode: 'external_buyers' }))}
                  />
                  <span><strong>{t('brandProducts.distribution.externalTitle', { defaultValue: 'Buyers outside my franchises' })}</strong> — {t('brandProducts.distribution.externalDesc', { defaultValue: 'Other businesses can order this too. Who may order is set in Company Info.' })}</span>
                </label>
              </div>
            </UIFormGroup>

            {formData.distribution_mode === 'specific_brands' && (
              <UIFormGroup>
                <FormLabel>{t('brandProductsTab.targetBrands', 'Target Brands')}</FormLabel>
                <CheckboxGroup>
                  {brands.map(brand => (
                    <CheckboxItem key={brand.id}>
                      <input
                        type="checkbox"
                        checked={formData.brand_ids.includes(brand.id)}
                        onChange={() => handleBrandToggle(brand.id)}
                      />
                      <span>{brand.name}</span>
                    </CheckboxItem>
                  ))}
                </CheckboxGroup>
              </UIFormGroup>
            )}

            {formData.distribution_mode === 'specific_restaurants' && (
              <UIFormGroup>
                <FormLabel>{t('brandProductsTab.targetRestaurants', 'Target Stores')}</FormLabel>
                {restaurants.length === 0 ? (
                  <div style={{ padding: 12, background: '#F9FAFB', borderRadius: 8, color: '#4B5563', fontSize: 13 }}>
                    No restaurants available.
                  </div>
                ) : (
                  <CheckboxGroup>
                    {restaurants.map(r => (
                      <CheckboxItem key={r.id}>
                        <input
                          type="checkbox"
                          checked={(formData.restaurant_ids || []).includes(r.id)}
                          onChange={() => setFormData(prev => ({
                            ...prev,
                            restaurant_ids: (prev.restaurant_ids || []).includes(r.id)
                              ? (prev.restaurant_ids || []).filter(id => id !== r.id)
                              : [...(prev.restaurant_ids || []), r.id]
                          }))}
                        />
                        <span>{r.name}{r.brand_name ? ` (${r.brand_name})` : ''}</span>
                      </CheckboxItem>
                    ))}
                  </CheckboxGroup>
                )}
              </UIFormGroup>
            )}

            <UIFormGroup>
              <FormLabel>{'Option Groups'}</FormLabel>
              {optionGroups.length > 0 ? (
                <CheckboxGroup>
                  {optionGroups.map(og => (
                    <CheckboxItem key={og.id}>
                      <input
                        type="checkbox"
                        checked={formData.option_group_ids.includes(og.id)}
                        onChange={() => handleOptionGroupToggle(og.id)}
                      />
                      <span>{og.name} {og.is_required ? '(Required)' : ''}</span>
                    </CheckboxItem>
                  ))}
                </CheckboxGroup>
              ) : (
                <div style={{ padding: '12px', background: '#F9FAFB', borderRadius: '8px', color: '#4B5563', fontSize: '13px' }}>
                  No option groups available. Create option groups in the Options tab first.
                </div>
              )}
            </UIFormGroup>

            {!formData.product_ingredient_id && (
              <UIFormGroup>
                <FormLabel>{'Linked Product Recipe'}</FormLabel>
                <SearchableSelect
                  options={productRecipes.map(recipe => ({
                    value: recipe.id,
                    label: recipe.name,
                    subLabel: `Cost: RM ${Number(recipe.total_ingredient_cost || 0).toFixed(2)}`
                  }))}
                  value={formData.product_recipe_id}
                  onChange={(value) => setFormData({ ...formData, product_recipe_id: value as number | null })}
                  placeholder="Search or select recipe..."
                  allowClear={true}
                  noOptionsMessage="No product recipes found"
                />
              </UIFormGroup>
            )}

            {/* 재고아이템 다이렉트 — 프로덕트 = 재고아이템 (docs/TRADE_STRUCTURE.md §2-1).
                재고아이템 **하나**를 그대로 가리킨다. 수량 칸도, 줄 추가도, 합계도 없다 —
                "그대로"라서 1:1 이고, 환산을 넣는 순간 그게 레시피가 된다(Irene 2026-09-04).
                레시피와 상호 배타: 한쪽을 고르면 다른 쪽은 비운다. */}
            {!formData.product_recipe_id && (
              <UIFormGroup>
                <FormLabel>{t('common:link.stockItemDirect', { defaultValue: 'Stock Item (direct)' })}</FormLabel>
                <SearchableSelect
                  options={pickableStock(productIngredientsList, formData.product_ingredient_id).map(ing => ({
                    value: ing.id,
                    label: ing.name,
                    subLabel: `${ing.unit} / RM ${Number(ing.unit_cost || 0).toFixed(2)}`
                  }))}
                  value={formData.product_ingredient_id || null}
                  onChange={(value) => setFormData({
                    ...formData,
                    product_ingredient_id: (value as number) || null,
                    product_recipe_id: null
                  })}
                  placeholder="Search or select stock item..."
                  allowClear={true}
                  noOptionsMessage="No stock items available"
                />
                {formData.product_ingredient_id && (() => {
                  const si = productIngredientsList.find(i => i.id === formData.product_ingredient_id);
                  if (!si) return null;
                  return (
                    <div style={{ marginTop: '6px', fontSize: '12.5px', color: '#4B5563' }}>
                      {/* `unit_cost` 는 **기준양만큼**의 값이다 — 「1 g · RM 48」처럼 보여주면
                          10kg 한 박스 값을 1g 값으로 읽게 된다(2026-09-20 김치 −540% 사고). */}
                      {Number(si.base_quantity) || 1} {si.unit} · RM {Number(si.unit_cost || 0).toFixed(2)}
                      {Number(si.base_quantity) > 1 && (
                        <> ({formatUnitPrice(Number(si.unit_cost || 0) / (Number(si.base_quantity) || 1), si.unit, 'MYR')})</>
                      )}
                    </div>
                  );
                })()}
                {formData.product_ingredient_id && (() => {
                  const si = productIngredientsList.find(i => i.id === formData.product_ingredient_id);
                  return si ? renderStockItemFields('linked', si) : null;
                })()}
                {/* 고를 재고아이템이 없을 때 여기서 바로 만든다 — 재고아이템 화면으로 나갔다 오지 않게.
                    이름·단위·기준수량은 위에 적은 값을 그대로 쓴다(따로 또 적지 않는다). */}
                {/* 파는 기준 ↔ 사는 기준 — 같은 물건의 두 방향을 한 줄씩. 마진은 여기서 계산해 보여 준다
                    (숫자를 저장하지 않는다 — 두 규격에서 그때그때 읽는다). */}
                {formData.product_ingredient_id && (() => {
                  const sellPrice = parseFloat(formData.unit_price) || 0;
                  const sellBq = parseFloat(formData.base_quantity) || 1;
                  const sellUnit = formData.unit || '';
                  const sellPkg = formData.package_unit.trim() || (sellBq !== 1 ? 'pack' : sellUnit);
                  // 사는 기준 — 발주 줄 1개에 든 양(환산)으로 나눠야 «우리 재고 단위 하나» 값이 된다.
                  const buyPrice = buySpec ? Number(buySpec.unit_price) : NaN;
                  const conv = buySpec && Number(buySpec.unit_conversion) > 0 ? Number(buySpec.unit_conversion) : 1;
                  const buyPerStockUnit = Number.isFinite(buyPrice) ? buyPrice / conv : NaN;
                  // 그 값은 재고아이템 단위(예: g) 기준이라 파는 단위(예: kg)와 그냥 빼면 안 된다
                  // — 목록 카드와 **같은 계산기**로 환산한다(2026-09-20 Sawah Mas +124537% 사고).
                  const si = productIngredientsList.find(i => i.id === formData.product_ingredient_id);
                  const ms = marginStateOf({
                    product_ingredient_id: formData.product_ingredient_id,
                    stockItem: (Number.isFinite(buyPerStockUnit) && buyPerStockUnit > 0)
                      ? { unit: si?.unit, base_quantity: 1, unit_cost: buyPerStockUnit }
                      // 공급처가 없으면 원가 칸의 지금 값으로 — 저장 전에도 마진이 맞게 보인다
                      : (si ? { ...si, unit_cost: parseFloat(siCost) || 0 } : si),
                    unit: sellUnit,
                    base_quantity: sellBq,
                    unit_price: sellPrice,
                  });
                  const hasMargin = ms.kind === 'ok' || ms.kind === 'thin' || ms.kind === 'loss';
                  return (
                    <div style={{
                      marginTop: '10px', padding: '10px 12px', background: '#F9FAFB',
                      border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '12.5px', color: '#0A2540', lineHeight: 1.7
                    }}>
                      <div>
                        <strong>{t('products.sellBasis', { defaultValue: 'We sell' })}</strong>
                        {' — '}{sellBq} {sellUnit}{sellPkg ? `/${sellPkg}` : ''} · RM {sellPrice.toFixed(2)}
                      </div>
                      <div style={{ color: buySpec ? '#0A2540' : '#4B5563' }}>
                        <strong>{t('products.buyBasis', { defaultValue: 'We buy' })}</strong>
                        {' — '}
                        {buySpec
                          ? `${buySpec.base_quantity || 1} ${buySpec.seller_unit || sellUnit}${buySpec.seller_package_unit ? `/${buySpec.seller_package_unit}` : ''} · RM ${Number(buySpec.unit_price).toFixed(2)}${buySpec.seller_product_name ? ` (${buySpec.seller_product_name})` : ''}`
                          : t('products.buyBasisNone', { defaultValue: 'not linked yet — use the button below' })}
                      </div>
                      {hasMargin && (
                        <div style={{ marginTop: '4px', color: (ms as any).margin >= 0 ? '#0A2540' : '#B91C1C' }}>
                          <strong>{t('products.marginLabel', { defaultValue: 'Margin' })}</strong>
                          {` — RM ${(ms as any).cost.toFixed(2)} → RM ${sellPrice.toFixed(2)} / ${sellBq} ${sellUnit}${sellPkg ? `/${sellPkg}` : ''} (RM ${(ms as any).margin.toFixed(2)} · ${((ms as any).rate * 100).toFixed(0)}%)`}
                        </div>
                      )}
                      {ms.kind === 'noConvert' && (
                        <div style={{ marginTop: '4px', color: '#B45309' }}>
                          <strong>{t('products.marginLabel', { defaultValue: 'Margin' })}</strong>
                          {' — '}
                          {t('products.marginNoConvert', { defaultValue: '단위 환산 불가' })}
                          {` (${ms.fromUnit} / ${ms.toUnit})`}
                        </div>
                      )}
                    </div>
                  );
                })()}
                {formData.product_ingredient_id && (() => {
                  const si = productIngredientsList.find(i => i.id === formData.product_ingredient_id);
                  return (
                    <div style={{ marginTop: '8px' }}>
                      <ThemedButton
                        type="button"
                        variant="secondary"
                        onClick={() => setConnectSeller({
                          id: formData.product_ingredient_id as number,
                          name: si?.name || formData.name,
                          unit: si?.unit || formData.unit
                        })}
                      >
                        {t('products.connectSupplierSource', { defaultValue: 'Where do we buy this?' })}
                      </ThemedButton>
                      {/* 카탈로그에 아직 없는 상품 — 여기서 만들어 붙인다(고르기와 만들기는 다른 일이라 버튼도 둘). */}
                      <ThemedButton
                        type="button"
                        variant="secondary"
                        style={{ marginLeft: 8 }}
                        onClick={() => setCreateSeller({
                          id: formData.product_ingredient_id as number,
                          name: si?.name || formData.name,
                          unit: si?.unit || formData.unit,
                          // 재고아이템 규격으로 창을 채운다(2026-10-15 Fable D1)
                          base_quantity: (si as any)?.base_quantity, package_unit: (si as any)?.package_unit, package_quantity: (si as any)?.package_quantity
                        })}
                      >
                        {t('products.createSupplierProduct', { defaultValue: 'Create supplier product' })}
                      </ThemedButton>
                    </div>
                  );
                })()}
                {!formData.product_ingredient_id && (
                  <div style={{ marginTop: '8px' }}>
                    <CheckboxLabel>
                      <input
                        type="checkbox"
                        checked={createStockItem}
                        onChange={(e) => setCreateStockItem(e.target.checked)}
                      />
                      {t('products.createStockItemWithProduct', {
                        defaultValue: 'Also create a stock item for this product when saving'
                      })}
                    </CheckboxLabel>
                    {createStockItem && (
                      <div style={{ marginTop: '4px', fontSize: '12.5px', color: '#4B5563' }}>
                        {formData.name.trim() || '—'} · {formData.base_quantity || 1} {formData.unit || '—'}
                      </div>
                    )}
                    {createStockItem && renderStockItemFields('new', {
                      name: formData.name, unit: formData.unit,
                      base_quantity: formData.base_quantity, package_unit: formData.package_unit.trim() || null
                    })}
                  </div>
                )}
                {/* 재고아이템 없이 그대로 파는 재고 상품 — 수량은 이 상품 자체에 센다(주문 단위 수 · §5-12 A) */}
                {!formData.product_ingredient_id && !createStockItem && formData.product_kind === 'stock' && (
                  <UIFormGroup style={{ marginTop: '12px', marginBottom: 0 }}>
                    <FormLabel>{specCopy.stockLabel}</FormLabel>
                    <FormInput
                      type="number"
                      step="1"
                      min="0"
                      value={formData.current_stock ?? 0}
                      onChange={(e) => setFormData({ ...formData, current_stock: parseFloat(e.target.value) || 0 })}
                      placeholder="0"
                    />
                    <OrderModeHint>{specCopy.stockHint}</OrderModeHint>
                    <OrderModeHint>
                      {t('products.selfStockHint', { defaultValue: 'Counted on this product itself. Link or create a stock item and it is counted there instead.' })}
                    </OrderModeHint>
                  </UIFormGroup>
                )}
              </UIFormGroup>
            )}

            <UIFormGroup style={{ marginBottom: 0 }}>
              <CheckboxLabel>
                <input
                  type="checkbox"
                  checked={formData.is_active}
                  onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                />
                Active
              </CheckboxLabel>
            </UIFormGroup>

            {/* 폰: 긴 폼에서도 저장·취소가 늘 아래에 보이게(2026-11-30 설계 §5-3) · 저장 실패 안내는 단추 바로 위 */}
            </fieldset>
            <div style={isPhone
              ? { marginTop: '24px', position: 'sticky', bottom: -16, background: 'white', padding: '12px 0', borderTop: '1px solid #E5E7EB', zIndex: 1 }
              : { marginTop: '24px' }}>
              <FormSaveError message={formError} />
              <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                <ModalButton type="button" onClick={handleCloseModal} disabled={isSubmitting}>
                  Cancel
                </ModalButton>
                {canWrite && (<ModalButton type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Saving...' : (editingProduct ? 'Update' : 'Create')}
                </ModalButton>)}
              </div>
            </div>
          </form>
        </Modal>
      )}

      {/* Delete Confirm Modal */}
      <ConfirmModal
        isOpen={deleteModalOpen}
        onCancel={() => {
          setDeleteModalOpen(false);
          setProductToDelete(null);
        }}
        onConfirm={handleDeleteConfirm}
        title="Delete Product"
        message={`Are you sure you want to delete "${productToDelete?.name}"? This action cannot be undone.`}
        confirmText="Delete"
        cancelText="Cancel"
      />
      <SimilarNameDialog
        isOpen={similarConfirm.open}
        candidates={similarConfirm.candidates}
        actionLabel={(c) => (c.kind === 'stock_item' && !editingProduct ? (t('common:similarName.useSellAsIs', 'Sell this stock item') as string)
          : c.kind === 'brand_product' && products.some((p) => p.id === c.id) ? (t('common:similarName.useOpen', 'Open this') as string) : null)}
        onUse={(c) => {
          setSimilarConfirm({ open: false, candidates: [], retry: null });
          if (c.kind === 'stock_item') { submitProduct(true, c.id); return; }
          const existing = products.find((p) => p.id === c.id);
          if (existing) { handleCloseModal(); handleOpenModal(existing); }
        }}
        onCreateAnyway={() => {
          const retry = similarConfirm.retry;
          setSimilarConfirm({ open: false, candidates: [], retry: null });
          if (retry) retry();
        }}
        onCancel={() => setSimilarConfirm({ open: false, candidates: [], retry: null })}
        createLabel={editingProduct ? (t('common:similarName.saveAnyway', 'Save anyway') as string) : undefined}
      />
      <RegisterExternalSupplierModal
        target={createSeller}
        targetKind="product_ingredient"
        buyerApiBase={brands[0] ? `/api/brands/${brands[0].id}` : ''}
        buyerScopeQS={brands[0] ? `?entity_type=brand&entity_id=${brands[0].id}` : ''}
        onClose={() => setCreateSeller(null)}
        onRegistered={() => { setCreateSeller(null); fetchProducts(); }}
      />
      <ConnectSellerModal
        open={!!connectSeller}
        ingredient={connectSeller}
        targetKind="product_ingredient"
        buyerApiBase={brands[0] ? `/api/brands/${brands[0].id}` : '/api/brands/0'}
        onClose={() => setConnectSeller(null)}
        onConnected={() => { setConnectSeller(null); fetchProducts(); }}
      />
      <ConfirmModal
        isOpen={stockDup.open}
        title={t('products.stockItemExistsTitle', { defaultValue: 'A stock item with this name already exists' })}
        message={
          `${stockDup.candidates.slice(0, 5).map((c) => `• ${c.name}${c.unit ? ` (${c.unit})` : ''}`).join('\n')}`
          + '\n\n'
          + t('products.stockItemExistsBody', {
              defaultValue: 'Link this product to the existing stock item instead of creating a second one?'
            })
          + '\n'
          + t('products.stockItemExistsKeepsValues', {
              defaultValue: "That stock item's stock and cost stay as they are. You can change them in Edit Product."
            })
        }
        onConfirm={async () => {
          const { productId, candidates } = stockDup;
          setStockDup({ open: false, productId: null, candidates: [] });
          if (productId && candidates[0]) {
            const ok = await linkStockItem(productId, { existing_stock_item_id: candidates[0].id });
            if (ok) { handleCloseModal(); fetchProducts(); fetchStockItems(); }
          }
        }}
        onCancel={() => setStockDup({ open: false, productId: null, candidates: [] })}
        confirmText={t('products.useExistingStockItem', { defaultValue: 'Use the existing one' })}
        cancelText={t('common:cancel', 'Cancel')}
        type="warning"
      />
      <ConfirmModal
        isOpen={infoModal.open}
        title={infoModal.title}
        message={infoModal.message}
        onConfirm={() => setInfoModal({ open: false, title: '', message: '' })}
        onCancel={() => setInfoModal({ open: false, title: '', message: '' })}
        confirmText={t('common:ok', 'OK')}
        type="info"
        singleButton
      />
    </div>
  );
};

export default BrandProductsTab;
