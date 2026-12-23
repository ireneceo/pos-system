import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SetupItem } from '../components/Common/SetupGuide';

import { getAuthToken } from '../utils/auth';
import { isPlayApp } from '../utils/playApp';
import { trackOnboarding } from '../utils/tracking';

// 제목·설명은 locales/<언어>/onboarding.json 의 item.<key>.label / .description
type SetupStep = Omit<SetupItem, 'label' | 'description'>;

interface UseSetupStatusParams {
  role: string;
  restaurantId?: string | number | null;
  brandId?: number | null;
  foodcourtId?: number | null;
}

interface CompanyData {
  address?: string;
  phone?: string;
  business_registration?: string;
  registration_no?: string;
  tax_id?: string;
  tax_no?: string;
  [key: string]: any;
}

interface RestaurantSettingsData {
  currency?: string;
  table_count?: number;
  floor_plan?: any;
  table_settings?: {
    qrCodeBaseUrl?: string;
    totalTables?: number;
    [key: string]: any;
  };
  operation_settings?: {
    timeZone?: string;
    openingTime?: string;
    closingTime?: string;
    orderTypes?: Record<string, boolean>;
    [key: string]: any;
  };
  payment_settings?: Record<string, any>;
  [key: string]: any;
}

function getAuthHeaders(): Record<string, string> {
  const token = getAuthToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function isCompanyInfoComplete(data: CompanyData | null): boolean {
  if (!data) return false;
  const regNo = data.business_registration || data.registration_no;
  const taxNo = data.tax_id || data.tax_no;
  return !!(data.address && data.phone && (regNo || taxNo));
}

export function useSetupStatus(params: UseSetupStatusParams) {
  const { t } = useTranslation('onboarding');
  const [items, setItems] = useState<SetupStep[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  // 매장만: 메뉴가 완전히 비었는지(브랜드 소속은 브랜드가 내려 주므로 제외) · 예시 메뉴(code SAMPLE-)가 남아 있는지
  const [menuState, setMenuState] = useState({ empty: false, hasSample: false });

  const { role, restaurantId, brandId, foodcourtId } = params;

  useEffect(() => {
    const fetchStatus = async () => {
      try {
        setLoading(true);
        const headers = getAuthHeaders();

        if ((role === 'Restaurant Admin' || role === 'Staff') && restaurantId) {
          const [companyRes, settingsRes, categoriesRes, menuRes, kitchenStationsRes, notificationRes, ordersRes] = await Promise.all([
            fetch(`/api/restaurants/${restaurantId}/company-info`, { headers }),
            fetch(`/api/restaurants/${restaurantId}`, { headers }),
            fetch(`/api/categories?restaurantId=${restaurantId}`, { headers }),
            fetch(`/api/menu?restaurant_id=${restaurantId}&excludeImage=true`, { headers }),
            fetch(`/api/kitchen-stations?restaurant_id=${restaurantId}`, { headers }),
            fetch(`/api/notification-settings/preferences`, { headers }),
            fetch(`/api/orders?restaurantId=${restaurantId}&limit=1`, { headers })
          ]);

          let companyData: CompanyData | null = null;
          let settingsData: RestaurantSettingsData | null = null;
          let categoryCount = 0;
          let menuItemCount = 0;
          let hasSample = false;
          let kitchenStationCount = 0;
          let hasNotificationSettings = false;

          if (companyRes.ok) {
            const result = await companyRes.json();
            companyData = result.data || result;
          }
          if (settingsRes.ok) {
            const result = await settingsRes.json();
            settingsData = result.data || result;
          }
          if (categoriesRes.ok) {
            const result = await categoriesRes.json();
            const cats = result.data || [];
            categoryCount = Array.isArray(cats) ? cats.length : 0;
          }
          if (menuRes.ok) {
            const result = await menuRes.json();
            const items = result.data?.items || result.data || [];
            menuItemCount = Array.isArray(items) ? items.length : 0;
            hasSample = Array.isArray(items) && items.some((p: any) => /^SAMPLE-\d+$/.test(String(p.code || '')));
          }
          if (kitchenStationsRes.ok) {
            const result = await kitchenStationsRes.json();
            // API shape: { success, data: { assignment_mode, stations: [...] } }.
            // Accept flat array for forward compat.
            const stations = Array.isArray(result.data)
              ? result.data
              : (result.data?.stations || []);
            kitchenStationCount = Array.isArray(stations) ? stations.length : 0;
          }
          if (notificationRes.ok) {
            const result = await notificationRes.json();
            hasNotificationSettings = !!(result.data?.preferences);
          }

          // 첫 주문: 이 매장 주문이 1건이라도 있으면 끝(POS·모바일 구분 없음)
          let hasOrder = false;
          if (ordersRes.ok) {
            const result = await ordersRes.json();
            hasOrder = Array.isArray(result.data) && result.data.length > 0;
          }

          // 1. Company Information
          const companyComplete = isCompanyInfoComplete(companyData);

          // 2. Store Settings: currency + timezone
          const hasCurrency = !!(settingsData?.currency);
          const opSettings = settingsData?.operation_settings;
          const hasTimezone = !!(opSettings?.timeZone);
          const storeComplete = hasCurrency && hasTimezone;

          // 3. Operating Hours: explicitly set (not empty)
          const hasHours = !!(opSettings?.openingTime && opSettings?.closingTime);

          // 4. Categories: at least 1
          const hasCategories = categoryCount > 0;

          // 5. Menu Items: at least 1
          const hasMenu = menuItemCount > 0;

          // 5. Payment Methods: at least 1 POS payment method enabled
          const paySettings = settingsData?.payment_settings;
          let hasPayment = false;
          if (paySettings && typeof paySettings === 'object') {
            hasPayment = Object.entries(paySettings).some(([key, val]: [string, any]) => {
              if (key === '_order' || !val || typeof val !== 'object') return false;
              return val.enabled && Array.isArray(val.availableIn) && val.availableIn.includes('pos');
            });
          }

          // 6. Kitchen Stations: at least 1 exists
          const hasKitchenStations = kitchenStationCount > 0;

          // 7. Floor Plan: floor_plan data has at least 1 table/element
          const floorPlan = settingsData?.floor_plan;
          const hasFloorPlan = !!(floorPlan && Array.isArray(floorPlan) && floorPlan.length > 0) ||
            !!(floorPlan && typeof floorPlan === 'object' && !Array.isArray(floorPlan) &&
              (Array.isArray((floorPlan as any).tables) ? (floorPlan as any).tables.length > 0 :
               Array.isArray((floorPlan as any).elements) ? (floorPlan as any).elements.length > 0 : false));

          // 8. Mobile Order: any order type enabled in operation_settings
          const orderTypes = opSettings?.orderTypes;
          const hasMobileOrder = !!(orderTypes && typeof orderTypes === 'object' &&
            Object.values(orderTypes).some((v: any) => v === true));

          // 9. Notification Settings: preferences exist
          const hasNotifications = hasNotificationSettings;

          // 10. QR Codes: qrCodeBaseUrl configured in table_settings
          const tableSettings = settingsData?.table_settings;
          const hasQRCodes = !!(tableSettings?.qrCodeBaseUrl);

          // 순서 = 제품을 먼저 써 보고(첫 주문 받기), 서류는 맨 끝(회사 정보) — 2026-12-23 D56
          const setupItems: SetupStep[] = [
            {
              key: 'categories',
              group: 'start',
              path: `/restaurant/${restaurantId}/categories`,
              completed: hasCategories
            },
            {
              key: 'menu_items',
              group: 'start',
              path: `/restaurant/${restaurantId}/menu`,
              completed: hasMenu,
              dependsOn: ['categories']
            },
            {
              key: 'first_order',
              group: 'start',
              path: `/restaurant/${restaurantId}/pos-terminal`,
              completed: hasOrder,
              dependsOn: ['menu_items']
            },
            {
              key: 'mobile_order',
              group: 'start',
              path: `/restaurant/${restaurantId}/settings?tab=mobileOrder`,
              completed: hasMobileOrder,
              dependsOn: ['menu_items']
            },
            {
              key: 'payment_methods',
              group: 'ready',
              path: `/restaurant/${restaurantId}/settings?tab=payment`,
              completed: hasPayment
            },
            {
              key: 'kitchen_stations',
              group: 'ready',
              path: `/restaurant/${restaurantId}/settings?tab=kitchenStations`,
              completed: hasKitchenStations,
              dependsOn: ['categories']
            },
            {
              key: 'floor_plan',
              group: 'ready',
              path: `/restaurant/${restaurantId}/floor-plan-editor`,
              completed: hasFloorPlan
            },
            {
              key: 'qr_codes',
              group: 'ready',
              path: `/restaurant/${restaurantId}/settings?tab=operations`,
              completed: hasQRCodes,
              dependsOn: ['floor_plan']
            },
            {
              key: 'operating_hours',
              group: 'ready',
              path: `/restaurant/${restaurantId}/settings?tab=operations`,
              completed: hasHours,
              dependsOn: ['store_settings']
            },
            {
              key: 'store_settings',
              group: 'ready',
              path: `/restaurant/${restaurantId}/settings?tab=store`,
              completed: storeComplete
            },
            {
              key: 'notifications',
              group: 'ready',
              path: `/restaurant/${restaurantId}/notification-settings`,
              completed: hasNotifications
            },
            {
              key: 'company_info',
              group: 'ready',
              path: `/restaurant/${restaurantId}/company-information`,
              completed: companyComplete
            }
          ];
          trackOnboarding(restaurantId, { first_menu: hasMenu, first_order: hasOrder, mobile_order_on: hasMobileOrder });
          setItems(setupItems);
          setMenuState({ empty: categoriesRes.ok && menuRes.ok && settingsRes.ok && !settingsData?.brand_id && !hasCategories && !hasMenu, hasSample });

        } else if ((role === 'Brand General' || role === 'Brand Manager') && brandId) {
          const [companyRes, brandProductsRes, recipesRes, ingredientsRes, restaurantsRes] = await Promise.all([
            fetch('/api/brands/company-info', { headers }),
            fetch('/api/brand-products?limit=1', { headers }),
            fetch('/api/product-recipes?limit=1', { headers }),
            fetch('/api/product-ingredients?limit=1', { headers }),
            fetch(`/api/brands/${brandId}`, { headers })
          ]);

          let companyData: CompanyData | null = null;
          let hasBrandProducts = false;
          let hasRecipes = false;
          let hasIngredients = false;
          let hasLinkedRestaurants = false;

          if (companyRes.ok) {
            const result = await companyRes.json();
            companyData = result.data || result;
          }
          if (brandProductsRes.ok) {
            const result = await brandProductsRes.json();
            const products = result.data || [];
            hasBrandProducts = Array.isArray(products) ? products.length > 0 : false;
          }
          if (recipesRes.ok) {
            const result = await recipesRes.json();
            const recipes = result.data || [];
            hasRecipes = Array.isArray(recipes) ? recipes.length > 0 : false;
          }
          if (ingredientsRes.ok) {
            const result = await ingredientsRes.json();
            const ingredients = result.data || [];
            hasIngredients = Array.isArray(ingredients) ? ingredients.length > 0 : false;
          }
          if (restaurantsRes.ok) {
            const result = await restaurantsRes.json();
            const brand = result.data || result;
            const list = brand?.restaurants || [];
            hasLinkedRestaurants = Array.isArray(list) ? list.length > 0 : false;
          }

          setItems([
            {
              key: 'linked_restaurants',
              path: '/pos/brand/general/management',
              completed: hasLinkedRestaurants
            },
            {
              key: 'brand_ingredients',
              path: '/pos/brand-ingredients',
              completed: hasIngredients
            },
            {
              key: 'brand_products',
              path: '/pos/brand-products',
              completed: hasBrandProducts
            },
            {
              key: 'product_recipes',
              path: '/pos/brand-product-recipes',
              completed: hasRecipes,
              dependsOn: ['brand_products', 'brand_ingredients']
            },
            {
              key: 'company_info',
              path: '/pos/brand/company-info',
              completed: isCompanyInfoComplete(companyData)
            }
          ]);

        } else if ((role === 'Foodcourt General' || role === 'Foodcourt Manager') && foodcourtId) {
          const [companyRes, restaurantsRes, branchesRes] = await Promise.all([
            fetch('/api/foodcourts/company-info', { headers }),
            fetch(`/api/foodcourts/${foodcourtId}/restaurants`, { headers }),
            fetch(`/api/foodcourts/${foodcourtId}/branches`, { headers })
          ]);

          let companyData: CompanyData | null = null;
          let hasTenantRestaurants = false;
          let hasBranch = false;
          let hasFloorPlanFc = false;

          if (companyRes.ok) {
            const result = await companyRes.json();
            companyData = result.data || result;
          }
          if (restaurantsRes.ok) {
            const result = await restaurantsRes.json();
            const restaurants = result.data || [];
            hasTenantRestaurants = Array.isArray(restaurants) ? restaurants.length > 0 : false;
          }
          if (branchesRes.ok) {
            const result = await branchesRes.json();
            const branches = (Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : []);
            hasBranch = Array.isArray(branches) ? branches.length > 0 : false;
            // any branch with units → floor plan considered set up
            hasFloorPlanFc = Array.isArray(branches) && branches.some((b: any) =>
              Array.isArray(b.units) ? b.units.length > 0 : (b.unit_count || 0) > 0
            );
          }

          setItems([
            {
              key: 'first_branch',
              path: '/pos/foodcourt/branches',
              completed: hasBranch
            },
            {
              key: 'fc_floor_plan',
              path: '/pos/foodcourt/floor-plan',
              completed: hasFloorPlanFc,
              dependsOn: ['first_branch']
            },
            {
              key: 'tenant_restaurants',
              path: '/pos/foodcourt/tenancy',
              completed: hasTenantRestaurants,
              dependsOn: ['first_branch']
            },
            {
              key: 'company_info',
              path: '/pos/foodcourt/company-info',
              completed: isCompanyInfoComplete(companyData)
            }
          ]);

        } else if (role === 'Restaurant Owner') {
          const ownerRes = await fetch('/api/owner/restaurants', { headers });
          let restaurants: any[] = [];
          if (ownerRes.ok) {
            const result = await ownerRes.json();
            restaurants = (Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : []);
            if (!Array.isArray(restaurants)) restaurants = [];
          }
          const hasRestaurant = restaurants.length > 0;
          const hasAdmin = restaurants.some(r => r.admin_id || r.adminId);
          const hasActivePlan = restaurants.some(r =>
            r.subscription_status === 'active' ||
            (Number(r.plan_amount) || 0) > 0
          );

          setItems([
            {
              key: 'first_restaurant',
              path: '/pos/owner/restaurants',
              completed: hasRestaurant
            },
            {
              key: 'assign_admin',
              path: '/pos/owner/restaurants',
              completed: hasAdmin,
              dependsOn: ['first_restaurant']
            },
            // 안드로이드 앱(Play) 안에서는 «구독 활성화» 항목을 빼 둔다 — 앱 안 구독 유도 금지 (2026-11-18 · utils/playApp)
            ...(isPlayApp() ? [] : [{
              key: 'activate_plan',
              path: '/pos/owner/subscriptions',
              completed: hasActivePlan,
              dependsOn: ['first_restaurant']
            }])
          ]);

        } else if (role === 'System Admin') {
          const [adminSettingsRes, plansRes, paymentRes, siteSettingsRes] = await Promise.all([
            fetch('/api/admin/settings', { headers }),
            fetch('/api/plans?type=template&limit=1', { headers }),
            fetch('/api/admin/payment-settings', { headers }),
            fetch('/api/site-settings', { headers })
          ]);

          let adminCompany: CompanyData | null = null;
          let hasPlanTemplate = false;
          let hasPaymentChannel = false;
          let hasSmtp = false;

          if (adminSettingsRes.ok) {
            const result = await adminSettingsRes.json();
            adminCompany = result.data || result;
          }
          if (plansRes.ok) {
            const result = await plansRes.json();
            const list = (Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : []);
            hasPlanTemplate = Array.isArray(list) ? list.length > 0 : false;
          }
          if (paymentRes.ok) {
            const result = await paymentRes.json();
            const settings = result.data || result || {};
            hasPaymentChannel = Object.entries(settings).some(([k, v]: [string, any]) =>
              k !== '_order' && v && typeof v === 'object' && v.enabled === true
            );
          }
          if (siteSettingsRes.ok) {
            const result = await siteSettingsRes.json();
            const s = result.data || result || {};
            hasSmtp = !!(s.smtp_host || s.smtpHost);
          }

          setItems([
            {
              key: 'admin_company',
              path: '/pos/admin/settings',
              completed: isCompanyInfoComplete(adminCompany)
            },
            {
              key: 'admin_smtp',
              path: '/pos/admin/site-settings?tab=email',
              completed: hasSmtp
            },
            {
              key: 'admin_plan_templates',
              path: '/pos/admin/plans',
              completed: hasPlanTemplate
            },
            {
              key: 'admin_payment',
              path: '/pos/admin/payment-settings',
              completed: hasPaymentChannel
            }
          ]);

        } else {
          setItems([]);
        }
      } catch (err) {
        console.error('useSetupStatus Error:', err);
        setItems([]);
      } finally {
        setLoading(false);
      }
    };

    fetchStatus();
  }, [role, restaurantId, brandId, foodcourtId, reloadKey]);

  const labelled = useMemo<SetupItem[]>(() => items.map(item => ({
    ...item,
    label: t(`item.${item.key}.label`),
    description: t(`item.${item.key}.description`)
  })), [items, t]);

  return { items: labelled, loading, menuState, reload: () => setReloadKey(k => k + 1) };
}
