import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { EmptyState } from '../../components/UI/TableComponents';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import { SearchInput, FilterSelect } from '../../components/Common/FilterComponents';
import ListControlsBar from '../../components/Common/ListControlsBar';
import SortDropdown, { SortKey, sortItems } from '../../components/Common/SortDropdown';
import { useAuth } from '../../contexts/AuthContext';
import { Modal, ModalButton, ModalWarning, FormGroup as UIFormGroup, FormLabel, FormInput, FormSelect, FormTextArea } from '../../components/UI/Modal';
import ImageUploadDropzone from '../../components/Common/ImageUploadDropzone';
import SearchableSelect from '../../components/Common/SearchableSelect';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import { formatCurrency, getCurrencySymbol } from '../../utils/currency';
import { fetchAPI } from '../../utils/api';
import { STANDARD_UNITS, calculateIngredientCost, calculateCostPerUnit, formatQuantity } from '../../utils/unitConversion';
import ConfirmModal from '../../components/ConfirmModal';
import AlertDialog from '../../components/Common/AlertDialog';
import { useManagerAccess } from '../../hooks/useManagerAccess';

interface ProductRecipesTabProps {
  /**
   * Active brand id resolved by parent page from /api/brands (BG owns 1+ brands).
   * Required for create flows that need a target brand_id; null only during the
   * brief loading window before the parent has resolved the brand list.
   */
  brandId?: number | null;
  onCountChange?: (count: number) => void;
  categoryRefreshKey?: number;
}

interface ProductRecipe {
  id: number;
  brand_id: number;
  code: string | null;
  name: string;
  description: string | null;
  category_id: number | null;
  category?: ProductRecipeCategory;
  emoji: string | null;
  image: string | null;
  image_url?: string | null;
  yield_amount: number;
  yield_unit: string;
  total_ingredient_cost: number;
  suggested_price: number | null;
  prep_time: number | null;
  cook_time: number | null;
  instructions: string | null;
  instructions_summary: string | null;
  instructions_detail: string | null;
  is_active: boolean;
  recipeIngredients?: RecipeIngredient[];
}

interface ProductRecipeCategory {
  id: number;
  name: string;
  emoji: string | null;
}

interface ProductIngredient {
  id: number;
  code: string;
  name: string;
  unit: string;
  base_quantity: number;
  unit_cost: number;
  category?: { id: number; name: string; emoji?: string };
  is_active: boolean;
}

interface RecipeIngredient {
  id?: number;
  recipe_id?: number;
  ingredient_id: number;
  quantity: number;
  unit: string;
  cost: number;
  notes: string | null;
  ingredient?: ProductIngredient;
}

// Styled Components
const RecipesGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr));
  gap: 20px;
  margin-top: 24px;
`;

const RecipeImageFull = styled.div`
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 8px 8px 0 0;
  overflow: hidden;
  background: #F4F6F9;
  display: flex;
  align-items: center;
  justify-content: center;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
`;

const RecipeCard = styled.div<{ isActive?: boolean }>`
  background: white;
  border-radius: 12px;
  border: 1px solid #C7CED6;
  padding: 20px;
  transition: all 0.2s;
  opacity: ${props => props.isActive !== false ? 1 : 0.6};
  cursor: pointer;
  display: flex;
  flex-direction: column;

  &:hover {
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
    transform: translateY(-2px);
    border-color: #635BFF;
  }
`;

const RecipeHeader = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-bottom: 16px;
`;


const RecipeInfo = styled.div`
  flex: 1;
  min-width: 0;
`;

const RecipeName = styled.h3`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-word;
`;

const RecipeCategoryBadge = styled.div`
  display: inline-block;
  padding: 4px 8px;
  background: #F0F4FF;
  color: #635BFF;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
`;

const RecipeDescription = styled.p`
  font-size: 14px;
  color: #4B5563;
  margin: 12px 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
`;

const RecipeCosts = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin: 16px 0;
  padding: 12px;
  background: #F1F4F8;
  border-radius: 8px;
`;

const CostItem = styled.div``;

const CostLabel = styled.div`
  font-size: 11px;
  color: #4B5563;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 4px;
`;

const CostValue = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: #0A2540;
`;

const CardSpacer = styled.div`
  flex: 1;
  min-height: 12px;
`;

const RecipeIngredients = styled.div`
  padding-top: 12px;
  border-top: 1px solid #C7CED6;
`;

const IngredientsCount = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-bottom: 8px;
`;

const IngredientTags = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
`;

const IngredientTag = styled.span`
  display: inline-block;
  padding: 2px 8px;
  background: #F1F4F8;
  color: #374151;
  border-radius: 12px;
  font-size: 11px;
  font-weight: 500;
`;

const RecipeMetaInfo = styled.div`
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: #4B5563;
  margin: 8px 0;
  padding: 8px;
  background: #F9FAFB;
  border-radius: 6px;
`;

const MetaItem = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;

  span {
    color: #6B7280;
  }

  strong {
    color: #1F2937;
    font-weight: 600;
  }
`;

const InstructionsPreview = styled.div`
  font-size: 13px;
  color: #4B5563;
  margin: 8px 0;
  padding: 8px;
  background: #FEFCE8;
  border-radius: 6px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
`;

const RecipeActions = styled.div`
  display: flex;
  gap: 8px;
  margin-top: auto;
  padding-top: 16px;
`;

const ActionButton = styled.button<{ variant?: 'primary' | 'secondary' | 'danger' }>`
  flex: 1;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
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


const SectionTitle = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin: 8px 0;
`;

const IngredientsList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
`;

const IngredientHeaderRow = styled.div`
  display: grid;
  grid-template-columns: 3fr 1fr 0.7fr 2fr 1fr 40px;
  gap: 8px;
  padding: 8px 0;
  margin-bottom: 8px;
  border-bottom: 1px solid #C7CED6;

  span {
    font-size: 13px;
    font-weight: 600;
    color: #4B5563;
  }

  @media (max-width: 768px) {
    display: none;
  }
`;

// 재료 한 줄의 값 — 읽기 전용 표시.
const LineCostCell = styled.div`
  font-size: 13px;
  color: #1F2937;
  text-align: right;
  padding: 0 4px;
  white-space: nowrap;
`;

const IngredientRow = styled.div`
  display: grid;
  grid-template-columns: 3fr 1fr 0.7fr 2fr 1fr 40px;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;

  @media (max-width: 768px) {
    grid-template-columns: 1fr;
  }
`;

const RemoveButton = styled.button`
  background: #FEE2E2;
  color: #DC2626;
  border: 1px solid #FCA5A5;
  border-radius: 8px;
  width: 38px;
  height: 38px;
  cursor: pointer;
  transition: all 0.2s;
  font-size: 18px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;

  &:hover {
    background: #FCA5A5;
  }
`;

const AddButton = styled.button`
  background: #F0F4FF;
  color: #635BFF;
  border: none;
  border-radius: 8px;
  padding: 10px 16px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  margin-bottom: 16px;

  &:hover {
    background: #E0E7FF;
  }
`;

const CostSummary = styled.div`
  padding: 16px 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-top: 1px solid #C7CED6;
`;

const CostSummaryLabel = styled.div`
  font-size: 14px;
  color: #4B5563;
  font-weight: 600;
`;

const CostSummaryValue = styled.div`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
`;

const ButtonGroup = styled.div`
  display: flex;
  gap: 12px;
  justify-content: flex-end;
  margin-top: 8px;
`;

// View mode styles

// Emoji Picker Styles
const EmojiPicker = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
  gap: 6px;
  max-height: 160px;
  overflow-y: auto;
  padding: 8px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  background: #F9FAFB;
