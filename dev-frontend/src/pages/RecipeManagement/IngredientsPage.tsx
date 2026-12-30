import React, { useState, useEffect } from 'react';
import styled from 'styled-components';
import { useSearchParams, useParams } from 'react-router-dom';
import { Container, Header, Title, Content } from '../../components/UI';
import { Tabs, Tab, Badge } from '../../components/Common/TabComponents';
import BottomNoticeSpacer from '../../components/Common/BottomNoticeSpacer';
import { useTabParam } from '../../hooks/useTabParam';
import { useAuth } from '../../contexts/AuthContext';
import IngredientsTab from './IngredientsTab';
import IngredientCategoriesTab from './IngredientCategoriesTab';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
const HeaderActions = styled.div`
  display: flex;
  gap: 12px;
  align-items: center;
`;

const BrandSelect = styled.select`
  padding: 10px 16px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  color: #0A2540;
  background: white;
  cursor: pointer;
  min-width: 200px;

  &:hover {
    border-color: #64748B;
  }

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

interface Brand {
  id: number;
  name: string;
}

type TabType = 'ingredients' | 'ingredient-categories';

const IngredientsPage: React.FC = () => {
  // 'ingredients' 묶음은 앱이 미리 받지 않는다 — 안쪽 탭이 쓰는 묶음까지 다 받기 전(ready=false)엔 글 없이 «…» 만 그린다(번역을 부르면 키 이름이 비침)
  const { t, ready } = useTranslation(['recipes', 'common', 'ingredients', 'purchaseOrders', 'brand', 'inventory']);
  const { user } = useAuth();
  const { restaurantId: urlRestaurantId } = useParams<{ restaurantId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, handleTabParamChange] = useTabParam<TabType>('ingredients');
  const [ingredientsCount, setIngredientsCount] = useState(0);
  const [ingredientCategoriesCount, setIngredientCategoriesCount] = useState(0);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [loading, setLoading] = useState(true);
  const [ingredientCategoryRefreshKey, setIngredientCategoryRefreshKey] = useState(0);

  const brandIdFromUrl = searchParams.get('brandId');
  const selectedBrand = brandIdFromUrl ? Number(brandIdFromUrl) : (brands.length > 0 ? brands[0].id : null);

  useEffect(() => {
    if (user && user.role === 'Brand General') {
      fetchBrands();
    } else {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const fetchBrands = async () => {
    try {
      const token = getAuthToken();
      const response = await fetch('/api/brands', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setBrands(data);
        if (data.length > 0 && !brandIdFromUrl) {
          setSearchParams({ tab: activeTab, brandId: String(data[0].id) });
        }
      }
    } catch (error) {
      console.error('Error fetching brands:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleTabChange = (tab: TabType) => {
    handleTabParamChange(tab);
    if (selectedBrand) {
      setSearchParams(prev => {
        prev.set('tab', tab);
        prev.set('brandId', String(selectedBrand));
        return prev;
      });
    }
  };

  const handleBrandChange = (brandId: number) => {
    setSearchParams({ tab: activeTab, brandId: String(brandId) });
  };

  if (loading || !ready) {
    return (
      <Container>
        <Header><Title>{ready ? t('recipes:ingredientsPage.ingredients') : '\u00A0'}</Title></Header>
        <Content>
          <div aria-busy="true" style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>{ready ? t('recipes:ingredientsPage.loading') : '…'}</div>
        </Content>
      </Container>
    );
  }

  return (
    <Container>
      <Header>
        <Title>{t('recipes:ingredientsPage.ingredients')}</Title>
        {user?.role === 'Brand General' && brands.length > 0 && (
          <HeaderActions>
            <BrandSelect value={selectedBrand || ''} onChange={(e) => handleBrandChange(Number(e.target.value))}>
              {brands.map(brand => (
                <option key={brand.id} value={brand.id}>{brand.name}</option>
              ))}
            </BrandSelect>
          </HeaderActions>
        )}
      </Header>

      <Content>
        <Tabs>
          <Tab active={activeTab === 'ingredients'} onClick={() => handleTabChange('ingredients')}>
            {t('recipes:ingredientsPage.ingredients')} <Badge count={ingredientsCount} showZero />
          </Tab>
          <Tab active={activeTab === 'ingredient-categories'} onClick={() => handleTabChange('ingredient-categories')}>
            {t('common:nav.categories')} <Badge count={ingredientCategoriesCount} showZero />
          </Tab>
        </Tabs>

        {(selectedBrand || user?.role !== 'Brand General') && (
          <>
            <div style={{ display: activeTab === 'ingredients' ? 'block' : 'none' }}>
              <IngredientsTab brandId={selectedBrand} restaurantId={urlRestaurantId ? Number(urlRestaurantId) : null} onCountChange={setIngredientsCount} categoryRefreshKey={ingredientCategoryRefreshKey} />
            </div>
            <div style={{ display: activeTab === 'ingredient-categories' ? 'block' : 'none' }}>
              <IngredientCategoriesTab brandId={selectedBrand} restaurantId={urlRestaurantId ? Number(urlRestaurantId) : null} onCountChange={setIngredientCategoriesCount} onCategoryChange={() => setIngredientCategoryRefreshKey(k => k + 1)} />
            </div>
          </>
        )}
        <BottomNoticeSpacer />
      </Content>
    </Container>
  );
};

export default IngredientsPage;
