import React, { useState, useEffect } from 'react';
import { Container, Header, Title, Content } from '../../components/UI';
import BottomNoticeSpacer from '../../components/Common/BottomNoticeSpacer';
import { Tabs, Tab, Badge } from '../../components/Common/TabComponents';
import { useTabParam } from '../../hooks/useTabParam';
import { useAuth } from '../../contexts/AuthContext';
import SellerShopLinkCard from '../../components/Settings/SellerShopLinkCard';
import BrandProductsTab from './BrandProductsTab';
import BrandProductCategoriesTab from './BrandProductCategoriesTab';
import BrandProductOptionsTab from './BrandProductOptionsTab';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
import { useManagerAccess } from '../../hooks/useManagerAccess';
interface Brand {
  id: number;
  name: string;
  code: string;
  logo_url?: string;
}

type TabType = 'products' | 'categories' | 'options';

const BrandProductManagementPage: React.FC = () => {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation('brand');
  const { user } = useAuth();
  const [activeTab, handleTabChange] = useTabParam<TabType>('products');
  const [productsCount, setProductsCount] = useState(0);
  const [categoriesCount, setCategoriesCount] = useState(0);
  const [optionsCount, setOptionsCount] = useState(0);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [loading, setLoading] = useState(true);
  const [categoryRefreshKey, setCategoryRefreshKey] = useState(0);
  const [optionRefreshKey] = useState(0);

  useEffect(() => {
    if (user && (user.role === 'Brand General' || user.role === 'Brand Manager')) {
      fetchBrands();
    } else {
      setLoading(false);
    }
  }, [user]);

  const fetchBrands = async () => {
    try {
      const token = getAuthToken();
      const response = await fetch('/api/brands', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        const data = await response.json();
        setBrands(data);
      }
    } catch (error) {
      console.error('Error fetching brands:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <>
        <Container>
          <Header>
            <Title>{t('brand:brandProductManagementPage.productManagement')}</Title>
          </Header>
          <Content>
            <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>
              Loading...
            </div>
          </Content>
        </Container>
      </>
    );
  }

  return (
    <>
      <Container>
        <Header>
          <Title>{t('brand:brandProductManagementPage.productManagement')}</Title>
        </Header>

        <Content>
          {/* 주문용 상품 링크 — 자기 상품을 보는 자리에 그 상품을 보여 주는 링크를 둔다(§5-6) */}
          <SellerShopLinkCard disabled={!canWrite} sellerType="brand" />

          <Tabs>
            <Tab active={activeTab === 'products'} onClick={() => handleTabChange('products')}>
              Products
              <Badge count={productsCount} showZero />
            </Tab>
            <Tab active={activeTab === 'categories'} onClick={() => handleTabChange('categories')}>
              Categories
              <Badge count={categoriesCount} showZero />
            </Tab>
            <Tab active={activeTab === 'options'} onClick={() => handleTabChange('options')}>
              Options
              <Badge count={optionsCount} showZero />
            </Tab>
          </Tabs>

          <div style={{ display: activeTab === 'products' ? 'block' : 'none' }}>
            <BrandProductsTab
              brands={brands}
              onCountChange={setProductsCount}
              categoryRefreshKey={categoryRefreshKey}
              optionRefreshKey={optionRefreshKey}
            />
          </div>
          <div style={{ display: activeTab === 'categories' ? 'block' : 'none' }}>
            <BrandProductCategoriesTab
              onCountChange={setCategoriesCount}
              onCategoryChange={() => setCategoryRefreshKey(k => k + 1)}
            />
          </div>
          <div style={{ display: activeTab === 'options' ? 'block' : 'none' }}>
            <BrandProductOptionsTab
              onCountChange={setOptionsCount}
            />
          </div>
          <BottomNoticeSpacer />
        </Content>
      </Container>
    </>
  );
};

export default BrandProductManagementPage;
