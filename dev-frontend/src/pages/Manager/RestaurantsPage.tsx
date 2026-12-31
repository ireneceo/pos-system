import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import styled from 'styled-components';
import { Header, Title, ActionSection } from '../../components/UI/PageComponents';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import { useAuth } from '../../contexts/AuthContext';
import { StatsGrid, StatCard, StatValue, StatLabel, StatTrend , Modal as CommonModal } from '../../components/UI';
// Using page-specific filter components instead of common ones
// 매니저는 브랜드 테마 적용 안함
import { BaseRestaurant } from '../../interfaces/Restaurant';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import { formatCurrency, getPlanPrice, formatPlanPrice, normalizeCurrencyCode, getCurrencySymbol } from '../../utils/currency';
import { COUNTRIES } from '../../constants/countries';
import PhoneInput from '../../components/Common/PhoneInput';
import DateRangeField from '../../components/Common/DateRangeField';
import { AddressFields } from '../../components/Form';
import type { Address } from '../../utils/formatAddress';
import { statusLabel } from '../../utils/statusLabel';
import { useTranslation } from 'react-i18next';
import BillingTermsModal, { formatTermsSummary } from '../../components/Billing/BillingTermsModal';
import type { PaymentTerms } from '../../components/Billing/BillingTermsModal';

import { getAuthToken } from '../../utils/auth';
import { usePlayApp } from '../../utils/playApp';
import { useManagerAccess } from '../../hooks/useManagerAccess';
interface Restaurant extends Omit<BaseRestaurant, 'status'> {
  status: 'active' | 'trial' | 'expired' | 'suspended' | 'cancelled';
  cuisine: string;
  plan: 'basic' | 'professional' | 'enterprise';
  todaySales: number;
  todayOrders: number;
  staffCount: number;
  rating: number;
  createdAt: string;
  lastOrder: string;
  monthlyFee: number;
  nextPayment: string;
  brand_id?: number;
  foodcourt_id?: number;
  // BG/FG → Restaurant trade billing terms (see docs/BG_FG_TRADE_BILLING.md)
  brand_billing_terms?: import('../../components/Billing/BillingTermsModal').PaymentTerms | null;
  foodcourt_billing_terms?: import('../../components/Billing/BillingTermsModal').PaymentTerms | null;
}

const Container = styled.div`
  min-height: 100vh;
  
  @media (max-width: 768px) {
    padding: 0;
  }
`;


const Content = styled.div`
  padding: 32px;
  background: #F9FAFB;
  min-height: calc(100vh - 120px);
  
  @media (max-width: 768px) {
    padding: 20px;
  }
`;



const Button = styled.button<{ variant?: 'primary' | 'secondary' }>`
  padding: 12px 20px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  border: none;
  
  ${props => props.variant === 'primary' ? `
    background: #635BFF;
    color: white;
    
    &:hover {
      background: #5A51E6;
      transform: translateY(-2px);
      box-shadow: 0 4px 12px rgba(99, 91, 255, 0.3);
    }
  ` : `
    background: white;
    color: #4B5563;
    border: 1px solid #C7CED6;
    
    &:hover {
      background: #F1F4F8;
      color: #0A2540;
      border-color: #64748B;
    }
  `}
`;

const RestaurantGrid = styled.div`
  display: grid;
  /* 2026-11-10 전 역할 매장 목록 통일: 폰(343px 칸)에서 «최소 400px» 카드가 칸 밖으로 나가던 것 */
  grid-template-columns: repeat(auto-fill, minmax(min(400px, 100%), 1fr));
  gap: 24px;

  @media (max-width: 1024px) {
    gap: 12px;
  }
`;

const RestaurantCard = styled.div`
  background: white;
  border-radius: 12px;
  padding: 24px;
  border: 1px solid #C7CED6;
  transition: all 0.2s;
  cursor: pointer;
  display: flex;
  flex-direction: column;

  &:hover {
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.1);
    transform: translateY(-2px);
    border-color: #635BFF;
  }
  min-width: 0;

  @media (max-width: 768px) {
    padding: 16px;
  }
`;

const RestaurantHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px; /* 2026-11-10: 폰에서 상태 꼬리표가 화면 밖으로 밀리던 것 */
  margin-bottom: 16px;
`;

const RestaurantInfo = styled.div`
  flex: 1;
  min-width: 0;
  overflow-wrap: break-word;
`;

const RestaurantName = styled.h3`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 4px;
`;

const BranchBadge = styled.span`
  font-size: 12px;
  font-weight: 500;
  color: #4B5563;
  background: #F1F4F8;
  padding: 1px 8px;
  border-radius: 4px;
  margin-left: 6px;
  vertical-align: middle;
`;

const RestaurantMeta = styled.div`
  font-size: 13px;
  color: #4B5563;
  margin-bottom: 2px;
`;

const StatusBadge = styled.span<{ status: string }>`
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  background: ${props => {
    switch(props.status) {
      case 'active': return '#ECFDF5';
      case 'trial': return '#DBEAFE';
      case 'expired': return '#FEF2F2';
      case 'suspended': return '#FEF3C7';
      case 'cancelled': return '#F1F4F8';
      case 'inactive': return '#FEF2F2';
      case 'maintenance': return '#FEF3C7';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.status) {
      case 'active': return '#059669';
      case 'trial': return '#1E40AF';
      case 'expired': return '#DC2626';
      case 'suspended': return '#D97706';
      case 'cancelled': return '#4B5563';
      case 'inactive': return '#DC2626';
      case 'maintenance': return '#D97706';
      default: return '#4B5563';
    }
  }};
`;

const CONTRACT_STAGE_PALETTE: Record<string, { bg: string; text: string; label: string }> = {
  active:      { bg: '#DCFCE7', text: '#15803D', label: 'Active' },
  setup:       { bg: '#DBEAFE', text: '#1E40AF', label: 'Setup' },
  contracting: { bg: '#FFEDD5', text: '#9A3412', label: 'In Talks' },
  proposal:    { bg: '#EDE9FE', text: '#5B21B6', label: 'Proposal' }
};

const ContractBadge = styled.span<{ $bg: string; $text: string }>`
  display: inline-block;
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  margin-left: 6px;
  background: ${p => p.$bg};
  color: ${p => p.$text};
`;

const ContractMeta = styled.div`
  font-size: 11px;
  color: #4B5563;
  margin-top: 4px;
  letter-spacing: 0.2px;
  span.num { color: #635BFF; font-weight: 600; }
`;

const PlanBadge = styled.span<{ plan: string }>`
  padding: 3px 8px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  margin-left: 8px;
  background: ${props => {
    switch(props.plan) {
      case 'enterprise': return '#EDE9FE';
      case 'professional': return '#DBEAFE';
      case 'basic': return '#F1F4F8';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.plan) {
      case 'enterprise': return '#5B21B6';
      case 'professional': return '#1E40AF';
      case 'basic': return '#4B5563';
      default: return '#4B5563';
    }
  }};
`;

const MetricsGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid #F1F4F8;
`;

const Metric = styled.div`
  text-align: center;
`;

const MetricValue = styled.div`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
`;

const MetricLabel = styled.div`
  font-size: 11px;
  color: #4B5563;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-top: 2px;
`;

const RatingContainer = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
`;

const Star = styled.span<{ filled: boolean }>`
  color: ${props => props.filled ? '#FFC107' : '#C7CED6'};
  font-size: 14px;
`;

const ActionButtons = styled.div`
  display: flex;
  gap: 8px;
  margin-top: auto;
  padding-top: 16px;
`;

const ActionButton = styled.button`
  flex: 1;
  padding: 8px 12px;
  background: transparent;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  color: #4B5563;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  
  &:hover {
    border-color: #635BFF;
    color: #635BFF;
    background: #F4F3FF;
  }
`;


const FormGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 20px;
`;

const FormGroup = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
`;

const FormLabel = styled.label`
  font-size: 14px;
  font-weight: 600;
  color: #1F2937;
`;

const FormInput = styled.input`
  padding: 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  transition: all 0.2s;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  &:disabled {
    background: #F9FAFB;
    color: #4B5563;
  }
`;

const FormSelect = styled.select`
  padding: 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  background: white;
  transition: all 0.2s;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }
`;

const FormTextarea = styled.textarea`
  padding: 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  resize: vertical;
  min-height: 80px;
  transition: all 0.2s;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }
`;

// Page-specific filter wrapper - ensures no overlap
const PageFilterWrapper = styled.div`
  display: flex;
  gap: 12px;
  margin-bottom: 24px;
  flex-wrap: wrap;
  align-items: flex-start;

  @media (max-width: 600px) {
    flex-direction: column;
  }
`;

const PageSearchInput = styled.input`
  flex: 0 1 250px;
  padding: 12px 16px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  background: white;

  &::placeholder {
    color: #6B7280;
  }

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  @media (max-width: 600px) {
    flex: 1 1 100%;
    width: 100%;
  }
`;

const PageFilterSelect = styled.select`
  flex: 0 0 150px;
  padding: 12px 16px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  background: white;
  cursor: pointer;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  @media (max-width: 600px) {
    flex: 1 1 100%;
    width: 100%;
  }
`;

// Filter dropdown styled components
const DropdownContainer = styled.div`
  position: relative;
  flex: 0 0 180px;

  @media (max-width: 600px) {
    flex: 1 1 100%;
    width: 100%;
  }
`;

const DropdownInput = styled.input`
  padding: 12px 16px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  background: white;
  cursor: pointer;
  width: 100%;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  &:hover {
    border-color: #6B7280;
  }
`;

const DropdownMenu = styled.div<{ show: boolean }>`
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  max-height: 200px;
  overflow-y: auto;
  z-index: 1000;
  box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
  display: ${props => props.show ? 'block' : 'none'};
`;

const DropdownItem = styled.div`
  padding: 12px 16px;
  cursor: pointer;
  border-bottom: 1px solid #F1F3F5;
  transition: background-color 0.2s;

  &:hover {
    background: #F1F4F8;
  }

  &:last-child {
    border-bottom: none;
  }
`;

const ItemName = styled.div`
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 2px;
`;

const ItemDetails = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const ClearButton = styled.button`
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  font-size: 16px;
  color: #6B7280;
  cursor: pointer;
  padding: 0;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;

  &:hover {
    color: #4B5563;
  }
