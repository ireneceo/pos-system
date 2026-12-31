import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { EmptyState } from '../../components/UI/TableComponents';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import { SearchInput, FilterSelect } from '../../components/Common/FilterComponents';
import ListControlsBar from '../../components/Common/ListControlsBar';
import SortDropdown, { SortKey, sortItems } from '../../components/Common/SortDropdown';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { Modal as CommonModal, ModalButton, FormGroup as UIFormGroup, FormLabel, FormInput, FormSelect, FormTextArea } from '../../components/UI';
import ImageUploadDropzone from '../../components/Common/ImageUploadDropzone';
import SearchableSelect from '../../components/Common/SearchableSelect';
import ConfirmModal from '../../components/ConfirmModal';
import AlertDialog from '../../components/Common/AlertDialog';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import { formatCurrency, getCurrencySymbol } from '../../utils/currency';
import { STANDARD_UNITS, calculateIngredientCost, calculateCostPerUnit, formatQuantity } from '../../utils/unitConversion';
import { downloadCSV, toCSVRow, formatDateForFilename } from '../../utils/csvDownload';

import { getAuthToken } from '../../utils/auth';
import RecipeImportModal, { RECIPE_CSV_HEADERS, ImportPickerOption } from './RecipeImportModal';
import Pagination, { usePagination } from '../../components/UI/Pagination';
import {
  DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell, DataTableHeaderCell,
  DataTableStatus, DataTableActions, DataTableAmount, IconButton
} from '../../components/UI';
import { getErrorMessage } from '../../utils/apiError';
import { useManagerAccess } from '../../hooks/useManagerAccess';
interface RecipesTabProps {
  brandId: number | null;
  restaurantId?: number | null;
  onCountChange: (count: number) => void;
  categoryRefreshKey?: number;
}

interface Recipe {
  id: number;
  brand_id: number | null;
  restaurant_id: number | null;
  owner_type: 'brand' | 'restaurant';
  code: string | null;
  name: string;
  description: string | null;
  category: string;
  recipe_category_id: number | null;
  recipeCategory?: RecipeCategory;
  emoji: string | null;
  image: string | null;
  yield_amount: number;
  yield_unit: string;
  total_ingredient_cost: number;
  restaurant_ingredient_cost: number | null;
  effective_ingredient_cost: number;
  suggested_price: number | null;
  prep_time: number | null;
  cook_time: number | null;
  instructions: string | null;
  instructions_summary: string | null;
  instructions_detail: string | null;
  is_active: boolean;
  recipeIngredients?: RecipeIngredient[];
}

interface RecipeCategory {
  id: number;
  brand_id: number | null;
  restaurant_id: number | null;
  name: string;
  description: string | null;
  emoji: string | null;
  display_order: number;
  is_active: boolean;
}

interface Ingredient {
  id: number;
  brand_id: number | null;
  restaurant_id: number | null;
  code: string | null;
  name: string;
  category: string;
  unit: string;
  base_quantity: number;
  unit_cost: number;
  restaurant_cost: number | null;
  effective_cost: number;
  supplier_name: string | null;
  is_active: boolean;
}

interface RecipeIngredient {
  id: number;
  recipe_id: number;
  ingredient_id: number;
  quantity: number;
  unit: string;
  cost: number;
  brand_cost: number;
  effective_cost: number;
  notes: string | null;
  ingredient?: Ingredient;
}

const RecipesGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr));
  gap: 20px;
  margin-top: 24px;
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
  text-transform: uppercase;
  letter-spacing: 0.5px;
`;

const PrepBadge = styled.span`
  display: inline-block;
  padding: 4px 8px;
  background: #EEF2FF;
  color: #3730A3;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  margin-left: 8px;
`;

const BrandBadge = styled.span`
  display: inline-block;
  padding: 4px 8px;
  background: #FEF3C7;
  color: #92400E;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  margin-left: 8px;
`;

// 이 매장이 원가를 따로 정해 둔 브랜드 레시피 표시 — «My Cost» 와 같은 파랑 계열로 묶는다.
const MyCostBadge = styled.span`
  display: inline-block;
  padding: 4px 8px;
  background: #EFF6FF;
  color: #2563EB;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  margin-left: 8px;
`;

// 재료 줄이 없는 레시피 경고 — 원가 0·재고 미차감의 이유를 말해 준다.
const NoIngredientsWarn = styled.div`
  margin-top: 6px;
  font-size: 12px;
  color: #92400E;
  background: #FEF3C7;
  border: 1px solid #FDE68A;
  border-radius: 6px;
  padding: 6px 8px;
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
  margin-top: 12px;
  padding: 10px;
  background: #FAFAFA;
  border-radius: 8px;
  font-size: 12px;
  color: #4B5563;
`;

const MetaItem = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
`;

const InstructionsPreview = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-top: 8px;
  padding: 8px;
  background: #FFFBEB;
  border-radius: 6px;
  border-left: 3px solid #F59E0B;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  white-space: pre-wrap;
`;

// View Mode Styles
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

const ViewEmoji = styled.div`
  font-size: 80px;
  line-height: 1;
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

  /* Subtotal column right-align */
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

  &:active {
    transform: translateY(0);
  }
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
  display: flex;
  align-items: center;
  gap: 8px;
`;

// 준비된 재고 스위치 (2026-09-17) — 토글 모양은 설정 화면(ReservationSettingsTab)과 같은 계열,
//   primary #635BFF. 새 팔레트를 만들지 않는다.
const PREP_STOCK_UNITS = ['kg', 'g', 'L', 'ml', 'piece', 'pack', 'can', 'bottle'];

const PrepSwitchRow = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 16px;
  background: #F8FAFC;
  border: 1px solid #E6EBF1;
  border-radius: 8px;
`;

const PrepToggle = styled.label`
  position: relative;
  display: inline-block;
  width: 44px;
  height: 24px;
  flex-shrink: 0;
  margin-top: 2px;
`;

const PrepToggleInput = styled.input`
  opacity: 0;
  width: 0;
  height: 0;
  &:checked + span { background-color: #635BFF; }
  &:checked + span:before { transform: translateX(20px); }
`;

const PrepToggleSlider = styled.span`
  position: absolute;
  cursor: pointer;
  top: 0; left: 0; right: 0; bottom: 0;
  background-color: #CBD5E0;
  transition: .3s;
  border-radius: 24px;
  &:before {
    position: absolute;
    content: "";
    height: 18px;
    width: 18px;
    left: 3px;
    bottom: 3px;
    background-color: white;
    transition: .3s;
    border-radius: 50%;
  }
`;

const PrepSwitchLabel = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
`;

const PrepSwitchHint = styled.div`
  font-size: 13px;
  color: #4B5563;
  margin-top: 4px;
  line-height: 1.5;
`;

const IngredientsList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
`;

const IngredientHeaderRow = styled.div`
  display: grid;
  /* 2026-09-18 Irene 「숫자 쓴걸 볼 수가 없어. 이름도 제대로 못 보고」 —
     한 줄에 6칸(이름·수량·단위·메모·원가·삭제)을 밀어넣어 이름과 숫자가 모두 잘렸다.
     메모를 **아래 줄**로 내리고 남은 폭을 이름·수량에 준다. 머리글도 같은 4칸으로 맞춘다. */
  grid-template-columns: minmax(0, 1fr) 120px 96px 110px 40px;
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

// 재료 한 줄의 값 — 읽기 전용 표시. 입력이 아니므로 input 이 아니라 텍스트다.
const LineCostCell = styled.div`
  font-size: 13px;
  color: #1F2937;
  text-align: right;
  padding: 0 4px;
  white-space: nowrap;
`;

const IngredientRow = styled.div`
  display: grid;
  /* 이름 · 수량 · 단위 · 원가 · 삭제 → 첫 줄 / 메모 → 둘째 줄(전체 폭).
     minmax(0, 1fr) 이 없으면 긴 재료명이 칸을 밀어 수량 입력이 찌그러진다.
     주의: styled 템플릿 안 주석에 백틱을 쓰면 템플릿이 거기서 끊겨 빌드가 죽는다(2026-09-18 실측). */
  grid-template-columns: minmax(0, 1fr) 120px 96px 110px 40px;
  gap: 8px 8px;
  align-items: center;
  padding-bottom: 10px;
  margin-bottom: 10px;
  border-bottom: 1px dashed #E5E7EB;

  /* 둘째 줄 = 메모. 첫 열부터 마지막 열까지 이어 붙인다. */
  > .ingredient-note {
    grid-column: 1 / -1;
  }

  > * {
    min-width: 0;   /* 그리드 칸이 내용 때문에 넘치지 않게 */
  }

  &:last-child {
    border-bottom: none;
  }

  @media (max-width: 768px) {
    grid-template-columns: 1fr;
    > .ingredient-note { grid-column: auto; }
  }
`;

// 메모 줄 — 값이 없을 때도 어떤 칸인지 알 수 있게 작은 라벨을 붙인다.
const NoteLine = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;

  span {
    font-size: 12px;
    color: #6B7280;
    white-space: nowrap;
  }

  input {
    flex: 1;
    min-width: 0;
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
  padding: 0;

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

const ErrorMessage = styled.div`
  background: #FEF2F2;
  border: 1px solid #FECACA;
  color: #DC2626;
  padding: 12px 16px;
  border-radius: 8px;
  font-size: 14px;
  margin-bottom: 16px;
`;

const TagsContainer = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
`;

const Tag = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  background: #F0F4FF;
  color: #635BFF;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
`;

const RemoveTagButton = styled.button`
  background: none;
  border: none;
  color: #635BFF;
  cursor: pointer;
  padding: 0;
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  line-height: 1;

  &:hover {
    color: #5A51E6;
  }
`;

const TagInput = styled.input`
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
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