`;

const EmojiOption = styled.button<{ selected?: boolean }>`
  width: 36px;
  height: 36px;
  font-size: 20px;
  background: ${props => props.selected ? '#635BFF' : 'white'};
  border: 1px solid ${props => props.selected ? '#635BFF' : '#C7CED6'};
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;

  &:hover {
    background: ${props => props.selected ? '#635BFF' : '#F0F0FF'};
    border-color: #635BFF;
    transform: scale(1.1);
  }
`;

// Recipe Modal Styles (Cooking-focused popup)
const RecipeModalOverlay = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: center;
  align-items: flex-start;
  overflow-y: auto;
  padding: 40px 0;
  z-index: 1000;
`;

const RecipeModalContent = styled.div`
  background: white;
  border-radius: 16px;
  max-width: 600px;
  width: 100%;
  max-height: 90vh;
  overflow-y: auto;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.2);
  margin: auto 0;
`;

const RecipeModalHeader = styled.div`
  padding: 24px;
  border-bottom: 1px solid #C7CED6;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
`;

const RecipeModalTitle = styled.h2`
  font-size: 24px;
  font-weight: 700;
  color: #0A2540;
  margin: 0;
`;

const RecipeModalClose = styled.button`
  background: none;
  border: none;
  font-size: 24px;
  color: #4B5563;
  cursor: pointer;
  padding: 4px;
  line-height: 1;

  &:hover {
    color: #0A2540;
  }
`;

const RecipeModalBody = styled.div`
  padding: 24px;
`;

const RecipeTimeRow = styled.div`
  display: flex;
  gap: 24px;
  margin-bottom: 24px;
  padding: 16px;
  background: #F1F4F8;
  border-radius: 12px;
`;

const RecipeTimeItem = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
`;

const RecipeTimeIcon = styled.span`
  font-size: 20px;
`;

const RecipeTimeLabel = styled.span`
  font-size: 14px;
  color: #4B5563;
`;

const RecipeTimeValue = styled.span`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
`;

const RecipeSection = styled.div`
  margin-bottom: 24px;
`;

const RecipeSectionTitle = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin: 0 0 12px 0;
  padding-bottom: 8px;
  border-bottom: 1px solid #C7CED6;
`;

const RecipeIngredientList = styled.ul`
  list-style: none;
  padding: 0;
  margin: 0;
`;

const RecipeIngredientItem = styled.li`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #F1F4F8;

  &:last-child {
    border-bottom: none;
  }
`;

const RecipeIngredientName = styled.span`
  font-size: 15px;
  color: #0A2540;
`;

const RecipeIngredientQty = styled.span`
  font-size: 15px;
  font-weight: 600;
  color: #635BFF;
`;

const RecipeSummaryText = styled.p`
  font-size: 15px;
  color: #374151;
  line-height: 1.8;
  margin: 0;
  white-space: pre-wrap;
`;

const RecipeDetailText = styled.div`
  font-size: 15px;
  color: #1F2937;
  line-height: 1.8;
  white-space: pre-wrap;
`;

// View Mode Styled Components (same design as RecipesTab)
const ViewContainer = styled.div`
  display: flex;
  flex-direction: column;
  gap: 24px;
`;

const ViewHeader = styled.div`
  display: flex;
  gap: 20px;
  align-items: flex-start;
`;

const ViewImage = styled.div`
  width: 200px;
  height: 200px;
  border-radius: 12px;
  overflow: hidden;
  flex-shrink: 0;
  background: #F1F4F8;
  display: flex;
  align-items: center;
  justify-content: center;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
`;


const ViewTitleSection = styled.div`
  flex: 1;
`;

const ViewTitle = styled.h2`
  font-size: 28px;
  font-weight: 700;
  color: #0A2540;
  margin: 0 0 8px 0;
`;

const ViewCategoryBadge = styled.span`
  display: inline-block;
  padding: 6px 12px;
  background: #F0F4FF;
  color: #635BFF;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
`;

const ViewDescription = styled.p`
  font-size: 15px;
  color: #4B5563;
  margin: 16px 0 0 0;
  line-height: 1.6;
`;

const ViewSection = styled.div`
  padding: 0;
  margin-bottom: 8px;
`;

const ViewSectionTitle = styled.h3`
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
  margin: 0 0 12px 0;
  padding-bottom: 8px;
  border-bottom: 1px solid #C7CED6;
`;

const ViewGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;

  @media (max-width: 768px) {
    grid-template-columns: repeat(2, 1fr);
  }
`;

const ViewGridItem = styled.div`
  text-align: center;
  padding: 16px;
  background: #F1F4F8;
  border-radius: 12px;
`;

const ViewGridLabel = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-bottom: 4px;
`;

const ViewGridValue = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
`;

const ViewInstructions = styled.div`
  font-size: 15px;
  color: #1F2937;
  line-height: 1.8;
  white-space: pre-wrap;
`;

const ViewIngredientTable = styled.table`
  width: 100%;
  border-collapse: collapse;

  th, td {
    padding: 12px;
    text-align: left;
    border-bottom: 1px solid #C7CED6;
  }

  th {
    font-size: 12px;
    font-weight: 600;
    color: #4B5563;
    text-transform: uppercase;
  }

  td {
    font-size: 14px;
    color: #1F2937;
  }

  th:last-child, td:last-child {
    text-align: right;
  }

  tr:last-child td {
    border-bottom: none;
  }
`;

const ViewTotalRow = styled.div`
  display: flex;
  justify-content: space-between;
  padding: 12px 0;
  margin-top: 12px;
  border-top: 1px solid #C7CED6;
  font-weight: 600;

  span:first-child {
    color: #4B5563;
  }

  span:last-child {
    color: #635BFF;
    font-size: 16px;
  }