`;

const ManagerRestaurantsPage: React.FC = () => {
  const canWrite = useManagerAccess().canEdit('management'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation('admin');
  const playApp = usePlayApp();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const { defaultCurrency } = useBrandCurrency();
  const [selectedCurrency, setSelectedCurrency] = useState<string>('RM');

  useEffect(() => {
    if (defaultCurrency) {
      setSelectedCurrency(defaultCurrency);
    }
  }, [defaultCurrency]);

  // Filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterBrand, setFilterBrand] = useState('all');
  const [filterBrandSearchQuery, setFilterBrandSearchQuery] = useState('');
  const [showFilterBrandDropdown, setShowFilterBrandDropdown] = useState(false);
  const [filteredFilterBrands, setFilteredFilterBrands] = useState<any[]>([]);

  const [newRestaurant, setNewRestaurant] = useState({
    name: '',
    branchName: '',
    managerId: '',
    email: '',
    phone: '',
    address: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'MY',
    businessRegistration: '',
    taxId: '',
    cuisine: '',
    planType: 'Basic Plan',
    planAmount: '29.00',
    currency: 'MYR',
    status: 'active' as 'active' | 'trial' | 'expired' | 'suspended' | 'cancelled',
    billingCycle: 'monthly' as 'monthly' | 'annual',
    paymentModel: 'manager' as 'manager' | 'restaurant',
    subscriptionStart: '',
    subscriptionEnd: '',
    autoRenew: true,
    enableTrial: false,
    brand_id: '' as string,
    foodcourt_id: '' as string,
    branch_id: '' as string
  });
  const [editingRestaurant, setEditingRestaurant] = useState<Restaurant | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);

  // BG/FG → Restaurant trade billing terms modal
  const [billingModalRestaurant, setBillingModalRestaurant] = useState<Restaurant | null>(null);
  const billingEntityType: 'brand' | 'foodcourt' = (
    user?.role === 'Foodcourt General' || user?.role === 'Foodcourt Manager'
  ) ? 'foodcourt' : 'brand';
  const showBillingFeature = (
    user?.role === 'Brand General' || user?.role === 'Brand Manager' ||
    user?.role === 'Foodcourt General' || user?.role === 'Foodcourt Manager'
  );
  const billingTermsOf = (r: Restaurant): PaymentTerms | null | undefined =>
    billingEntityType === 'brand' ? r.brand_billing_terms : r.foodcourt_billing_terms;
  const handleBillingSaved = (newTerms: PaymentTerms | null) => {
    if (!billingModalRestaurant) return;
    setRestaurants(prev => prev.map(r => {
      if (r.id !== billingModalRestaurant.id) return r;
      return billingEntityType === 'brand'
        ? { ...r, brand_billing_terms: newTerms }
        : { ...r, foodcourt_billing_terms: newTerms };
    }));
  };

  // Phase B: Contract + Plan pickers for Brand General (inline search + link)
  const [showContractPicker, setShowContractPicker] = useState(false);
  const [showPlanPicker, setShowPlanPicker] = useState(false);
  const [availableContracts, setAvailableContracts] = useState<any[] | null>(null);
  const [availableBrandPlans, setAvailableBrandPlans] = useState<any[] | null>(null);
  // Foodcourt General: Tenancy contract + Foodcourt plan pickers
  const [showTenancyPicker, setShowTenancyPicker] = useState(false);
  const [showFoodcourtPlanPicker, setShowFoodcourtPlanPicker] = useState(false);
  const [availableTenancyContracts, setAvailableTenancyContracts] = useState<any[] | null>(null);
  const [availableFoodcourtPlans, setAvailableFoodcourtPlans] = useState<any[] | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerSubmitting, setPickerSubmitting] = useState(false);
  const [submittingId, setSubmittingId] = useState<number | null>(null); // per-row loading — only this id shows "Linking…"
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [brands, setBrands] = useState<Array<{ id: number; name: string; code: string; currency: string }>>([]);
  const [branches, setBranches] = useState<Array<{ id: number; name: string; code: string; is_primary?: boolean }>>([]);
  // Restaurant Admin states
  const [adminAction, setAdminAction] = useState<'create' | 'assign'>('create');
  const [newAdminData, setNewAdminData] = useState({ fullName: '', email: '', username: '', phone: '' });
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [successPassword, setSuccessPassword] = useState('');
  const [passwordCopied, setPasswordCopied] = useState(false);
  const [selectedAdmin, setSelectedAdmin] = useState<any>(null);
  const [adminCandidates, setAdminCandidates] = useState<any[]>([]);
  const [adminSearchQuery, setAdminSearchQuery] = useState('');
  const adminSearchSeq = useRef(0);
  const isBrandGeneral = user?.role === 'Brand General';
  const [showAdminDropdown, setShowAdminDropdown] = useState(false);
  // Delete confirmation modal state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [restaurantToDelete, setRestaurantToDelete] = useState<Restaurant | null>(null);
  // Inline error messages (no browser alert!)
  const [formError, setFormError] = useState('');
  const [availablePlans, setAvailablePlans] = useState<any[]>([]);

  // Filter Brand Search Functions
  const handleFilterBrandSearch = (query: string) => {
    setFilterBrandSearchQuery(query);
    setShowFilterBrandDropdown(true);

    if (query.length < 1) {
      setFilteredFilterBrands(brands.slice(0, 10));
      return;
    }

    const filtered = brands.filter(brand => {
      const term = query.toLowerCase();
      const name = (brand.name || '').toLowerCase();
      const code = (brand.code || '').toLowerCase();
      return name.includes(term) || code.includes(term);
    }).slice(0, 10);

    setFilteredFilterBrands(filtered);
  };

  const handleFilterBrandSelect = (brand: any) => {
    setFilterBrand(brand.id.toString());
    setFilterBrandSearchQuery(brand.name);
    setShowFilterBrandDropdown(false);
  };

  const handleFilterBrandClear = () => {
    setFilterBrand('all');
    setFilterBrandSearchQuery('');
    setShowFilterBrandDropdown(false);
    navigate('/pos/manager/restaurants', { replace: true });
  };

  // Fetch brands and plans
  useEffect(() => {
    const fetchBrands = async () => {
      try {
        const token = getAuthToken();
        const response = await fetch('/api/brands', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          setBrands(data);
        }
      } catch (error) {
        console.error('Error fetching brands:', error);
      }
    };
    fetchBrands();

    const fetchBranches = async () => {
      try {
        const token = getAuthToken();
        const fcId = (user as any)?.foodcourt_id;
        if (!fcId) return;
        const response = await fetch(`/api/foodcourts/${fcId}/branches`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          if (data.success) setBranches(Array.isArray(data.data) ? data.data : []);
        }
      } catch (error) {
        console.error('Error fetching branches:', error);
      }
    };
    if (user?.role === 'Foodcourt General' || user?.role === 'Foodcourt Manager') fetchBranches();

    const fetchPlans = async () => {
      try {
        const response = await fetch('/api/plans');
        if (response.ok) {
          const plans = await response.json();
          const restaurantPlans = plans.filter((p: any) => p.plan_target === 'restaurant' && p.is_active);
          setAvailablePlans(restaurantPlans);
          if (restaurantPlans.length > 0) {
            setNewRestaurant(prev => ({
              ...prev,
              planType: restaurantPlans[0].display_name,
              planAmount: String(getPlanPrice(restaurantPlans[0], normalizeCurrencyCode(selectedCurrency)))
            }));
          }
        }
      } catch (error) {
        console.error('Error fetching plans:', error);
      }
    };
    fetchPlans();

    // URL 파라미터에서 브랜드 ID를 읽어서 필터 설정
    const brandId = searchParams.get('brandId');
    const brandName = searchParams.get('brandName');

    if (brandId && brandName) {
      setFilterBrand(brandId);
      setFilterBrandSearchQuery(decodeURIComponent(brandName));
    }
  }, [searchParams, selectedCurrency]);

  useEffect(() => {
    const fetchRestaurants = async () => {
      try {
        if (!user) return;

        const token = getAuthToken();
        const response = await fetch(`/api/restaurants`, {
          headers: {
            'Authorization': `Bearer ${token}`
          }
        });

        if (response.ok) {
          const data = await response.json();
          const transformedRestaurants: Restaurant[] = data.map((restaurant: any) => ({
            id: restaurant.id.toString(),
            name: restaurant.name,
            branchName: restaurant.branch_name || '',
            location: restaurant.address || restaurant.location || 'No address provided',
            address: restaurant.address || restaurant.location || 'No address provided',
            phone: restaurant.phone || 'No phone provided',
            email: restaurant.email || 'No email provided',
            brandId: restaurant.managerId || restaurant.admin_id?.toString() || '1',
            brandName: restaurant.managerName || restaurant.admin_name || 'Manager Brand',
            cuisine: restaurant.cuisine || 'Various',
            status: restaurant.status,
            plan: (restaurant.planType || restaurant.plan_type)?.toLowerCase().replace(' plan', '') as 'basic' | 'professional' | 'enterprise' || 'basic',
            todaySales: parseFloat(restaurant.todaySales) || 0,
            todayOrders: parseInt(restaurant.todayOrders) || 0,
            staffCount: parseInt(restaurant.staffCount) || 0,
            rating: 4.5,
            createdAt: new Date(restaurant.createdAt).toISOString().split('T')[0],
            lastOrder: 'No orders yet', // This would need to be calculated from orders API
            monthlyFee: parseFloat(restaurant.planAmount || restaurant.plan_amount) || 29,
            nextPayment: (restaurant.subscriptionEnd || restaurant.subscription_end) ?
              new Date(restaurant.subscriptionEnd || restaurant.subscription_end).toISOString().split('T')[0] :
              new Date(Date.now() + 30*24*60*60*1000).toISOString().split('T')[0],
            brand_id: restaurant.brand_id || null,
            foodcourt_id: restaurant.foodcourt_id || null,
            branch_id: restaurant.branch_id || null,
            branch: restaurant.branch || null,
            payment_model: restaurant.payment_model || 'restaurant',
            contract_summary: restaurant.contract_summary || null,
            brand_billing_terms: restaurant.brand_billing_terms ?? null,
            foodcourt_billing_terms: restaurant.foodcourt_billing_terms ?? null
          } as any));

          setRestaurants(transformedRestaurants);
        } else {
          console.error('Failed to fetch restaurants from API');
          setRestaurants([]);
        }
      } catch (error) {
        console.error('Error fetching restaurants:', error);
        setRestaurants([]);
      }
    };

    if (user) {
      fetchRestaurants();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Filter restaurants based on search and filters
  const filteredRestaurants = restaurants.filter(restaurant => {
    const matchesSearch = restaurant.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          restaurant.location.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          restaurant.cuisine.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = filterStatus === 'all' || restaurant.status === filterStatus;
    const matchesBrand = filterBrand === 'all' ||
                         (restaurant.brand_id && restaurant.brand_id.toString() === filterBrand);

    return matchesSearch && matchesStatus && matchesBrand;
  });

  const totalRestaurants = restaurants.length;
  const activeRestaurants = restaurants.filter(r => r.status === 'active').length;
  const totalSales = restaurants.reduce((sum, r) => sum + r.todaySales, 0);
  const totalOrders = restaurants.reduce((sum, r) => sum + r.todayOrders, 0);

  const renderStars = (rating: number) => {
    const stars = [];
    for (let i = 1; i <= 5; i++) {
      stars.push(
        <Star key={i} filled={i <= rating}>
          ★
        </Star>
      );
    }
    return stars;
  };

  const handleAddRestaurant = () => {
    // Reset form and auto-fill manager information only
    const managerId = user?.managerId || user?.id || '8';
    const currentDate = new Date().toISOString().split('T')[0];
    const endDate = new Date();
    endDate.setFullYear(endDate.getFullYear() + 1);

    setNewRestaurant({
      name: '',
      branchName: '',
      managerId: managerId,
      email: '',
      phone: '',
      address: '',
      addressLine2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'MY',
      businessRegistration: '',
      taxId: '',
      cuisine: '',
      planType: 'Basic Plan',
      planAmount: '29.00',
      currency: 'MYR',
      status: 'active',
      billingCycle: 'monthly',
      paymentModel: 'manager',
      subscriptionStart: currentDate,
      subscriptionEnd: endDate.toISOString().split('T')[0],
      autoRenew: true,
      enableTrial: false,
      brand_id: searchParams.get('brandId') || '',
      foodcourt_id: searchParams.get('foodcourtId') || '',
      branch_id: searchParams.get('branchId') || ''
    });
    setAdminAction('create');
    setNewAdminData({ fullName: '', email: '', username: '', phone: '' });
    setSelectedAdmin(null);
    setAdminCandidates([]);
    setAdminSearchQuery('');
    setFormError('');
    setShowAddModal(true);
  };

  // Admin candidate search
  const handleAdminSearch = async (query: string) => {
    setAdminSearchQuery(query);
    setShowAdminDropdown(true);
    const seq = ++adminSearchSeq.current; // 늦게 온 옛 글자 응답이 새 결과를 덮지 않게
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/users/available-admins?q=${encodeURIComponent(query)}`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (response.ok) {
        const data = await response.json();
        if (seq === adminSearchSeq.current) setAdminCandidates(data.data || []);
      }
    } catch (error) {
      console.error('Error searching admin candidates:', error);
    }
  };

  const handleAdminSelect = (user: any) => {
    setSelectedAdmin(user);
    setAdminSearchQuery(user.full_name || user.username);
    setShowAdminDropdown(false);
  };

  const handleSubmitNewRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    try {
      // Validate admin fields
      if (adminAction === 'create') {
        if (!newAdminData.fullName || !newAdminData.email || !newAdminData.username) {
          setFormError(t('admin:restaurantsPage.errRequiredAdminFields'));
          return;
        }
      } else if (adminAction === 'assign' && !selectedAdmin) {
        setFormError(t('admin:restaurantsPage.errSelectExistingAdmin'));
        return;
      }

      const managerId = user?.managerId || user?.id || '2';

      // Resolve brand_id / foodcourt_id from form selection (Brand General picks one of their brands)
      let autoBrandId: number | null = null;
      let autoFoodcourtId: number | null = null;
      if (newRestaurant.brand_id) {
        autoBrandId = parseInt(newRestaurant.brand_id);
      } else if (user?.role === 'Brand Manager') {
        autoBrandId = (user as any)?.brand_id || null;
      }
      if (newRestaurant.foodcourt_id) {
        autoFoodcourtId = parseInt(newRestaurant.foodcourt_id);
      } else if (user?.role === 'Foodcourt Manager' || user?.role === 'Foodcourt General') {
        // 2026-06-16 FG-1: Foodcourt General 도 자기 단일 푸드코트로 자동연결.
        // FG 는 foodcourt_id 1:1 이므로 별도 선택 필드 불필요(추가 매장이 등록 안 되던 원인).
        autoFoodcourtId = (user as any)?.foodcourt_id || null;
      }
      // Brand General 은 여러 brand 소유 가능 → brand 선택 필수.
      if (user?.role === 'Brand General' && !autoBrandId) {
        setFormError(t('admin:restaurantsPage.errSelectBrand'));
        return;
      }
      // Foodcourt General 은 위에서 자기 푸드코트로 자동연결됨 — 그래도 없으면(이상상황) 안내.
      if (user?.role === 'Foodcourt General' && !autoFoodcourtId) {
        setFormError(t('admin:restaurantsPage.errNoFoodcourt'));
        return;
      }

      const restaurantData: any = {
        name: newRestaurant.name,
        branch_name: newRestaurant.branchName || null,
        address: newRestaurant.address,
        address_line_2: (newRestaurant as any).addressLine2 || null,
        city: newRestaurant.city,
        state: newRestaurant.state,
        postal_code: newRestaurant.postalCode,
        country: newRestaurant.country,
        phone: newRestaurant.phone,
        email: newRestaurant.email,
        cuisine: newRestaurant.cuisine,
        business_registration: newRestaurant.businessRegistration || undefined,
        tax_id: newRestaurant.taxId || undefined,
        // Current manager as oversight manager (auto, no UI selection)
        managerIds: [parseInt(managerId.toString())],
        adminAction,
        plan_type: newRestaurant.planType,
        plan_amount: parseFloat(newRestaurant.planAmount),
        currency: newRestaurant.currency,
        // Status is derived server-side from subscription_start (future start → trial).
        // Send the form value rather than hardcoding so the backend can honor it for today/past starts.
        status: newRestaurant.status,
        billing_cycle: newRestaurant.billingCycle,
        payment_model: newRestaurant.paymentModel === 'manager'
          ? (user?.role === 'Foodcourt General' || user?.role === 'Foodcourt Manager' ? 'foodcourt_manager' : 'brand_manager')
          : 'restaurant',
        subscription_start: new Date(newRestaurant.subscriptionStart),
        subscription_end: new Date(newRestaurant.subscriptionEnd),
        auto_renew: newRestaurant.autoRenew,
        created_by: managerId,
        brand_id: autoBrandId,
        foodcourt_id: autoFoodcourtId,
        branch_id: newRestaurant.branch_id ? parseInt(newRestaurant.branch_id) : null
      };

      // Add admin-specific fields
      if (adminAction === 'create') {
        restaurantData.adminEmail = newAdminData.email;
        restaurantData.adminUsername = newAdminData.username;
        restaurantData.adminFullName = newAdminData.fullName;
        restaurantData.adminPhone = newAdminData.phone || undefined;
      } else if (adminAction === 'assign') {
        if (selectedAdmin.assigned) {
          // 이미 다른 매장이 있는 계정 — 소속은 그대로, 이 매장 관리자 권한만(SA 바로 · 그 외 초대 후 본인 수락)
          restaurantData.adminAction = 'invite';
          restaurantData.adminEmail = selectedAdmin.email;
        } else {
          restaurantData.adminUserId = parseInt(selectedAdmin.id.toString());
        }
      }

      const token = getAuthToken();
      const response = await fetch('/api/restaurants', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(restaurantData)
      });
      
      if (response.ok) {
        const result = await response.json();
        if (result.adminInvite?.status === 'failed') window.alert(t('admin:restaurantsPage.inviteFailed', { message: result.adminInvite.message || '' }));
        else if (result.adminInvite?.status === 'invited') window.alert(t('admin:restaurantsPage.inviteSent', { email: result.adminInvite.email || '' }));

        // Show generated password if admin was created
        if (result.generatedPassword) {
          setSuccessMessage(t('admin:restaurantsPage.adminCreated'));
          setSuccessPassword(result.generatedPassword);
          setPasswordCopied(false);
          setShowSuccessModal(true);
        }
        
        // Refresh the restaurants list using same API as initial load
        const token2 = getAuthToken();
        const fetchResponse = await fetch(`/api/restaurants`, {
          headers: { 'Authorization': `Bearer ${token2}` }
        });
        if (fetchResponse.ok) {
          const data = await fetchResponse.json();
          const transformedRestaurants: Restaurant[] = data.map((restaurant: any) => ({
            id: restaurant.id.toString(),
            name: restaurant.name,
            branchName: restaurant.branch_name || '',
            location: restaurant.address || restaurant.location || 'No address provided',
            address: restaurant.address || restaurant.location || 'No address provided',
            phone: restaurant.phone || 'No phone provided',
            email: restaurant.email || 'No email provided',
            brandId: restaurant.admin_id?.toString() || '',
            brandName: restaurant.admin_name || '',
            cuisine: restaurant.cuisine || 'Various',
            status: restaurant.status,
            plan: (restaurant.planType || restaurant.plan_type)?.toLowerCase().replace(' plan', '') as 'basic' | 'professional' | 'enterprise' || 'basic',
            todaySales: parseFloat(restaurant.todaySales) || 0,
            todayOrders: parseInt(restaurant.todayOrders) || 0,
            staffCount: parseInt(restaurant.staffCount) || 0,
            rating: 4.5,
            createdAt: new Date(restaurant.createdAt).toISOString().split('T')[0],
            lastOrder: 'No orders yet',
            monthlyFee: parseFloat(restaurant.planAmount || restaurant.plan_amount) || 29,
            nextPayment: (restaurant.subscriptionEnd || restaurant.subscription_end) ?
              new Date(restaurant.subscriptionEnd || restaurant.subscription_end).toISOString().split('T')[0] :
              new Date(Date.now() + 30*24*60*60*1000).toISOString().split('T')[0],
            brand_id: restaurant.brand_id || null,
            foodcourt_id: restaurant.foodcourt_id || null,
            branch_id: restaurant.branch_id || null,
            branch: restaurant.branch || null,
            payment_model: restaurant.payment_model || 'restaurant',
            contract_summary: restaurant.contract_summary || null,
            brand_billing_terms: restaurant.brand_billing_terms ?? null,
            foodcourt_billing_terms: restaurant.foodcourt_billing_terms ?? null
          } as any));
          setRestaurants(transformedRestaurants);
        }

        setShowAddModal(false);

        // Reset form
        setNewRestaurant({
          name: '',
          branchName: '',
          managerId: '',
          email: '',
          phone: '',
          address: '',
          addressLine2: '',
          city: '',
          state: '',
          postalCode: '',
          country: 'MY',
          businessRegistration: '',
          taxId: '',
          cuisine: '',
          planType: 'Basic Plan',
          planAmount: '29.00',
          currency: 'MYR',
          status: 'active',
          billingCycle: 'monthly',
          paymentModel: 'manager',
          subscriptionStart: '',
          subscriptionEnd: '',
          autoRenew: true,
          enableTrial: false,
          brand_id: '',
          foodcourt_id: '',
          branch_id: ''
        });
        setAdminAction('create');
        setNewAdminData({ fullName: '', email: '', username: '', phone: '' });
        setSelectedAdmin(null);
        setAdminCandidates([]);
        setAdminSearchQuery('');
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
        console.error('Failed to create restaurant:', errorData);
        let errorMsg = 'Please try again.';
        if (typeof errorData.error === 'string') errorMsg = errorData.error;
        else if (errorData.error?.message) {
          errorMsg = errorData.error.message;
          if (errorData.error.details?.length) errorMsg += ': ' + errorData.error.details.map((d: any) => d.message).join(', ');
        } else if (errorData.message) errorMsg = errorData.message;
        setFormError(t('admin:restaurantsPage.errCreateFailed', { message: errorMsg }));
      }
    } catch (error) {
      console.error('Error creating restaurant:', error);
      setFormError(t('admin:restaurantsPage.errCreate'));
    }
  };

  const handleExportData = () => {
    const exportData = {
      exportDate: new Date().toISOString(),
      totalRestaurants: restaurants.length,
      manager: user?.name,
      restaurants: restaurants.map(restaurant => ({
        name: restaurant.name,
        location: restaurant.location,
        status: restaurant.status,
        plan: restaurant.plan,
        todaySales: restaurant.todaySales,
        todayOrders: restaurant.todayOrders,
        staffCount: restaurant.staffCount,
        rating: restaurant.rating,
        monthlyFee: restaurant.monthlyFee
      }))
    };

    const dataStr = JSON.stringify(exportData, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `restaurants-export-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleRestaurantClick = (restaurantId: string, restaurantName: string) => {
    // Navigate based on user role - go to sales report with restaurant filter
    if (user?.role === 'Brand General') {
      navigate(`/pos/brand/general/performance/stores?tab=sales&restaurantId=${restaurantId}&restaurantName=${encodeURIComponent(restaurantName)}`);
    } else {
      // Manager roles go to manager reports
      navigate(`/pos/manager/reports?tab=sales&restaurantId=${restaurantId}&restaurantName=${encodeURIComponent(restaurantName)}`);
    }
  };

  const handleEditRestaurant = async (e: React.MouseEvent, restaurant: Restaurant) => {
    e.stopPropagation();
    setFormError('');

    // Phase B: fetch fresh /:id to pull pending_* fields + contract_summary + entity_plan_summary
    // (the list endpoint doesn't include these) so the edit modal can show the Franchise section
    // and any scheduled plan change.
    let augmented: any = restaurant;
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/restaurants/${restaurant.id}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (r.ok) {
        const detail = await r.json();
        augmented = { ...restaurant, ...detail };
      }
    } catch { /* non-critical, fall back to list data */ }
    setEditingRestaurant(augmented);

    const paymentModelValue = (restaurant as any).payment_model;
    const mappedPaymentModel = paymentModelValue === 'brand_manager' ? 'manager' :
                               paymentModelValue === 'restaurant' ? 'restaurant' : 'manager';

    setNewRestaurant({
      name: restaurant.name,
      branchName: (restaurant as any).branch_name || (restaurant as any).branchName || '',
      managerId: '',
      email: restaurant.email,
      phone: restaurant.phone,
      address: restaurant.address,
      addressLine2: (restaurant as any).address_line_2 || (restaurant as any).addressLine2 || '',
      city: (restaurant as any).city || '',
      state: (restaurant as any).state || '',
      postalCode: (restaurant as any).postal_code || (restaurant as any).postalCode || '',
      country: (restaurant as any).country || 'MY',
      businessRegistration: (restaurant as any).businessRegistration || '',
      taxId: (restaurant as any).taxId || '',
      cuisine: restaurant.cuisine,
      planType: restaurant.plan === 'basic' ? 'Basic Plan' : restaurant.plan === 'professional' ? 'Professional Plan' : 'Enterprise Plan',
      planAmount: restaurant.monthlyFee?.toString() || '29.00',
      currency: (restaurant as any).currency || 'MYR',
      status: restaurant.status || 'active',
      billingCycle: (restaurant as any).billing_cycle || (restaurant as any).billingCycle || 'monthly',
      paymentModel: mappedPaymentModel,
      subscriptionStart: '',
      subscriptionEnd: '',
      autoRenew: true,
      enableTrial: false,
      brand_id: (restaurant as any).brand_id ? (restaurant as any).brand_id.toString() : '',
      foodcourt_id: (restaurant as any).foodcourt_id ? (restaurant as any).foodcourt_id.toString() : '',
      branch_id: (restaurant as any).branch_id ? (restaurant as any).branch_id.toString() : ''
    });
    setShowEditModal(true);
  };

  // Phase B helpers: refresh edit modal with fresh /:id data (after link/unlink operations)
  const refreshEditingRestaurant = async () => {
    if (!editingRestaurant) return;
    const token = getAuthToken();
    const r = await fetch(`/api/restaurants/${editingRestaurant.id}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (r.ok) {
      const detail = await r.json();
      setEditingRestaurant({ ...editingRestaurant, ...detail } as any);
    }
  };

  // Resolve brand_id for picker fetches.
  // For Brand General, the plans/contracts listed in the picker should come from the user's
  // own brand (JWT) — not from the restaurant's brand_id. The restaurant's brand linkage is
  // separate metadata and shouldn't block linking a plan from the Brand General's own catalog.
  // Fallback order: user.brand_id → form dropdown → restaurant's saved brand_id.
  const getCurrentBrandId = (): number | null => {
    if (user?.brand_id) return Number(user.brand_id);
    const formVal = newRestaurant?.brand_id;
    if (formVal !== undefined && formVal !== '' && formVal !== null) {
      const n = Number(formVal);
      if (!isNaN(n) && n > 0) return n;
    }
    const saved = (editingRestaurant as any)?.brand_id;
    return saved ? Number(saved) : null;
  };

  const openContractPicker = async () => {
    if (!editingRestaurant) return;
    setPickerSearch('');
    setPickerError(null);
    setAvailableContracts(null); // reset to show Loading state
    setShowContractPicker(true);
    const brandId = getCurrentBrandId();
    if (!brandId) {
      setAvailableContracts([]);
      setPickerError('Could not determine brand context. Please re-login.');
      return;
    }
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/contracts?entity_type=brand&entity_id=${brandId}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!r.ok) {
        setAvailableContracts([]);
        setPickerError(`Load failed: HTTP ${r.status}`);
        return;
      }
      const j = await r.json();
      const arr = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
      setAvailableContracts(arr);
    } catch (e: any) {
      setAvailableContracts([]);
      setPickerError(e?.message || 'Network error');
    }
  };

  const openBrandPlanPicker = async () => {
    if (!editingRestaurant) return;
    setPickerSearch('');
    setPickerError(null);
    setAvailableBrandPlans(null); // reset to show Loading state
    setShowPlanPicker(true);
    const brandId = getCurrentBrandId();
    if (!brandId) {
      setAvailableBrandPlans([]);
      setPickerError('Could not determine brand context. Please re-login.');
      return;
    }
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/brands/${brandId}/plans`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!r.ok) {
        setAvailableBrandPlans([]);
        setPickerError(`Load failed: HTTP ${r.status}`);
        return;
      }
      const j = await r.json();
      const arr = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
      setAvailableBrandPlans(arr.filter((p: any) => p.is_active !== false));
    } catch (e: any) {
      setAvailableBrandPlans([]);
      setPickerError(e?.message || 'Network error');
    }
  };

  const handleLinkContract = async (contractId: number) => {
    if (!editingRestaurant) return;
    setPickerSubmitting(true);
    setSubmittingId(contractId);
    setPickerError(null);
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/contracts/${contractId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ restaurant_id: editingRestaurant.id })
      });
      if (r.ok) {
        setShowContractPicker(false);
        setAvailableContracts(null); // force refetch next open
        await refreshEditingRestaurant();
      } else {
        const err = await r.json().catch(() => ({}));
        setPickerError(err.message || err.error || 'Failed to link contract');
      }
    } catch (e: any) {
      setPickerError(e?.message || 'Network error');
    } finally {
      setPickerSubmitting(false);
      setSubmittingId(null);
    }
  };

  const handleLinkBrandPlan = async (planId: number) => {
    if (!editingRestaurant) return;
    setPickerSubmitting(true);
    setSubmittingId(planId);
    setPickerError(null);
    try {
      const token = getAuthToken();
      const brandId = getCurrentBrandId();
      if (!brandId) {
        setPickerError('Could not determine brand context. Please re-login.');
        setPickerSubmitting(false);
        setSubmittingId(null);
        return;
      }
      const r = await fetch(`/api/brands/${brandId}/plans/${planId}/restaurants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ restaurant_ids: [editingRestaurant.id] })
      });
      if (r.ok) {
        setShowPlanPicker(false);
        setAvailableBrandPlans(null);
        await refreshEditingRestaurant();
      } else {
        const err = await r.json().catch(() => ({}));
        setPickerError(err.message || err.error || 'Failed to link plan');
      }
    } catch (e: any) {
      setPickerError(e?.message || 'Network error');
    } finally {
      setPickerSubmitting(false);
      setSubmittingId(null);
    }
  };

  // Resolve foodcourt_id for Foodcourt General picker fetches.
  const getCurrentFoodcourtId = (): number | null => {
    if (user?.foodcourt_id) return Number(user.foodcourt_id);
    const saved = (editingRestaurant as any)?.foodcourt_id;
    return saved ? Number(saved) : null;
  };

  const openTenancyContractPicker = async () => {
    if (!editingRestaurant) return;
    setPickerSearch('');
    setPickerError(null);
    setAvailableTenancyContracts(null);
    setShowTenancyPicker(true);
    const fcId = getCurrentFoodcourtId();
    if (!fcId) {
      setAvailableTenancyContracts([]);
      setPickerError('Could not determine foodcourt context. Please re-login.');
      return;
    }
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/contracts?entity_type=foodcourt&entity_id=${fcId}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!r.ok) {
        setAvailableTenancyContracts([]);
        setPickerError(`Load failed: HTTP ${r.status}`);
        return;
      }
      const j = await r.json();
      const arr = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
      setAvailableTenancyContracts(arr);
    } catch (e: any) {
      setAvailableTenancyContracts([]);
      setPickerError(e?.message || 'Network error');
    }
  };

  const openFoodcourtPlanPicker = async () => {
    if (!editingRestaurant) return;
    setPickerSearch('');
    setPickerError(null);
    setAvailableFoodcourtPlans(null);
    setShowFoodcourtPlanPicker(true);
    const fcId = getCurrentFoodcourtId();
    if (!fcId) {
      setAvailableFoodcourtPlans([]);
      setPickerError('Could not determine foodcourt context. Please re-login.');
      return;
    }
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/foodcourts/${fcId}/plans`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!r.ok) {
        setAvailableFoodcourtPlans([]);
        setPickerError(`Load failed: HTTP ${r.status}`);
        return;
      }
      const j = await r.json();
      const arr = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
      setAvailableFoodcourtPlans(arr.filter((p: any) => p.is_active !== false));
    } catch (e: any) {
      setAvailableFoodcourtPlans([]);
      setPickerError(e?.message || 'Network error');
    }
  };

  const handleLinkTenancyContract = async (contractId: number) => {
    if (!editingRestaurant) return;
    setPickerSubmitting(true);
    setSubmittingId(contractId);
    setPickerError(null);
    try {
      const token = getAuthToken();
      const r = await fetch(`/api/contracts/${contractId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ restaurant_id: editingRestaurant.id })
      });
      if (r.ok) {
        setShowTenancyPicker(false);
        setAvailableTenancyContracts(null);
        await refreshEditingRestaurant();
      } else {
        const err = await r.json().catch(() => ({}));
        setPickerError(err.message || err.error || 'Failed to link contract');
      }
    } catch (e: any) {
      setPickerError(e?.message || 'Network error');
    } finally {
      setPickerSubmitting(false);
      setSubmittingId(null);
    }
  };

  const handleLinkFoodcourtPlan = async (planId: number) => {
    if (!editingRestaurant) return;
    setPickerSubmitting(true);
    setSubmittingId(planId);
    setPickerError(null);
    try {
      const token = getAuthToken();
      const fcId = getCurrentFoodcourtId();
      if (!fcId) {
        setPickerError('Could not determine foodcourt context. Please re-login.');
        setPickerSubmitting(false);
        setSubmittingId(null);
        return;
      }
      const r = await fetch(`/api/foodcourts/${fcId}/plans/${planId}/restaurants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ restaurant_ids: [editingRestaurant.id] })
      });
      if (r.ok) {
        setShowFoodcourtPlanPicker(false);
        setAvailableFoodcourtPlans(null);
        await refreshEditingRestaurant();
      } else {
        const err = await r.json().catch(() => ({}));
        setPickerError(err.message || err.error || 'Failed to link plan');
      }
    } catch (e: any) {
      setPickerError(e?.message || 'Network error');
    } finally {
      setPickerSubmitting(false);
      setSubmittingId(null);
    }
  };

  const handleUpdateRestaurant = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (editingRestaurant) {
      try {
        const token = getAuthToken();
        const updateData: any = {
          name: newRestaurant.name,
          branch_name: newRestaurant.branchName || null,
          email: newRestaurant.email,
          phone: newRestaurant.phone,
          address: newRestaurant.address,
          address_line_2: (newRestaurant as any).addressLine2 || null,
          city: newRestaurant.city,
          state: newRestaurant.state,
          postal_code: newRestaurant.postalCode,
          country: newRestaurant.country,
          business_registration: newRestaurant.businessRegistration || undefined,
          tax_id: newRestaurant.taxId || undefined,
          cuisine: newRestaurant.cuisine,
          currency: newRestaurant.currency,
          // 안드로이드 앱(Play) 안에서는 요금제 칸을 그리지 않으므로 보내지도 않는다 — 서버는 빠진 칸을 그대로 둔다
          //   (routes/restaurants-crud.js PUT /:id «!== undefined» 일 때만 바꿈). 매장 이름만 고쳐도 요금제가 바뀌지 않게 (2026-11-18)
          ...(playApp ? {} : {
            plan_type: newRestaurant.planType,
            plan_amount: parseFloat(newRestaurant.planAmount),
            billing_cycle: newRestaurant.billingCycle,
            payment_model: newRestaurant.paymentModel === 'manager'
              ? (user?.role === 'Foodcourt General' || user?.role === 'Foodcourt Manager' ? 'foodcourt_manager' : 'brand_manager')
              : 'restaurant',
          }),
          // Allow Brand/Foodcourt General to relink restaurant
          ...(user?.role === 'Brand General' ? { brand_id: newRestaurant.brand_id ? parseInt(newRestaurant.brand_id) : null } : {}),
          ...(user?.role === 'Foodcourt General' ? {
            foodcourt_id: newRestaurant.foodcourt_id ? parseInt(newRestaurant.foodcourt_id) : null,
            branch_id: newRestaurant.branch_id ? parseInt(newRestaurant.branch_id) : null
          } : {})
        };

        const response = await fetch(`/api/restaurants/${editingRestaurant.id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(updateData)
        });

        if (response.ok) {
          // Update local state
          const updatedRestaurants = restaurants.map(rest =>
            rest.id === editingRestaurant.id
              ? {
                  ...rest,
                  name: newRestaurant.name,
                  branchName: newRestaurant.branchName,
                  email: newRestaurant.email,
                  phone: newRestaurant.phone,
                  address: newRestaurant.address,
                  location: newRestaurant.address,
                  cuisine: newRestaurant.cuisine,
                  status: newRestaurant.status as 'active' | 'trial' | 'expired' | 'suspended' | 'cancelled',
                  plan: newRestaurant.planType.toLowerCase().replace(' plan', '') as 'basic' | 'professional' | 'enterprise',
                  monthlyFee: parseFloat(newRestaurant.planAmount),
                  payment_model: newRestaurant.paymentModel === 'manager'
                    ? (user?.role === 'Foodcourt General' || user?.role === 'Foodcourt Manager' ? 'foodcourt_manager' : 'brand_manager')
                    : 'restaurant'
                }
              : rest
          );
          setRestaurants(updatedRestaurants);
          setShowEditModal(false);
          setEditingRestaurant(null);
          setNewRestaurant({
            name: '',
            branchName: '',
            managerId: '',
            email: '',
            phone: '',
            address: '',
            addressLine2: '',
            city: '',
            state: '',
            postalCode: '',
            country: 'MY',
            businessRegistration: '',
            taxId: '',
            cuisine: '',
            planType: 'Basic Plan',
            planAmount: '29.00',
            status: 'active',
            billingCycle: 'monthly',
            paymentModel: 'manager',
            subscriptionStart: '',
            subscriptionEnd: '',
            autoRenew: true,
            currency: '',
            enableTrial: false,
            brand_id: '',
            foodcourt_id: '',
            branch_id: ''
          });
        } else {
          const errorText = await response.text();
          console.error('Failed to update restaurant:', errorText);
          setFormError(t('admin:restaurantsPage.errUpdate'));
        }
      } catch (error) {
        console.error('Error updating restaurant:', error);
        setFormError(t('admin:restaurantsPage.errUpdate'));
      }
    }
  };

  const handleDeleteRestaurant = (e: React.MouseEvent, restaurant: Restaurant) => {
    e.stopPropagation();
    setRestaurantToDelete(restaurant);
    setShowDeleteModal(true);
  };

  const confirmDeleteRestaurant = async () => {
    if (!restaurantToDelete) return;

    try {
      const token = getAuthToken();
      const response = await fetch(`/api/restaurants/${restaurantToDelete.id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        setRestaurants(restaurants.filter(r => r.id !== restaurantToDelete.id));
        setShowDeleteModal(false);
        setRestaurantToDelete(null);
      } else {
        console.error('Failed to delete restaurant');
      }
    } catch (error) {
      console.error('Error deleting restaurant:', error);
    }
  };

  const handleViewReports = (e: React.MouseEvent, restaurant: Restaurant) => {
    e.stopPropagation();
    // Navigate to reports with restaurant filter - same as card click
    if (user?.role === 'Brand General') {
      navigate(`/pos/brand/general/performance/stores?tab=sales&restaurantId=${restaurant.id}&restaurantName=${encodeURIComponent(restaurant.name)}`);
    } else {
      navigate(`/pos/manager/reports?tab=sales&restaurantId=${restaurant.id}&restaurantName=${encodeURIComponent(restaurant.name)}`);
    }
  };

  return (
    <>
      <Container>
        <Header>
          <Title>{t('admin:restaurantsPage.restaurants')}</Title>
          <ActionSection>
            <Button variant="secondary" onClick={handleExportData}>{t('admin:restaurantsPage.exportData')}</Button>
            {/* 안드로이드 앱(Play) 안: 새 매장 만들기(요금제 고르기 포함) 숨김 (2026-11-18 · utils/playApp) */}
            {!playApp && (canWrite && <Button variant="primary" onClick={handleAddRestaurant}>{t('admin:restaurantsPage.addRestaurant')}</Button>)}
          </ActionSection>
        </Header>
        
        <Content>
          <StatsGrid>
            <StatCard color="#059669">
              <StatValue>{totalRestaurants}</StatValue>
              <StatLabel>{t('admin:restaurantsPage.totalRestaurants')}</StatLabel>
              <StatTrend trend="up">{t('admin:restaurantsPage.trendThisMonth', { count: 1 })}</StatTrend>
            </StatCard>
            <StatCard color="#2563EB">
              <StatValue>{activeRestaurants}</StatValue>
              <StatLabel>{t('admin:restaurantsPage.activeRestaurants')}</StatLabel>
              <StatTrend trend="up">{t('admin:restaurantsPage.trendOperational', { pct: Math.round((activeRestaurants/totalRestaurants)*100) })}</StatTrend>
            </StatCard>
            <StatCard color="#7C3AED">
              <StatValue>{formatCurrency(totalSales, selectedCurrency)}</StatValue>
              <StatLabel>{t('admin:restaurantsPage.todaysTotalSales')}</StatLabel>
              <StatTrend trend="up">{t('admin:restaurantsPage.trendVsYesterday', { pct: '+24%' })}</StatTrend>
            </StatCard>
            <StatCard color="#DC2626">
              <StatValue>{totalOrders}</StatValue>
              <StatLabel>{t('admin:restaurantsPage.todaysOrders')}</StatLabel>
              <StatTrend trend="up">{t('admin:restaurantsPage.trendVsYesterday', { pct: '+18%' })}</StatTrend>
            </StatCard>
          </StatsGrid>

          <PageFilterWrapper>
            <DropdownContainer>
              <DropdownInput
                type="text"
                placeholder={t('common:ui.managerRestaurants.searchBrandsPh')}
                value={filterBrandSearchQuery}
                onChange={(e) => handleFilterBrandSearch(e.target.value)}
                onFocus={() => {
                  setShowFilterBrandDropdown(true);
                  if (filterBrandSearchQuery.length === 0) {
                    setFilteredFilterBrands(brands.slice(0, 10));
                  }
                }}
                onBlur={() => setTimeout(() => setShowFilterBrandDropdown(false), 200)}
              />
              {filterBrand !== 'all' && filterBrandSearchQuery && (
                <ClearButton onClick={handleFilterBrandClear}>
                  ×
                </ClearButton>
              )}
              <DropdownMenu show={showFilterBrandDropdown}>
                <DropdownItem onClick={() => {
                  setFilterBrand('all');
                  setFilterBrandSearchQuery('');
                  setShowFilterBrandDropdown(false);
                  navigate('/pos/manager/restaurants', { replace: true });
                }}>
                  <ItemName>{t('admin:restaurantsPage.allBrands')}</ItemName>
                  <ItemDetails>{t('admin:restaurantsPage.showAllRestaurants')}</ItemDetails>
                </DropdownItem>
                {filteredFilterBrands.map(brand => (
                  <DropdownItem
                    key={brand.id}
                    onClick={() => handleFilterBrandSelect(brand)}
                  >
                    <ItemName>{brand.name}</ItemName>
                    <ItemDetails>{brand.code} • {brand.currency}</ItemDetails>
                  </DropdownItem>
                ))}
              </DropdownMenu>
            </DropdownContainer>
            <PageFilterSelect value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="all">{t('admin:restaurantsPage.allStatus')}</option>
              <option value="active">{t('admin:restaurantsPage.active')}</option>
              <option value="trial">{t('admin:restaurantsPage.trial')}</option>
              <option value="expired">{t('admin:restaurantsPage.expired')}</option>
              <option value="suspended">{t('admin:restaurantsPage.suspended')}</option>
              <option value="cancelled">{t('admin:restaurantsPage.cancelled')}</option>
            </PageFilterSelect>
            <PageSearchInput
              placeholder={t('common:ui.managerRestaurants.searchRestaurantsPh')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </PageFilterWrapper>

          <RestaurantGrid>
            {filteredRestaurants.map(restaurant => (
              <RestaurantCard key={restaurant.id} onClick={() => handleRestaurantClick(restaurant.id, restaurant.name)}>
                <RestaurantHeader>
                  <RestaurantInfo>
                    <RestaurantName>{restaurant.name} {restaurant.branchName && <BranchBadge>{restaurant.branchName}</BranchBadge>}{restaurant.currency && <span style={{ fontSize: '11px', fontWeight: 500, color: '#635BFF', background: '#F0EDFF', padding: '1px 6px', borderRadius: '4px', marginLeft: '6px', verticalAlign: 'middle' }}>{getCurrencySymbol(restaurant.currency)}</span>}</RestaurantName>
                    {restaurant.brand_id && (
                      <RestaurantMeta style={{ fontWeight: '600', color: '#635BFF' }}>
                        {brands.find(b => b.id === restaurant.brand_id)?.name || t('common:label.brand')}
                      </RestaurantMeta>
                    )}
                    <RestaurantMeta>{restaurant.location} • {restaurant.cuisine === 'Various' ? t('admin:restaurantsPage.variousCuisine') : restaurant.cuisine}</RestaurantMeta>
                  </RestaurantInfo>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                    <div>
                      <StatusBadge status={restaurant.status}>
                        {statusLabel(t, restaurant.status)}
                      </StatusBadge>
                      <PlanBadge plan={restaurant.plan}>
                        {restaurant.plan}
                      </PlanBadge>
                      {(restaurant as any).contract_summary && CONTRACT_STAGE_PALETTE[(restaurant as any).contract_summary.stage] && (
                        <ContractBadge
                          $bg={CONTRACT_STAGE_PALETTE[(restaurant as any).contract_summary.stage].bg}
                          $text={CONTRACT_STAGE_PALETTE[(restaurant as any).contract_summary.stage].text}
                        >
                          {t(`contract:stages.${(restaurant as any).contract_summary.stage}`, { defaultValue: CONTRACT_STAGE_PALETTE[(restaurant as any).contract_summary.stage].label })}
                        </ContractBadge>
                      )}
                    </div>
                    {(restaurant as any).contract_summary && (
                      <ContractMeta>
                        <span className="num">{(restaurant as any).contract_summary.contract_number || `#${(restaurant as any).contract_summary.id}`}</span>
                        {(restaurant as any).contract_summary.end_date && (
                          <> · {t('admin:restaurantsPage.contractUntil', { date: new Date((restaurant as any).contract_summary.end_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }) })}</>
                        )}
                      </ContractMeta>
                    )}
                  </div>
                </RestaurantHeader>

                <RatingContainer>
                  {renderStars(restaurant.rating)}
                  <span style={{ fontSize: '12px', color: '#4B5563', marginLeft: '4px' }}>
                    {restaurant.rating} • {t('admin:restaurantsPage.lastOrder', { value: restaurant.lastOrder === 'No orders yet' ? t('admin:restaurantsPage.noOrdersYet') : restaurant.lastOrder })}
                  </span>
                </RatingContainer>

                <MetricsGrid>
                  <Metric>
                    <MetricValue>{formatCurrency(restaurant.todaySales, selectedCurrency)}</MetricValue>
                    <MetricLabel>{t('admin:restaurantsPage.todaysSales')}</MetricLabel>
                  </Metric>
                  <Metric>
                    <MetricValue>{restaurant.todayOrders}</MetricValue>
                    <MetricLabel>{t('admin:restaurantsPage.orders')}</MetricLabel>
                  </Metric>
                  <Metric>
                    <MetricValue>{restaurant.staffCount}</MetricValue>
                    <MetricLabel>{t('admin:restaurantsPage.staff')}</MetricLabel>
                  </Metric>
                </MetricsGrid>

                {showBillingFeature && (
                  ((billingEntityType === 'brand' && restaurant.brand_id) ||
                   (billingEntityType === 'foodcourt' && restaurant.foodcourt_id)) && (
                  <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    padding: '8px 0', marginTop: 8, marginBottom: 4,
                    borderTop: '1px dashed #F1F5F9'
                  }}>
                    <div style={{ fontSize: 12, color: '#4B5563' }}>
                      {t('billing:column.title', 'Trade Billing')}
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#0A2540' }}>
                      {formatTermsSummary(billingTermsOf(restaurant))}
                    </div>
                  </div>
                ))}

                <ActionButtons>
                  {canWrite && (<ActionButton onClick={(e) => handleEditRestaurant(e, restaurant)}>{t('admin:restaurantsPage.edit')}</ActionButton>)}
                  {showBillingFeature && (
                    ((billingEntityType === 'brand' && restaurant.brand_id) ||
                     (billingEntityType === 'foodcourt' && restaurant.foodcourt_id)) && (
                    canWrite && <ActionButton onClick={(e) => { e.stopPropagation(); setBillingModalRestaurant(restaurant); }}>
                      {t('billing:column.editAction', 'Billing')}
                    </ActionButton>
                  ))}
                  <ActionButton onClick={(e) => handleViewReports(e, restaurant)}>{t('admin:restaurantsPage.viewReports')}</ActionButton>
                  {canWrite && (<ActionButton onClick={(e) => handleDeleteRestaurant(e, restaurant)} style={{ color: '#DC2626', borderColor: '#FEE2E2' }}>{t('admin:restaurantsPage.delete')}</ActionButton>)}
                </ActionButtons>
              </RestaurantCard>
            ))}
          </RestaurantGrid>
        </Content>
      </Container>

      {/* BG/FG → Restaurant trade billing terms modal */}
      <BillingTermsModal
        open={!!billingModalRestaurant}
        onClose={() => setBillingModalRestaurant(null)}
        entityType={billingEntityType}
        restaurantId={billingModalRestaurant?.id ?? null}
        restaurantName={billingModalRestaurant?.name}
        currentTerms={billingModalRestaurant ? billingTermsOf(billingModalRestaurant) : null}
        onSaved={handleBillingSaved}
      />

      {/* Add Restaurant Modal */}
      {showAddModal && (
                <CommonModal isOpen={true} onClose={() => setShowAddModal(false)} title={t('admin:restaurantsPage.addNewRestaurantTitle')} footer={<>{formError && ( <div style={{width: '100%', padding: '10px 16px', marginBottom: '8px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', color: '#DC2626', fontSize: '13px', lineHeight: '1.5'}}> {formError} </div> )} <ThemedButton variant="cancel" onClick={() => { setShowAddModal(false); setFormError(''); }}>{t('admin:restaurantsPage.cancel')}</ThemedButton><ThemedButton variant="primary" onClick={handleSubmitNewRestaurant}>{t('admin:restaurantsPage.addRestaurant')}</ThemedButton></>}>

              <FormGrid>
                {/* Brand link selector — Brand General manages multiple brands so must pick one */}
                {user?.role === 'Brand General' && (
                  <FormGroup style={{gridColumn: '1 / -1'}}>
                    <FormLabel>{t('admin:restaurantsPage.linkToBrand')} *</FormLabel>
                    <select
                      value={newRestaurant.brand_id}
                      onChange={(e) => setNewRestaurant({...newRestaurant, brand_id: e.target.value})}
                      style={{width: '100%', padding: '10px 12px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: '#fff'}}
                    >
                      <option value="">{t('admin:restaurantsPage.selectBrand')}</option>
                      {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </FormGroup>
                )}

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <FormLabel>{t('admin:restaurantsPage.restaurantName')} *</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('common:ui.managerRestaurants.namePh')}
                    value={newRestaurant.name}
                    onChange={(e) => setNewRestaurant({...newRestaurant, name: e.target.value})}
                  />
                </FormGroup>

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <FormLabel>{t('admin:restaurantsPage.branchName')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.branchNamePh')}
                    value={newRestaurant.branchName}
                    onChange={(e) => setNewRestaurant({...newRestaurant, branchName: e.target.value})}
                  />
                </FormGroup>

                {/* Restaurant Admin Section */}
                <div style={{gridColumn: '1 / -1', marginTop: '8px', marginBottom: '4px'}}>
                  <h3 style={{margin: 0, fontSize: '16px', fontWeight: '600', color: '#0A2540', borderBottom: '2px solid #635BFF', paddingBottom: '8px'}}>
                    {t('admin:restaurantsPage.restaurantAdmin')} *
                  </h3>
                  <div style={{display: 'flex', gap: '16px', marginTop: '12px'}}>
                    <label style={{
                      display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer',
                      padding: '8px 16px', borderRadius: '8px',
                      background: adminAction === 'create' ? '#F0EFFF' : '#F9FAFB',
                      border: adminAction === 'create' ? '2px solid #635BFF' : '2px solid #C7CED6'
                    }}>
                      <input type="radio" name="adminActionMgr" checked={adminAction === 'create'}
                        onChange={() => { setAdminAction('create'); setSelectedAdmin(null); }}
                        style={{ accentColor: '#635BFF' }} />
                      <span style={{fontSize: '14px', fontWeight: '500', color: '#1F2937'}}>{t('admin:restaurantsPage.createNewAccount')}</span>
                    </label>
                    <label style={{
                      display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer',
                      padding: '8px 16px', borderRadius: '8px',
                      background: adminAction === 'assign' ? '#F0EFFF' : '#F9FAFB',
                      border: adminAction === 'assign' ? '2px solid #635BFF' : '2px solid #C7CED6'
                    }}>
                      <input type="radio" name="adminActionMgr" checked={adminAction === 'assign'}
                        onChange={() => { setAdminAction('assign'); setNewAdminData({ fullName: '', email: '', username: '', phone: '' }); }}
                        style={{ accentColor: '#635BFF' }} />
                      <span style={{fontSize: '14px', fontWeight: '500', color: '#1F2937'}}>{t('admin:restaurantsPage.selectExistingUser')}</span>
                    </label>
                  </div>
                </div>

                {adminAction === 'create' ? (
                  <>
                    <FormGroup>
                      <FormLabel>{t('admin:restaurantsPage.adminFullName')} *</FormLabel>
                      <FormInput type="text" placeholder={t('admin:restaurantsPage.adminFullNamePh')}
                        value={newAdminData.fullName}
                        onChange={(e) => setNewAdminData({...newAdminData, fullName: e.target.value})} />
                    </FormGroup>
                    <FormGroup>
                      <FormLabel>{t('admin:restaurantsPage.adminEmail')} *</FormLabel>
                      <FormInput type="email" placeholder="admin@restaurant.com"
                        value={newAdminData.email}
                        onChange={(e) => setNewAdminData({...newAdminData, email: e.target.value})} />
                    </FormGroup>
                    <FormGroup>
                      <FormLabel>{t('admin:restaurantsPage.adminUsername')} *</FormLabel>
                      <FormInput type="text" placeholder={t('admin:restaurantsPage.adminUsernamePh')}
                        value={newAdminData.username}
                        onChange={(e) => setNewAdminData({...newAdminData, username: e.target.value})} />
                    </FormGroup>
                    <FormGroup style={{gridColumn: '1 / -1'}}>
                      <FormLabel>{t('admin:restaurantsPage.adminPhone')}</FormLabel>
                      <PhoneInput
                        value={newAdminData.phone}
                        onChange={(value) => setNewAdminData({...newAdminData, phone: value})}
                        defaultCountry={newRestaurant.country}
                      />
                    </FormGroup>
                  </>
                ) : (
                  <FormGroup style={{ position: 'relative', gridColumn: '1 / -1', zIndex: 100 }}>
                    <FormLabel>{t('admin:restaurantsPage.searchAndSelectAnExistingUser')}</FormLabel>
                    <DropdownContainer style={{ flex: 'none' }}>{/* 툴바용 flex-basis 180px 가 세로 칸에서 빈칸이 되던 것 (2026-11-30) */}
                      {/* 브랜드 총괄은 이름 일부로 내 브랜드 매니저를 찾는다(Fable 2026-11-30 §2-3) — 그래서 email 칸이 아님 */}
                      <DropdownInput type={isBrandGeneral ? 'text' : 'email'}
                        placeholder={isBrandGeneral ? t('admin:restaurantsPage.brandSearchHint') : t('admin:restaurantsPage.emailOnlyPlaceholder')}
                        value={adminSearchQuery}
                        onChange={(e) => handleAdminSearch(e.target.value)}
                        onFocus={() => handleAdminSearch(adminSearchQuery)}
                        onBlur={() => setTimeout(() => setShowAdminDropdown(false), 200)} />
                      <DropdownMenu show={showAdminDropdown}>
                        {adminCandidates.length === 0 ? (
                          <div style={{padding: '12px 16px', color: '#4B5563', fontSize: '13px'}}>
                            {adminSearchQuery.length > 0 ? t('admin:restaurantsPage.emailOnlyEmpty') : t('admin:restaurantsPage.emailOnlyHint')}
                          </div>
                        ) : (
                          adminCandidates.map(u => (
                            <DropdownItem key={u.id} onClick={() => handleAdminSelect(u)}>
                              <ItemName>{u.full_name || u.username}</ItemName>
                              <ItemDetails>{u.email} • {u.role}</ItemDetails>
                            </DropdownItem>
                          ))
                        )}
                      </DropdownMenu>
                    </DropdownContainer>
                    <div style={{ fontSize: '12px', color: '#4B5563' }}>
                      {isBrandGeneral ? t('admin:restaurantsPage.brandSearchHint') : t('admin:restaurantsPage.emailOnlyHint')}
                    </div>
                    {selectedAdmin && (
                      <div style={{
                        marginTop: '8px', padding: '12px 16px', background: '#F0EFFF',
                        borderRadius: '8px', border: '1px solid #D4D0FF',
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                      }}>
                        <div>
                          <div style={{fontWeight: '600', color: '#1F2937', fontSize: '14px'}}>
                            {selectedAdmin.full_name || selectedAdmin.username}
                          </div>
                          <div style={{fontSize: '12px', color: '#4B5563'}}>
                            {selectedAdmin.email} • {selectedAdmin.role}
                          </div>
                          {selectedAdmin.assigned && (
                            <div style={{fontSize: '12px', color: '#635BFF', marginTop: '4px'}}>{t('admin:restaurantsPage.inviteNote')}</div>
                          )}
                        </div>
                        <button onClick={() => { setSelectedAdmin(null); setAdminSearchQuery(''); }}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#DC2626', fontSize: '18px', fontWeight: '600' }}>
                          ×
                        </button>
                      </div>
                    )}
                  </FormGroup>
                )}

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.emailAddress')}</FormLabel>
                  <FormInput
                    type="email"
                    placeholder="restaurant@example.com"
                    value={newRestaurant.email}
                    onChange={(e) => setNewRestaurant({...newRestaurant, email: e.target.value})}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.phoneNumber')}</FormLabel>
                  <PhoneInput
                    value={newRestaurant.phone}
                    onChange={(value) => setNewRestaurant({...newRestaurant, phone: value})}
                    defaultCountry={newRestaurant.country}
                  />
                </FormGroup>

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <AddressFields
                    value={{
                      address: newRestaurant.address,
                      address_line_2: (newRestaurant as any).addressLine2 || '',
                      city: newRestaurant.city,
                      state: newRestaurant.state,
                      postal_code: newRestaurant.postalCode,
                      country: newRestaurant.country
                    }}
                    onChange={(a: Address) => setNewRestaurant({
                      ...newRestaurant,
                      address: a.address || '',
                      addressLine2: a.address_line_2 || '',
                      city: a.city || '',
                      state: a.state || '',
                      postalCode: a.postal_code || '',
                      country: (a.country || newRestaurant.country || 'MY').toUpperCase()
                    } as any)}
                    defaultCountry={newRestaurant.country}
                    required={['address']}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.cuisineType')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.cuisinePh')}
                    value={newRestaurant.cuisine}
                    onChange={(e) => setNewRestaurant({...newRestaurant, cuisine: e.target.value})}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.businessRegistrationNo')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.examplePh', { value: '202401012345' })}
                    value={newRestaurant.businessRegistration}
                    onChange={(e) => setNewRestaurant({...newRestaurant, businessRegistration: e.target.value})}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.taxIdGstNo')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.examplePh', { value: 'MY1234567890' })}
                    value={newRestaurant.taxId}
                    onChange={(e) => setNewRestaurant({...newRestaurant, taxId: e.target.value})}
                  />
                </FormGroup>

                {/* Solution Subscription (platform POS fee — paid to System Admin) */}
                <div style={{gridColumn: '1 / -1', marginTop: '20px', marginBottom: '10px'}}>
                  <h3 style={{margin: 0, fontSize: '18px', fontWeight: '600', color: '#0A2540', borderBottom: '2px solid #635BFF', paddingBottom: '8px'}}>
                    {t('admin:restaurantsPage.solutionSubscription', 'Solution Subscription')}
                  </h3>
                  <div style={{ fontSize: 12, color: '#4B5563', marginTop: 6 }}>
                    {t('admin:restaurantsPage.solutionSubscriptionHint', 'PurpleHere platform usage fee (billed by System Admin)')}
                  </div>
                </div>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.planType')} *</FormLabel>
                  <FormSelect
                    value={newRestaurant.planType}
                    onChange={(e) => {
                      const selectedPlan = availablePlans.find((p: any) => p.display_name === e.target.value);
                      setNewRestaurant({
                        ...newRestaurant,
                        planType: e.target.value,
                        planAmount: selectedPlan ? String(getPlanPrice(selectedPlan, normalizeCurrencyCode(selectedCurrency))) : '0'
                      });
                    }}
                  >
                    {availablePlans.map((plan: any) => (
                      <option key={plan.id} value={plan.display_name}>
                        {plan.display_name} ({t('admin:restaurantsPage.perMonth', { price: formatPlanPrice(plan, normalizeCurrencyCode(selectedCurrency)) })})
                      </option>
                    ))}
                  </FormSelect>
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.billingCycle')} *</FormLabel>
                  <FormSelect
                    value={newRestaurant.billingCycle}
                    onChange={(e) => {
                      const cycle = e.target.value as 'monthly' | 'annual';
                      const selectedPlan = availablePlans.find((p: any) => p.display_name === newRestaurant.planType);
                      const cur = normalizeCurrencyCode(selectedCurrency);
                      const price = selectedPlan ? getPlanPrice(selectedPlan, cur, cycle) : 0;
                      setNewRestaurant({
                        ...newRestaurant,
                        billingCycle: cycle,
                        planAmount: price.toFixed(2)
                      });
                    }}
                  >
                    <option value="monthly">{t('admin:restaurantsPage.monthly')}</option>
                    <option value="annual">{t('admin:restaurantsPage.annual')}</option>
                  </FormSelect>
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.paymentModel')} *</FormLabel>
                  <FormSelect
                    value={newRestaurant.paymentModel}
                    onChange={(e) => setNewRestaurant({...newRestaurant, paymentModel: e.target.value as 'manager' | 'restaurant'})}
                  >
                    <option value="manager">{t('admin:restaurantsPage.managerPays')}</option>
                    <option value="restaurant">{t('admin:restaurantsPage.restaurantPays')}</option>
                  </FormSelect>
                </FormGroup>

                <FormGroup style={{ gridColumn: 'span 2' }}>
                  <FormLabel>{t('admin:restaurantsPage.subscriptionPeriod')} <span style={{ color: '#4B5563', fontWeight: 400, fontSize: 11 }}>({t('admin:restaurantsPage.endAutoCalculated')})</span></FormLabel>
                  <DateRangeField
                    placeholder={t('admin:restaurantsPage.selectStartDate')}
                    startDate={newRestaurant.subscriptionStart}
                    endDate={newRestaurant.subscriptionEnd}
                    onChange={(start, _end) => {
                      // Match Admin pattern: user enters START only, end = start + cycle - 1 day (auto).
                      let end = '';
                      if (start) {
                        const [y, m, d] = String(start).slice(0, 10).split('-').map(Number);
                        const endD = new Date(y, m - 1, d);
                        if (newRestaurant.billingCycle === 'annual') {
                          endD.setFullYear(endD.getFullYear() + 1);
                        } else {
                          endD.setMonth(endD.getMonth() + 1);
                        }
                        endD.setDate(endD.getDate() - 1);
                        end = `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`;
                      }
                      setNewRestaurant({ ...newRestaurant, subscriptionStart: start, subscriptionEnd: end });
                    }}
                  />
                </FormGroup>

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <label style={{display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer'}}>
                    <input
                      type="checkbox"
                      checked={newRestaurant.autoRenew}
                      onChange={(e) => setNewRestaurant({...newRestaurant, autoRenew: e.target.checked})}
                      style={{width: '16px', height: '16px'}}
                    />
                    <span style={{fontSize: '14px', color: '#1F2937'}}>
                      {t('admin:restaurantsPage.autoRenew')}
                    </span>
                  </label>
                </FormGroup>

                <div style={{gridColumn: '1 / -1', padding: '16px', background: '#F1F4F8', borderRadius: '8px', marginTop: '10px'}}>
                  <div style={{fontSize: '14px', color: '#4B5563', marginBottom: '8px'}}>
                    <strong>{t('admin:restaurantsPage.summary')}</strong>
                  </div>
                  <div style={{fontSize: '16px', fontWeight: '600', color: '#0A2540'}}>
                    {newRestaurant.planType} - {formatCurrency(parseFloat(newRestaurant.planAmount) || 0, newRestaurant.currency || 'MYR')} ({newRestaurant.billingCycle === 'annual' ? t('admin:restaurantsPage.annual') : t('admin:restaurantsPage.monthly')})
                  </div>
                  <div style={{fontSize: '12px', color: '#4B5563', marginTop: '4px'}}>
                    {t('admin:restaurantsPage.paidBy', { who: newRestaurant.paymentModel === 'manager' ? t('admin:restaurantsPage.payerManager') : t('admin:restaurantsPage.payerRestaurant') })}
                  </div>
                </div>
              </FormGrid>

        </CommonModal>
      )}

      {/* Edit Restaurant Modal */}
      {showEditModal && (
                <CommonModal isOpen={true} onClose={() => setShowEditModal(false)} title={t('admin:restaurantsPage.editRestaurantTitle')} footer={<>{formError && ( <div style={{width: '100%', padding: '10px 16px', marginBottom: '8px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', color: '#DC2626', fontSize: '13px', lineHeight: '1.5'}}> {formError} </div> )} <ThemedButton variant="cancel" onClick={() => { setShowEditModal(false); setFormError(''); }}>{t('admin:restaurantsPage.cancel')}</ThemedButton><ThemedButton variant="primary" onClick={handleUpdateRestaurant}>{t('admin:restaurantsPage.updateRestaurant')}</ThemedButton></>}>

              <FormGrid>
                {/* Brand link selector — Brand General can change which brand the restaurant is linked to */}
                {user?.role === 'Brand General' && (
                  <FormGroup style={{gridColumn: '1 / -1'}}>
                    <FormLabel>{t('admin:restaurantsPage.linkedBrand')}</FormLabel>
                    <select
                      value={newRestaurant.brand_id}
                      onChange={(e) => setNewRestaurant({...newRestaurant, brand_id: e.target.value})}
                      style={{width: '100%', padding: '10px 12px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: '#fff'}}
                    >
                      <option value="">{t('admin:restaurantsPage.notLinkedToBrand')}</option>
                      {brands.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                  </FormGroup>
                )}

                {/* Branch selector — Foodcourt General picks which branch of their foodcourt the restaurant is in */}
                {user?.role === 'Foodcourt General' && (
                  <FormGroup style={{gridColumn: '1 / -1'}}>
                    <FormLabel>{t('admin:restaurantsPage.linkedBranch')}</FormLabel>
                    <select
                      value={newRestaurant.branch_id}
                      onChange={(e) => setNewRestaurant({...newRestaurant, branch_id: e.target.value})}
                      style={{width: '100%', padding: '10px 12px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: '#fff'}}
                    >
                      <option value="">{t('admin:restaurantsPage.notLinkedToBranch')}</option>
                      {branches.map(b => <option key={b.id} value={b.id}>{b.code} — {b.name}{b.is_primary ? ` ${t('admin:restaurantsPage.primaryBranch')}` : ''}</option>)}
                    </select>
                  </FormGroup>
                )}

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <FormLabel>{t('admin:restaurantsPage.restaurantName')} *</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('common:ui.managerRestaurants.namePh')}
                    value={newRestaurant.name}
                    onChange={(e) => setNewRestaurant({...newRestaurant, name: e.target.value})}
                  />
                </FormGroup>

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <FormLabel>{t('admin:restaurantsPage.branchName')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.branchNamePh')}
                    value={newRestaurant.branchName}
                    onChange={(e) => setNewRestaurant({...newRestaurant, branchName: e.target.value})}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.emailAddress')}</FormLabel>
                  <FormInput
                    type="email"
                    placeholder="restaurant@example.com"
                    value={newRestaurant.email}
                    onChange={(e) => setNewRestaurant({...newRestaurant, email: e.target.value})}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.phoneNumber')}</FormLabel>
                  <PhoneInput
                    value={newRestaurant.phone}
                    onChange={(value) => setNewRestaurant({...newRestaurant, phone: value})}
                    defaultCountry={newRestaurant.country}
                  />
                </FormGroup>

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <AddressFields
                    value={{
                      address: newRestaurant.address,
                      address_line_2: (newRestaurant as any).addressLine2 || '',
                      city: newRestaurant.city,
                      state: newRestaurant.state,
                      postal_code: newRestaurant.postalCode,
                      country: newRestaurant.country
                    }}
                    onChange={(a: Address) => setNewRestaurant({
                      ...newRestaurant,
                      address: a.address || '',
                      addressLine2: a.address_line_2 || '',
                      city: a.city || '',
                      state: a.state || '',
                      postalCode: a.postal_code || '',
                      country: (a.country || newRestaurant.country || 'MY').toUpperCase()
                    } as any)}
                    defaultCountry={newRestaurant.country}
                    required={['address']}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.cuisineType')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.cuisinePh')}
                    value={newRestaurant.cuisine}
                    onChange={(e) => setNewRestaurant({...newRestaurant, cuisine: e.target.value})}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.businessRegistrationNo')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.examplePh', { value: '202401012345' })}
                    value={newRestaurant.businessRegistration}
                    onChange={(e) => setNewRestaurant({...newRestaurant, businessRegistration: e.target.value})}
                  />
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.taxIdGstNo')}</FormLabel>
                  <FormInput
                    type="text"
                    placeholder={t('admin:restaurantsPage.examplePh', { value: 'MY1234567890' })}
                    value={newRestaurant.taxId}
                    onChange={(e) => setNewRestaurant({...newRestaurant, taxId: e.target.value})}
                  />
                </FormGroup>

                {/* 안드로이드 앱(Play) 안: 요금제·브랜드/푸드코트 플랜 칸을 그리지 않고, 저장 요청에서도 요금제 칸을 뺀다(handleUpdateRestaurant) (2026-11-18 · utils/playApp) */}
                {!playApp && (<>
                {/* Solution Subscription (platform POS fee — paid to System Admin) */}
                <div style={{gridColumn: '1 / -1', marginTop: '20px', marginBottom: '10px'}}>
                  <h3 style={{margin: 0, fontSize: '18px', fontWeight: '600', color: '#0A2540', borderBottom: '2px solid #635BFF', paddingBottom: '8px'}}>
                    {t('admin:restaurantsPage.solutionSubscription', 'Solution Subscription')}
                  </h3>
                  <div style={{ fontSize: 12, color: '#4B5563', marginTop: 6 }}>
                    {t('admin:restaurantsPage.solutionSubscriptionHint', 'PurpleHere platform usage fee (billed by System Admin)')}
                  </div>
                </div>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.planType')} *</FormLabel>
                  <FormSelect
                    value={newRestaurant.planType}
                    onChange={(e) => {
                      const selectedPlan = availablePlans.find((p: any) => p.display_name === e.target.value);
                      setNewRestaurant({
                        ...newRestaurant,
                        planType: e.target.value,
                        planAmount: selectedPlan ? String(getPlanPrice(selectedPlan, normalizeCurrencyCode(selectedCurrency))) : '0'
                      });
                    }}
                  >
                    {availablePlans.map((plan: any) => (
                      <option key={plan.id} value={plan.display_name}>
                        {plan.display_name} ({t('admin:restaurantsPage.perMonth', { price: formatPlanPrice(plan, normalizeCurrencyCode(selectedCurrency)) })})
                      </option>
                    ))}
                  </FormSelect>
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.billingCycle')} *</FormLabel>
                  <FormSelect
                    value={newRestaurant.billingCycle}
                    onChange={(e) => {
                      const cycle = e.target.value as 'monthly' | 'annual';
                      const selectedPlan = availablePlans.find((p: any) => p.display_name === newRestaurant.planType);
                      const cur = normalizeCurrencyCode(selectedCurrency);
                      const price = selectedPlan ? getPlanPrice(selectedPlan, cur, cycle) : 0;
                      setNewRestaurant({
                        ...newRestaurant,
                        billingCycle: cycle,
                        planAmount: price.toFixed(2)
                      });
                    }}
                  >
                    <option value="monthly">{t('admin:restaurantsPage.monthly')}</option>
                    <option value="annual">{t('admin:restaurantsPage.annual')}</option>
                  </FormSelect>
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:restaurantsPage.paymentModel')} *</FormLabel>
                  <FormSelect
                    value={newRestaurant.paymentModel}
                    onChange={(e) => setNewRestaurant({...newRestaurant, paymentModel: e.target.value as 'manager' | 'restaurant'})}
                  >
                    <option value="manager">{t('admin:restaurantsPage.managerPays')}</option>
                    <option value="restaurant">{t('admin:restaurantsPage.restaurantPays')}</option>
                  </FormSelect>
                </FormGroup>

                <FormGroup style={{ gridColumn: 'span 2' }}>
                  <FormLabel>{t('admin:restaurantsPage.subscriptionPeriod')} <span style={{ color: '#4B5563', fontWeight: 400, fontSize: 11 }}>({t('admin:restaurantsPage.endAutoCalculated')})</span></FormLabel>
                  <DateRangeField
                    placeholder={t('admin:restaurantsPage.selectStartDate')}
                    startDate={newRestaurant.subscriptionStart}
                    endDate={newRestaurant.subscriptionEnd}
                    onChange={(start, _end) => {
                      // Match Admin pattern: user enters START only, end = start + cycle - 1 day (auto).
                      let end = '';
                      if (start) {
                        const [y, m, d] = String(start).slice(0, 10).split('-').map(Number);
                        const endD = new Date(y, m - 1, d);
                        if (newRestaurant.billingCycle === 'annual') {
                          endD.setFullYear(endD.getFullYear() + 1);
                        } else {
                          endD.setMonth(endD.getMonth() + 1);
                        }
                        endD.setDate(endD.getDate() - 1);
                        end = `${endD.getFullYear()}-${String(endD.getMonth() + 1).padStart(2, '0')}-${String(endD.getDate()).padStart(2, '0')}`;
                      }
                      setNewRestaurant({ ...newRestaurant, subscriptionStart: start, subscriptionEnd: end });
                    }}
                  />
                </FormGroup>

                <FormGroup style={{gridColumn: '1 / -1'}}>
                  <label style={{display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer'}}>
                    <input
                      type="checkbox"
                      checked={newRestaurant.autoRenew}
                      onChange={(e) => setNewRestaurant({...newRestaurant, autoRenew: e.target.checked})}
                      style={{width: '16px', height: '16px'}}
                    />
                    <span style={{fontSize: '14px', color: '#1F2937'}}>
                      {t('admin:restaurantsPage.autoRenew')}
                    </span>
                  </label>
                </FormGroup>

                <div style={{gridColumn: '1 / -1', padding: '16px', background: '#F1F4F8', borderRadius: '8px', marginTop: '10px'}}>
                  <div style={{fontSize: '14px', color: '#4B5563', marginBottom: '8px'}}>
                    <strong>{t('admin:restaurantsPage.summary')}</strong>
                  </div>
                  <div style={{fontSize: '16px', fontWeight: '600', color: '#0A2540'}}>
                    {newRestaurant.planType} - {formatCurrency(parseFloat(newRestaurant.planAmount) || 0, newRestaurant.currency || 'MYR')} ({newRestaurant.billingCycle === 'annual' ? t('admin:restaurantsPage.annual') : t('admin:restaurantsPage.monthly')})
                  </div>
                  <div style={{fontSize: '12px', color: '#4B5563', marginTop: '4px'}}>
                    {t('admin:restaurantsPage.paidBy', { who: newRestaurant.paymentModel === 'manager' ? t('admin:restaurantsPage.payerManager') : t('admin:restaurantsPage.payerRestaurant') })}
                  </div>
                </div>

                {/* Phase A/B: Upcoming scheduled POS plan change */}
                {editingRestaurant && (editingRestaurant as any).plan_change_date && (editingRestaurant as any).pending_plan_type && (
                  <div style={{
                    gridColumn: '1 / -1',
                    padding: '12px 14px',
                    background: '#FFFBEB',
                    border: '1px solid #F59E0B',
                    borderRadius: '8px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px'
                  }}>
                    <div style={{ fontSize: 13, color: '#92400E' }}>
                      <strong>{t('admin:restaurantsPage.upcomingPlanChange', 'Upcoming plan change')}:</strong>
                      {' '}
                      {(editingRestaurant as any).plan_type} → {(editingRestaurant as any).pending_plan_type}
                      {' '}({t('admin:restaurantsPage.effective', 'effective')} {String((editingRestaurant as any).plan_change_date).slice(0, 10)})
                    </div>
                    <ThemedButton
                      variant="outline"
                      onClick={async () => {
                        if (!window.confirm(t('admin:restaurantsPage.cancelPendingConfirm', 'Cancel the scheduled plan change?') as string)) return;
                        const token = getAuthToken();
                        const r = await fetch(`/api/restaurants/${editingRestaurant.id}/cancel-pending-change`, {
                          method: 'POST',
                          headers: token ? { Authorization: `Bearer ${token}` } : {}
                        });
                        if (r.ok) {
                          setEditingRestaurant({ ...editingRestaurant, pending_plan_type: null, pending_plan_amount: null, pending_billing_cycle: null, plan_change_date: null } as any);
                        }
                      }}
                    >
                      {t('admin:restaurantsPage.cancelPending', 'Cancel pending')}
                    </ThemedButton>
                  </div>
                )}

                {/* Phase B: Brand Subscription section (Brand General only) */}
                {user?.role === 'Brand General' && editingRestaurant && (
                  <div style={{ gridColumn: '1 / -1', marginTop: '20px' }}>
                    <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600, color: '#0A2540', borderBottom: '2px solid #0891B2', paddingBottom: '8px' }}>
                      {t('admin:restaurantsPage.brandSubscription', 'Brand Subscription')}
                    </h3>
                    <div style={{ fontSize: 12, color: '#4B5563', marginTop: 6, marginBottom: 12 }}>
                      {t('admin:restaurantsPage.brandSubscriptionHint', 'Franchise royalties/fees your brand bills this restaurant (plan & contract)')}
                    </div>

                    {/* Franchise Contract card */}
                    <div style={{
                      padding: '12px 14px',
                      background: (editingRestaurant as any).contract_summary ? '#F0F9FF' : '#FFFBEB',
                      border: `1px solid ${(editingRestaurant as any).contract_summary ? '#BAE6FD' : '#F59E0B'}`,
                      borderRadius: 8,
                      marginBottom: 8
                    }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#4B5563', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                        {t('admin:restaurantsPage.franchiseContract', 'Franchise Contract')}
                      </div>
                      {(editingRestaurant as any).contract_summary ? (
                        <div>
                          <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>
                            {(editingRestaurant as any).contract_summary.contract_number || t('admin:restaurantsPage.contractNo', { id: (editingRestaurant as any).contract_summary.id })}
                          </div>
                          <div style={{ fontSize: 12, color: '#4B5563', marginTop: 4 }}>
                            {t(`contract:ui.contractType.${(editingRestaurant as any).contract_summary.contract_type}`, { defaultValue: (editingRestaurant as any).contract_summary.contract_type })} · {t(`contract:stages.${(editingRestaurant as any).contract_summary.stage}`, { defaultValue: (editingRestaurant as any).contract_summary.stage })}
                            {(editingRestaurant as any).contract_summary.start_date && ` · ${String((editingRestaurant as any).contract_summary.start_date).slice(0,10)}`}
                            {(editingRestaurant as any).contract_summary.end_date && ` ~ ${String((editingRestaurant as any).contract_summary.end_date).slice(0,10)}`}
                          </div>
                          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                            <ThemedButton variant="outline" onClick={openContractPicker}>
                              {t('admin:restaurantsPage.changeContract', 'Change')}
                            </ThemedButton>
                            <ThemedButton
                              variant="outline"
                              onClick={() => { window.open(`/pos/brand/franchise?id=${(editingRestaurant as any).contract_summary.id}`, '_blank'); }}
                            >
                              {t('admin:restaurantsPage.viewContract', 'View')} ↗
                            </ThemedButton>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontSize: 13, color: '#92400E', marginBottom: 8 }}>
                            {t('admin:restaurantsPage.noContractLinked', 'No franchise contract linked to this restaurant')}
                          </div>
                          <ThemedButton variant="outline" onClick={openContractPicker}>
                            {t('admin:restaurantsPage.linkExistingContract', 'Link existing contract')}
                          </ThemedButton>
                        </div>
                      )}
                    </div>

                    {/* Franchise (Brand) Plan card */}
                    <div style={{
                      padding: '12px 14px',
                      background: (editingRestaurant as any).entity_plan_summary ? '#F0F9FF' : '#FFFBEB',
                      border: `1px solid ${(editingRestaurant as any).entity_plan_summary ? '#BAE6FD' : '#F59E0B'}`,
                      borderRadius: 8
                    }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#4B5563', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                        {t('admin:restaurantsPage.brandPlan', 'Brand Plan')}
                      </div>
                      {(editingRestaurant as any).entity_plan_summary ? (
                        <div>
                          <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>
                            {(editingRestaurant as any).entity_plan_summary.name}
                          </div>
                          <div style={{ fontSize: 12, color: '#4B5563', marginTop: 4 }}>
                            {(editingRestaurant as any).entity_plan_summary.charge_type === 'percentage'
                              ? t('admin:restaurantsPage.chargePercent', { pct: (editingRestaurant as any).entity_plan_summary.percentage_value })
                              : (editingRestaurant as any).entity_plan_summary.charge_type === 'combined'
                                ? t('admin:restaurantsPage.chargeCombined', { pct: (editingRestaurant as any).entity_plan_summary.percentage_value })
                                : t('admin:restaurantsPage.chargeFixed')}
                            {(editingRestaurant as any).entity_plan_summary.billing_day && t('admin:restaurantsPage.billingDay', { day: (editingRestaurant as any).entity_plan_summary.billing_day })}
                          </div>
                          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                            <ThemedButton variant="outline" onClick={openBrandPlanPicker}>
                              {t('admin:restaurantsPage.changePlan', 'Change')}
                            </ThemedButton>
                            <ThemedButton
                              variant="outline"
                              onClick={() => { window.open(`/pos/brand/general/subscriptions`, '_blank'); }}
                            >
                              {t('admin:restaurantsPage.managePlan', 'Manage')} ↗
                            </ThemedButton>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontSize: 13, color: '#92400E', marginBottom: 8 }}>
                            {t('admin:restaurantsPage.noBrandPlanLinked', 'No brand plan linked to this restaurant')}
                          </div>
                          <ThemedButton variant="outline" onClick={openBrandPlanPicker}>
                            {t('admin:restaurantsPage.linkExistingPlan', 'Link existing plan')}
                          </ThemedButton>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Foodcourt Subscription section (Foodcourt General only) */}
                {user?.role === 'Foodcourt General' && editingRestaurant && (
                  <div style={{ gridColumn: '1 / -1', marginTop: '20px' }}>
                    <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600, color: '#0A2540', borderBottom: '2px solid #0891B2', paddingBottom: '8px' }}>
                      {t('admin:restaurantsPage.foodcourtSubscription', 'Foodcourt Subscription')}
                    </h3>
                    <div style={{ fontSize: 12, color: '#4B5563', marginTop: 6, marginBottom: 12 }}>
                      {t('admin:restaurantsPage.foodcourtSubscriptionHint', 'Tenancy rent/fees your foodcourt bills this restaurant (plan & contract)')}
                    </div>

                    {/* Tenancy Contract card */}
                    <div style={{
                      padding: '12px 14px',
                      background: (editingRestaurant as any).contract_summary ? '#F0F9FF' : '#FFFBEB',
                      border: `1px solid ${(editingRestaurant as any).contract_summary ? '#BAE6FD' : '#F59E0B'}`,
                      borderRadius: 8,
                      marginBottom: 8
                    }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#4B5563', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                        {t('admin:restaurantsPage.tenancyContract', 'Tenancy Contract')}
                      </div>
                      {(editingRestaurant as any).contract_summary ? (
                        <div>
                          <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>
                            {(editingRestaurant as any).contract_summary.contract_number || t('admin:restaurantsPage.contractNo', { id: (editingRestaurant as any).contract_summary.id })}
                          </div>
                          <div style={{ fontSize: 12, color: '#4B5563', marginTop: 4 }}>
                            {t(`contract:ui.contractType.${(editingRestaurant as any).contract_summary.contract_type}`, { defaultValue: (editingRestaurant as any).contract_summary.contract_type })} · {t(`contract:stages.${(editingRestaurant as any).contract_summary.stage}`, { defaultValue: (editingRestaurant as any).contract_summary.stage })}
                            {(editingRestaurant as any).contract_summary.start_date && ` · ${String((editingRestaurant as any).contract_summary.start_date).slice(0,10)}`}
                            {(editingRestaurant as any).contract_summary.end_date && ` ~ ${String((editingRestaurant as any).contract_summary.end_date).slice(0,10)}`}
                          </div>
                          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                            <ThemedButton variant="outline" onClick={openTenancyContractPicker}>
                              {t('admin:restaurantsPage.changeContract', 'Change')}
                            </ThemedButton>
                            <ThemedButton
                              variant="outline"
                              onClick={() => { window.open(`/pos/foodcourt/tenancy?id=${(editingRestaurant as any).contract_summary.id}`, '_blank'); }}
                            >
                              {t('admin:restaurantsPage.viewContract', 'View')}
                            </ThemedButton>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontSize: 13, color: '#92400E', marginBottom: 8 }}>
                            {t('admin:restaurantsPage.noTenancyContractLinked', 'No tenancy contract linked to this restaurant')}
                          </div>
                          <ThemedButton variant="outline" onClick={openTenancyContractPicker}>
                            {t('admin:restaurantsPage.linkExistingContract', 'Link existing contract')}
                          </ThemedButton>
                        </div>
                      )}
                    </div>

                    {/* Foodcourt Plan card */}
                    <div style={{
                      padding: '12px 14px',
                      background: (editingRestaurant as any).entity_plan_summary ? '#F0F9FF' : '#FFFBEB',
                      border: `1px solid ${(editingRestaurant as any).entity_plan_summary ? '#BAE6FD' : '#F59E0B'}`,
                      borderRadius: 8
                    }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#4B5563', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.3px' }}>
                        {t('admin:restaurantsPage.foodcourtPlan', 'Foodcourt Plan')}
                      </div>
                      {(editingRestaurant as any).entity_plan_summary ? (
                        <div>
                          <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>
                            {(editingRestaurant as any).entity_plan_summary.name}
                          </div>
                          <div style={{ fontSize: 12, color: '#4B5563', marginTop: 4 }}>
                            {(editingRestaurant as any).entity_plan_summary.charge_type === 'percentage'
                              ? t('admin:restaurantsPage.chargePercent', { pct: (editingRestaurant as any).entity_plan_summary.percentage_value })
                              : (editingRestaurant as any).entity_plan_summary.charge_type === 'combined'
                                ? t('admin:restaurantsPage.chargeCombined', { pct: (editingRestaurant as any).entity_plan_summary.percentage_value })
                                : (editingRestaurant as any).entity_plan_summary.charge_type === 'additive'
                                  ? t('admin:restaurantsPage.chargeFixedPlus', { pct: (editingRestaurant as any).entity_plan_summary.percentage_value })
                                  : t('admin:restaurantsPage.chargeFixed')}
                            {(editingRestaurant as any).entity_plan_summary.billing_day && t('admin:restaurantsPage.billingDay', { day: (editingRestaurant as any).entity_plan_summary.billing_day })}
                          </div>
                          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                            <ThemedButton variant="outline" onClick={openFoodcourtPlanPicker}>
                              {t('admin:restaurantsPage.changePlan', 'Change')}
                            </ThemedButton>
                            <ThemedButton
                              variant="outline"
                              onClick={() => { window.open(`/pos/foodcourt/general/subscriptions`, '_blank'); }}
                            >
                              {t('admin:restaurantsPage.managePlan', 'Manage')}
                            </ThemedButton>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontSize: 13, color: '#92400E', marginBottom: 8 }}>
                            {t('admin:restaurantsPage.noFoodcourtPlanLinked', 'No foodcourt plan linked to this restaurant')}
                          </div>
                          <ThemedButton variant="outline" onClick={openFoodcourtPlanPicker}>
                            {t('admin:restaurantsPage.linkExistingPlan', 'Link existing plan')}
                          </ThemedButton>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                </>)}
              </FormGrid>

        </CommonModal>
      )}

      {/* Phase B: Contract picker — search + link */}
      {showContractPicker && editingRestaurant && (
        <div
          onClick={() => !pickerSubmitting && setShowContractPicker(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(10,37,64,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}
        >
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: '90%', maxWidth: 640, maxHeight: '80vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#0A2540' }}>
                {t('admin:restaurantsPage.linkContractTitle', 'Link an existing contract')}
              </div>
              <button type="button" onClick={() => !pickerSubmitting && setShowContractPicker(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#4B5563' }}>×</button>
            </div>
            {(() => {
              const bId = (editingRestaurant as any)?.brand_id;
              const bName = bId ? (brands.find(b => b.id === Number(bId))?.name || `Brand #${bId}`) : null;
              return bName ? (
                <div style={{ padding: '10px 12px', background: '#F0EDFF', border: '1px solid #C4B5FD', borderRadius: 6, fontSize: 13, color: '#5B21B6', marginBottom: 12 }}>
                  {t('admin:restaurantsPage.pickerBrandContext', 'Linking restaurant "{{rest}}" to a contract under brand "{{brand}}". Only contracts from this brand are shown.', { rest: editingRestaurant.name, brand: bName })}
                </div>
              ) : null;
            })()}
            <input
              type="text"
              value={pickerSearch}
              onChange={e => setPickerSearch(e.target.value)}
              placeholder={t('admin:restaurantsPage.searchContracts', 'Search by contract number or applicant...') as string}
              style={{ width: '100%', padding: '10px 12px', marginBottom: 12, border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, boxSizing: 'border-box' }}
            />
            {pickerError && (
              <div style={{ padding: '8px 12px', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 6, color: '#991B1B', fontSize: 13, marginBottom: 12 }}>{pickerError}</div>
            )}
            {availableContracts === null ? (
              <div style={{ textAlign: 'center', padding: 24, color: '#4B5563', fontSize: 13 }}>{t('admin:restaurantsPage.loading', 'Loading…')}</div>
            ) : (() => {
              const q = pickerSearch.toLowerCase();
              const filtered = (availableContracts || []).filter((c: any) => {
                // Prefer contracts that are unlinked or linked to THIS restaurant
                const relevant = !c.restaurant_id || c.restaurant_id === editingRestaurant.id;
                if (!relevant) return false;
                if (!q) return true;
                return String(c.contract_number || '').toLowerCase().includes(q) ||
                  String(c.applicant_company_name || '').toLowerCase().includes(q) ||
                  String(c.applicant_contact_person || '').toLowerCase().includes(q);
              });
              if (filtered.length === 0) {
                return <div style={{ textAlign: 'center', padding: 24, color: '#6B7280', fontSize: 13 }}>
                  {pickerSearch ? t('admin:restaurantsPage.noContractsMatch', 'No contracts match.') : t('admin:restaurantsPage.noAvailableContracts', 'No unlinked contracts. Create one in the Franchise page.')}
                </div>;
              }
              return <div>{filtered.map((c: any) => {
                const isLinkedHere = c.restaurant_id === editingRestaurant.id;
                return <div key={c.id} style={{ padding: '12px 14px', border: '1px solid #C7CED6', borderRadius: 8, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>
                      {c.contract_number || t('admin:restaurantsPage.contractNo', { id: c.id })}
                      {isLinkedHere && <span style={{ marginLeft: 8, fontSize: 11, padding: '2px 8px', borderRadius: 10, background: '#DCFCE7', color: '#166534' }}>{t('admin:restaurantsPage.linkedHere', 'linked')}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2 }}>
                      {c.applicant_company_name || c.applicant_contact_person || '—'} · {t(`contract:stages.${c.stage}`, { defaultValue: c.stage })}
                      {c.start_date && ` · ${String(c.start_date).slice(0,10)}`}
                    </div>
                  </div>
                  {!isLinkedHere && (
                    <ThemedButton variant="outline" onClick={() => handleLinkContract(c.id)} disabled={pickerSubmitting}>
                      {submittingId === c.id ? t('admin:restaurantsPage.linking', 'Linking…') : t('admin:restaurantsPage.link', 'Link')}
                    </ThemedButton>
                  )}
                </div>;
              })}</div>;
            })()}
            <div style={{ marginTop: 12, fontSize: 12, color: '#6B7280', textAlign: 'center' }}>
              {t('admin:restaurantsPage.linkContractHint', 'Linking transfers the contract to this restaurant. Any open plan on the contract will auto-wire billing.')}
            </div>
          </div>
        </div>
      )}

      {/* Phase B: Brand Plan picker — search + link */}
      {showPlanPicker && editingRestaurant && (
        <div
          onClick={() => !pickerSubmitting && setShowPlanPicker(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(10,37,64,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}
        >
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: '90%', maxWidth: 640, maxHeight: '80vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#0A2540' }}>
                {t('admin:restaurantsPage.linkPlanTitle', 'Link an existing brand plan')}
              </div>
              <button type="button" onClick={() => !pickerSubmitting && setShowPlanPicker(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#4B5563' }}>×</button>
            </div>
            {(() => {
              const bId = (editingRestaurant as any)?.brand_id;
              const bName = bId ? (brands.find(b => b.id === Number(bId))?.name || `Brand #${bId}`) : null;
              return bName ? (
                <div style={{ padding: '10px 12px', background: '#F0EDFF', border: '1px solid #C4B5FD', borderRadius: 6, fontSize: 13, color: '#5B21B6', marginBottom: 12 }}>
                  {t('admin:restaurantsPage.pickerPlanBrandContext', 'Linking restaurant "{{rest}}" to a plan under brand "{{brand}}".', { rest: editingRestaurant.name, brand: bName })}
                </div>
              ) : null;
            })()}
            <input
              type="text"
              value={pickerSearch}
              onChange={e => setPickerSearch(e.target.value)}
              placeholder={t('admin:restaurantsPage.searchPlans', 'Search plans by name...') as string}
              style={{ width: '100%', padding: '10px 12px', marginBottom: 12, border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, boxSizing: 'border-box' }}
            />
            {pickerError && (
              <div style={{ padding: '8px 12px', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 6, color: '#991B1B', fontSize: 13, marginBottom: 12 }}>{pickerError}</div>
            )}
            {availableBrandPlans === null ? (
              <div style={{ textAlign: 'center', padding: 24, color: '#4B5563', fontSize: 13 }}>{t('admin:restaurantsPage.loading', 'Loading…')}</div>
            ) : (() => {
              const q = pickerSearch.toLowerCase();
              const filtered = (availableBrandPlans || []).filter((p: any) => !q || String(p.name || '').toLowerCase().includes(q));
              if (filtered.length === 0) {
                return <div style={{ textAlign: 'center', padding: 24, color: '#6B7280', fontSize: 13 }}>
                  {pickerSearch ? t('admin:restaurantsPage.noPlansMatch', 'No plans match.') : t('admin:restaurantsPage.noAvailablePlans', 'No brand plans yet. Create one in the Subscriptions page.')}
                </div>;
              }
              return <div>{filtered.map((p: any) => <div key={p.id} style={{ padding: '12px 14px', border: '1px solid #C7CED6', borderRadius: 8, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>{p.name}</div>
                  <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2 }}>
                    {p.charge_type === 'percentage' ? t('admin:restaurantsPage.chargePercent', { pct: p.percentage_value }) : p.charge_type === 'combined' ? t('admin:restaurantsPage.chargeCombinedShort', { pct: p.percentage_value }) : t('admin:restaurantsPage.chargeFixed')}
                    {p.billing_day && t('admin:restaurantsPage.billingDay', { day: p.billing_day })}
                  </div>
                </div>
                <ThemedButton variant="outline" onClick={() => handleLinkBrandPlan(p.id)} disabled={pickerSubmitting}>
                  {submittingId === p.id ? t('admin:restaurantsPage.linking', 'Linking…') : t('admin:restaurantsPage.link', 'Link')}
                </ThemedButton>
              </div>)}</div>;
            })()}
          </div>
        </div>
      )}

      {/* Foodcourt General: Tenancy Contract picker */}
      {showTenancyPicker && editingRestaurant && (
        <div
          onClick={() => !pickerSubmitting && setShowTenancyPicker(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(10,37,64,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}
        >
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: '90%', maxWidth: 640, maxHeight: '80vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#0A2540' }}>
                {t('admin:restaurantsPage.linkTenancyContractTitle', 'Link an existing tenancy contract')}
              </div>
              <button type="button" onClick={() => !pickerSubmitting && setShowTenancyPicker(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#4B5563' }}>×</button>
            </div>
            <input
              type="text"
              value={pickerSearch}
              onChange={e => setPickerSearch(e.target.value)}
              placeholder={t('admin:restaurantsPage.searchContracts', 'Search by contract number or applicant...') as string}
              style={{ width: '100%', padding: '10px 12px', marginBottom: 12, border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, boxSizing: 'border-box' }}
            />
            {pickerError && (
              <div style={{ padding: '8px 12px', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 6, color: '#991B1B', fontSize: 13, marginBottom: 12 }}>{pickerError}</div>
            )}
            {availableTenancyContracts === null ? (
              <div style={{ textAlign: 'center', padding: 24, color: '#4B5563', fontSize: 13 }}>{t('admin:restaurantsPage.loading', 'Loading…')}</div>
            ) : (() => {
              const q = pickerSearch.toLowerCase();
              const filtered = (availableTenancyContracts || []).filter((c: any) => {
                const relevant = !c.restaurant_id || c.restaurant_id === editingRestaurant.id;
                if (!relevant) return false;
                if (!q) return true;
                return String(c.contract_number || '').toLowerCase().includes(q) ||
                  String(c.applicant_company_name || '').toLowerCase().includes(q) ||
                  String(c.applicant_contact_person || '').toLowerCase().includes(q);
              });
              if (filtered.length === 0) {
                return <div style={{ textAlign: 'center', padding: 24, color: '#6B7280', fontSize: 13 }}>
                  {pickerSearch ? t('admin:restaurantsPage.noContractsMatch', 'No contracts match.') : t('admin:restaurantsPage.noAvailableTenancyContracts', 'No unlinked contracts. Create one in the Tenancy page.')}
                </div>;
              }
              return <div>{filtered.map((c: any) => {
                const isLinkedHere = c.restaurant_id === editingRestaurant.id;
                return <div key={c.id} style={{ padding: '12px 14px', border: '1px solid #C7CED6', borderRadius: 8, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>
                      {c.contract_number || t('admin:restaurantsPage.contractNo', { id: c.id })}
                      {isLinkedHere && <span style={{ marginLeft: 8, fontSize: 11, padding: '2px 8px', borderRadius: 10, background: '#DCFCE7', color: '#166534' }}>{t('admin:restaurantsPage.linkedHere', 'linked')}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2 }}>
                      {c.applicant_company_name || c.applicant_contact_person || '—'} · {t(`contract:stages.${c.stage}`, { defaultValue: c.stage })}
                      {c.start_date && ` · ${String(c.start_date).slice(0,10)}`}
                    </div>
                  </div>
                  {!isLinkedHere && (
                    <ThemedButton variant="outline" onClick={() => handleLinkTenancyContract(c.id)} disabled={pickerSubmitting}>
                      {submittingId === c.id ? t('admin:restaurantsPage.linking', 'Linking…') : t('admin:restaurantsPage.link', 'Link')}
                    </ThemedButton>
                  )}
                </div>;
              })}</div>;
            })()}
            <div style={{ marginTop: 12, fontSize: 12, color: '#6B7280', textAlign: 'center' }}>
              {t('admin:restaurantsPage.linkContractHint', 'Linking transfers the contract to this restaurant. Any open plan on the contract will auto-wire billing.')}
            </div>
          </div>
        </div>
      )}

      {/* Foodcourt General: Foodcourt Plan picker */}
      {showFoodcourtPlanPicker && editingRestaurant && (
        <div
          onClick={() => !pickerSubmitting && setShowFoodcourtPlanPicker(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(10,37,64,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000 }}
        >
          <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: '90%', maxWidth: 640, maxHeight: '80vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#0A2540' }}>
                {t('admin:restaurantsPage.linkFoodcourtPlanTitle', 'Link an existing foodcourt plan')}
              </div>
              <button type="button" onClick={() => !pickerSubmitting && setShowFoodcourtPlanPicker(false)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#4B5563' }}>×</button>
            </div>
            <input
              type="text"
              value={pickerSearch}
              onChange={e => setPickerSearch(e.target.value)}
              placeholder={t('admin:restaurantsPage.searchPlans', 'Search plans by name...') as string}
              style={{ width: '100%', padding: '10px 12px', marginBottom: 12, border: '1px solid #C7CED6', borderRadius: 6, fontSize: 14, boxSizing: 'border-box' }}
            />
            {pickerError && (
              <div style={{ padding: '8px 12px', background: '#FEE2E2', border: '1px solid #FCA5A5', borderRadius: 6, color: '#991B1B', fontSize: 13, marginBottom: 12 }}>{pickerError}</div>
            )}
            {availableFoodcourtPlans === null ? (
              <div style={{ textAlign: 'center', padding: 24, color: '#4B5563', fontSize: 13 }}>{t('admin:restaurantsPage.loading', 'Loading…')}</div>
            ) : (() => {
              const q = pickerSearch.toLowerCase();
              const filtered = (availableFoodcourtPlans || []).filter((p: any) => !q || String(p.name || '').toLowerCase().includes(q));
              if (filtered.length === 0) {
                return <div style={{ textAlign: 'center', padding: 24, color: '#6B7280', fontSize: 13 }}>
                  {pickerSearch ? t('admin:restaurantsPage.noPlansMatch', 'No plans match.') : t('admin:restaurantsPage.noAvailableFoodcourtPlans', 'No foodcourt plans yet. Create one in the Subscriptions page.')}
                </div>;
              }
              return <div>{filtered.map((p: any) => <div key={p.id} style={{ padding: '12px 14px', border: '1px solid #C7CED6', borderRadius: 8, marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: '#0A2540', fontSize: 14 }}>{p.name}</div>
                  <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2 }}>
                    {p.charge_type === 'percentage' ? `${p.percentage_value}% of revenue`
                      : p.charge_type === 'combined' ? `Combined (${p.percentage_value}% min)`
                      : p.charge_type === 'additive' ? `Fixed + ${p.percentage_value}%`
                      : 'Fixed'}
                    {p.billing_day && t('admin:restaurantsPage.billingDay', { day: p.billing_day })}
                  </div>
                </div>
                <ThemedButton variant="outline" onClick={() => handleLinkFoodcourtPlan(p.id)} disabled={pickerSubmitting}>
                  {submittingId === p.id ? t('admin:restaurantsPage.linking', 'Linking…') : t('admin:restaurantsPage.link', 'Link')}
                </ThemedButton>
              </div>)}</div>;
            })()}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteModal && restaurantToDelete && (
                <CommonModal isOpen={true} onClose={() => setShowDeleteModal(false)} title={t('admin:restaurantsPage.deleteRestaurantTitle')} footer={<><ThemedButton variant="cancel" onClick={() => setShowDeleteModal(false)}>{t('admin:restaurantsPage.cancel')}</ThemedButton><ThemedButton variant="primary" onClick={confirmDeleteRestaurant} style={{ background: '#EF4444' }} >{t('admin:restaurantsPage.deleteRestaurantTitle')}</ThemedButton></>}>

              <div style={{ textAlign: 'center', padding: '20px 0' }}>
                <div style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '50%',
                  background: '#FEE2E2',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 20px'
                }}>
                  <span style={{ fontSize: '32px', color: '#DC2626' }}>!</span>
                </div>
                <h3 style={{ margin: '0 0 12px', fontSize: '18px', fontWeight: '600', color: '#0A2540' }}>
                  {t('admin:restaurantsPage.deleteConfirmTitle')}
                </h3>
                <div style={{ textAlign: 'left', margin: '0 auto', maxWidth: '320px' }}>
                  <p style={{ margin: '0 0 12px', fontSize: '14px', color: '#4B5563' }}>
                    <strong style={{ color: '#DC2626' }}>{restaurantToDelete.name}</strong> {t('admin:restaurantsPage.deleteWillRemove')}
                  </p>
                  <div style={{ padding: '12px 16px', backgroundColor: '#FEF2F2', borderRadius: '8px', border: '1px solid #FECACA', fontSize: '13px', color: '#991B1B', lineHeight: '1.6' }}>
                    <div>• {t('admin:restaurantsPage.deleteItemOrders')}</div>
                    <div>• {t('admin:restaurantsPage.deleteItemInvoices')}</div>
                    <div>• {t('admin:restaurantsPage.deleteItemStaff')}</div>
                    <div>• {t('admin:restaurantsPage.deleteItemKitchen')}</div>
                    <div style={{ marginTop: '8px', fontWeight: '600' }}>{t('admin:restaurantsPage.thisActionCannotBeUndone')}</div>
                  </div>
                </div>
              </div>
            
        </CommonModal>
      )}

      {showSuccessModal && (
        <CommonModal isOpen={true} onClose={() => setShowSuccessModal(false)} title={t('admin:restaurantsPage.passwordGenerated')} size="small" footer={<>
          {successPassword && <ThemedButton variant="secondary" onClick={() => { navigator.clipboard.writeText(successPassword); setPasswordCopied(true); setTimeout(() => setPasswordCopied(false), 2000); }}>{passwordCopied ? t('admin:restaurantsPage.copied') : t('admin:restaurantsPage.copyPassword')}</ThemedButton>}
          <ThemedButton onClick={() => setShowSuccessModal(false)}>{t('admin:restaurantsPage.done')}</ThemedButton>
        </>}>
          <div style={{ marginBottom: '20px', fontSize: '14px', color: '#4B5563' }}>
            {successMessage} {t('admin:restaurantsPage.sharePasswordSecurely')}
          </div>
          {successPassword && (
            <div style={{ background: '#F1F4F8', border: '1px solid #C7CED6', borderRadius: '8px', padding: '16px', textAlign: 'center', marginBottom: '16px' }}>
              <div style={{ fontSize: '12px', color: '#4B5563', marginBottom: '8px', fontWeight: 600 }}>{t('admin:restaurantsPage.temporaryPassword')}</div>
              <div style={{ fontSize: '18px', fontWeight: 700, color: '#0A2540', fontFamily: 'monospace', letterSpacing: '1px', userSelect: 'all' as const }}>{successPassword}</div>
            </div>
          )}
          <div style={{ fontSize: '12px', color: '#DC2626' }}>{t('admin:restaurantsPage.thisPasswordWillNotBeShownAgainPleaseCopyItNow')}</div>
        </CommonModal>
      )}
    </>
  );
};

export default ManagerRestaurantsPage;