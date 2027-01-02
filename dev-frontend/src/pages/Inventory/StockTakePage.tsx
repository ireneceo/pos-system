import React, { useState, useEffect, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import styled from 'styled-components';
import { EmptyState } from '../../components/UI/TableComponents';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import {
  Container,
  Header,
  Title,
  ActionSection,
  Content,
  Button
} from '../../components/UI';
import { useAuth } from '../../contexts/AuthContext';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import { formatCurrency } from '../../utils/currency';
import { groupThousands } from '../../utils/unitConversion';
import { fetchAPI } from '../../utils/api';
import ConfirmModal from '../../components/ConfirmModal';
import AlertDialog from '../../components/Common/AlertDialog';
import BottomNoticeSpacer from '../../components/Common/BottomNoticeSpacer';
import { useTranslation } from 'react-i18next';
import { formatDate as formatDateTz } from '../../utils/timezone';
import { stockErrorText } from '../../utils/stockErrorText';
import { useManagerAccess } from '../../hooks/useManagerAccess';

interface StockTakeItem {
  id: number;
  ingredient_id: number;
  theoretical_stock: number;
  actual_stock: number | null;
  variance: number | null;
  unit_cost: number;
  variance_value: number | null;
  variance_reason: string | null;
  notes: string | null;
  ingredient: {
    id: number;
    name: string;
    unit: string;
    category: string;
    ingredientCategory?: { id: number; name: string } | null;
    owner_type?: 'brand' | 'restaurant' | 'foodcourt';  // brand = 브랜드 표준 재료(정의는 브랜드 소유)
    base_quantity?: number | string;  // unit_cost 는 이 양의 가격 — 금액 계산 때 나눈다
  };
}

interface StockTake {
  id: number;
  stock_take_date: string;
  status: 'in_progress' | 'completed' | 'cancelled';
  total_items: number;
  items_with_variance: number;
  total_variance_value: number | null;
  variance_percentage: number | null;
  items: StockTakeItem[];
}

// Styled Components
const InfoBox = styled.div`
  background: #F0F9FF;
  border: 1px solid #BAE6FD;
  border-radius: 8px;
  padding: 12px 16px;
  color: #0369A1;
  font-size: 14px;
  margin-bottom: 24px;
  line-height: 1.5;
`;

const ProgressBar = styled.div`
  width: 100%;
  height: 8px;
  background: #C7CED6;
  border-radius: 4px;
  margin: 16px 0;
  overflow: hidden;
`;

const ProgressFill = styled.div<{ percentage: number }>`
  width: ${props => props.percentage}%;
  height: 100%;
  background: #635BFF;
  transition: width 0.3s ease;
`;

const ProgressText = styled.div`
  font-size: 14px;
  color: #4B5563;
  margin-bottom: 8px;
`;

const StockTable = styled.table`
  width: 100%;
  border-collapse: collapse;
  background: white;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid #C7CED6;

  th, td {
    padding: 12px 16px;
    text-align: left;
    border-bottom: 1px solid #C7CED6;
  }

  th {
    background: #F9FAFB;
    font-weight: 600;
    font-size: 13px;
    color: #1F2937;
  }

  td {
    font-size: 14px;
    color: #0A2540;
  }

  tr:last-child td {
    border-bottom: none;
  }

  tr:hover {
    background: #F9FAFB;
  }

  /* 폰·좁은 태블릿 — 여섯 칸이 화면보다 넓어 차이·사유가 밖으로 나간다. 재료 한 줄을 «이름(단위) / 장부·실제·차이 / 사유» 로 접는다 */
  @media (max-width: 1000px) {
    display: block;

    thead { display: none; }
    tbody { display: block; }
    tr, tr:not([data-item]) td { display: block; }

    tr[data-item] {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 100px minmax(0, 1fr);
      gap: 10px 12px;
      padding: 14px 12px;
      border-bottom: 1px solid #C7CED6;
    }
    tr[data-item]:last-child { border-bottom: none; }

    tr[data-item] td {
      padding: 0;
      border-bottom: none;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    tr[data-item] td[data-label]::before {
      content: attr(data-label);
      display: block;
      margin-bottom: 4px;
      font-size: 12px;
      font-weight: 500;
      color: #4B5563;
    }
    tr[data-item] td[data-wide] { grid-column: 1 / -1; }
    tr[data-item] td[data-wide]:first-child { font-weight: 600; }
    tr[data-item] td[data-unit], tr[data-item] td:empty { display: none; }
    tr[data-item] select { width: 100%; }
    tr[data-item] input {
      width: 100%;
      box-sizing: border-box;
      padding: 8px;
      appearance: textfield;
      -moz-appearance: textfield;
      &::-webkit-inner-spin-button, &::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
    }
  }
`;

/** 접힌 화면에서만 재료 이름 옆에 단위를 보인다(단위 칸이 없어지므로) */
const NarrowUnit = styled.span`
  display: none;
  @media (max-width: 1000px) {
    display: inline;
    margin-left: 6px;
    font-weight: 400;
    color: #4B5563;
  }
`;

const StockInput = styled.input`
  width: 100px;
  padding: 8px 12px;
  border: 1px solid #6B7280;
  border-radius: 6px;
  font-size: 14px;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }
`;

const ReasonSelect = styled.select`
  padding: 8px 12px;
  border: 1px solid #6B7280;
  border-radius: 6px;
  font-size: 14px;
  min-width: 120px;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

const VarianceCell = styled.td<{ variance: number | null }>`
  /* && = 표의 «td { color }» 보다 앞서게 — 하나면 덮여서 늘 검정이었다. 저장값은 «기대 − 실측» 이라 + 가 모자람(빨강) */
  && {
    color: ${props => {
      // 서버가 준 값은 «"0.0000"» 같은 글자라 숫자로 바꿔 본다
      const v = Number(props.variance);
      if (!v) return '#0A2540';
      return v > 0 ? '#DC2626' : '#059669';
    }};
  }
  font-weight: 600;
`;

const SummaryCard = styled.div`
  display: flex;
  gap: 24px;
  padding: 20px;
  background: #F9FAFB;
  border-radius: 8px;
  margin-top: 24px;

  @media (max-width: 480px) {
    gap: 12px;
    padding: 16px 12px;
    justify-content: space-between;
  }
`;

const SummaryItem = styled.div`
  text-align: center;
`;

const SummaryLabel = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-bottom: 4px;
`;

const SummaryValue = styled.div<{ color?: string }>`
  font-size: 20px;
  font-weight: 600;
  color: ${props => props.color || '#0A2540'};
  white-space: nowrap;
`;

const ButtonGroup = styled.div`
  display: flex;
  gap: 12px;
  justify-content: flex-end;
  flex-wrap: wrap;
  margin-top: 24px;

  /* 폰 — 한 줄에 안 들어가면 두 줄로, 줄마다 폭을 채운다 */
  @media (max-width: 480px) {
    > button { flex: 1 1 auto; }
  }
`;


const EmptyTitle = styled.h3`
  font-size: 20px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 12px;
`;

const EmptyDescription = styled.p`
  font-size: 14px;
  color: #4B5563;
  margin-bottom: 24px;
  max-width: 500px;
  margin-left: auto;
  margin-right: auto;
  line-height: 1.6;
`;

const GuideBox = styled.div`
  background: #F0FDF4;
  border: 1px solid #BBF7D0;
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 24px;
`;

const GuideTitle = styled.h4`
  font-size: 15px;
  font-weight: 600;
  color: #166534;
  margin-bottom: 12px;
`;

const GuideList = styled.ol`
  margin: 0;
  padding-left: 20px;
  color: #166534;
  font-size: 14px;
  line-height: 1.8;
`;

const GuideStep = styled.li`
  margin-bottom: 4px;
`;

const HistoryList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 24px;
`;

const HistoryCard = styled.div<{ status: string }>`
  padding: 16px 20px;
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  display: flex;
  justify-content: space-between;
  align-items: center;

  &:hover {
    border-color: #635BFF;
  }
`;

const HistoryInfo = styled.div``;

const HistoryDate = styled.div`
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 4px;
`;

const HistoryMeta = styled.div`
  font-size: 13px;
  color: #4B5563;
`;

/** 브랜드 표준 재료 표식 — 실사 수량은 이 매장 것이지만 재료 정의는 브랜드 소유. */
const BrandTag = styled.span`
  display: inline-flex;
  align-items: center;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #F3F4F6;
  color: #4B5563;
  font-size: 10px;
  font-weight: 700;
  vertical-align: middle;
`;

const StatusBadge = styled.span<{ status: string }>`
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;

  ${props => {
    switch (props.status) {
      case 'completed':
        return 'background: #D1FAE5; color: #059669;';
      case 'cancelled':
        return 'background: #FEE2E2; color: #DC2626;';
      default:
        return 'background: #FEF3C7; color: #D97706;';
    }
  }}
`;

const CategoryHeader = styled.tr`
  background: #F1F4F8 !important;

  td {
    font-weight: 600;
    color: #1F2937;
    padding: 10px 16px;
  }
`;

// mode='brand' = 본사 창고(BG 재고아이템) 실사 — 같은 화면, 서버만 /api/product-ingredients/stock-takes (2026-10-08)
const StockTakePage: React.FC<{ mode?: 'restaurant' | 'brand' }> = ({ mode = 'restaurant' }) => {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation(['inventory', 'common']);
  const { user } = useAuth();
  // 실사 확정·취소는 매니저 이상(서버 requireStockManager 와 같은 기준) — Staff 는 입력·중간 저장까지
  const canFinalize = user?.role !== 'Staff';
  const { restaurantId: urlRestaurantId } = useParams<{ restaurantId: string }>();
  const { defaultCurrency } = useBrandCurrency();
  const [selectedCurrency, setSelectedCurrency] = useState<string>('RM');
  const [loading, setLoading] = useState(true);
  const [currentStockTake, setCurrentStockTake] = useState<StockTake | null>(null);
  const [stockTakeHistory, setStockTakeHistory] = useState<StockTake[]>([]);
  const [localItems, setLocalItems] = useState<StockTakeItem[]>([]);
  const [saving, setSaving] = useState(false);

  // ConfirmModal states
  const [saveError, setSaveError] = useState('');   // 저장·확정 실패 까닭 — 예전엔 아무 말 없이 «Saved» 처럼 보였다
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);

  // URL 파라미터 우선, 없으면 user의 restaurant_id 사용
  const restaurantId = urlRestaurantId ? parseInt(urlRestaurantId, 10) : user?.restaurant_id;
  const isBrand = mode === 'brand';
  // 화면 진입 가능 여부 — 매장 실사는 매장이 있어야, 본사 실사는 계정만 있으면
  const scopeId = isBrand ? (user?.id ?? null) : restaurantId;
  const apiBase = isBrand ? '/api/product-ingredients/stock-takes' : `/api/restaurants/${restaurantId}/stock-takes`;
  // 부분 실사(2026-10-08) — 고른 분류만 센다. 비우면 전체
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [pickedCategories, setPickedCategories] = useState<number[]>([]);
  const [lastResult, setLastResult] = useState<{ skipped: number; moved: number } | null>(null);

  useEffect(() => {
    if (defaultCurrency) {
      setSelectedCurrency(defaultCurrency);
    }
  }, [defaultCurrency]);

  const fetchStockTakes = useCallback(async () => {
    if (!scopeId) return;

    try {
      setLoading(true);
      const response = await fetchAPI(isBrand ? apiBase : `${apiBase}?limit=20`);

      if (response.success) {
        const stockTakes = response.data;
        setStockTakeHistory(stockTakes);

        // Find in-progress stock take
        const inProgress = stockTakes.find((st: StockTake) => st.status === 'in_progress');
        if (inProgress) {
          // Fetch full details
          const detailResponse = await fetchAPI(`${apiBase}/${inProgress.id}`);
          if (detailResponse.success) {
            setCurrentStockTake(detailResponse.data);
            setLocalItems(detailResponse.data.items || []);
          }
        } else {
          setCurrentStockTake(null);
          setLocalItems([]);
        }
      }
    } catch (error) {
      console.error('Failed to fetch stock takes:', error);
    } finally {
      setLoading(false);
    }
  }, [scopeId, apiBase, isBrand]);

  useEffect(() => {
    fetchStockTakes();
  }, [fetchStockTakes]);

  // 부분 실사용 분류 목록
  useEffect(() => {
    if (!scopeId) return;
    const url = isBrand ? '/api/product-ingredient-categories' : `/api/restaurants/${restaurantId}/ingredient-categories`;
    fetchAPI(url).then((r: any) => {
      const d = r?.data;
      const list = Array.isArray(d) ? d : [...(d?.own_categories || []), ...(d?.brand_categories || [])];
      setCategories(list.filter((c: any) => c && c.id).map((c: any) => ({ id: c.id, name: c.name })));
    }).catch(() => { /* 분류를 못 불러오면 전체 실사만 */ });
  }, [scopeId, isBrand, restaurantId]);

  const handleStartStockTake = async () => {
    if (!scopeId) return;

    try {
      setLoading(true);
      setLastResult(null);
      const response = await fetchAPI(apiBase, {
        method: 'POST',
        body: JSON.stringify(pickedCategories.length ? { category_ids: pickedCategories } : {})
      });

      if (response.success) {
        setCurrentStockTake(response.data);
        setLocalItems(response.data.items || []);
      }
    } catch (error) {
      console.error('Failed to start stock take:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleItemChange = (itemId: number, field: string, value: string | number | null) => {
    setLocalItems(prev => prev.map(item => {
      if (item.id === itemId) {
        const updated = { ...item, [field]: value };

        // Calculate variance if actual_stock is set
        if (field === 'actual_stock' && value !== null && value !== '') {
          const actualStock = parseFloat(value as string);
          updated.actual_stock = actualStock;
          updated.variance = parseFloat(String(item.theoretical_stock)) - actualStock;
          // unit_cost = 기준양의 가격 → 취급단위 1 의 값으로 나눠 곱한다(서버 계산과 같은 식)
          const baseQty = parseFloat(String(item.ingredient?.base_quantity ?? 1)) || 1;
          updated.variance_value = updated.variance * (parseFloat(String(item.unit_cost)) / baseQty);
        }

        return updated;
      }
      return item;
    }));
  };

  const handleSaveProgress = async () => {
    if (!currentStockTake || !scopeId) return;

    try {
      setSaving(true);
      const itemsToSave = localItems
        .filter(item => item.actual_stock !== null)
        .map(item => ({
          id: item.id,
          actual_stock: item.actual_stock,
          variance_reason: item.variance_reason,
          notes: item.notes
        }));

      await fetchAPI(
        `${apiBase}/${currentStockTake.id}/items`,
        {
          method: 'PUT',
          body: JSON.stringify({ items: itemsToSave })
        }
      );

      // Progress saved silently
    } catch (error) {
      console.error('Failed to save progress:', error);
      setSaveError(stockErrorText({ message: (error as Error)?.message }, t, t('inventory:saveErrorBody') as string));
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = () => {
    if (!currentStockTake || !scopeId) return;

    // 센 항목만 반영된다(안 센 항목은 그대로) — 하나도 안 셌으면 확정할 것이 없다
    if (!localItems.some(item => item.actual_stock !== null)) return;

    setShowCompleteConfirm(true);
  };

  const confirmComplete = async () => {
    if (!currentStockTake || !scopeId) return;
    setShowCompleteConfirm(false);

    try {
      setSaving(true);

      // Save all items first
      const itemsToSave = localItems.map(item => ({
        id: item.id,
        actual_stock: item.actual_stock,
        variance_reason: item.variance_reason,
        notes: item.notes
      }));

      await fetchAPI(
        `${apiBase}/${currentStockTake.id}/items`,
        {
          method: 'PUT',
          body: JSON.stringify({ items: itemsToSave })
        }
      );

      // Complete the stock take
      const response = await fetchAPI(
        `${apiBase}/${currentStockTake.id}/complete`,
        { method: 'POST' }
      );

      if (response.success) {
        setLastResult({ skipped: Number((response as any).skipped_count) || 0, moved: ((response as any).movement_since_start || []).length });
        fetchStockTakes();
      }
    } catch (error) {
      console.error('Failed to complete stock take:', error);
      setSaveError(stockErrorText({ message: (error as Error)?.message }, t, t('inventory:saveErrorBody') as string));
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    if (!currentStockTake || !scopeId) return;
    setShowCancelConfirm(true);
  };

  const confirmCancel = async () => {
    if (!currentStockTake || !scopeId) return;
    setShowCancelConfirm(false);

    try {
      const response = await fetchAPI(
        `${apiBase}/${currentStockTake.id}/cancel`,
        { method: 'POST' }
      );

      if (response.success) {
        fetchStockTakes();
      }
    } catch (error) {
      console.error('Failed to cancel stock take:', error);
    }
  };

  // Calculate progress
  const countedItems = localItems.filter(item => item.actual_stock !== null).length;
  const totalItems = localItems.length;
  const progressPercentage = totalItems > 0 ? (countedItems / totalItems) * 100 : 0;

  // Calculate variance summary
  const totalVariance = localItems.reduce((sum, item) => sum + (parseFloat(String(item.variance_value)) || 0), 0);
  const itemsWithVariance = localItems.filter(item => Number(item.variance) !== 0).length;

  // Group items by category
  const groupedItems = localItems.reduce((acc, item) => {
    // 매장이 만든 분류 이름을 쓴다 — 옛 category 칸은 새 재료에 «other» 로만 들어 있다
    const category = item.ingredient?.ingredientCategory?.name || item.ingredient?.category || 'Other';
    if (!acc[category]) acc[category] = [];
    acc[category].push(item);
    return acc;
  }, {} as Record<string, StockTakeItem[]>);

  if (!scopeId) {
    return (
      <>
        <Container>
          <EmptyState>
            <EmptyTitle>{t('inventory:stockTakePage.accessDenied')}</EmptyTitle>
            <EmptyDescription>{t('inventory:stockTakePage.pleaseLogInWithARestaurantAccount')}</EmptyDescription>
          </EmptyState>
        </Container>
      </>
    );
  }

  if (loading) {
    return (
      <>
        <Container>
          <Header>
            <Title>{t('inventory:stockTakePage.stockTake')}</Title>
          </Header>
          <EmptyState>
            <EmptyDescription>{t('inventory:stockTakePage.loading')}</EmptyDescription>
          </EmptyState>
        </Container>
      </>
    );
  }

  return (
    <>
      <Container>
        <Header>
          <Title>{t('inventory:stockTakePage.stockTake')}</Title>
          <ActionSection>
            <Button
              variant="secondary"
              onClick={() => window.location.href = isBrand ? '/pos/brand-inventory' : `/restaurant/${restaurantId}/inventory`}
            >
              {t('inventory:stockTakePage.backToInventory')}
            </Button>
          </ActionSection>
        </Header>

        <Content>
          {currentStockTake ? (
            <>
              <GuideBox>
                <GuideTitle>{t('inventory:stockTakePage.howToCompleteStockTake')}</GuideTitle>
                <GuideList>
                  <GuideStep>{t('inventory:stockTakePage.physicallyCountEachIngredientInYourInventory')}</GuideStep>
                  <GuideStep>{t('inventory:stockTakePage.enterActualQuantity', { column: t('inventory:stockTakePage.actualStock') })}</GuideStep>
                  <GuideStep>{t('inventory:stockTakePage.ifTheresAVarianceSelectAReasonFromTheDropdown')}</GuideStep>
                  <GuideStep>{t('inventory:stockTakePage.saveAndContinueLater', { button: t('inventory:stockTakePage.saveProgress') })}</GuideStep>
                  <GuideStep>{t('inventory:stockTakePage.completeCountedOnly', { button: t('inventory:stockTakePage.complete') })}</GuideStep>
                </GuideList>
              </GuideBox>

              <InfoBox>
                {t('inventory:stockTakePage.theoreticalInfo', { theoretical: t('inventory:stockTakePage.theoreticalStock') })}
              </InfoBox>

            <ProgressText>
              {t('inventory:stockTakePage.progress', { counted: countedItems, total: totalItems })}
            </ProgressText>
            <ProgressBar>
              <ProgressFill percentage={progressPercentage} />
            </ProgressBar>

            <StockTable>
              <thead>
                <tr>
                  <th>{t('inventory:stockTakePage.ingredient')}</th>
                  <th>{t('inventory:stockTakePage.unit')}</th>
                  <th>{t('inventory:stockTakePage.theoreticalStock')}</th>
                  <th>{t('inventory:stockTakePage.actualStock')}</th>
                  <th>{t('inventory:stockTakePage.variance')}</th>
                  <th>{t('inventory:stockTakePage.reason')}</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(groupedItems).map(([category, items]) => (
                  <React.Fragment key={category}>
                    <CategoryHeader>
                      <td colSpan={6}>{category.toLowerCase() === 'other' ? t('inventory:stockTakePage.other') : category}</td>
                    </CategoryHeader>
                    {items.map(item => (
                      <tr key={item.id} data-item>
                        <td data-wide>
                          {item.ingredient?.name || '-'}
                          <NarrowUnit>({item.ingredient?.unit || '-'})</NarrowUnit>
                          {item.ingredient?.owner_type === 'brand' && (
                            <BrandTag title={t('inventory:brandSharedHint') as string}>{t('inventory:brandShared')}</BrandTag>
                          )}
                        </td>
                        <td data-unit>{item.ingredient?.unit || '-'}</td>
                        <td data-label={t('inventory:stockTakePage.theoreticalStock')}>{item.theoretical_stock}</td>
                        <td data-label={t('inventory:stockTakePage.actualStock')}>
                          <StockInput disabled={!canWrite}
                            type="number"
                            step="0.01"
                            value={item.actual_stock ?? ''}
                            onChange={(e) => handleItemChange(item.id, 'actual_stock', e.target.value)}
                            placeholder={t('inventory:stockTakePage.enter') as string}
                          />
                        </td>
                        <VarianceCell variance={item.variance} data-label={t('inventory:stockTakePage.variance')}>
                          {item.variance !== null ? (
                            <>
                              {/* 저장값은 «기대 − 실측»(+ = 모자람). 화면은 센 결과대로 모자라면 −, 남으면 + (2026-12-29)
                                  저장이 소수 4자리라 그만큼 보여 준다 — 2자리면 0.002 kg 이 «0.00» 이 됐다(2027-01-01) */}
                              {item.variance < 0 ? '+' : item.variance > 0 ? '-' : ''}{groupThousands(Math.abs(Number(item.variance)))} {item.ingredient?.unit}
                              {item.variance_value !== null && (
                                <span style={{ display: 'block', fontSize: '12px' }}>
                                  ({formatCurrency(Math.abs(item.variance_value), selectedCurrency)})
                                </span>
                              )}
                            </>
                          ) : '-'}
                        </VarianceCell>
                        <td data-wide>
                          {Number(item.variance) !== 0 && (
                            <ReasonSelect disabled={!canWrite}
                              value={item.variance_reason || ''}
                              onChange={(e) => handleItemChange(item.id, 'variance_reason', e.target.value || null)}
                            >
                              <option value="">{t('inventory:stockTakePage.select')}</option>
                              <option value="waste">{t('inventory:stockTakePage.waste')}</option>
                              <option value="breakage">{t('inventory:stockTakePage.breakage')}</option>
                              <option value="recipe_variance">{t('inventory:stockTakePage.recipeVariance')}</option>
                              <option value="unrecorded">{t('inventory:stockTakePage.unrecordedUse')}</option>
                              <option value="measurement">{t('inventory:stockTakePage.measurementError')}</option>
                              <option value="other">{t('inventory:stockTakePage.other')}</option>
                            </ReasonSelect>
                          )}
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </StockTable>

            <SummaryCard>
              <SummaryItem>
                <SummaryLabel>{t('inventory:stockTakePage.itemsCounted')}</SummaryLabel>
                <SummaryValue>{countedItems} / {totalItems}</SummaryValue>
              </SummaryItem>
              <SummaryItem>
                <SummaryLabel>{t('inventory:stockTakePage.itemsWithVariance')}</SummaryLabel>
                <SummaryValue color="#D97706">{itemsWithVariance}</SummaryValue>
              </SummaryItem>
              <SummaryItem>
                <SummaryLabel>{totalVariance < 0 ? t('inventory:stockTakePage.totalGainValue') : t('inventory:stockTakePage.totalLossValue')}</SummaryLabel>
                <SummaryValue color={totalVariance > 0 ? '#DC2626' : '#059669'}>
                  {formatCurrency(Math.abs(totalVariance), selectedCurrency)}
                </SummaryValue>
              </SummaryItem>
            </SummaryCard>

            {canWrite && (<ButtonGroup>
              {canFinalize && (
                <ThemedButton variant="secondary" onClick={handleCancel} disabled={saving}>
                  {t('inventory:stockTakePage.cancel')}
                </ThemedButton>
              )}
              <ThemedButton variant="secondary" onClick={handleSaveProgress} disabled={saving}>
                {saving ? t('inventory:stockTakePage.saving') : t('inventory:stockTakePage.saveProgress')}
              </ThemedButton>
              {canFinalize && (
                <ThemedButton variant="primary" onClick={handleComplete} disabled={saving || countedItems === 0}>
                  {saving ? t('inventory:stockTakePage.saving') : t('inventory:stockTakePage.complete')}
                </ThemedButton>
              )}
            </ButtonGroup>)}
          </>
        ) : (
          <>
            <GuideBox>
              <GuideTitle>{t('inventory:stockTakePage.whatIsStockTake')}</GuideTitle>
              <GuideList>
                <GuideStep>{t('inventory:stockTakePage.stockTakeIsAProcessOfPhysicallyCountingAllIngredientsInYourInventory')}</GuideStep>
                <GuideStep>{t('inventory:stockTakePage.itHelpsIdentifyDiscrepanciesBetweenSystemRecordsAndActualStock')}</GuideStep>
                <GuideStep>{t('inventory:stockTakePage.regularStockTakesHelpReduceLossAndImproveInventoryAccuracy')}</GuideStep>
                <GuideStep>{t('inventory:stockTakePage.weRecommendDoingAStockTakeAtLeastOnceAWeek')}</GuideStep>
              </GuideList>
            </GuideBox>

            {lastResult && (
              <InfoBox>
                {t('inventory:stockTakePage.completedResult', { skipped: lastResult.skipped, moved: lastResult.moved })}
              </InfoBox>
            )}
            <EmptyState>
              <EmptyTitle>{t('inventory:stockTakePage.readyToStart')}</EmptyTitle>
              <EmptyDescription>
                {t('inventory:stockTakePage.readyBody')}
              </EmptyDescription>
              {categories.length > 0 && (
                canWrite && <div style={{ margin: '0 0 16px', textAlign: 'left', width: '100%', maxWidth: 640 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540', marginBottom: 8 }}>{t('inventory:stockTakePage.partialTitle')}</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {categories.map(c => (
                      <label key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', border: '1px solid #E3E8EF', borderRadius: 8, fontSize: 13, cursor: 'pointer', background: pickedCategories.includes(c.id) ? '#EEF0FF' : '#FFFFFF' }}>
                        <input type="checkbox" checked={pickedCategories.includes(c.id)}
                          onChange={() => setPickedCategories(prev => prev.includes(c.id) ? prev.filter(x => x !== c.id) : [...prev, c.id])} />
                        {c.name}
                      </label>
                    ))}
                  </div>
                  <div style={{ fontSize: 12, color: '#6B7280', marginTop: 6 }}>{t('inventory:stockTakePage.partialHint')}</div>
                </div>
              )}
              {canWrite && (<Button variant="primary" onClick={handleStartStockTake}>
                {t('inventory:stockTakePage.start')}
              </Button>)}
            </EmptyState>

            {stockTakeHistory.length > 0 && (
              <>
                <Title style={{ fontSize: '18px', marginTop: '48px' }}>{t('inventory:stockTakePage.previousStockTakes')}</Title>
                <HistoryList>
                  {stockTakeHistory.filter(st => st.status !== 'in_progress').map(st => (
                    <HistoryCard key={st.id} status={st.status}>
                      <HistoryInfo>
                        <HistoryDate>{formatDateTz(st.stock_take_date, null)}</HistoryDate>
                        <HistoryMeta>
                          {[
                            t('inventory:stockTakePage.historyItems', { n: st.total_items }),
                            st.items_with_variance > 0 ? t('inventory:stockTakePage.historyVariance', { n: st.items_with_variance }) : '',
                            st.total_variance_value !== null && Number(st.total_variance_value) !== 0
                              ? `${Number(st.total_variance_value) < 0 ? t('inventory:stockTakePage.gain') : t('inventory:stockTakePage.loss')}: ${formatCurrency(Math.abs(Number(st.total_variance_value)), selectedCurrency)}`
                              : '',
                          ].filter(Boolean).join(' | ')}
                        </HistoryMeta>
                      </HistoryInfo>
                      <StatusBadge status={st.status}>
                        {st.status === 'completed' ? t('inventory:stockTakePage.completed') : t('inventory:stockTakePage.cancelled')}
                      </StatusBadge>
                    </HistoryCard>
                  ))}
                </HistoryList>
              </>
            )}
          </>
        )}
          <BottomNoticeSpacer />
        </Content>
      </Container>

      <AlertDialog
        isOpen={!!saveError}
        onClose={() => setSaveError('')}
        title={t('inventory:saveErrorTitle', 'Could not save') as string}
        message={saveError}
        buttonText={t('common:ok') as string}
      />

      {/* Complete Stock Take Confirm Modal */}
      <ConfirmModal
        isOpen={showCompleteConfirm}
        title={t('inventory:stockTakePage.complete') as string}
        message={t('inventory:stockTakePage.completeConfirm') as string}
        onConfirm={confirmComplete}
        onCancel={() => setShowCompleteConfirm(false)}
        confirmText={t('inventory:stockTakePage.completeShort') as string}
        cancelText={t('inventory:stockTakePage.goBack') as string}
        type="warning"
      />

      {/* Cancel Stock Take Confirm Modal */}
      <ConfirmModal
        isOpen={showCancelConfirm}
        title={t('inventory:stockTakePage.cancelTitle') as string}
        message={t('inventory:stockTakePage.cancelConfirm') as string}
        onConfirm={confirmCancel}
        onCancel={() => setShowCancelConfirm(false)}
        confirmText={t('inventory:stockTakePage.cancelTitle') as string}
        cancelText={t('inventory:stockTakePage.goBack') as string}
        type="danger"
      />
    </>
  );
};

export default StockTakePage;