`;

const ProductRecipesTab: React.FC<ProductRecipesTabProps> = ({ brandId: brandIdProp, onCountChange, categoryRefreshKey }) => {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { user } = useAuth();
  const { defaultCurrency } = useBrandCurrency();
  const [selectedCurrency, setSelectedCurrency] = useState<string>('RM');
  const { t } = useTranslation(['recipes', 'brand', 'common']);
  const [recipes, setRecipes] = useState<ProductRecipe[]>([]);
  // `ingredients` = 이름·원가를 **찾아 쓰는** 목록(비활성 포함 전체).
  // `pickerIngredients` = 드롭다운에 **고르게 내놓는** 목록(비활성 제외).
  // 하나로 쓰면 비활성이 된 재료를 쓰는 레시피에서 이름·원가가 통째로 깨진다(2026-09-09).
  const [ingredients, setIngredients] = useState<ProductIngredient[]>([]);
  const [pickerIngredients, setPickerIngredients] = useState<ProductIngredient[]>([]);
  const [categories, setCategories] = useState<ProductRecipeCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [linkedProducts, setLinkedProducts] = useState<Record<number, string[]>>({});
  const [viewMode, setViewMode] = useState<'compact' | 'image'>(() => {
    const saved = localStorage.getItem('brandProductRecipesViewMode');
    return saved === 'image' ? 'image' : 'compact';
  });

  // Modal states
  const [showModal, setShowModal] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<ProductRecipe | null>(null);
  const [saving, setSaving] = useState(false);

  // Recipe Modal states
  const [showRecipeModal, setShowRecipeModal] = useState(false);
  const [recipeModalData, setRecipeModalData] = useState<ProductRecipe | null>(null);

  // Form data
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category_id: '',
    emoji: '',
    image: '',
    yield_amount: '1',
    yield_unit: 'portion',
    prep_time: '',
    cook_time: '',
    instructions_summary: '',
    instructions_detail: '',
    suggested_price: ''
  });

  // Form error state
  const [formError, setFormError] = useState<string | null>(null);

  // Recipe ingredients in form
  const [formIngredients, setFormIngredients] = useState<Array<{
    ingredient_id: number;
    quantity: string;
    unit: string;
    notes: string;
    ingredient?: ProductIngredient;   // 서버가 준 재료(목록에 없어도 이름·원가를 안다)
    saved_cost?: number | string;     // 저장돼 있던 줄 원가
  }>>([]);

  // View mode for modal
  const [isViewMode, setIsViewMode] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deletingRecipe, setDeletingRecipe] = useState<ProductRecipe | null>(null);

  // Emoji options for recipe
  const emojiOptions = [
    // Food
    '🍖', '🍲', '🍚', '🥓', '🍜', '🍗', '🥟', '🥘', '🍣', '🍤', '🍔', '🍟', '🍝', '🥗',
    '🌮', '🌯', '🥙', '🫔', '🥪', '🌭', '🍕', '🍞', '🥐', '🥖', '🥨', '🥯', '🧇', '🥞',
    '🍳', '🥚', '🧈', '🥩', '🍙', '🍘', '🍥', '🍢', '🍠', '🥠', '🧆',
    // Beverages
    '☕', '🍵', '🥤', '🍺', '🍷', '🥛', '🧃', '🧋', '🍹', '🍸', '🍶', '🥃', '🍾', '🧉',
    '🫖', '🍼', '🧊',
    // Desserts
    '🍰', '🍨', '🍡', '🍮', '🍩', '🍪', '🧁', '🍫', '🍬', '🥧', '🍭', '🍯', '🥮',
    '🍦', '🍧', '🎂', '🥜', '🌰', '🥥',
    // Fruits & Vegetables
    '🍓', '🍇', '🍈', '🍉', '🍊', '🍋', '🍌', '🍍', '🥭', '🍎', '🍏', '🍐', '🍑',
    '🍒', '🥝', '🍅', '🥑', '🌶️', '🥒', '🥬', '🥦', '🧄', '🧅', '🌽', '🥕', '🥔', '🍄',
    // Default
    '📋'
  ];

  // Prefer the explicit prop from parent (multi-brand selector). Fall back to
  // user.brand_id only for legacy users on a single-brand account where the
  // parent might not have resolved /api/brands yet — in practice parent
  // resolves first, so this fallback is defensive only.
  const brandId = brandIdProp ?? user?.brand_id ?? null;

  useEffect(() => {
    if (defaultCurrency) {
      setSelectedCurrency(defaultCurrency);
    }
  }, [defaultCurrency]);

  const fetchData = useCallback(async () => {
    if (!brandId) return;

    try {
      setLoading(true);
      // Pass brand_id query so backend's requireBrandScope filters to the
      // selected brand (BG can own multiple brands; without the filter we'd
      // mix recipes across brands).
      const q = `?brand_id=${brandId}`;
      const [recipesRes, ingredientsRes, categoriesRes] = await Promise.all([
        fetchAPI(`/api/product-recipes${q}`),
        fetchAPI('/api/product-ingredients'),  // BG owner-scoped, brand-agnostic
        fetchAPI(`/api/product-recipe-categories${q}`)
      ]);

      if (recipesRes.success) {
        setRecipes(recipesRes.data || []);
        onCountChange?.(recipesRes.data?.length || 0);
      }
      if (ingredientsRes.success) {
        const all: ProductIngredient[] = ingredientsRes.data || [];
        setIngredients(all);                                    // 조회용 — 비활성도 들어 있다
        setPickerIngredients(all.filter(i => i.is_active));      // 선택기 — 활성만 고를 수 있다
      }
      if (categoriesRes.success) {
        setCategories(categoriesRes.data || []);
      }

      // Fetch brand products to show linked products on recipe cards (filter to active brand)
      try {
        const bpRes = await fetchAPI(`/api/brand-products${q}`);
        const bpList = (Array.isArray(bpRes?.data) ? bpRes.data : Array.isArray(bpRes) ? bpRes : []);
        const map: Record<number, string[]> = {};
        (Array.isArray(bpList) ? bpList : []).forEach((bp: any) => {
          if (bp.product_recipe_id) {
            if (!map[bp.product_recipe_id]) map[bp.product_recipe_id] = [];
            map[bp.product_recipe_id].push(bp.name);
          }
        });
        setLinkedProducts(map);
      } catch (e) { /* ignore */ }
    } catch (error) {
      console.error('Failed to fetch data:', error);
    } finally {
      setLoading(false);
    }
  }, [brandId, onCountChange]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Refresh categories when categoryRefreshKey changes
  useEffect(() => {
    if (categoryRefreshKey) {
      fetchCategories();
    }
  }, [categoryRefreshKey]);

  const fetchCategories = async () => {
    try {
      const response = await fetchAPI('/api/product-recipe-categories');
      if (response.success) {
        setCategories(response.data || []);
      }
    } catch (error) {
      console.error('Failed to fetch categories:', error);
    }
  };

  const handleOpenModal = (recipe?: ProductRecipe, isViewMode: boolean = false) => {
    setIsViewMode(isViewMode);
    setFormError(null);
    if (recipe) {
      setEditingRecipe(recipe);
      setFormData({
        name: recipe.name,
        description: recipe.description || '',
        category_id: recipe.category_id?.toString() || '',
        emoji: recipe.emoji || '',
        image: recipe.image || '',
        yield_amount: recipe.yield_amount?.toString() || '1',
        yield_unit: recipe.yield_unit || 'portion',
        prep_time: recipe.prep_time?.toString() || '',
        cook_time: recipe.cook_time?.toString() || '',
        instructions_summary: recipe.instructions_summary || '',
        instructions_detail: recipe.instructions_detail || '',
        suggested_price: recipe.suggested_price?.toString() || ''
      });
      // Load recipe ingredients
      if (recipe.recipeIngredients) {
        setFormIngredients(recipe.recipeIngredients.map(ri => ({
          ingredient_id: ri.ingredient_id,
          quantity: ri.quantity.toString(),
          unit: ri.unit,
          notes: ri.notes || '',
          // 서버가 이미 붙여 준 재료·저장 원가를 들고 다닌다 — 목록에서 못 찾아도
          // 이름·원가를 제대로 보여주고, 저장 때 원가를 0 으로 덮지 않기 위해서다.
          ingredient: (ri as any).ingredient,
          saved_cost: (ri as any).cost
        })));
      } else {
        setFormIngredients([]);
      }
    } else {
      setEditingRecipe(null);
      setFormData({
        name: '',
        description: '',
        category_id: '',
        emoji: '',
        image: '',
        yield_amount: '1',
        yield_unit: 'portion',
        prep_time: '',
        cook_time: '',
        instructions_summary: '',
        instructions_detail: '',
        suggested_price: ''
      });
      setFormIngredients([]);
    }
    setShowModal(true);
  };

  const handleOpenRecipeModal = (recipe: ProductRecipe) => {
    setRecipeModalData(recipe);
    setShowRecipeModal(true);
  };

  const handleCloseRecipeModal = () => {
    setShowRecipeModal(false);
    setRecipeModalData(null);
  };

  const addIngredientRow = () => {
    setFormIngredients([...formIngredients, {
      ingredient_id: 0,
      quantity: '',
      unit: '', // Empty until ingredient selected
      notes: ''
    }]);
  };

  const updateIngredientRow = (index: number, field: string, value: any) => {
    const updated = [...formIngredients];
    updated[index] = { ...updated[index], [field]: value };

    // Auto-fill unit when ingredient selected
    if (field === 'ingredient_id') {
      const ing = ingredients.find(i => i.id === value);
      if (ing) {
        updated[index].unit = ing.unit;
      }
    }

    setFormIngredients(updated);
  };

  const removeIngredientRow = (index: number) => {
    setFormIngredients(formIngredients.filter((_, i) => i !== index));
  };

  // 레시피 줄 → 재료 해석. **서버가 준 값이 1순위**다.
  //   목록(`ingredients`)은 화면 사정으로 걸러질 수 있지만, 서버 응답의 `fi.ingredient` 는
  //   그 줄이 실제로 가리키는 재료다. 이 순서를 뒤집었다가 이름이 «Ingredient #307» 로
  //   뜨고 원가가 0 이 됐다(운영 실측: 비활성 재료 #307 #308, 저장 원가 10.50·3.75).
  const resolveIng = (fi: any): any =>
    fi?.ingredient || ingredients.find(i => i.id === fi?.ingredient_id) || null;

  // 재료 한 줄의 값 — Irene 2026-09-05 "재료옆에 각각 가격표시".
  //   ⚠ 하단 합계와 **같은 식**이어야 한다 — 그래서 합계가 이 함수를 쓴다.
  //   ⚠ **저장 식과도 같아야 한다** — 보이는 값과 저장되는 값이 달랐다(단위 변환 유무).
  const lineCost = (fi: any): number | null => {
    const ing = resolveIng(fi);
    if (!ing || !fi.quantity) return null;
    const qty = parseFloat(fi.quantity);
    if (!isFinite(qty)) return null;
    const baseQty = parseFloat(String(ing.base_quantity || 1)) || 1;
    const perUnit = parseFloat(String(ing.unit_cost ?? 0)) / baseQty;
    const converted = calculateIngredientCost(perUnit, ing.unit, qty, fi.unit || ing.unit);
    if (converted !== null) return converted;
    const saved = parseFloat(String(fi.saved_cost ?? ''));
    return isFinite(saved) ? saved : null;
  };

  const calculateTotalCost = () => formIngredients.reduce((sum, fi) => sum + (lineCost(fi) || 0), 0);

  // 목록·상세에 보이는 «총 재료 원가» — 줄 값과 **같은 식으로 다시 더한다**.
  //   저장된 `total_ingredient_cost` 를 그대로 믿지 않는 이유: 재료를 못 찾으면 0 을 저장하던
  //   옛 결함 때문에 0 이 박힌 레시피가 있다. 줄 값은 제대로 나오는데 합계만 0 이면
  //   «고쳤는데 원가가 여전히 0» 으로 보인다.
  const recipeTotalCost = (recipe: any): number => {
    const lines = recipe?.recipeIngredients || [];
    if (lines.length) {
      const sum = lines.reduce((s: number, ri: any) => s + (lineCost(ri) || 0), 0);
      if (sum > 0) return sum;
    }
    const stored = parseFloat(String(recipe?.total_ingredient_cost ?? 0));
    return isFinite(stored) ? stored : 0;
  };

  // 드롭다운에 내놓을 목록 = 활성 재료 + **이 레시피가 이미 쓰고 있는 재료**.
  //   후자를 빼면 비활성이 된 재료를 쓰는 줄이 편집 화면에서 빈 칸으로 보인다.
  const ingredientOptions = React.useMemo(() => {
    const base: any[] = pickerIngredients.length ? pickerIngredients : ingredients;
    const have = new Set(base.map((x: any) => String(x.id)));
    const extra: any[] = [];
    formIngredients.forEach((fi: any) => {
      const id = fi?.ingredient_id;
      if (id === undefined || id === null || have.has(String(id))) return;
      const resolved = resolveIng(fi);
      if (!resolved) return;
      have.add(String(id));
      extra.push({ ...resolved, id });
    });
    return [...base, ...extra];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerIngredients, ingredients, formIngredients]);

  const handleSave = async () => {
    setFormError(null);

    if (!formData.name.trim()) {
      setFormError((t('brand:productRecipesTab.nameRequired', 'Recipe name is required') as string));
      return;
    }

    if (!formData.yield_amount || parseFloat(formData.yield_amount) <= 0) {
      setFormError((t('brand:productRecipesTab.yieldMustBePositive', 'Yield amount must be greater than 0') as string));
      return;
    }

    try {
      setSaving(true);

      const payload = {
        // brand_id is REQUIRED by the backend for multi-brand Brand Generals (a BG that
        // owns >1 brand has no single fallback). Without it, recipe creation 400'd and the
        // Brand Menu "Linked Recipe" dropdown stayed empty. brandId = the selected brand.
        brand_id: brandId,
        name: formData.name,
        description: formData.description || null,
        category_id: formData.category_id ? parseInt(formData.category_id) : null,
        emoji: formData.emoji || null,
        image: formData.image || null,
        yield_amount: parseFloat(formData.yield_amount) || 1,
        yield_unit: formData.yield_unit || 'portion',
        prep_time: formData.prep_time ? parseInt(formData.prep_time) : null,
        cook_time: formData.cook_time ? parseInt(formData.cook_time) : null,
        instructions_summary: formData.instructions_summary || null,
        instructions_detail: formData.instructions_detail || null,
        suggested_price: formData.suggested_price ? parseFloat(formData.suggested_price) : null,
        ingredients: formIngredients
          .filter(fi => fi.ingredient_id && fi.quantity)
          .map(fi => {
            // 원가는 화면에 보이는 줄 값(`lineCost`)과 **같은 식**으로 저장한다.
            // 재료를 못 찾거나 단위 환산이 안 되면 **0 으로 덮지 않고 저장돼 있던 값을 지킨다**.
            const computed = lineCost(fi);
            const saved = parseFloat(String(fi.saved_cost ?? ''));
            const cost = computed !== null ? computed : (isFinite(saved) ? saved : 0);
            return {
              ingredient_id: fi.ingredient_id,
              quantity: parseFloat(fi.quantity),
              unit: fi.unit,
              cost,
              notes: fi.notes || null
            };
          })
      };

      const url = editingRecipe
        ? `/api/product-recipes/${editingRecipe.id}`
        : '/api/product-recipes';
      const method = editingRecipe ? 'PUT' : 'POST';

      const response = await fetchAPI(url, {
        method,
        body: JSON.stringify(payload)
      });

      if (response.success) {
        setShowModal(false);
        setFormError(null);
        fetchData();
      } else {
        setFormError(response.error || (t('brand:productRecipesTab.saveFailed', 'Failed to save recipe') as string));
      }
    } catch (error) {
      console.error('Failed to save recipe:', error);
      setFormError((t('brand:productRecipesTab.saveFailed', 'Failed to save recipe') as string));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (recipe: ProductRecipe) => {
    setDeletingRecipe(recipe);
    setShowDeleteConfirm(true);
  };

  const confirmDeleteRecipe = async () => {
    if (!deletingRecipe) return;
    setShowDeleteConfirm(false);
    try {
      const response = await fetchAPI(`/api/product-recipes/${deletingRecipe.id}`, {
        method: 'DELETE'
      });

      if (response.success) {
        fetchData();
      } else {
        console.error('Failed to delete recipe:', response.error);
        setDeleteError(String(response.error || response.message || t('recipes:recipesTab.deleteFailed', 'Failed to delete recipe')));
      }
    } catch (error) {
      console.error('Failed to delete recipe:', error);
      // 상품이 쓰는 레시피면 서버가 까닭을 준다 — 예전엔 창만 닫히고 아무 말이 없었다
      setDeleteError(String((error as Error)?.message || t('recipes:recipesTab.deleteFailed', 'Failed to delete recipe')));
    }
    setDeletingRecipe(null);
  };

  const filteredRecipes = sortItems(recipes.filter(item => {
    // 값이 비어도 화면이 죽지 않게 (2026-09-04 검색 크래시와 같은 클래스)
    const matchesSearch = String(item.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                         (item.code?.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesCategory = categoryFilter === 'all' ||
                           (item.category_id?.toString() === categoryFilter);
    return matchesSearch && matchesCategory;
  }), sortKey);

  if (loading) {
    return <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>{t('brand:productRecipesTab.loading', 'Loading...')}</div>;
  }

  return (
    <>
      <ListControlsBar>
        <SearchInput
          type="text"
          placeholder={(t('brand:productRecipesTab.searchPlaceholder', 'Search recipes...') as string)}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <FilterSelect
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
        >
          <option value="all">{t('brand:productRecipesTab.allCategories', 'All Categories')}</option>
          {categories.map(cat => (
            <option key={cat.id} value={cat.id}>{cat.emoji} {cat.name}</option>
          ))}
        </FilterSelect>
        <SortDropdown value={sortKey} onChange={setSortKey} />
        <div data-controls-trailing>
          <div style={{ display: 'flex', background: '#F1F4F8', borderRadius: '6px', padding: '2px' }}>
            <button onClick={() => { setViewMode('compact'); localStorage.setItem('brandProductRecipesViewMode', 'compact'); }} style={{ padding: '5px 14px', minHeight: '32px', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', background: viewMode === 'compact' ? 'white' : 'transparent', color: viewMode === 'compact' ? '#0A2540' : '#4B5563', boxShadow: viewMode === 'compact' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none' }}>
              {t('brand:productRecipesTab.viewCompact', 'Compact')}
            </button>
            <button onClick={() => { setViewMode('image'); localStorage.setItem('brandProductRecipesViewMode', 'image'); }} style={{ padding: '5px 14px', minHeight: '32px', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', background: viewMode === 'image' ? 'white' : 'transparent', color: viewMode === 'image' ? '#0A2540' : '#4B5563', boxShadow: viewMode === 'image' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none' }}>
              {t('brand:productRecipesTab.viewImage', 'Image')}
            </button>
          </div>
          {canWrite && (<ThemedButton variant="primary" onClick={() => handleOpenModal()}>
            {t('brand:productRecipesTab.addRecipe', 'Add Recipe')}
          </ThemedButton>)}
        </div>
      </ListControlsBar>

      {filteredRecipes.length === 0 ? (
        <EmptyState>
          <EmptyTitle>{t('brand:productRecipesTab.noRecipesFound', 'No recipes found')}</EmptyTitle>
          <EmptyDescription>
            {t('brand:productRecipesTab.emptyHint', 'Create product recipes to track ingredient costs and manage production.')}
          </EmptyDescription>
          {canWrite && (<ThemedButton variant="primary" onClick={() => handleOpenModal()}>
            {t('brand:productRecipesTab.addFirstRecipe', 'Add First Recipe')}
          </ThemedButton>)}
        </EmptyState>
      ) : (
        <RecipesGrid>
          {filteredRecipes.map(recipe => (
            <RecipeCard key={recipe.id} isActive={recipe.is_active} onClick={() => handleOpenModal(recipe, true)}>
              {viewMode === 'image' && recipe.image && (
                <RecipeImageFull>
                  <img src={recipe.image} alt={recipe.name} />
                </RecipeImageFull>
              )}
              <RecipeHeader>
                <RecipeInfo>
                  <RecipeName>{recipe.name}</RecipeName>
                  <RecipeCategoryBadge>
                    {recipe.category?.name || t('brand:productRecipesTab.uncategorized', 'Uncategorized')}
                  </RecipeCategoryBadge>
                </RecipeInfo>
              </RecipeHeader>

              {recipe.description && (
                <RecipeDescription>{recipe.description}</RecipeDescription>
              )}

              <RecipeCosts>
                <CostItem>
                  <CostLabel>{t('brand:productRecipesTab.ingredientCost', 'Ingredient Cost')}</CostLabel>
                  <CostValue>{formatCurrency(recipeTotalCost(recipe), selectedCurrency)}</CostValue>
                </CostItem>
                <CostItem>
                  <CostLabel>{t('brand:productRecipesTab.suggestedPrice', 'Suggested Price')}</CostLabel>
                  <CostValue>
                    {recipe.suggested_price
                      ? formatCurrency(recipe.suggested_price, selectedCurrency)
                      : '-'}
                  </CostValue>
                </CostItem>
              </RecipeCosts>

              {/* Cook Time & Prep Time */}
              {(recipe.prep_time || recipe.cook_time) && (
                <RecipeMetaInfo>
                  {recipe.prep_time && (
                    <MetaItem>
                      <span>{t('brand:productRecipesTab.prepLabel', 'Prep:')}</span>
                      <strong>{t('brand:productRecipesTab.minutesValue', '{{value}} min', { value: recipe.prep_time })}</strong>
                    </MetaItem>
                  )}
                  {recipe.cook_time && (
                    <MetaItem>
                      <span>{t('brand:productRecipesTab.cookLabel', 'Cook:')}</span>
                      <strong>{t('brand:productRecipesTab.minutesValue', '{{value}} min', { value: recipe.cook_time })}</strong>
                    </MetaItem>
                  )}
                  {recipe.prep_time && recipe.cook_time && (
                    <MetaItem>
                      <span>{t('brand:productRecipesTab.totalLabel', 'Total:')}</span>
                      <strong>{t('brand:productRecipesTab.minutesValue', '{{value}} min', { value: recipe.prep_time + recipe.cook_time })}</strong>
                    </MetaItem>
                  )}
                </RecipeMetaInfo>
              )}

              {/* Recipe Summary Preview */}
              {recipe.instructions_summary && (
                <InstructionsPreview>
                  {recipe.instructions_summary}
                </InstructionsPreview>
              )}

              <CardSpacer />
              {recipe.recipeIngredients && recipe.recipeIngredients.length > 0 && (
                <RecipeIngredients>
                  <IngredientsCount>
                    {t('brand:productRecipesTab.ingredientsCount', '{{count}} ingredients', { count: recipe.recipeIngredients.length })}
                  </IngredientsCount>
                  <IngredientTags>
                    {recipe.recipeIngredients.slice(0, 4).map((ri, idx) => (
                      <IngredientTag key={idx}>
                        {ri.ingredient?.name || t('brand:productRecipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: ri.ingredient_id })}
                      </IngredientTag>
                    ))}
                    {recipe.recipeIngredients.length > 4 && (
                      <IngredientTag>{t('brand:productRecipesTab.moreCount', '+{{count}} more', { count: recipe.recipeIngredients.length - 4 })}</IngredientTag>
                    )}
                  </IngredientTags>
                </RecipeIngredients>
              )}

              {linkedProducts[recipe.id] && linkedProducts[recipe.id].length > 0 && (
                <div style={{ marginTop: '8px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {linkedProducts[recipe.id].map((name, i) => (
                    <span key={i} style={{ fontSize: '11px', background: '#ECFDF5', color: '#059669', padding: '2px 8px', borderRadius: '4px', fontWeight: 500 }}>
                      {name}
                    </span>
                  ))}
                </div>
              )}

              <RecipeActions onClick={(e) => e.stopPropagation()}>
                <ActionButton onClick={() => handleOpenRecipeModal(recipe)}>
                  {t('brand:productRecipesTab.actionRecipe', 'Recipe')}
                </ActionButton>
                {canWrite && (<ActionButton variant="primary" onClick={() => handleOpenModal(recipe)}>
                  {t('brand:productRecipesTab.actionEdit', 'Edit')}
                </ActionButton>)}
                {canWrite && (<ActionButton variant="danger" onClick={() => handleDelete(recipe)}>
                  {t('brand:productRecipesTab.actionDelete', 'Delete')}
                </ActionButton>)}
              </RecipeActions>
            </RecipeCard>
          ))}
        </RecipesGrid>
      )}

      {/* Recipe Form Modal */}
      <Modal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title={(isViewMode ? t('brand:productRecipesTab.recipeDetails', 'Recipe Details') : (editingRecipe ? t('brand:productRecipesTab.editRecipe', 'Edit Recipe') : t('brand:productRecipesTab.addRecipe', 'Add Recipe'))) as string}
        size="large"
      >
        {isViewMode && editingRecipe ? (
          /* View Mode - Clean readable layout (same as RecipesTab) */
          <ViewContainer>
            {/* Header with image and title */}
            <ViewHeader>
              {formData.image && (
              <ViewImage>
                <img src={formData.image} alt={formData.name} />
              </ViewImage>
              )}
              <ViewTitleSection>
                <ViewTitle>{formData.name}</ViewTitle>
                <ViewCategoryBadge>
                  {editingRecipe.category?.emoji} {editingRecipe.category?.name || t('brand:productRecipesTab.uncategorized', 'Uncategorized')}
                </ViewCategoryBadge>
                {formData.description && (
                  <ViewDescription>{formData.description}</ViewDescription>
                )}
              </ViewTitleSection>
            </ViewHeader>

            {/* Cost & Time Info */}
            <ViewSection>
              <ViewSectionTitle>{t('brand:productRecipesTab.costTime', 'Cost & Time')}</ViewSectionTitle>
              <ViewGrid>
                <ViewGridItem>
                  <ViewGridLabel>{t('brand:productRecipesTab.ingredientCost', 'Ingredient Cost')}</ViewGridLabel>
                  <ViewGridValue>{formatCurrency(recipeTotalCost(editingRecipe), selectedCurrency)}</ViewGridValue>
                </ViewGridItem>
                <ViewGridItem>
                  <ViewGridLabel>{t('brand:productRecipesTab.suggestedPrice', 'Suggested Price')}</ViewGridLabel>
                  <ViewGridValue>{formatCurrency(Number(formData.suggested_price || 0), selectedCurrency)}</ViewGridValue>
                </ViewGridItem>
                {formData.prep_time && (
                  <ViewGridItem>
                    <ViewGridLabel>{t('brand:productRecipesTab.prepTime', 'Prep Time')}</ViewGridLabel>
                    <ViewGridValue>{t('brand:productRecipesTab.minutesValue', '{{value}} min', { value: formData.prep_time })}</ViewGridValue>
                  </ViewGridItem>
                )}
                {formData.cook_time && (
                  <ViewGridItem>
                    <ViewGridLabel>{t('brand:productRecipesTab.cookTime', 'Cook Time')}</ViewGridLabel>
                    <ViewGridValue>{t('brand:productRecipesTab.minutesValue', '{{value}} min', { value: formData.cook_time })}</ViewGridValue>
                  </ViewGridItem>
                )}
              </ViewGrid>
            </ViewSection>

            {/* Yield */}
            {(formData.yield_amount && formData.yield_amount !== '1') && (
              <ViewSection>
                <ViewSectionTitle>{t('brand:productRecipesTab.yield', 'Yield')}</ViewSectionTitle>
                <div style={{ fontSize: '15px', color: '#1F2937' }}>
                  {formData.yield_amount} {STANDARD_UNITS.find(u => u.value === formData.yield_unit)?.label || formData.yield_unit}
                  <span style={{ marginLeft: '16px', color: '#4B5563', fontSize: '13px' }}>
                    {t('brand:productRecipesTab.costPerUnitInline', '(Cost per {{unit}}: {{cost}})', { unit: formData.yield_unit, cost: formatCurrency(
                      calculateCostPerUnit(
                        calculateTotalCost(),
                        parseFloat(formData.yield_amount) || 1,
                        formData.yield_unit
                      ).cost,
                      selectedCurrency
                    ) })}
                  </span>
                </div>
              </ViewSection>
            )}

            {/* Ingredients */}
            {formIngredients.length > 0 && (
              <ViewSection>
                <ViewSectionTitle>{t('brand:productRecipesTab.ingredientsWithCount', 'Ingredients ({{count}})', { count: formIngredients.length })}</ViewSectionTitle>
                <ViewIngredientTable>
                  <thead>
                    <tr>
                      <th>{t('brand:productRecipesTab.ingredient', 'Ingredient')}</th>
                      <th>{t('brand:productRecipesTab.quantity', 'Quantity')}</th>
                      <th>{t('brand:productRecipesTab.unitCost', 'Unit Cost')}</th>
                      <th>{t('brand:productRecipesTab.subtotal', 'Subtotal')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {formIngredients.map((fi, idx) => {
                      const ingredient: any = resolveIng(fi);
                      const baseQty = parseFloat(String(ingredient?.base_quantity || 1)) || 1;
                      const costPerUnit = parseFloat(String(ingredient?.unit_cost || 0)) / baseQty;
                      // 소계는 줄 원가와 같은 식(단위 환산 포함)을 쓴다.
                      const subtotal = lineCost(fi) ?? 0;
                      return (
                        <tr key={idx}>
                          <td><strong>{ingredient?.name || t('brand:productRecipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: fi.ingredient_id })}</strong></td>
                          <td>{formatQuantity(fi.quantity)} {fi.unit}</td>
                          <td>{getCurrencySymbol(selectedCurrency)} {costPerUnit.toFixed(2)}/{ingredient?.unit}</td>
                          <td>{formatCurrency(subtotal, selectedCurrency)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </ViewIngredientTable>
                <ViewTotalRow>
                  <span>{t('brand:productRecipesTab.totalIngredientCost', 'Total Ingredient Cost')}</span>
                  <span>{formatCurrency(calculateTotalCost(), selectedCurrency)}</span>
                </ViewTotalRow>
              </ViewSection>
            )}

            {/* Recipe Summary */}
            {(formData.instructions_summary) && (
              <ViewSection>
                <ViewSectionTitle>{t('brand:productRecipesTab.recipeSummary', 'Recipe Summary')}</ViewSectionTitle>
                <ViewInstructions>{formData.instructions_summary}</ViewInstructions>
              </ViewSection>
            )}

            {/* Detailed Instructions */}
            {formData.instructions_detail && (
              <ViewSection>
                <ViewSectionTitle>{t('brand:productRecipesTab.detailedInstructions', 'Detailed Instructions')}</ViewSectionTitle>
                <ViewInstructions>{formData.instructions_detail}</ViewInstructions>
              </ViewSection>
            )}

            {/* Connected Products */}
            {linkedProducts[editingRecipe.id] && linkedProducts[editingRecipe.id].length > 0 && (
              <ViewSection>
                <ViewSectionTitle>{t('brand:productRecipesTab.connectedProductsWithCount', 'Connected Products ({{count}})', { count: linkedProducts[editingRecipe.id].length })}</ViewSectionTitle>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {linkedProducts[editingRecipe.id].map((name, i) => (
                    <span key={i} style={{ fontSize: '13px', background: '#ECFDF5', color: '#059669', padding: '4px 12px', borderRadius: '6px', fontWeight: 500 }}>
                      {name}
                    </span>
                  ))}
                </div>
              </ViewSection>
            )}

            {/* Action Buttons */}
            <ButtonGroup>
              <ModalButton type="button" variant="secondary" onClick={() => setShowModal(false)}>
                {t('brand:productRecipesTab.close', 'Close')}
              </ModalButton>
              {canWrite && (<ModalButton
                type="button"
                variant="primary"
                onClick={() => setIsViewMode(false)}
              >
                {t('brand:productRecipesTab.actionEdit', 'Edit')}
              </ModalButton>)}
            </ButtonGroup>
          </ViewContainer>
        ) : (
          /* Edit/Create Mode - Form layout */
          <>
        <UIFormGroup>
          <FormLabel>{t('brand:productRecipesTab.recipeNameLabel', 'Recipe Name *')}</FormLabel>
          <FormInput
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            placeholder={(t('brand:productRecipesTab.namePlaceholder', 'e.g., Grilled Chicken') as string)}
          />
        </UIFormGroup>

        <UIFormGroup>
          <FormLabel>{t('brand:productRecipesTab.category', 'Category')}</FormLabel>
          <FormSelect
            value={formData.category_id}
            onChange={(e) => setFormData({ ...formData, category_id: e.target.value })}
          >
            <option value="">{t('brand:productRecipesTab.selectCategoryOption', 'Select Category')}</option>
            {categories.map(cat => (
              <option key={cat.id} value={cat.id}>{cat.emoji} {cat.name}</option>
            ))}
          </FormSelect>
        </UIFormGroup>

        <UIFormGroup>
          <FormLabel>{t('brand:productRecipesTab.emojiIcon', 'Emoji Icon')}</FormLabel>
          <EmojiPicker>
            {emojiOptions.map((emoji) => (
              <EmojiOption
                key={emoji}
                type="button"
                selected={formData.emoji === emoji}
                onClick={() => setFormData({ ...formData, emoji })}
              >
                {emoji}
              </EmojiOption>
            ))}
          </EmojiPicker>
        </UIFormGroup>

        <UIFormGroup>
          <FormLabel>{t('brand:productRecipesTab.recipeImage', 'Recipe Image')}</FormLabel>
          <ImageUploadDropzone
                helpText=""
            value={formData.image}
            onChange={(value) => setFormData({ ...formData, image: value })}
            label={(t('brand:productRecipesTab.imageDropLabel', 'Drop recipe image here or click to upload') as string)}
          />
        </UIFormGroup>

        <UIFormGroup>
          <FormLabel>{t('brand:productRecipesTab.description', 'Description')}</FormLabel>
          <FormTextArea
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            placeholder={(t('brand:productRecipesTab.descriptionPlaceholder', 'Brief description of the recipe') as string)}
            rows={2}
          />
        </UIFormGroup>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '16px' }}>
          <UIFormGroup>
            <FormLabel>{t('brand:productRecipesTab.prepTimeMin', 'Prep Time (min)')}</FormLabel>
            <FormInput
              type="number"
              min="0"
              value={formData.prep_time}
              onChange={(e) => setFormData({ ...formData, prep_time: e.target.value })}
            />
          </UIFormGroup>
          <UIFormGroup>
            <FormLabel>{t('brand:productRecipesTab.cookTimeMin', 'Cook Time (min)')}</FormLabel>
            <FormInput
              type="number"
              min="0"
              value={formData.cook_time}
              onChange={(e) => setFormData({ ...formData, cook_time: e.target.value })}
            />
          </UIFormGroup>
          <UIFormGroup>
            <FormLabel>{t('brand:productRecipesTab.suggestedPriceWithCurrency', 'Suggested Price ({{symbol}})', { symbol: getCurrencySymbol(selectedCurrency) })}</FormLabel>
            <FormInput
              type="number"
              step="0.01"
              min="0"
              value={formData.suggested_price}
              onChange={(e) => setFormData({ ...formData, suggested_price: e.target.value })}
            />
          </UIFormGroup>
        </div>

        <UIFormGroup>
          <FormLabel>{t('brand:productRecipesTab.recipeSummary', 'Recipe Summary')}</FormLabel>
          <FormTextArea
            value={formData.instructions_summary}
            onChange={(e) => setFormData({ ...formData, instructions_summary: e.target.value })}
            placeholder={(t('brand:productRecipesTab.summaryPlaceholder', 'Brief summary for list display (e.g., Pan-fried chicken with garlic sauce)') as string)}
            rows={2}
          />
        </UIFormGroup>

        <UIFormGroup>
          <FormLabel>{t('brand:productRecipesTab.detailedInstructions', 'Detailed Instructions')}</FormLabel>
          <FormTextArea
            value={formData.instructions_detail}
            onChange={(e) => setFormData({ ...formData, instructions_detail: e.target.value })}
            placeholder={(t('brand:productRecipesTab.detailPlaceholder', 'Step-by-step cooking instructions...\n1. Prepare ingredients...\n2. Heat the pan...\n3. ...') as string)}
            rows={6}
          />
        </UIFormGroup>

        {/* Yield Section */}
        <SectionTitle>{t('brand:productRecipesTab.yieldProductionAmount', 'Yield (Production Amount)')}</SectionTitle>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' }}>
          <UIFormGroup>
            <FormLabel>{t('brand:productRecipesTab.yieldAmountLabel', 'Yield Amount *')}</FormLabel>
            <FormInput
              type="number"
              step="0.01"
              min="0.01"
              value={formData.yield_amount}
              onChange={(e) => setFormData({ ...formData, yield_amount: e.target.value })}
              placeholder={(t('brand:productRecipesTab.yieldPlaceholder', 'e.g., 10') as string)}
            />
          </UIFormGroup>
          <UIFormGroup>
            <FormLabel>{t('brand:productRecipesTab.yieldUnitLabel', 'Yield Unit *')}</FormLabel>
            <FormSelect
              value={formData.yield_unit}
              onChange={(e) => setFormData({ ...formData, yield_unit: e.target.value })}
            >
              {STANDARD_UNITS.map(u => (
                <option key={u.value} value={u.value}>{u.label}</option>
              ))}
            </FormSelect>
          </UIFormGroup>
        </div>

        {/* Ingredients Section */}
        <SectionTitle>{t('brand:productRecipesTab.ingredients', 'Ingredients')}</SectionTitle>

        <AddButton onClick={addIngredientRow}>
          {t('brand:productRecipesTab.addIngredient', 'Add Ingredient')}
        </AddButton>

        {formIngredients.length > 0 && (
          <IngredientsList>
            <IngredientHeaderRow>
              <span>{t('brand:productRecipesTab.ingredient', 'Ingredient')}</span>
              <span>{t('brand:productRecipesTab.quantity', 'Quantity')}</span>
              <span>{t('brand:productRecipesTab.unit', 'Unit')}</span>
              <span>{t('brand:productRecipesTab.notes', 'Notes')}</span>
              <span>{t('recipes:recipesTab.cost')}</span>
              <span></span>
            </IngredientHeaderRow>

            {formIngredients.map((fi, index) => {
              return (
                <IngredientRow key={index}>
                  <SearchableSelect
                    options={ingredientOptions.map((ing: any) => {
                      const costPerUnit = parseFloat(String(ing.unit_cost ?? 0)) / (parseFloat(String(ing.base_quantity || 1)) || 1);
                      return {
                        value: ing.id,
                        label: ing.name,
                        subLabel: `${getCurrencySymbol(selectedCurrency)} ${costPerUnit.toFixed(2)}/${ing.unit}`
                      };
                    })}
                    value={fi.ingredient_id || null}
                    onChange={(value) => updateIngredientRow(index, 'ingredient_id', value as number)}
                    placeholder={(t('brand:productRecipesTab.searchIngredient', 'Search ingredient...') as string)}
                  />
                  <FormInput
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder={(t('brand:productRecipesTab.qtyPlaceholder', 'Qty') as string)}
                    value={fi.quantity}
                    onChange={(e) => updateIngredientRow(index, 'quantity', e.target.value)}
                  />
                  <FormInput
                    value={fi.unit}
                    disabled
                    style={{ background: '#F1F4F8', color: '#4B5563' }}
                  />
                  <FormInput
                    value={fi.notes}
                    onChange={(e) => updateIngredientRow(index, 'notes', e.target.value)}
                    placeholder={(t('brand:productRecipesTab.notesPlaceholder', 'Notes') as string)}
                  />
                  <LineCostCell>
                    {lineCost(fi) === null ? '-' : formatCurrency(lineCost(fi) as number, selectedCurrency)}
                  </LineCostCell>
                  <RemoveButton onClick={() => removeIngredientRow(index)}>×</RemoveButton>
                </IngredientRow>
              );
            })}
          </IngredientsList>
        )}

        <CostSummary>
          <CostSummaryLabel>{t('brand:productRecipesTab.totalIngredientCost', 'Total Ingredient Cost')}</CostSummaryLabel>
          <CostSummaryValue>{formatCurrency(calculateTotalCost(), selectedCurrency)}</CostSummaryValue>
        </CostSummary>
        <CostSummary style={{ marginTop: '8px' }}>
          <CostSummaryLabel>{t('brand:productRecipesTab.costPerUnit', 'Cost per {{unit}}', { unit: formData.yield_unit })}</CostSummaryLabel>
          <CostSummaryValue>
            {formatCurrency(
              calculateCostPerUnit(
                calculateTotalCost(),
                parseFloat(formData.yield_amount) || 1,
                formData.yield_unit
              ).cost,
              selectedCurrency
            )}
          </CostSummaryValue>
        </CostSummary>

        {formError && <ModalWarning>{formError}</ModalWarning>}

        <ButtonGroup>
          <ModalButton variant="secondary" onClick={() => setShowModal(false)}>
            {t('brand:productRecipesTab.cancel', 'Cancel')}
          </ModalButton>
          <ModalButton variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? t('brand:productRecipesTab.saving', 'Saving...') : t('brand:productRecipesTab.saveRecipe', 'Save Recipe')}
          </ModalButton>
        </ButtonGroup>
          </>
        )}
      </Modal>

      {/* Recipe Modal (Cooking-focused popup) */}
      {showRecipeModal && recipeModalData && (
        <RecipeModalOverlay onClick={handleCloseRecipeModal}>
          <RecipeModalContent onClick={(e) => e.stopPropagation()}>
            <RecipeModalHeader>
              <RecipeModalTitle>{recipeModalData.name}</RecipeModalTitle>
              <RecipeModalClose onClick={handleCloseRecipeModal}>&times;</RecipeModalClose>
            </RecipeModalHeader>
            <RecipeModalBody>
              {/* Time Information */}
              {(recipeModalData.prep_time || recipeModalData.cook_time) && (
                <RecipeTimeRow>
                  {recipeModalData.prep_time && (
                    <RecipeTimeItem>
                      <RecipeTimeIcon>⏱</RecipeTimeIcon>
                      <RecipeTimeLabel>{t('brand:productRecipesTab.prepLabel', 'Prep:')}</RecipeTimeLabel>
                      <RecipeTimeValue>{t('brand:productRecipesTab.minutesValue', '{{value}} min', { value: recipeModalData.prep_time })}</RecipeTimeValue>
                    </RecipeTimeItem>
                  )}
                  {recipeModalData.cook_time && (
                    <RecipeTimeItem>
                      <RecipeTimeIcon>🔥</RecipeTimeIcon>
                      <RecipeTimeLabel>{t('brand:productRecipesTab.cookLabel', 'Cook:')}</RecipeTimeLabel>
                      <RecipeTimeValue>{t('brand:productRecipesTab.minutesValue', '{{value}} min', { value: recipeModalData.cook_time })}</RecipeTimeValue>
                    </RecipeTimeItem>
                  )}
                </RecipeTimeRow>
              )}

              {/* Ingredients with Quantities */}
              {recipeModalData.recipeIngredients && recipeModalData.recipeIngredients.length > 0 && (
                <RecipeSection>
                  <RecipeSectionTitle>{t('brand:productRecipesTab.ingredients', 'Ingredients')}</RecipeSectionTitle>
                  <RecipeIngredientList>
                    {recipeModalData.recipeIngredients.map((ri, idx) => (
                      <RecipeIngredientItem key={idx}>
                        <RecipeIngredientName>{ri.ingredient?.name || t('brand:productRecipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: ri.ingredient_id })}</RecipeIngredientName>
                        <RecipeIngredientQty>{formatQuantity(ri.quantity)} {ri.unit}</RecipeIngredientQty>
                      </RecipeIngredientItem>
                    ))}
                  </RecipeIngredientList>
                </RecipeSection>
              )}

              {/* Recipe Summary */}
              {recipeModalData.instructions_summary && (
                <RecipeSection>
                  <RecipeSectionTitle>{t('brand:productRecipesTab.summary', 'Summary')}</RecipeSectionTitle>
                  <RecipeSummaryText>
                    {recipeModalData.instructions_summary}
                  </RecipeSummaryText>
                </RecipeSection>
              )}

              {/* Detailed Instructions */}
              {recipeModalData.instructions_detail && (
                <RecipeSection>
                  <RecipeSectionTitle>{t('brand:productRecipesTab.detailedInstructions', 'Detailed Instructions')}</RecipeSectionTitle>
                  <RecipeDetailText>
                    {recipeModalData.instructions_detail}
                  </RecipeDetailText>
                </RecipeSection>
              )}

              {/* Connected Products */}
              {linkedProducts[recipeModalData.id] && linkedProducts[recipeModalData.id].length > 0 && (
                <RecipeSection>
                  <RecipeSectionTitle>{t('brand:productRecipesTab.connectedProducts', 'Connected Products')}</RecipeSectionTitle>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {linkedProducts[recipeModalData.id].map((name, i) => (
                      <span key={i} style={{ fontSize: '13px', background: '#ECFDF5', color: '#059669', padding: '4px 12px', borderRadius: '6px', fontWeight: 500 }}>
                        {name}
                      </span>
                    ))}
                  </div>
                </RecipeSection>
              )}
            </RecipeModalBody>
          </RecipeModalContent>
        </RecipeModalOverlay>
      )}

      <AlertDialog
        isOpen={!!deleteError}
        onClose={() => setDeleteError('')}
        title={t('recipes:recipesTab.deleteBlockedTitle', 'Cannot delete') as string}
        message={deleteError}
      />

      <ConfirmModal
        isOpen={showDeleteConfirm}
        title={(t('brand:productRecipesTab.deleteTitle', 'Delete Recipe') as string)}
        message={(t('brand:productRecipesTab.deleteMessage', 'Delete "{{name}}"? This action cannot be undone.', { name: deletingRecipe?.name }) as string)}
        onConfirm={confirmDeleteRecipe}
        onCancel={() => { setShowDeleteConfirm(false); setDeletingRecipe(null); }}
        confirmText={(t('brand:productRecipesTab.actionDelete', 'Delete') as string)}
        cancelText={(t('brand:productRecipesTab.cancel', 'Cancel') as string)}
        type="danger"
      />
    </>
  );
};

export default ProductRecipesTab;