const RecipesTab: React.FC<RecipesTabProps> = ({ brandId, restaurantId: propsRestaurantId, onCountChange, categoryRefreshKey }) => {
  const canWrite = useManagerAccess().canEdit('management'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation(['recipes', 'common']);
  const { user } = useAuth();
  const { defaultCurrency } = useBrandCurrency();
  const [selectedCurrency, setSelectedCurrency] = useState<string>('RM');
  // URL 파라미터의 restaurantId가 우선, 없으면 user.restaurant_id 또는 user.restaurantId 사용
  const effectiveRestaurantId = propsRestaurantId || user?.restaurant_id || user?.restaurantId;
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  // `ingredients` = 이름·원가를 **찾아 쓰는** 목록(거울 포함 전체).
  // `pickerIngredients` = 드롭다운에 **고르게 내놓는** 목록(브랜드는 거울 제외).
  // 둘을 하나로 쓰다가 저장된 레시피 줄의 재료를 못 찾는 사고가 났다(2026-09-09).
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [pickerIngredients, setPickerIngredients] = useState<Ingredient[]>([]);
  // 저장 뒤 목록 전체를 다시 읽는 열쇠 (재료 선택기 갱신 — 2026-09-18)
  const [dataReloadKey, setDataReloadKey] = useState(0);
  const [recipeCategories, setRecipeCategories] = useState<RecipeCategory[]>([]);
  const [loading, setLoading] = useState(true);
  // 편집·CSV 선택기 목록(deferred)이 도착했는가 — false 면 그 창들의 저장을 잠근다(아래 fetchAllData 주석).
  const [pickerReady, setPickerReady] = useState(false);

  useEffect(() => {
    if (defaultCurrency) {
      setSelectedCurrency(defaultCurrency);
    }
  }, [defaultCurrency]);

  // Get initial search term from URL parameter
  const getInitialSearchTerm = () => {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('search') || '';
  };
  const [searchTerm, setSearchTerm] = useState(getInitialSearchTerm);
  const [sortKey, setSortKey] = useState<SortKey>('newest');
  const [selectedCategory, setSelectedCategory] = useState('all');
  // 보기 방식 — 카드 두 가지 + 표(가로 한 줄) (2026-11-03 Irene «레시피리스트가 가로형도 볼 수 있게»)
  const [viewMode, setViewMode] = useState<'compact' | 'image' | 'table'>(() => {
    try {
      const saved = localStorage.getItem('recipesViewMode');
      return saved === 'image' || saved === 'table' ? saved : 'compact';
    } catch { return 'compact'; }
  });
  const chooseView = (mode: 'compact' | 'image' | 'table') => {
    setViewMode(mode);
    try { localStorage.setItem('recipesViewMode', mode); } catch { /* 저장 안 돼도 보기는 바뀐다 */ }
  };
  // 표 보기 머리글 정렬 — 표 안에서만 쓰는 값(위 정렬 상자와 따로). 같은 칸 두 번 = 반대, 세 번 = 해제.
  const [tableSort, setTableSort] = useState<{ key: 'name' | 'category' | 'cost' | 'price'; dir: 'asc' | 'desc' } | null>(null);
  const [showImport, setShowImport] = useState(false);
  // 올리기 기록 날짜는 매장 시간대로(타임존 규칙). 브랜드 화면처럼 매장 설정이 없으면 공용 기본(KL)으로.
  const { operationSettings } = useStore();
  const [linkedMenus, setLinkedMenus] = useState<Record<number, string[]>>({});
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category: '',
    recipe_category_id: '',
    image: '',
    yield_amount: '1',
    yield_unit: 'portion',
    prep_time: '',
    cook_time: '',
    instructions: '',
    instructions_summary: '',
    instructions_detail: '',
    suggested_price: '',
    // 준비된 재고 스위치 (2026-09-17) — 켜면 저장 시 재료 목록에 이 레시피의 결과물이 생긴다.
    is_prep_ingredient: false
  });
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [recipeIngredients, setRecipeIngredients] = useState<Array<{
    ingredient_id: number;
    quantity: string;
    unit: string;
    notes: string;
    ingredient?: any;                 // 서버가 준 재료(목록에 없어도 이름·원가를 안다)
    saved_cost?: number | string;     // 저장돼 있던 줄 원가
  }>>([]);
  // 삭제가 거부된 사유를 보여줄 알림 — 준비 재료는 재고가 남았거나 다른 레시피가 쓰고 있으면
  //   서버가 409 `PREP_INGREDIENT_IN_USE` 와 사유를 준다. 예전엔 console 로만 흘려
  //   화면에서는 «아무 일도 안 일어난 것» 처럼 보였다 (2026-09-18).
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; recipeId: number | null; recipeName: string; menus?: string }>({
    isOpen: false,
    recipeId: null,
    recipeName: ''
  });
  const [formError, setFormError] = useState<string | null>(null);
  // Recipe Copy modal state (target brand selector)
  const [copyTarget, setCopyTarget] = useState<{ recipeId: number; recipeName: string } | null>(null);
  const [copyToBrandId, setCopyToBrandId] = useState<number | null>(null);
  const [copying, setCopying] = useState(false);
  const [allBrands, setAllBrands] = useState<Array<{ id: number; name: string }>>([]);

  // Fetch brands list once when Copy modal opens (BG may own multiple brands).
  // getAuthToken is imported statically (line ~16) to avoid dynamic import races.
  useEffect(() => {
    if (!copyTarget || allBrands.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const token = getAuthToken();
        const r = await fetch('/api/brands?owner=me', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!r.ok) return;
        const j = await r.json();
        const raw = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
        if (!cancelled) setAllBrands(raw.map((b: any) => ({ id: b.id, name: b.name })));
      } catch { /* silent */ }
    })();
    return () => { cancelled = true; };
  }, [copyTarget, allBrands.length]);

  const confirmCopyRecipe = async () => {
    if (!copyTarget || !copyToBrandId || !brandId) return;
    setCopying(true);
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/brands/${brandId}/recipes/${copyTarget.recipeId}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ target_brand_id: copyToBrandId })
      });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.error?.message || j.message || t('recipes:recipesTab.copyFailed', 'Failed to copy recipe'));
      setCopyTarget(null); setCopyToBrandId(null);
    } catch (e: any) {
      setFormError(e?.message || t('recipes:recipesTab.copyFailed', 'Failed to copy recipe'));
    } finally {
      setCopying(false);
    }
  };
  const [isViewMode, setIsViewMode] = useState(false);
  const [showRecipeModal, setShowRecipeModal] = useState(false);
  const [recipeModalData, setRecipeModalData] = useState<Recipe | null>(null);

  const isRestaurantAdmin = user?.role === 'Restaurant Admin';
  // Restaurant Admin은 자신의 레시피만 수정/삭제 가능 (브랜드 레시피는 읽기전용)
  const isItemReadOnly = (item: Recipe) => !canWrite || (isRestaurantAdmin && item.owner_type === 'brand');
  // 뷰 모달에서 브랜드 레시피 코스트 비교 표시 여부
  const isBrandRecipeView = isRestaurantAdmin && selectedRecipe?.owner_type === 'brand';

  // Helper to get auth token
  const getToken = useCallback(() => getAuthToken(), []);

  // ── 첫 화면 요청(critical)과 나중 요청(deferred)을 나눈다 (2026-11-03 Fable 판정 · 목록 화면 속도 표준 1) ──
  //   예전엔 5개(매장 6개) 목록을 Promise.all 로 **전부** 받은 뒤에야 목록을 그려, 가장 느린 목록
  //   (회사 전체 재고아이템·브랜드 상품 등)이 첫 화면을 붙잡았다(Irene 2026-11-03 «로딩이 너무 느려»).
  //   critical = 목록을 그리는 데 필요한 것: 레시피 · 분류 · (매장) 브랜드 레시피 → 받자마자 loading 을 끈다.
  //   deferred = 편집·CSV 선택기와 연결 메뉴 이름: 재료 · (브랜드) 재고아이템·브랜드 상품 · (매장) 브랜드 재료·메뉴
  //              → 같이 출발하되 첫 그림을 기다리게 하지 않는다. 카드 원가는 서버가 줄마다 붙인 `ri.ingredient`
  //              로 계산되므로(resolveIng) deferred 없이도 같다.
  //   deferred 가 오기 전엔 pickerReady=false → 편집·CSV 창은 «Loading ingredients…» + 저장 잠금
  //   (선택기 없이 저장하면 2026-09-09 «원가 0 덮어쓰기» 길이 열린다).
  useEffect(() => {
    let cancelled = false;
    const fetchAllData = async () => {
      // 읽을 곳이 없으면 «Loading» 에 멈추지 않고 빈 목록으로 (2026-11-10)
      if (!brandId && !effectiveRestaurantId) { setLoading(false); return; }

      const token = getToken();
      const isBrandRole = user?.role === 'Brand General' || user?.role === 'Brand Manager';

      // Build URLs based on role
      let recipesUrl = '', ingredientsUrl = '', categoriesUrl = '';

      if (isBrandRole && brandId) {
        recipesUrl = `/api/brands/${brandId}/recipes`;
        // F4 (docs/INGREDIENT_UNIFICATION_DESIGN.md): 재료의 유일한 목록은 Stock Items 다.
        //   기존 레시피 줄은 거울(ingredients)을 가리키므로 **표시용으로 거울도 함께** 받고,
        //   선택기에는 Stock Items 를 얹는다. 저장 시 Stock Item 은 `product_ingredient_id` 로
        //   보내고 서버가 이 브랜드의 거울로 해석한다(없으면 공유를 켜고 만든다).
        ingredientsUrl = `/api/brands/${brandId}/ingredients`;
        categoriesUrl = `/api/brands/${brandId}/recipe-categories`;
      } else if (isRestaurantAdmin && effectiveRestaurantId) {
        recipesUrl = `/api/restaurants/${effectiveRestaurantId}/recipes`;
        ingredientsUrl = `/api/restaurants/${effectiveRestaurantId}/ingredients`;
        categoriesUrl = `/api/restaurants/${effectiveRestaurantId}/recipe-categories`;
      }
      if (!recipesUrl) { setLoading(false); return; }

      setLoading(true);
      setPickerReady(false);
      const getJson = (url: string) =>
        fetch(url, { headers: { 'Authorization': `Bearer ${token}` } }).then(r => r.json());
      const none = Promise.resolve(null);
      const isRA = isRestaurantAdmin && !!effectiveRestaurantId;
      // 레스토랑 관리자일 경우 브랜드 데이터도 함께 조회
      const criticalP = Promise.all([
        getJson(recipesUrl),
        getJson(categoriesUrl),
        isRA ? getJson(`/api/restaurants/${effectiveRestaurantId}/brand-recipes`) : none
      ]);
      // F4: 브랜드는 **Stock Items + GIT 프로덕트**를 선택기 목록으로 함께 받는다.
      //   재료의 출처는 둘이다 — GIT 이 **사는 것**은 Stock Item, **파는 것**(K-소스·포장재·굿즈)은 프로덕트.
      //   프로덕트를 빼면 레시피에서 K-소스를 고를 수 없다.
      const deferredP = Promise.all([
        getJson(ingredientsUrl),
        isBrandRole && brandId ? getJson('/api/product-ingredients')
          : (isRA ? getJson(`/api/restaurants/${effectiveRestaurantId}/brand-ingredients`) : none),
        isBrandRole && brandId ? getJson(`/api/brands/${brandId}/products`) : none
      ]);
      deferredP.catch(() => { /* 아래 try 에서 처리 — 처리 전 거부 경고만 막는다 */ });
      // 연결 메뉴 이름(매장)도 deferred — 같이 출발시키고 맨 뒤에서 읽는다.
      const menuP = isRA
        ? fetch(`/api/menu?restaurant_id=${effectiveRestaurantId}`, { headers: { 'Authorization': `Bearer ${token}` } })
        : null;
      menuP?.catch(() => { /* 아래에서 무시 */ });

      // ── critical: 목록 ──
      try {
        const [recipesRes, categoriesRes, brandRecipesRes] = await criticalP;
        if (cancelled) return;

        // Process recipes
        if (recipesRes?.success) {
          let allRecipes = Array.isArray(recipesRes.data) ? recipesRes.data : [];

          // 레스토랑 관리자일 경우 브랜드 레시피 추가
          if (isRestaurantAdmin && brandRecipesRes?.success && Array.isArray(brandRecipesRes.data)) {
            allRecipes = [...brandRecipesRes.data, ...allRecipes]; // 브랜드 레시피를 먼저 표시
          }

          setRecipes(allRecipes);
        }

        // Process categories
        if (categoriesRes?.success) {
          if (Array.isArray(categoriesRes.data)) {
            setRecipeCategories(categoriesRes.data.filter((c: RecipeCategory) => c.is_active));
          } else {
            const allCategories = [
              ...(categoriesRes.data.own_categories || []),
              ...(categoriesRes.data.brand_categories || [])
            ].filter((c: RecipeCategory) => c.is_active);
            setRecipeCategories(allCategories);
          }
        }
      } catch (error) {
        console.error('Failed to fetch recipes:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }

      // ── deferred: 선택기 목록 ──
      try {
        const [ingredientsRes, extraA, extraB] = await deferredP;
        if (cancelled) return;
        // 아래 처리 코드는 예전 Promise.all 결과 자리를 **그대로** 읽는다(로직 무변경 — Fable 판정).
        //   [1]=재료 · 브랜드: [3]=재고아이템·[4]=브랜드 상품 / 매장: [4]=브랜드 재료
        const results: any[] = [null, ingredientsRes, null, isBrandRole ? extraA : null, isBrandRole ? extraB : extraA];

        // Process ingredients
        if (results[1]?.success) {
          let allIngredients = Array.isArray(results[1].data) ? results[1].data : [];

          // 레스토랑 관리자일 경우 브랜드 재료 추가
          if (isRestaurantAdmin && results[4]?.success && Array.isArray(results[4].data)) {
            allIngredients = [...results[4].data, ...allIngredients]; // 브랜드 재료를 먼저 표시
          }

          // F4: 브랜드는 Stock Items 를 선택기에 얹는다.
          //   이미 거울이 있는 것(= 같은 이름이 목록에 있음)은 **중복으로 얹지 않는다** —
          //   "겹치는 거 또 추가하지 말라"(Irene)를 화면에서도 지킨다.
          if (isBrandRole) {
            // ⛔ **거울 행은 선택기에서 뺀다** (2026-09-05 Irene 신고 · Fable 판정).
            //   거울(`source_product_ingredient_id` / `source_brand_product_id` 가 있는 행)은
            //   재고아이템·프로덕트의 그림자다. 원본과 거울을 둘 다 보여주니 **같은 물건이 두 줄**로 떴다.
            //   실측: `K-Soybean Sauce 1kg` 이 브랜드 재료에만 4행(kg 1 + g 3) → 검색에 4줄.
            //   고르면 서버가 어차피 거울을 찾거나 만들어 붙인다(F4) — 선택기에 원본만 있으면 된다.
            //
            //   🔴 단 **조회용 목록(`ingredients`)에서는 빼지 않는다** (2026-09-09 Irene 신고).
            //   저장된 레시피 줄은 거울을 가리킨다(운영 실측: 브랜드 레시피 337줄 중 334줄이 거울).
            //   거울을 목록에서 통째로 지웠더니 이름 해석이 실패해 «Ingredient #123» 으로 뜨고,
            //   줄 원가·합계가 0 이 됐으며, 그 상태로 저장하면 원가가 0 으로 덮였다.
            //   → 조회용은 거울 포함 전체, 선택기용만 거울 제외. 두 목록을 나눈다.
            const mirrors = allIngredients.filter(
              (x: any) => x.source_product_ingredient_id || x.source_brand_product_id
            );
            allIngredients = allIngredients.filter(
              (x: any) => !x.source_product_ingredient_id && !x.source_brand_product_id
            );
            const seen = new Set(allIngredients.map((x: any) => String(x.name || '').trim().toLowerCase()));
            const addUnique = (rows: any[], mapFn: (r: any) => any) => {
              const out: any[] = [];
              rows.forEach((r) => {
                const key = String(r.name || '').trim().toLowerCase();
                if (!key || seen.has(key)) return;   // 겹치는 건 또 올리지 않는다 (Irene 지시)
                seen.add(key);
                out.push(mapFn(r));
              });
              return out;
            };
            // GIT 이 **상품으로 파는** 재고아이템(상품이 그 재고아이템을 직접 가리킴)은 선택기에서 뺀다 — 상품이 대신 뜬다
            //   (2026-10-11 Fable 판정 `fable-verdict-20261011-kdine-ingredient-tidy` R4). 재고아이템을 고르면 서버가
            //   재고아이템 출처 줄을 만들어, 매장이 GIT 에 발주할 수 없는 줄이 생겼다(같은 물건이 상품 줄과 두 줄).
            const soldStockItemIds = new Set(
              (results[4]?.success && Array.isArray(results[4].data) ? results[4].data : [])
                .filter((bp: any) => bp.is_active !== false && bp.product_ingredient_id)
                .map((bp: any) => Number(bp.product_ingredient_id))
            );
            if (results[3]?.success && Array.isArray(results[3].data)) {
              allIngredients = [...allIngredients, ...addUnique(
                results[3].data.filter((x: any) => x.is_active !== false && !soldStockItemIds.has(Number(x.id))),
                (si) => ({ ...si, id: `pi:${si.id}`, product_ingredient_id: si.id, __fromStockItems: true, __source: 'stockItem' })
              )];
            }
            if (results[4]?.success && Array.isArray(results[4].data)) {
              allIngredients = [...allIngredients, ...addUnique(
                results[4].data.filter((x: any) => x.is_active !== false),
                (bp) => ({ ...bp, id: `bp:${bp.id}`, brand_product_id: bp.id,
                           unit_cost: bp.unit_price ?? 0, __fromBrandProducts: true, __source: 'product' })
              )];
            }
            // 선택기 = 거울 제외 목록, 조회용 = 거울까지 포함한 전체
            setPickerIngredients(allIngredients);
            allIngredients = [...allIngredients, ...mirrors];
          } else {
            // 매장(RA) 경로 — 꺼진 재료는 **고를 수 없게** 한다 (2026-09-12 · Irene 「비활성화하면 레시피에서 재료검색에 안뜨게」).
            //   브랜드 재고아이템을 끄면 거울도 함께 꺼지므로 매장 화면에서도 이 필터 하나로 사라진다.
            //   ⚠ 조회용 목록(`ingredients`)은 그대로 둔다 — 이미 저장된 줄이 꺼진 재료를 가리키면
            //   이름 해석이 실패해 «Ingredient #123» 이 되고 줄 원가가 0 으로 덮인다(2026-09-09 사고).
            setPickerIngredients(allIngredients.filter((x: any) => x.is_active !== false));
          }

          setIngredients(allIngredients);
        }

      } catch (error) {
        console.error('Failed to fetch ingredient lists:', error);
      } finally {
        if (!cancelled) setPickerReady(true);
      }
      if (cancelled) return;

      // Fetch linked menus (Restaurant Admin only)
      if (menuP) {
        try {
          const menuRes = await menuP;
          if (!cancelled && menuRes.ok) {
            const menuData = await menuRes.json();
            const items = (Array.isArray(menuData?.data) ? menuData.data : Array.isArray(menuData) ? menuData : []);
            const map: Record<number, string[]> = {};
            (Array.isArray(items) ? items : []).forEach((m: any) => {
              if (m.recipe_id) {
                if (!map[m.recipe_id]) map[m.recipe_id] = [];
                map[m.recipe_id].push(m.name);
              }
            });
            setLinkedMenus(map);
          }
        } catch (e) { /* ignore */ }
      }
    };

    fetchAllData();
    return () => { cancelled = true; };
    // `dataReloadKey` — 저장 뒤 **재료 목록까지** 다시 읽기 위한 열쇠 (2026-09-18 Irene 신고).
    //   준비 재료 스위치를 켜 저장하면 서버에 재료 행이 새로 생기는데, 예전엔 저장 후 `fetchRecipes()`
    //   만 돌아 **레시피만** 갱신됐다. 그래서 「Prepared Beef Brisket」 이 방금 만들었는데도
    //   재료 선택기에 없었고, 새로고침해야 보였다. 목록을 한 번만 읽는 화면이라 이 열쇠가 필요하다.
  }, [brandId, effectiveRestaurantId, user?.role, getToken, isRestaurantAdmin, dataReloadKey]);

  // 카테고리가 변경되면 카테고리 목록을 새로 가져옴
  useEffect(() => {
    if (categoryRefreshKey && (brandId || effectiveRestaurantId)) {
      fetchRecipeCategories();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryRefreshKey]);

  const fetchRecipeCategories = async () => {
    try {
      let url = '';
      if (user?.role === 'Brand General' || user?.role === 'Brand Manager') {
        if (brandId) {
          url = `/api/brands/${brandId}/recipe-categories`;
        }
      } else if (user?.role === 'Restaurant Admin') {
        if (effectiveRestaurantId) {
          url = `/api/restaurants/${effectiveRestaurantId}/recipe-categories`;
        }
      }

      if (!url) return;

      const token = getAuthToken();
      const response = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();

      if (data.success) {
        // Brand categories are in data.data array, restaurant may have own_categories and brand_categories
        if (Array.isArray(data.data)) {
          setRecipeCategories(data.data.filter((c: RecipeCategory) => c.is_active));
        } else {
          // Combine own and brand categories for restaurant
          const allCategories = [
            ...(data.data.own_categories || []),
            ...(data.data.brand_categories || [])
          ].filter((c: RecipeCategory) => c.is_active);
          setRecipeCategories(allCategories);
        }
      }
    } catch (error) {
      console.error('Failed to fetch recipe categories:', error);
    }
  };


  // (제거) `fetchRecipes` — 저장 뒤 «레시피만» 다시 읽던 함수. 그게 준비 재료가 선택기에
  //   안 나타난 원인이라 `dataReloadKey` 로 목록 전체를 다시 읽는 방식으로 대체했다 (2026-09-18).

  const handleDeleteClick = (recipe: Recipe) => {
    setDeleteConfirm({
      isOpen: true,
      recipeId: recipe.id,
      recipeName: recipe.name
    });
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirm.recipeId) return;
    let askAgain = false;

    try {
      const token = getToken();
      let url = '';
      if (user?.role === 'Brand General' || user?.role === 'Brand Manager') {
        url = `/api/brands/${brandId}/recipes/${deleteConfirm.recipeId}`;
      } else if (user?.role === 'Restaurant Admin') {
        url = `/api/restaurants/${effectiveRestaurantId}/recipes/${deleteConfirm.recipeId}`;
      }

      // 메뉴가 쓰는 레시피면 서버가 메뉴 이름을 돌려준다 → 한 번 더 묻고, 확인하면 연결을 풀며 지운다
      const response = await fetch(deleteConfirm.menus ? `${url}?confirm_unlink=1` : url, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await response.json();

      if (data?.error?.code === 'IN_USE_BY_MENUS') {
        askAgain = true;
        const names = (data.error.menus || []).map((m: { name: string }) => m.name);
        const more = (data.error.menu_count || names.length) - names.length;
        setDeleteConfirm(prev => ({ ...prev, menus: names.join(', ') + (more > 0 ? ` +${more}` : '') }));
      } else if (data.success) {
        // Update local state immediately for instant feedback
        setRecipes(prev => prev.filter(r => r.id !== deleteConfirm.recipeId));
        // 준비 레시피를 지우면 그 준비 재료도 선택기에서 빠져야 한다 — 목록을 다시 읽는다.
        setDataReloadKey(k => k + 1);
      } else {
        // 서버가 사유를 문자열로 준다(재고 남음 / 쓰는 레시피 목록). 꾸러미째 넣으면 화면이 죽으니
        // 저장 실패와 같은 방식으로 사유만 꺼낸다.
        setDeleteError(getErrorMessage(data, t('recipes:recipesTab.deleteFailed', 'Failed to delete recipe')));
      }
    } catch (error) {
      console.error('Failed to delete recipe:', error);
    } finally {
      if (!askAgain) setDeleteConfirm({ isOpen: false, recipeId: null, recipeName: '' });
    }
  };

  const handleDeleteCancel = () => {
    setDeleteConfirm({ isOpen: false, recipeId: null, recipeName: '' });
  };

  const handleAddTag = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && tagInput.trim()) {
      e.preventDefault();
      if (!tags.includes(tagInput.trim())) {
        setTags([...tags, tagInput.trim()]);
      }
      setTagInput('');
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter(tag => tag !== tagToRemove));
  };

  const handleOpenModal = (recipe: Recipe | null, isViewMode: boolean = false) => {
    setFormError(null);
    setIsViewMode(isViewMode);
    if (recipe) {
      // Edit or View mode
      setSelectedRecipe(recipe);
      setFormData({
        name: recipe.name,
        description: recipe.description || '',
        category: recipe.category,
        recipe_category_id: recipe.recipe_category_id?.toString() || '',
        image: recipe.image || '',
        yield_amount: recipe.yield_amount?.toString() || '1',
        yield_unit: recipe.yield_unit || 'portion',
        is_prep_ingredient: !!(recipe as any).is_prep_ingredient,
        prep_time: recipe.prep_time?.toString() || '',
        cook_time: recipe.cook_time?.toString() || '',
        instructions: recipe.instructions || '',
        instructions_summary: recipe.instructions_summary || '',
        instructions_detail: recipe.instructions_detail || '',
        suggested_price: recipe.suggested_price?.toString() || ''
      });
      // Use `tag` param name to avoid minifier collision with outer i18n `t` (cache-buster v2)
      setTags(recipe.category ? recipe.category.split(',').map(function(tag) { return tag.trim(); }) : []);
      setRecipeIngredients(recipe.recipeIngredients?.map(ri => ({
        ingredient_id: ri.ingredient_id,
        quantity: ri.quantity.toString(),
        unit: ri.unit,
        notes: ri.notes || '',
        // 서버가 이미 붙여 준 재료·저장 원가를 들고 다닌다 — 목록에서 못 찾아도
        // 이름·원가를 제대로 보여주고, 저장 때 원가를 0 으로 덮지 않기 위해서다.
        ingredient: (ri as any).ingredient,
        saved_cost: (ri as any).cost
      })) || []);
    } else {
      // Create mode
      setSelectedRecipe(null);
      setFormData({
        name: '',
        description: '',
        category: '',
        recipe_category_id: '',
        image: '',
        yield_amount: '1',
        yield_unit: 'portion',
        is_prep_ingredient: false,
        prep_time: '',
        cook_time: '',
        instructions: '',
        instructions_summary: '',
        instructions_detail: '',
        suggested_price: ''
      });
      setTags([]);
      setRecipeIngredients([]);
    }
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setSelectedRecipe(null);
    setIsViewMode(false);
    setFormError(null);
    setFormData({
      name: '',
      description: '',
      category: '',
      recipe_category_id: '',
      image: '',
      yield_amount: '1',
      yield_unit: 'portion',
      is_prep_ingredient: false,
      prep_time: '',
      cook_time: '',
      instructions: '',
      instructions_summary: '',
      instructions_detail: '',
      suggested_price: ''
    });
    setRecipeIngredients([]);
    setTags([]);
    setTagInput('');
  };

  const handleOpenRecipeModal = (recipe: Recipe) => {
    setRecipeModalData(recipe);
    setShowRecipeModal(true);
  };

  const handleCloseRecipeModal = () => {
    setShowRecipeModal(false);
    setRecipeModalData(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pickerReady) return; // 선택기 목록 도착 전 저장 금지(저장 버튼 잠금과 같은 조건)
    setFormError(null);

    if (!formData.name) {
      setFormError(t('recipes:recipesTab.nameRequired', 'Recipe name is required'));
      return;
    }

    if (!formData.yield_amount || parseFloat(formData.yield_amount) <= 0) {
      setFormError(t('recipes:recipesTab.yieldMustBePositive', 'Yield amount must be greater than 0'));
      return;
    }

    try {
      let url = '';
      const method = selectedRecipe ? 'PUT' : 'POST';

      if (user?.role === 'Brand General' || user?.role === 'Brand Manager') {
        if (selectedRecipe) {
          url = `/api/brands/${brandId}/recipes/${selectedRecipe.id}`;
        } else {
          url = `/api/brands/${brandId}/recipes`;
        }
      } else if (user?.role === 'Restaurant Admin') {
        if (selectedRecipe) {
          url = `/api/restaurants/${effectiveRestaurantId}/recipes/${selectedRecipe.id}`;
        } else {
          url = `/api/restaurants/${effectiveRestaurantId}/recipes`;
        }
      }

      const token = getAuthToken();
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          ...formData,
          category: tags.length > 0 ? tags.join(', ') : '',
          recipe_category_id: formData.recipe_category_id ? parseInt(formData.recipe_category_id) : null,
          yield_amount: parseFloat(formData.yield_amount) || 1,
          yield_unit: formData.yield_unit || 'portion',
          is_prep_ingredient: !!formData.is_prep_ingredient,
          suggested_price: parseFloat(formData.suggested_price) || 0,
          ingredients: recipeIngredients.map((ri: any) => {
            const ingredient: any = resolveIng(ri);
            // 원가는 화면에 보이는 줄 값(`lineCost`)과 **같은 식**으로 저장한다.
            // 재료를 못 찾거나 단위 환산이 안 되면 **0 으로 덮지 않고 저장돼 있던 값을 지킨다** —
            // 열어서 저장만 해도 원가가 사라지던 사고(2026-09-09).
            const computed = lineCost(ri);
            const saved = parseFloat(String(ri.saved_cost ?? ''));
            const cost = computed !== null ? computed : (isFinite(saved) ? saved : 0);
            // F4: Stock Item / GIT 프로덕트에서 고른 줄은 서버가 거울로 해석하도록 출처 id 로 보낸다.
            const fromStock = ingredient && (ingredient as any).__fromStockItems;
            const fromProduct = ingredient && (ingredient as any).__fromBrandProducts;
            return {
              ...(fromStock ? { product_ingredient_id: (ingredient as any).product_ingredient_id } : {}),
              ...(fromProduct ? { brand_product_id: (ingredient as any).brand_product_id } : {}),
              ingredient_id: (fromStock || fromProduct) ? undefined : ri.ingredient_id,
              quantity: parseFloat(ri.quantity),
              unit: ri.unit,
              cost,
              notes: ri.notes
            };
          })
        })
      });

      const data = await response.json();

      if (data.success) {
        handleCloseModal();
        // 레시피만 다시 읽으면 준비 재료가 선택기에 안 나타난다 — 목록 전체를 다시 읽는다.
        setDataReloadKey(k => k + 1);
      } else {
        // 서버는 실패를 { message, code } 꾸러미로 준다(routes/recipes.js). 꾸러미를 그대로
        // 넣으면 <ErrorMessage>{formError}</ErrorMessage> 가 객체를 그리려다 React #31 로 화면이 죽는다
        // (2026-09-10 운영 신고: /pos/recipes?tab=recipes&brandId=2, iPad). 사유 문자열만 꺼낸다.
        setFormError(getErrorMessage(data, t('recipes:recipesTab.saveFailed', 'Failed to save recipe')));
      }
    } catch (error) {
      console.error('Failed to save recipe:', error);
      setFormError(t('recipes:recipesTab.saveFailed', 'Failed to save recipe'));
    }
  };

  const addIngredient = () => {
    setRecipeIngredients([...recipeIngredients, {
      ingredient_id: 0,
      quantity: '',
      unit: '', // Empty until ingredient selected
      notes: ''
    }]);
  };

  const removeIngredient = (index: number) => {
    setRecipeIngredients(recipeIngredients.filter((_, i) => i !== index));
  };

  const updateIngredient = (index: number, field: string, value: any) => {
    const updated = [...recipeIngredients];

    // 재료를 선택하면 자동으로 해당 재료의 unit을 설정
    if (field === 'ingredient_id') {
      const selectedIngredient = ingredients.find(ing => ing.id === value);
      if (selectedIngredient) {
        updated[index] = {
          ...updated[index],
          ingredient_id: value,
          unit: selectedIngredient.unit
        };
      } else {
        updated[index] = { ...updated[index], [field]: value };
      }
    } else {
      updated[index] = { ...updated[index], [field]: value };
    }

    setRecipeIngredients(updated);
  };

  // 레시피 줄 → 재료 해석. **서버가 준 값이 1순위**다.
  //   목록(`ingredients`)은 화면 사정으로 걸러질 수 있지만(거울 제외·비활성 제외),
  //   서버 응답의 `ri.ingredient` 는 그 줄이 실제로 가리키는 재료다.
  //   이 순서를 뒤집었다가 이름이 «Ingredient #123» 으로 뜨고 원가가 0 이 됐다(2026-09-09).
  const resolveIng = (ri: any): any =>
    ri?.ingredient || ingredients.find(ing => ing.id === ri?.ingredient_id) || null;

  // 재료 한 줄의 값 — Irene 2026-09-05 "레시피에 재료를 넣으면 그에 맞는 각각 가격표시도 재료옆에".
  //   ⚠ 하단 합계와 **같은 식**이어야 한다(줄 소계 합 = 합계). 그래서 합계가 이 함수를 쓴다.
  //   ⚠ **저장 식과도 같아야 한다** — 보이는 값과 저장되는 값이 달랐다(단위 변환 유무).
  //   effective_cost = 매장 오버라이드(restaurant_ingredient_costs) 있으면 그 값, 없으면 브랜드 원가.
  const lineCost = (ri: any): number | null => {
    const ingredient = resolveIng(ri);
    if (!ingredient || !ri.quantity) return null;
    const unitCost = ingredient.effective_cost ?? ingredient.unit_cost;
    const baseQty = parseFloat(String(ingredient.base_quantity || 1)) || 1;
    const qty = parseFloat(ri.quantity);
    if (!isFinite(qty)) return null;
    const perUnit = parseFloat(String(unitCost ?? 0)) / baseQty;
    // 레시피 단위와 재료 단위가 다르면 환산한다(g↔kg 등). 환산 불가면 저장값을 쓴다.
    const converted = calculateIngredientCost(perUnit, ingredient.unit, qty, ri.unit || ingredient.unit);
    if (converted !== null) return converted;
    const saved = parseFloat(String(ri.saved_cost ?? ri.cost ?? ''));
    return isFinite(saved) ? saved : null;
  };

  const calculateTotalCost = () => recipeIngredients.reduce((sum, ri) => sum + (lineCost(ri) || 0), 0);

  // 목록·상세에 보이는 «총 재료 원가» — 줄 값과 **같은 식으로 다시 더한다**.
  //   저장된 `total_ingredient_cost` 를 그대로 믿지 않는 이유: 재료를 못 찾으면 0 을 저장하던
  //   옛 결함 때문에 0 이 박힌 레시피가 있다(운영 실측 21줄). 줄 값은 이제 제대로 나오는데
  //   합계만 0 으로 남으면 «고쳤는데 원가가 여전히 0» 으로 보인다.
  const recipeTotalCost = (recipe: any): number => {
    // 매장이 보는 브랜드 레시피는 서버가 매장 오버라이드까지 반영해 계산해 준다(그 값이 정답).
    const serverEffective = parseFloat(String(recipe?.effective_ingredient_cost ?? ''));
    if (isRestaurantAdmin && recipe?.owner_type === 'brand' && isFinite(serverEffective) && serverEffective > 0) {
      return serverEffective;
    }
    const lines = recipe?.recipeIngredients || [];
    if (lines.length) {
      const sum = lines.reduce((s: number, ri: any) => s + (lineCost(ri) || 0), 0);
      if (sum > 0) return sum;
    }
    const stored = parseFloat(String(recipe?.total_ingredient_cost ?? 0));
    return isFinite(stored) ? stored : 0;
  };

  // 매장이 보는 브랜드 레시피의 «Brand Cost»(오버라이드 적용 전 원가) — 서버가 줄마다 붙여 준다.
  const recipeBrandCost = (recipe: any): number => {
    const lines = recipe?.recipeIngredients || [];
    const sum = lines.reduce((s: number, ri: any) => s + (parseFloat(String(ri?.brand_cost ?? '')) || 0), 0);
    if (sum > 0) return sum;
    const stored = parseFloat(String(recipe?.total_ingredient_cost ?? 0));
    return isFinite(stored) && stored > 0 ? stored : recipeTotalCost(recipe);
  };

  // 드롭다운에 내놓을 목록 = 깨끗한 선택기 목록 + **이 레시피가 이미 쓰고 있는 재료**.
  //   후자를 빼면 기존 줄을 편집할 때 선택 칸이 빈 칸으로 보인다(고른 적 없는 것처럼).
  const ingredientOptions = React.useMemo(() => {
    const base = pickerIngredients.length ? pickerIngredients : ingredients;
    const have = new Set(base.map((x: any) => String(x.id)));
    const extra: any[] = [];
    recipeIngredients.forEach((ri: any) => {
      const id = ri?.ingredient_id;
      if (id === undefined || id === null || have.has(String(id))) return;
      const resolved = resolveIng(ri);
      if (!resolved) return;
      have.add(String(id));
      extra.push({ ...resolved, id });
    });
    return [...base, ...extra];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickerIngredients, ingredients, recipeIngredients]);

  // Filter recipes
  const filteredRecipes = sortItems(recipes.filter(recipe => {
    const matchesSearch = recipe.name.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = selectedCategory === 'all' ||
      recipe.recipe_category_id?.toString() === selectedCategory ||
      recipe.category === selectedCategory;
    return matchesSearch && matchesCategory;
  }) as any[], sortKey) as typeof recipes;

  // What and Why: 레시피 목록 CSV 내려받기.
  // - 화면에 보이는 것(검색·분류 필터·정렬 적용)만 내보낸다 — 사용자가 본 것과 파일이 일치해야 한다.
  // - **레시피 1건 = 1줄.** 예전에는 "재료 1건 = 1줄"이라 레시피 열이 반복됐고,
  //   그 구조에는 조리법이 들어갈 자리가 없어 **조리법이 아예 빠져 있었다**(2026-09-02 Irene 지적).
  // - **칸 순서 = 레시피를 읽는 순서** (2026-09-11 Irene «레시피에 적합하게 중요한 순서» · Fable 판정):
  //   무엇을(이름·분류·출처) 얼마나(분량) 넣어(재료) 어떻게 만드나(요약·조리법) → 시간·원가 → 관리 항목(코드·활성).
  //   예전엔 재료가 긴 조리법 **뒤** 맨 끝 칸이었다.
  // - 재료는 한 칸에 `이름 0.05 kg (메모); …` — 표기는 화면과 같은 `formatQuantity`(예전엔 DB 원문 `0.0500kg`).
  //   순서는 **입력한 순서**(서버가 줄 id 로 고정해 내려준다). 단위가 섞여 양 순 정렬은 의미가 없다.
  // - 재료를 못 찾은 줄도 **빼지 않는다** — 화면처럼 `Ingredient #id` 로 남긴다. 파일이 화면보다 적게 보이면 안 된다.
  // - 매장에서 받으면 브랜드 레시피와 매장 레시피가 한 파일에 섞이므로 «Source» 칸으로 구분한다.
  // - 셀 안 줄바꿈은 ` | ` 로 바꾼다 — 엑셀에서 칸이 밀리는 것을 막는다.
  const handleDownloadCSV = () => {
    // 머리글은 올리기 창과 **같은 상수** — 내려받아 고쳐 올리는 왕복이 이 한 줄에 걸려 있다.
    const headers = RECIPE_CSV_HEADERS;
    // 숫자는 통화기호 없이 숫자만 — 엑셀에서 바로 계산되게.
    const num = (v: any) => (v === null || v === undefined || v === '' ? '' : Number(v));
    // 줄바꿈이 셀을 깨뜨리지 않게 한 줄로 편다.
    const flat = (v: string | null | undefined) =>
      (v || '').replace(/\r\n|\r|\n/g, ' | ').replace(/\s+/g, ' ').trim();
    const lines = [toCSVRow(headers)];

    filteredRecipes.forEach(recipe => {
      const ingredients = (recipe.recipeIngredients || [])
        .map((ri: any) => {
          // 이름 해석은 화면(보기 표)과 같은 함수 — 서버가 붙여 준 재료가 1순위, 목록은 폴백
          const ing: any = resolveIng(ri);
          const name = ing?.name || `Ingredient #${ri.ingredient_id}`;
          const hasQty = ri.quantity !== null && ri.quantity !== undefined && ri.quantity !== '';
          const unit = ri.unit || ing?.unit || '';
          const note = flat(ri.notes);
          return [name, hasQty ? formatQuantity(ri.quantity) : '', unit].filter(Boolean).join(' ')
            + (note ? ` (${note})` : '');
        })
        .join('; ');

      const yieldText = [recipe.yield_amount != null && recipe.yield_amount !== '' ? formatQuantity(recipe.yield_amount) : '', recipe.yield_unit || '']
        .filter(Boolean).join(' ');

      lines.push(toCSVRow([
        recipe.name,
        recipe.recipeCategory?.name || recipe.category || '',
        recipe.owner_type === 'brand' ? 'Brand' : 'Restaurant',
        yieldText,
        ingredients,
        flat(recipe.instructions_summary),
        // 상세 조리법이 비어 있으면 옛 데이터의 instructions 로 폴백(화면과 같은 규칙)
        flat(recipe.instructions_detail || recipe.instructions),
        num(recipe.prep_time),
        num(recipe.cook_time),
        num(recipeTotalCost(recipe)),   // 화면과 같은 기준(매장이 보는 브랜드 레시피는 매장 실효 원가)
        num(recipe.suggested_price),
        recipe.code || '',
        recipe.is_active ? 'Y' : 'N'
      ]));
    });

    const scope = (user?.role === 'Brand General' || user?.role === 'Brand Manager') ? 'brand' : 'restaurant';
    downloadCSV(lines.join('\n'), `recipes_${scope}_${formatDateForFilename(new Date())}.csv`);
  };

  // ── CSV 올리기 (2026-11-03 Fable 설계 — docs/RECIPE_MANAGEMENT_SYSTEM.md «CSV 업로드 + 표 보기») ──
  //   보이는 조건 = 이 화면이 레시피를 읽어 오는 조건과 같다(브랜드 역할+브랜드 / 매장 관리자+매장).
  //   매장은 **매장 레시피만** 올린다 — 브랜드 레시피 줄은 서버가 건너뛴다.
  const isBrandRoleUser = user?.role === 'Brand General' || user?.role === 'Brand Manager';
  const importApiBase = isBrandRoleUser && brandId
    ? `/api/brands/${brandId}/recipes/import`
    : (isRestaurantAdmin && effectiveRestaurantId ? `/api/restaurants/${effectiveRestaurantId}/recipes/import` : null);
  // 미리보기에서 못 찾은 재료를 고를 목록 = 레시피 폼의 재료 선택기와 **같은 목록**(pickerIngredients)
  const importPickerOptions: ImportPickerOption[] = React.useMemo(() => (pickerIngredients || []).map((x: any) => {
    if (x.__source === 'stockItem') return { kind: 'stock_item' as const, id: Number(x.product_ingredient_id), name: x.name, unit: x.unit, source: t('recipes:recipesTab.srcStockItem') as string };
    if (x.__source === 'product') return { kind: 'brand_product' as const, id: Number(x.brand_product_id), name: x.name, unit: x.unit, source: t('recipes:recipesTab.srcProduct') as string };
    return {
      kind: 'ingredient' as const, id: Number(x.id), name: x.name, unit: x.unit,
      source: (x.owner_type === 'brand' ? t('recipes:recipesTab.srcBrandIngredient') : t('recipes:recipeTable.restaurantIngredient', 'Restaurant ingredient')) as string
    };
  }).filter((o: ImportPickerOption) => Number.isFinite(o.id) && o.name), [pickerIngredients, t]);

  // ── 표(가로) 보기 — 데이터·순서는 카드와 같은 filteredRecipes(검색·분류·정렬 그대로 = CSV 와 같은 집합) ──
  const toggleTableSort = (key: 'name' | 'category' | 'cost' | 'price') => {
    setTableSort(prev => (!prev || prev.key !== key) ? { key, dir: 'asc' } : prev.dir === 'asc' ? { key, dir: 'desc' } : null);
  };
  const tableRows = (() => {
    if (!tableSort) return filteredRecipes;
    const val = (r: any) => tableSort.key === 'name' ? String(r.name || '').toLowerCase()
      : tableSort.key === 'category' ? String(r.recipeCategory?.name || r.category || '').toLowerCase()
      : tableSort.key === 'cost' ? recipeTotalCost(r)
      : Number(r.suggested_price || 0);
    const sorted = [...filteredRecipes].sort((a: any, b: any) => {
      const x = val(a), y = val(b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return tableSort.dir === 'desc' ? sorted.reverse() : sorted;
  })();
  // ── 그리기만 30개씩 (2026-11-03 Fable 판정 · 목록 화면 속도 표준 3) ──
  //   검색·분류·정렬·CSV 는 지금처럼 **전체 집합**(filteredRecipes/tableRows) 위에서 돈다 — 화면엔 그중 한 쪽만 그린다.
  //   CSV 내려받기 = 필터·정렬이 적용된 전체(현재 쪽이 아님) — 청구서 화면과 같은 규칙.
  const RECIPE_PAGE_SIZE = 30;
  const cardPg = usePagination(filteredRecipes, RECIPE_PAGE_SIZE);
  const tablePg = usePagination(tableRows, RECIPE_PAGE_SIZE);
  const { setPage: setCardPage } = cardPg;
  const { setPage: setTablePage } = tablePg;
  useEffect(() => { setCardPage(1); setTablePage(1); }, [searchTerm, selectedCategory, sortKey, viewMode, tableSort, setCardPage, setTablePage]);
  const sortMark = (key: string) => tableSort?.key === key ? (tableSort.dir === 'asc' ? ' ▲' : ' ▼') : '';
  const ingredientText = (ri: any) => {
    const ing: any = resolveIng(ri);
    const name = ing?.name || (t('recipes:recipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: ri.ingredient_id }) as string);
    const hasQty = ri.quantity !== null && ri.quantity !== undefined && ri.quantity !== '';
    return [name, hasQty ? formatQuantity(ri.quantity) : '', ri.unit || ing?.unit || ''].filter(Boolean).join(' ');
  };
  const svg = (path: React.ReactNode) => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>
  );
  // 칸 여백 — 공용 기본(16px)보다 좁게. 칸이 많은 표라 1366 화면에서 «관리» 칸이 밀려나지 않게(2026-11-03 실측).
  const pad: React.CSSProperties = { paddingLeft: 10, paddingRight: 10 };
  const renderRecipeTable = () => (
    <DataTableContainer>
      <DataTable>
        <DataTableHead>
          <tr>
            <DataTableHeaderCell align="left" style={{ ...pad, cursor: 'pointer' }} onClick={() => toggleTableSort('name')}>{t('recipes:recipeTable.recipe', 'Recipe')}{sortMark('name')}</DataTableHeaderCell>
            <DataTableHeaderCell align="left" style={{ ...pad, cursor: 'pointer' }} onClick={() => toggleTableSort('category')}>{t('recipes:recipeTable.category', 'Category')}{sortMark('category')}</DataTableHeaderCell>
            {isRestaurantAdmin && <DataTableHeaderCell style={pad}>{t('recipes:recipeTable.source', 'Source')}</DataTableHeaderCell>}
            <DataTableHeaderCell style={pad}>{t('recipes:recipeTable.yieldTime', 'Yield · Time')}</DataTableHeaderCell>
            <DataTableHeaderCell align="left" style={pad}>{t('recipes:recipeTable.ingredients', 'Ingredients')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right" style={{ ...pad, cursor: 'pointer' }} onClick={() => toggleTableSort('cost')}>{t('recipes:recipeTable.cost', 'Cost')}{sortMark('cost')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right" style={{ ...pad, cursor: 'pointer' }} onClick={() => toggleTableSort('price')}>{t('recipes:recipeTable.price', 'Price')}{sortMark('price')}</DataTableHeaderCell>
            <DataTableHeaderCell isActions style={pad}>{t('recipes:recipeTable.actions', 'Actions')}</DataTableHeaderCell>
          </tr>
        </DataTableHead>
        <tbody>
          {tablePg.pageItems.map((recipe: any) => {
            const lines = recipe.recipeIngredients || [];
            const allText = lines.map(ingredientText).join('; ');
            const firstNames = lines.slice(0, 3).map((ri: any) => resolveIng(ri)?.name || (t('recipes:recipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: ri.ingredient_id }) as string)).join(', ');
            const yieldText = [recipe.yield_amount != null && recipe.yield_amount !== '' ? formatQuantity(recipe.yield_amount) : '', recipe.yield_unit || ''].filter(Boolean).join(' ');
            const readOnly = isItemReadOnly(recipe);
            return (
              <DataTableRow key={`${recipe.owner_type}-${recipe.id}`} style={{ opacity: recipe.is_active ? 1 : 0.6 }}>
                <DataTableCell align="left" style={{ ...pad, minWidth: 150 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={() => handleOpenModal(recipe, true)}>
                    <div style={{ width: 28, height: 28, borderRadius: 6, background: '#F1F4F8', overflow: 'hidden', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16 }}>
                      {recipe.image ? <img src={recipe.image} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (recipe.emoji || '')}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{recipe.name}</div>
                      <div style={{ fontSize: 12, color: '#6B7280' }}>
                        {[recipe.code, recipe.is_prep_ingredient ? t('recipes:prep.title', '준비 재료') : ''].filter(Boolean).join(' · ')}
                      </div>
                      {/* 상태는 꺼진 레시피만 표시한다(켜짐이 기본) — 칸 하나를 아껴 «관리» 버튼이 1366 화면 안에 들어오게 */}
                      {!recipe.is_active && (
                        <DataTableStatus variant="default" style={{ marginTop: 4, padding: '2px 8px', fontSize: 11 }}>{t('recipes:recipeTable.inactive', 'Inactive')}</DataTableStatus>
                      )}
                    </div>
                  </div>
                </DataTableCell>
                <DataTableCell align="left" style={{ ...pad, maxWidth: 110, overflowWrap: 'anywhere' }}>{recipe.recipeCategory?.name || recipe.category || '—'}</DataTableCell>
                {isRestaurantAdmin && (
                  <DataTableCell style={pad}>
                    <DataTableStatus variant={recipe.owner_type === 'brand' ? 'info' : 'default'}>
                      {recipe.owner_type === 'brand' ? t('recipes:recipeTable.brand', 'Brand') : t('recipes:recipeTable.restaurant', 'Restaurant')}
                    </DataTableStatus>
                  </DataTableCell>
                )}
                <DataTableCell style={{ ...pad, whiteSpace: 'nowrap' }}>
                  <div>{yieldText || '—'}</div>
                  {(recipe.prep_time || recipe.cook_time) ? (
                    <div style={{ fontSize: 12, color: '#6B7280' }} title={t('recipes:recipeTable.prepCook', 'Prep / Cook') as string}>
                      {t('recipes:recipesTab.prepCookMinutes', '{{prep}} / {{cook}} min', { prep: recipe.prep_time || 0, cook: recipe.cook_time || 0 })}
                    </div>
                  ) : null}
                </DataTableCell>
                <DataTableCell align="left" title={allText} style={pad}>
                  {lines.length === 0 ? (
                    <span style={{ color: '#B45309', fontSize: 13 }}>{t('recipes:recipeTable.noIngredients', 'No ingredients')}</span>
                  ) : (
                    <div style={{ maxWidth: 150 }}>
                      <div style={{ fontSize: 12, color: '#6B7280' }}>{t('recipes:recipeTable.items', '{{count}} items', { count: lines.length })}</div>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{firstNames}{lines.length > 3 ? ', …' : ''}</div>
                    </div>
                  )}
                </DataTableCell>
                <DataTableCell align="right" style={{ ...pad, whiteSpace: 'nowrap' }}><DataTableAmount>{formatCurrency(recipeTotalCost(recipe), selectedCurrency)}</DataTableAmount></DataTableCell>
                <DataTableCell align="right" style={{ ...pad, whiteSpace: 'nowrap' }}>
                  {recipe.is_prep_ingredient ? '—' : <DataTableAmount>{formatCurrency(Number(recipe.suggested_price || 0), selectedCurrency)}</DataTableAmount>}
                </DataTableCell>
                <DataTableCell style={pad}>
                  <DataTableActions style={{ flexWrap: 'nowrap' }}>
                    <IconButton type="button" title={t('recipes:recipeTable.viewRecipe', 'Recipe') as string} aria-label={t('recipes:recipeTable.viewRecipe', 'Recipe') as string} onClick={() => handleOpenRecipeModal(recipe)}>
                      {svg(<><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="14" y2="17" /></>)}
                    </IconButton>
                    {!readOnly && (
                      <>
                        <IconButton type="button" title={t('recipes:recipeTable.edit', 'Edit') as string} aria-label={t('recipes:recipeTable.edit', 'Edit') as string} onClick={() => handleOpenModal(recipe, false)}>
                          {svg(<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />)}
                        </IconButton>
                        {recipe.owner_type === 'brand' && (
                          <IconButton type="button" title={t('recipes:recipesTab.copyToBrand', 'Copy to another brand') as string} aria-label={t('recipes:recipesTab.copyToBrand', 'Copy to another brand') as string} onClick={() => setCopyTarget({ recipeId: recipe.id, recipeName: recipe.name })}>
                            {svg(<><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>)}
                          </IconButton>
                        )}
                        <IconButton type="button" title={t('recipes:recipeTable.delete', 'Delete') as string} aria-label={t('recipes:recipeTable.delete', 'Delete') as string} onClick={() => handleDeleteClick(recipe)}>
                          {svg(<><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></>)}
                        </IconButton>
                      </>
                    )}
                  </DataTableActions>
                </DataTableCell>
              </DataTableRow>
            );
          })}
        </tbody>
      </DataTable>
      <Pagination page={tablePg.page} totalPages={tablePg.totalPages} total={tablePg.total}
        pageSize={tablePg.pageSize} onChange={tablePg.setPage} label={t('recipes:recipesTab.paginationLabel', 'recipes') as string} />
    </DataTableContainer>
  );

  // Get unique categories from recipeCategories list
  const filterCategories = [
    { id: 'all', name: t('recipes:recipesTab.allCategories', 'All Categories') as string },
    ...recipeCategories.map(c => ({ id: c.id.toString(), name: c.name }))
  ];

  // Update count when recipes change
  useEffect(() => {
    onCountChange(recipes.length);
  }, [recipes.length, onCountChange]);

  return (
    <>
      <ListControlsBar>
        <SearchInput
          type="text"
          placeholder={t('recipes:recipesTab.searchPlaceholder', 'Search recipes...') as string}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <FilterSelect
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
        >
          {filterCategories.map(cat => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </FilterSelect>
        <SortDropdown value={sortKey} onChange={setSortKey} options={['newest','oldest','name_asc','name_desc','category']} />
        {/* 좁은 화면에서 버튼이 오른쪽 밖으로 밀리지 않게 이 묶음만 줄바꿈(공용 툴바는 그대로) */}
        <div data-controls-trailing style={{ flexWrap: 'wrap', flexShrink: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', background: '#F1F4F8', borderRadius: '6px', padding: '2px' }}>
            <button onClick={() => chooseView('compact')} style={{ padding: '5px 14px', minHeight: '32px', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', background: viewMode === 'compact' ? 'white' : 'transparent', color: viewMode === 'compact' ? '#0A2540' : '#4B5563', boxShadow: viewMode === 'compact' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none' }}>
              {t('recipes:recipesTab.viewCompact', 'Compact')}
            </button>
            <button onClick={() => chooseView('image')} style={{ padding: '5px 14px', minHeight: '32px', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', background: viewMode === 'image' ? 'white' : 'transparent', color: viewMode === 'image' ? '#0A2540' : '#4B5563', boxShadow: viewMode === 'image' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none' }}>
              {t('recipes:recipesTab.viewImage', 'Image')}
            </button>
            <button onClick={() => chooseView('table')} style={{ padding: '5px 14px', minHeight: '32px', border: 'none', borderRadius: '5px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', transition: 'all 0.15s', background: viewMode === 'table' ? 'white' : 'transparent', color: viewMode === 'table' ? '#0A2540' : '#4B5563', boxShadow: viewMode === 'table' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none' }}>
              {t('recipes:recipeTable.viewTable', 'Table')}
            </button>
          </div>
          <ThemedButton variant="outline" onClick={handleDownloadCSV}>
            {t('recipes:recipesTab.downloadCsv', 'Download CSV')}
          </ThemedButton>
          {importApiBase && (
            canWrite && <ThemedButton variant="outline" onClick={() => setShowImport(true)}>
              {t('recipes:recipeImport.uploadBtn', 'Upload CSV')}
            </ThemedButton>
          )}
          {canWrite && (<ThemedButton variant="primary" onClick={() => handleOpenModal(null)}>
            {t('recipes:recipesTab.newRecipe', 'New Recipe')}
          </ThemedButton>)}
        </div>
      </ListControlsBar>

      {loading ? (
        <EmptyState>
          <EmptyTitle>{t('recipes:recipesTab.loading', 'Loading...')}</EmptyTitle>
        </EmptyState>
      ) : filteredRecipes.length === 0 ? (
        <EmptyState>
          <EmptyTitle>{t('recipes:recipesTab.noRecipesFound', 'No recipes found')}</EmptyTitle>
          <EmptyDescription>
            {searchTerm || selectedCategory !== 'all'
              ? t('recipes:recipesTab.tryAdjustingFilters', 'Try adjusting your filters')
              : t('recipes:recipesTab.createFirstHint', 'Create your first recipe to get started')}
          </EmptyDescription>
          {!searchTerm && selectedCategory === 'all' && (
            canWrite && <ThemedButton
              variant="primary"
              onClick={() => handleOpenModal(null)}
            >
              {t('recipes:recipesTab.createFirstRecipe', 'Create First Recipe')}
            </ThemedButton>
          )}
        </EmptyState>
      ) : viewMode === 'table' ? renderRecipeTable() : (
        <RecipesGrid>
          {cardPg.pageItems.map(recipe => (
            <RecipeCard
              key={recipe.id}
              isActive={recipe.is_active}
              onClick={() => handleOpenModal(recipe, true)}
            >
              {viewMode === 'image' && recipe.image && (
                <div style={{
                  width: '100%',
                  aspectRatio: '16 / 9',
                  borderRadius: '8px 8px 0 0',
                  overflow: 'hidden'
                }}>
                  <img
                    src={recipe.image}
                    alt={recipe.name}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover'
                    }}
                  />
                </div>
              )}

              <RecipeHeader>
                <RecipeInfo>
                  <RecipeName>
                    {recipe.name}
                    {isRestaurantAdmin && recipe.owner_type === 'brand' && (
                      <BrandBadge title={t('recipes:brandReadOnlyHint', '브랜드 레시피입니다 — 읽기 전용이고, 수정은 브랜드에서만 합니다') as string}>
                        {t('recipes:brandBadge', '브랜드 레시피')}
                      </BrandBadge>
                    )}
                    {/* 이 매장이 원가를 따로 정해 둔 브랜드 레시피 — 카드에 «Brand Cost / My Cost» 두 줄이
                        나오는 이유가 그것이다. 배지가 없으면 「왜 어떤 건 두 줄이냐」가 계속 걸린다
                        (2026-09-18 Irene 신고). 판정 기준은 아래 원가 블록과 **같은 조건**을 쓴다. */}
                    {isRestaurantAdmin && recipe.owner_type === 'brand' && recipe.restaurant_ingredient_cost !== null && (
                      <MyCostBadge title={t('recipes:myCostBadgeHint', '이 매장이 재료 원가를 따로 정해 두어 브랜드 원가와 우리 원가를 나란히 보여줍니다') as string}>
                        {t('recipes:myCostBadge', '우리 원가')}
                      </MyCostBadge>
                    )}
                    {/* 준비 재료를 만드는 레시피 — 메뉴에 못 붙는다는 사실이 목록에서 바로 보여야 한다 */}
                    {(recipe as any).is_prep_ingredient && (
                      <PrepBadge title={t('recipes:prep.badgeHint', '이 레시피의 결과물이 재료로 쓰입니다. 재고는 재고 화면의 «만들기» 로 늘리고, 이 레시피는 메뉴에 연결할 수 없습니다') as string}>
                        {t('recipes:prep.title', '준비 재료')}
                      </PrepBadge>
                    )}
                  </RecipeName>
                  <RecipeCategoryBadge>
                    {recipe.recipeCategory?.emoji} {recipe.recipeCategory?.name || recipe.category || t('recipes:recipesTab.uncategorized', 'Uncategorized')}
                  </RecipeCategoryBadge>
                </RecipeInfo>
              </RecipeHeader>

              {recipe.description && (
                <RecipeDescription>{recipe.description}</RecipeDescription>
              )}

              <RecipeCosts>
                {isRestaurantAdmin && recipe.owner_type === 'brand' && recipe.restaurant_ingredient_cost !== null ? (
                  <>
                    <CostItem>
                      <CostLabel style={{ color: '#4B5563' }}>{t('recipes:recipesTab.cardBrandCost', 'Brand Cost')}</CostLabel>
                      <CostValue style={{ color: '#4B5563', textDecoration: 'line-through', fontSize: '13px' }}>
                        {formatCurrency(recipeBrandCost(recipe), selectedCurrency)}
                      </CostValue>
                    </CostItem>
                    <CostItem>
                      <CostLabel style={{ color: '#2563EB' }}>{t('recipes:recipesTab.cardMyCost', 'My Cost')}</CostLabel>
                      <CostValue style={{ color: '#2563EB', fontWeight: 700 }}>
                        {formatCurrency(recipeTotalCost(recipe), selectedCurrency)}
                      </CostValue>
                    </CostItem>
                  </>
                ) : (
                  <CostItem>
                    <CostLabel>{t('recipes:recipesTab.costLabel', 'Cost')}</CostLabel>
                    <CostValue>
                      {formatCurrency(recipeTotalCost(recipe), selectedCurrency)}
                    </CostValue>
                  </CostItem>
                )}
                {/* 준비 레시피는 **파는 물건이 아니다** — 메뉴에 붙지 않으므로 권장 판매가 칸을 숨긴다.
                    예전엔 전부 «Suggested RM 0.00» 으로 보여 값을 안 넣은 것처럼 읽혔다(2026-09-18 Irene). */}
                {!(recipe as any).is_prep_ingredient && (
                  <CostItem>
                    <CostLabel>{t('recipes:recipesTab.suggestedLabel', 'Suggested')}</CostLabel>
                    <CostValue>{formatCurrency(Number(recipe.suggested_price || 0), selectedCurrency)}</CostValue>
                  </CostItem>
                )}
              </RecipeCosts>

              {/* Cook Time & Prep Time */}
              {(recipe.prep_time || recipe.cook_time) && (
                <RecipeMetaInfo>
                  {recipe.prep_time && (
                    <MetaItem>
                      <span>{t('recipes:recipesTab.prepLabel', 'Prep:')}</span>
                      <strong>{t('recipes:recipesTab.minutesValue', '{{value}} min', { value: recipe.prep_time })}</strong>
                    </MetaItem>
                  )}
                  {recipe.cook_time && (
                    <MetaItem>
                      <span>{t('recipes:recipesTab.cookLabel', 'Cook:')}</span>
                      <strong>{t('recipes:recipesTab.minutesValue', '{{value}} min', { value: recipe.cook_time })}</strong>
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
              <RecipeIngredients>
                <IngredientsCount>
                  {t('recipes:recipesTab.ingredientsCount', '{{count}} ingredients', { count: recipe.recipeIngredients?.length || 0 })}
                </IngredientsCount>
                {/* 재료 줄이 없으면 원가가 0이고 재고도 안 깎인다 — 그 사실을 화면이 말해 준다 */}
                {(!recipe.recipeIngredients || recipe.recipeIngredients.length === 0) && (
                  <NoIngredientsWarn>
                    {t('recipes:noIngredientsWarn', '재료가 없어 원가가 0이고, 팔려도 재고가 줄지 않습니다')}
                  </NoIngredientsWarn>
                )}
                {recipe.recipeIngredients && recipe.recipeIngredients.length > 0 && (
                  <IngredientTags>
                    {recipe.recipeIngredients.slice(0, 5).map((ri, idx) => (
                      <IngredientTag key={idx}>
                        {ri.ingredient?.name || t('recipes:recipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: ri.ingredient_id })}
                      </IngredientTag>
                    ))}
                    {recipe.recipeIngredients.length > 5 && (
                      <IngredientTag style={{ background: '#E0E7FF', color: '#4F46E5' }}>
                        {t('recipes:recipesTab.moreCount', '+{{count}} more', { count: recipe.recipeIngredients.length - 5 })}
                      </IngredientTag>
                    )}
                  </IngredientTags>
                )}
              </RecipeIngredients>

              {linkedMenus[recipe.id] && linkedMenus[recipe.id].length > 0 && (
                <div style={{ marginTop: '8px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {linkedMenus[recipe.id].map((name, i) => (
                    <span key={i} style={{ fontSize: '11px', background: '#ECFDF5', color: '#059669', padding: '2px 8px', borderRadius: '4px', fontWeight: 500 }}>
                      {name}
                    </span>
                  ))}
                </div>
              )}

              <RecipeActions onClick={(e) => e.stopPropagation()}>
                <ActionButton
                  variant="secondary"
                  onClick={() => handleOpenRecipeModal(recipe)}
                >
                  {t('recipes:recipeTable.viewRecipe', 'Recipe')}
                </ActionButton>
                {!isItemReadOnly(recipe) && (
                  <>
                    <ActionButton
                      variant="primary"
                      onClick={() => handleOpenModal(recipe, false)}
                    >
                      {t('recipes:recipeTable.edit', 'Edit')}
                    </ActionButton>
                    {recipe.owner_type === 'brand' && (
                      <ActionButton
                        variant="secondary"
                        onClick={() => setCopyTarget({ recipeId: recipe.id, recipeName: recipe.name })}
                        title={t('recipes:recipesTab.copyToBrand', 'Copy to another brand') as string}
                      >
                        {t('recipes:recipesTab.copyShort', 'Copy')}
                      </ActionButton>
                    )}
                    <ActionButton
                      variant="danger"
                      onClick={() => handleDeleteClick(recipe)}
                    >
                      {t('recipes:recipeTable.delete', 'Delete')}
                    </ActionButton>
                  </>
                )}
              </RecipeActions>
            </RecipeCard>
          ))}
        </RecipesGrid>
      )}
      {!loading && viewMode !== 'table' && (
        <Pagination page={cardPg.page} totalPages={cardPg.totalPages} total={cardPg.total}
          pageSize={cardPg.pageSize} onChange={cardPg.setPage} label={t('recipes:recipesTab.paginationLabel', 'recipes') as string} />
      )}

      {importApiBase && (
        <RecipeImportModal
          isOpen={showImport}
          onClose={() => setShowImport(false)}
          apiBase={importApiBase}
          pickerOptions={importPickerOptions}
          pickerReady={pickerReady}
          onChanged={() => setDataReloadKey(k => k + 1)}
          timeZone={operationSettings?.timeZone}
        />
      )}

      {/* Modal for create/edit/view */}
      <CommonModal
        isOpen={showModal}
        onClose={handleCloseModal}
        title={(isViewMode ? t('recipes:recipesTab.recipeDetails', 'Recipe Details') : (selectedRecipe ? t('recipes:recipesTab.editRecipe', 'Edit Recipe') : t('recipes:recipesTab.newRecipe', 'New Recipe'))) as string}
        size={isViewMode ? 'large' : 'medium'}
        // 버튼은 공용 ModalFooter(flex-shrink:0)에 둔다 — 본문에 두면 내용이 길 때 같이
        // 스크롤돼 버튼을 찾으러 내려가야 한다(2026-09-03 Irene 지적). 편집 모드의 제출
        // 버튼은 본문 밖이라 `form` 속성으로 폼과 연결한다.
        footer={isViewMode ? (
          <>
            <ModalButton type="button" variant="secondary" onClick={handleCloseModal}>
              {t('recipes:recipesTab.close', 'Close')}
            </ModalButton>
            {!isItemReadOnly(selectedRecipe) && (
              <ModalButton type="button" variant="primary" onClick={() => setIsViewMode(false)}>
                {t('recipes:recipeTable.edit', 'Edit')}
              </ModalButton>
            )}
          </>
        ) : (
          <>
            <ModalButton type="button" variant="secondary" onClick={handleCloseModal}>
              {t('recipes:common.cancel', 'Cancel')}
            </ModalButton>
            {/* 선택기 목록(deferred)이 오기 전엔 저장 잠금 — 원가 0 덮어쓰기 길 차단(fetchAllData 주석) */}
            <ModalButton type="submit" form="recipe-edit-form" variant="primary" disabled={!pickerReady}>
              {selectedRecipe ? t('recipes:recipesTab.updateRecipe', 'Update Recipe') : t('recipes:recipesTab.createRecipe', 'Create Recipe')}
            </ModalButton>
          </>
        )}
      >
        {isViewMode && selectedRecipe ? (
          /* View Mode - Clean readable layout */
          <ViewContainer>
            {/* Header with image and title */}
            <ViewHeader>
              <ViewImage>
                {formData.image ? (
                  <img src={formData.image} alt={formData.name} />
                ) : (
                  <ViewEmoji>{selectedRecipe.emoji || '🍽️'}</ViewEmoji>
                )}
              </ViewImage>
              <ViewTitleSection>
                <ViewTitle>{formData.name}</ViewTitle>
                <ViewCategoryBadge>
                  {selectedRecipe.recipeCategory?.emoji} {selectedRecipe.recipeCategory?.name || formData.category || t('recipes:recipesTab.uncategorized', 'Uncategorized')}
                </ViewCategoryBadge>
                {formData.description && (
                  <ViewDescription>{formData.description}</ViewDescription>
                )}
              </ViewTitleSection>
            </ViewHeader>

            {/* Cost & Time Info */}
            <ViewSection>
              <ViewSectionTitle>{t('recipes:recipesTab.costTime', 'Cost & Time')}</ViewSectionTitle>
              <ViewGrid>
                {isRestaurantAdmin && selectedRecipe.owner_type === 'brand' && selectedRecipe.restaurant_ingredient_cost !== null ? (
                  <>
                    <ViewGridItem>
                      <ViewGridLabel style={{ color: '#4B5563' }}>{t('recipes:recipesTab.cardBrandCost', 'Brand Cost')}</ViewGridLabel>
                      <ViewGridValue style={{ color: '#4B5563', textDecoration: 'line-through', fontSize: '14px' }}>
                        {formatCurrency(recipeBrandCost(selectedRecipe), selectedCurrency)}
                      </ViewGridValue>
                    </ViewGridItem>
                    <ViewGridItem>
                      <ViewGridLabel style={{ color: '#2563EB' }}>{t('recipes:recipesTab.cardMyCost', 'My Cost')}</ViewGridLabel>
                      <ViewGridValue style={{ color: '#2563EB', fontWeight: 700 }}>
                        {formatCurrency(recipeTotalCost(selectedRecipe), selectedCurrency)}
                      </ViewGridValue>
                    </ViewGridItem>
                  </>
                ) : (
                  <ViewGridItem>
                    <ViewGridLabel>{t('recipes:recipesTab.ingredientCost', 'Ingredient Cost')}</ViewGridLabel>
                    <ViewGridValue>{formatCurrency(recipeTotalCost(selectedRecipe), selectedCurrency)}</ViewGridValue>
                  </ViewGridItem>
                )}
                {/* 준비 레시피는 파는 물건이 아니다 — 카드와 같은 규칙으로 권장가를 숨긴다 */}
                {!formData.is_prep_ingredient && (
                  <ViewGridItem>
                    <ViewGridLabel>{t('recipes:recipesTab.suggestedPrice', 'Suggested Price')}</ViewGridLabel>
                    <ViewGridValue>{formatCurrency(Number(formData.suggested_price || 0), selectedCurrency)}</ViewGridValue>
                  </ViewGridItem>
                )}
                {formData.prep_time && (
                  <ViewGridItem>
                    <ViewGridLabel>{t('recipes:recipesTab.prepTime', 'Prep Time')}</ViewGridLabel>
                    <ViewGridValue>{t('recipes:recipesTab.minutesValue', '{{value}} min', { value: formData.prep_time })}</ViewGridValue>
                  </ViewGridItem>
                )}
                {formData.cook_time && (
                  <ViewGridItem>
                    <ViewGridLabel>{t('recipes:recipesTab.cookTime', 'Cook Time')}</ViewGridLabel>
                    <ViewGridValue>{t('recipes:recipesTab.minutesValue', '{{value}} min', { value: formData.cook_time })}</ViewGridValue>
                  </ViewGridItem>
                )}
              </ViewGrid>
            </ViewSection>

            {/* Ingredients */}
            {recipeIngredients.length > 0 && (
              <ViewSection>
                <ViewSectionTitle>{t('recipes:recipesTab.ingredientsWithCount', 'Ingredients ({{count}})', { count: recipeIngredients.length })}</ViewSectionTitle>
                <ViewIngredientTable>
                  <thead>
                    <tr>
                      <th>{t('recipes:recipesTab.ingredient', 'Ingredient')}</th>
                      <th>{t('recipes:recipesTab.quantity', 'Quantity')}</th>
                      <th>{t('recipes:recipesTab.unitCost', 'Unit Cost')}</th>
                      {isBrandRecipeView && <th>{t('recipes:recipesTab.cardMyCost', 'My Cost')}</th>}
                      <th>{t('recipes:recipesTab.subtotal', 'Subtotal')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recipeIngredients.map((ri: any, idx) => {
                      const ingredient: any = resolveIng(ri);
                      const baseQty = parseFloat(String(ingredient?.base_quantity || 1)) || 1;
                      const brandCostPerUnit = parseFloat(String(ingredient?.unit_cost || 0)) / baseQty;
                      const effectiveUnitCost = parseFloat(String(ingredient?.effective_cost ?? ingredient?.unit_cost ?? 0));
                      const effectiveCostPerUnit = effectiveUnitCost / baseQty;
                      // 소계는 줄 원가와 같은 식(단위 환산 포함)을 쓴다.
                      const subtotal = lineCost(ri) ?? 0;
                      const hasOverride = ingredient?.restaurant_cost !== null && ingredient?.restaurant_cost !== undefined;
                      return (
                        <tr key={idx}>
                          <td><strong>{ingredient?.name || t('recipes:recipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: ri.ingredient_id })}</strong></td>
                          <td>{formatQuantity(ri.quantity)} {ri.unit}</td>
                          <td style={isBrandRecipeView && hasOverride ? { color: '#4B5563', textDecoration: 'line-through' } : {}}>
                            {getCurrencySymbol(selectedCurrency)} {brandCostPerUnit.toFixed(2)}/{ingredient?.unit}
                          </td>
                          {isBrandRecipeView && (
                            <td style={hasOverride ? { color: '#2563EB', fontWeight: 600 } : { color: '#6B7280' }}>
                              {hasOverride
                                ? `${getCurrencySymbol(selectedCurrency)} ${effectiveCostPerUnit.toFixed(2)}/${ingredient?.unit}`
                                : '-'
                              }
                            </td>
                          )}
                          <td>{formatCurrency(subtotal, selectedCurrency)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </ViewIngredientTable>
                <ViewTotalRow>
                  <span>{t('recipes:recipesTab.totalIngredientCost', 'Total Ingredient Cost')}</span>
                  <span>{formatCurrency(calculateTotalCost(), selectedCurrency)}</span>
                </ViewTotalRow>
              </ViewSection>
            )}

            {/* Recipe Summary */}
            {(formData.instructions_summary || formData.instructions) && (
              <ViewSection>
                <ViewSectionTitle>{t('recipes:recipesTab.recipeSummary', 'Recipe Summary')}</ViewSectionTitle>
                <ViewInstructions>
                  {formData.instructions_summary || formData.instructions}
                </ViewInstructions>
              </ViewSection>
            )}

            {/* Detailed Instructions */}
            {formData.instructions_detail && (
              <ViewSection>
                <ViewSectionTitle>{t('recipes:recipesTab.detailedInstructions', 'Detailed Instructions')}</ViewSectionTitle>
                <ViewInstructions>{formData.instructions_detail}</ViewInstructions>
              </ViewSection>
            )}

            {/* Connected Menus */}
            {selectedRecipe && linkedMenus[selectedRecipe.id] && linkedMenus[selectedRecipe.id].length > 0 && (
              <ViewSection>
                <ViewSectionTitle>{t('recipes:recipesTab.connectedMenusWithCount', 'Connected Menus ({{count}})', { count: linkedMenus[selectedRecipe.id].length })}</ViewSectionTitle>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {linkedMenus[selectedRecipe.id].map((name, i) => (
                    <span key={i} style={{ fontSize: '13px', background: '#ECFDF5', color: '#059669', padding: '4px 12px', borderRadius: '6px', fontWeight: 500 }}>
                      {name}
                    </span>
                  ))}
                </div>
              </ViewSection>
            )}

          </ViewContainer>
        ) : (
          /* Edit/Create Mode - Form layout */
          <form id="recipe-edit-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {/* Basic Information */}
            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.recipeNameLabel', 'Recipe Name *')}</FormLabel>
              <FormInput
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder={t('recipes:recipesTab.namePlaceholder', 'e.g., Nasi Lemak Special') as string}
                required
              />
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.category', 'Category')}</FormLabel>
              <FormSelect
                value={formData.recipe_category_id}
                onChange={(e) => setFormData({ ...formData, recipe_category_id: e.target.value })}
              >
                <option value="">{t('recipes:recipesTab.selectCategory', 'Select category...')}</option>
                {recipeCategories.map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {cat.emoji} {cat.name}
                  </option>
                ))}
              </FormSelect>
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.recipeImage', 'Recipe Image')}</FormLabel>
              <ImageUploadDropzone
                value={formData.image}
                onChange={(value) => setFormData({ ...formData, image: value })}
                label={t('recipes:recipesTab.imageDropLabel', 'Drop recipe image here or click to upload') as string}
                helpText=""
              />
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.tagsPressEnterToAdd', 'Tags (Press Enter to add)')}</FormLabel>
              <TagInput
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={handleAddTag}
                placeholder={t('recipes:recipesTab.tagsPlaceholder', 'e.g., Main Dish, Spicy, Popular') as string}
              />
              {tags.length > 0 && (
                <TagsContainer>
                  {tags.map(tag => (
                    <Tag key={tag}>
                      {tag}
                      <RemoveTagButton type="button" onClick={() => handleRemoveTag(tag)}>
                        ×
                      </RemoveTagButton>
                    </Tag>
                  ))}
                </TagsContainer>
              )}
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.suggestedPriceWithCurrency', 'Suggested Price ({{symbol}})', { symbol: getCurrencySymbol(selectedCurrency) })}</FormLabel>
              <FormInput
                type="number"
                step="0.01"
                value={formData.suggested_price}
                onChange={(e) => setFormData({ ...formData, suggested_price: e.target.value })}
                placeholder="0.00"
              />
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.description', 'Description')}</FormLabel>
              <FormTextArea
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder={t('recipes:recipesTab.descriptionPlaceholder', 'Brief description of the recipe...') as string}
              />
            </UIFormGroup>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
              <UIFormGroup>
                <FormLabel>{t('recipes:recipesTab.prepTimeMinutes', 'Prep Time (minutes)')}</FormLabel>
                <FormInput
                  type="number"
                  value={formData.prep_time}
                  onChange={(e) => setFormData({ ...formData, prep_time: e.target.value })}
                  placeholder={t('recipes:recipesTab.prepPlaceholder', 'e.g., 15') as string}
                />
              </UIFormGroup>

              <UIFormGroup>
                <FormLabel>{t('recipes:recipesTab.cookTimeMinutes', 'Cook Time (minutes)')}</FormLabel>
                <FormInput
                  type="number"
                  value={formData.cook_time}
                  onChange={(e) => setFormData({ ...formData, cook_time: e.target.value })}
                  placeholder={t('recipes:recipesTab.cookPlaceholder', 'e.g., 30') as string}
                />
              </UIFormGroup>
            </div>

            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.recipeSummary', 'Recipe Summary')}</FormLabel>
              <FormTextArea
                value={formData.instructions_summary}
                onChange={(e) => setFormData({ ...formData, instructions_summary: e.target.value })}
                placeholder={t('recipes:recipesTab.summaryPlaceholder', 'Brief summary for list display (e.g., Pan-fried chicken with garlic sauce)') as string}
                rows={2}
              />
            </UIFormGroup>

            <UIFormGroup>
              <FormLabel>{t('recipes:recipesTab.detailedInstructions', 'Detailed Instructions')}</FormLabel>
              <FormTextArea
                value={formData.instructions_detail}
                onChange={(e) => setFormData({ ...formData, instructions_detail: e.target.value })}
                placeholder={t('recipes:recipesTab.detailPlaceholder', 'Step-by-step cooking instructions...\n1. Prepare ingredients...\n2. Heat the pan...\n3. ...') as string}
                rows={8}
              />
            </UIFormGroup>

            {/* 준비된 재고 스위치 (2026-09-17) — 켜면 저장 시 재료 목록에 결과물이 생긴다.
                수율은 그때부터 «재고 단위»가 되므로 portion 을 쓸 수 없다. */}
            <div>
              <SectionTitle>{t('recipes:prep.title', '준비 재료')}</SectionTitle>
              <PrepSwitchRow>
                <PrepToggle>
                  <PrepToggleInput
                    type="checkbox"
                    checked={!!formData.is_prep_ingredient}
                    onChange={(e) => setFormData({
                      ...formData,
                      is_prep_ingredient: e.target.checked,
                      // portion 은 재고로 셀 수 없다 — 켜는 순간 무게 단위로 바꿔 준다.
                      yield_unit: e.target.checked && formData.yield_unit === 'portion' ? 'kg' : formData.yield_unit
                    })}
                  />
                  <PrepToggleSlider />
                </PrepToggle>
                <div>
                  <PrepSwitchLabel>{t('recipes:prep.switchLabel', '이 레시피의 결과물을 재료로 씁니다 (준비 재료)')}</PrepSwitchLabel>
                  <PrepSwitchHint>
                    {formData.is_prep_ingredient
                      ? t('recipes:prep.hintOn', '저장하면 재료 목록에 이 이름으로 재료가 생깁니다. 재고는 재고 화면의 «만들기» 로 늘립니다. 이 레시피는 메뉴에 연결할 수 없습니다.')
                      : t('recipes:prep.hintOff', '미리 만들어 두는 재료(양념육·육수·소스 등)일 때 켭니다.')}
                  </PrepSwitchHint>
                </div>
              </PrepSwitchRow>
            </div>

            {/* Yield Section */}
            <div>
              <SectionTitle>
                {formData.is_prep_ingredient
                  ? t('recipes:prep.yieldTitle', '실제로 나오는 양 (재고 단위)')
                  : t('recipes:prep.yieldTitlePlain', '나오는 양')}
              </SectionTitle>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                <UIFormGroup>
                  <FormLabel>
                    {formData.is_prep_ingredient
                      ? t('recipes:prep.yieldAmountPrep', '한 번 만들면 나오는 양 *')
                      : t('recipes:prep.yieldAmount', '나오는 양 *')}
                  </FormLabel>
                  <FormInput
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={formData.yield_amount}
                    onChange={(e) => setFormData({ ...formData, yield_amount: e.target.value })}
                    placeholder={t('recipes:recipesTab.yieldPlaceholder', 'e.g., 10') as string}
                    required
                  />
                </UIFormGroup>
                <UIFormGroup>
                  <FormLabel>
                    {formData.is_prep_ingredient
                      ? t('recipes:prep.yieldUnitPrep', '단위 * (재고 단위로만)')
                      : t('recipes:prep.yieldUnit', '단위 *')}
                  </FormLabel>
                  <FormSelect
                    value={formData.yield_unit}
                    onChange={(e) => setFormData({ ...formData, yield_unit: e.target.value })}
                  >
                    {STANDARD_UNITS
                      // 준비 재료의 수율 단위 = 재고 단위. portion 은 무게·부피가 아니라 셀 수 없다.
                      .filter(u => !formData.is_prep_ingredient || PREP_STOCK_UNITS.includes(u.value))
                      .map(u => (
                        <option key={u.value} value={u.value}>{u.label}</option>
                      ))}
                  </FormSelect>
                </UIFormGroup>
              </div>
            </div>

            {/* Ingredients Section */}
            <div>
              <SectionTitle>{t('recipes:recipesTab.ingredients', 'Ingredients')}</SectionTitle>
              {recipeIngredients.length > 0 && (
                <IngredientHeaderRow>
                  <span>{t('recipes:recipesTab.ingredient', 'Ingredient')}</span>
                  <span>{t('recipes:recipesTab.quantity', 'Quantity')}</span>
                  <span>{t('recipes:recipesTab.unit', 'Unit')}</span>
                  <span>{t('recipes:recipesTab.cost')}</span>
                  <span></span>
                </IngredientHeaderRow>
              )}
              {!pickerReady && (
                <div role="status" style={{ fontSize: '13px', color: '#4B5563', padding: '8px 0' }}>
                  {t('recipes:recipesTab.loadingIngredients', 'Loading ingredients… You can save once the list is ready.')}
                </div>
              )}
              <IngredientsList>
                {recipeIngredients.map((ri, index) => (
                  <IngredientRow key={index}>
                    <SearchableSelect
                      options={ingredientOptions.map((ing: any) => {
                        const costPerUnit = Number(ing.unit_cost) / (parseFloat(String(ing.base_quantity || 1)) || 1);
                        // 출처를 보여준다 — 프로덕트(파는 것) / 재고아이템(사는 것) / 브랜드 재료.
                        //   Irene 신고 2026-09-05: "프로덕트인 간장소스 같은 것도 나와 … 사실 나와야 하거든"
                        //   나오는 건 맞고(파는 것도 재료 출처다) **어느 쪽인지 안 보이던 것**이 문제였다.
                        const src = (ing as any).__source === 'product' ? t('recipes:recipesTab.srcProduct')
                          : (ing as any).__source === 'stockItem' ? t('recipes:recipesTab.srcStockItem')
                          : t('recipes:recipesTab.srcBrandIngredient');
                        return {
                          value: ing.id,
                          label: ing.name,
                          subLabel: `${src} · ${getCurrencySymbol(selectedCurrency)} ${costPerUnit.toFixed(2)}/${ing.unit}`
                        };
                      })}
                      value={ri.ingredient_id || null}
                      onChange={(value) => updateIngredient(index, 'ingredient_id', value as number)}
                      placeholder={t('recipes:recipesTab.searchIngredient', 'Search ingredient...') as string}
                    />
                    <FormInput
                      type="number"
                      step="0.01"
                      value={ri.quantity}
                      onChange={(e) => updateIngredient(index, 'quantity', e.target.value)}
                      placeholder="0"
                      required
                    />
                    <FormInput
                      value={ri.unit}
                      disabled
                      style={{ background: '#F1F4F8', color: '#4B5563' }}
                    />
                    <LineCostCell>
                      {lineCost(ri) === null ? '-' : formatCurrency(lineCost(ri) as number, selectedCurrency)}
                    </LineCostCell>
                    <RemoveButton type="button" onClick={() => removeIngredient(index)}>
                      ×
                    </RemoveButton>
                    {/* 메모는 둘째 줄 전체 폭 — 한 줄에 다 넣으면 이름·숫자가 잘린다(2026-09-18 Irene) */}
                    <NoteLine className="ingredient-note">
                      <span>{t('recipes:recipesTab.noteLabel', '메모')}</span>
                      <FormInput
                        type="text"
                        value={ri.notes}
                        onChange={(e) => updateIngredient(index, 'notes', e.target.value)}
                        placeholder={t('recipes:recipesTab.notePlaceholder', '선택 — 손질 방법, 대체 재료 등') as string}
                      />
                    </NoteLine>
                  </IngredientRow>
                ))}
              </IngredientsList>

              <AddButton type="button" onClick={addIngredient}>
                {t('recipes:recipesTab.addIngredient', 'Add Ingredient')}
              </AddButton>

              {recipeIngredients.length > 0 && (
                <>
                  <CostSummary>
                    <CostSummaryLabel>{t('recipes:recipesTab.totalIngredientCost', 'Total Ingredient Cost')}</CostSummaryLabel>
                    <CostSummaryValue>{formatCurrency(calculateTotalCost(), selectedCurrency)}</CostSummaryValue>
                  </CostSummary>
                  <CostSummary style={{ marginTop: '8px' }}>
                    <CostSummaryLabel>{t('recipes:recipesTab.costPerUnit', 'Cost per {{unit}}', { unit: formData.yield_unit })}</CostSummaryLabel>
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
                </>
              )}
            </div>

            {/* Error Message */}
            {formError && (
              <ErrorMessage>{formError}</ErrorMessage>
            )}

          </form>
        )}
      </CommonModal>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={deleteConfirm.isOpen}
        title={t('recipes:recipesTab.deleteTitle', 'Delete Recipe') as string}
        message={deleteConfirm.menus
          ? t('recipes:recipesTab.deleteInUseMessage', 'These menu items use "{{name}}": {{menus}}. If you delete it, selling them will no longer reduce stock and their cost will be empty. Delete anyway?', { name: deleteConfirm.recipeName, menus: deleteConfirm.menus }) as string
          : t('recipes:recipesTab.deleteMessage', 'Are you sure you want to delete "{{name}}"? This action cannot be undone.', { name: deleteConfirm.recipeName }) as string}
        onConfirm={handleDeleteConfirm}
        onCancel={handleDeleteCancel}
        confirmText={t('recipes:common.delete', 'Delete') as string}
        cancelText={t('recipes:common.cancel', 'Cancel') as string}
        type="danger"
      />

      <AlertDialog
        isOpen={!!deleteError}
        onClose={() => setDeleteError(null)}
        title={t('recipes:recipesTab.deleteBlockedTitle', '삭제할 수 없습니다') as string}
        message={deleteError || ''}
      />

      {copyTarget && (
        <CommonModal
          isOpen={true}
          onClose={() => { setCopyTarget(null); setCopyToBrandId(null); }}
          title={t('recipes:recipesTab.copyRecipeTitle', 'Copy "{{name}}" to another brand', { name: copyTarget.recipeName }) as string}
          size="small"
          footer={
            <>
              <ModalButton variant="secondary" onClick={() => { setCopyTarget(null); setCopyToBrandId(null); }}>
                {t('common:button.cancel', 'Cancel')}
              </ModalButton>
              <ModalButton variant="primary" onClick={confirmCopyRecipe}
                disabled={!copyToBrandId || copying || copyToBrandId === brandId}>
                {copying ? t('common:label.saving', 'Saving...') : t('recipes:recipesTab.copyAction', 'Copy Recipe')}
              </ModalButton>
            </>
          }
        >
          <div style={{ padding: '10px 12px', background: '#F8F7FF', border: '1px solid #E6E3FF', borderRadius: 8, marginBottom: 16, fontSize: 12, color: '#374151' }}>
            {t('recipes:recipesTab.copyIntro', 'A new recipe will be created in the target brand with all ingredients. Category will be unset — re-assign in the target brand.')}
          </div>
          <UIFormGroup>
            <FormLabel>{t('recipes:recipesTab.copyTargetBrand', 'Target brand')} *</FormLabel>
            <FormSelect value={copyToBrandId || ''} onChange={(e) => setCopyToBrandId(Number(e.target.value) || null)}>
              <option value="">— {t('recipes:recipesTab.copyTargetPlaceholder', 'Select a different brand')} —</option>
              {allBrands.filter(b => b.id !== brandId).map(b => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </FormSelect>
            {allBrands.length > 0 && allBrands.filter(b => b.id !== brandId).length === 0 && (
              <div style={{ fontSize: 12, color: '#6B7280', marginTop: 6 }}>
                {t('recipes:recipesTab.copyOnlyOneBrand', 'You only have one brand. Create another brand first to copy recipes between them.')}
              </div>
            )}
          </UIFormGroup>
        </CommonModal>
      )}

      {/* Recipe Modal (Cooking-focused popup) */}
      <CommonModal
        isOpen={showRecipeModal && !!recipeModalData}
        onClose={handleCloseRecipeModal}
        title={recipeModalData?.name || (t('recipes:recipeTable.viewRecipe', 'Recipe') as string)}
        size="medium"
      >
        {/* Time Information */}
        {(recipeModalData?.prep_time || recipeModalData?.cook_time) && (
          <RecipeTimeRow>
            {recipeModalData?.prep_time && (
              <RecipeTimeItem>
                <RecipeTimeIcon>⏱</RecipeTimeIcon>
                <RecipeTimeLabel>{t('recipes:recipesTab.prepLabel', 'Prep:')}</RecipeTimeLabel>
                <RecipeTimeValue>{t('recipes:recipesTab.minutesValue', '{{value}} min', { value: recipeModalData.prep_time })}</RecipeTimeValue>
              </RecipeTimeItem>
            )}
            {recipeModalData?.cook_time && (
              <RecipeTimeItem>
                <RecipeTimeIcon>🔥</RecipeTimeIcon>
                <RecipeTimeLabel>{t('recipes:recipesTab.cookLabel', 'Cook:')}</RecipeTimeLabel>
                <RecipeTimeValue>{t('recipes:recipesTab.minutesValue', '{{value}} min', { value: recipeModalData.cook_time })}</RecipeTimeValue>
              </RecipeTimeItem>
            )}
          </RecipeTimeRow>
        )}

        {/* Ingredients with Quantities */}
        {recipeModalData?.recipeIngredients && recipeModalData.recipeIngredients.length > 0 && (
          <RecipeSection>
            <RecipeSectionTitle>{t('recipes:recipesTab.ingredients', 'Ingredients')}</RecipeSectionTitle>
            <RecipeIngredientList>
              {recipeModalData.recipeIngredients.map((ri: any, idx) => {
                const ingredient: any = resolveIng(ri);
                return (
                  <RecipeIngredientItem key={idx}>
                    <RecipeIngredientName>{ingredient?.name || t('recipes:recipesTab.ingredientFallback', 'Ingredient #{{id}}', { id: ri.ingredient_id })}</RecipeIngredientName>
                    <RecipeIngredientQty>{formatQuantity(ri.quantity)} {ri.unit}</RecipeIngredientQty>
                  </RecipeIngredientItem>
                );
              })}
            </RecipeIngredientList>
          </RecipeSection>
        )}

        {/* Recipe Summary */}
        {(recipeModalData?.instructions_summary || recipeModalData?.instructions) && (
          <RecipeSection>
            <RecipeSectionTitle>{t('recipes:recipesTab.summary', 'Summary')}</RecipeSectionTitle>
            <RecipeSummaryText>
              {recipeModalData?.instructions_summary || recipeModalData?.instructions}
            </RecipeSummaryText>
          </RecipeSection>
        )}

        {/* Detailed Instructions */}
        {recipeModalData?.instructions_detail && (
          <RecipeSection>
            <RecipeSectionTitle>{t('recipes:recipesTab.detailedInstructions', 'Detailed Instructions')}</RecipeSectionTitle>
            <RecipeDetailText>
              {recipeModalData.instructions_detail}
            </RecipeDetailText>
          </RecipeSection>
        )}

        {/* Connected Menus */}
        {recipeModalData && linkedMenus[recipeModalData.id] && linkedMenus[recipeModalData.id].length > 0 && (
          <RecipeSection>
            <RecipeSectionTitle>{t('recipes:recipesTab.connectedMenus', 'Connected Menus')}</RecipeSectionTitle>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {linkedMenus[recipeModalData.id].map((name, i) => (
                <span key={i} style={{ fontSize: '13px', background: '#ECFDF5', color: '#059669', padding: '4px 12px', borderRadius: '6px', fontWeight: 500 }}>
                  {name}
                </span>
              ))}
            </div>
          </RecipeSection>
        )}
      </CommonModal>
    </>
  );
};

export default RecipesTab;
