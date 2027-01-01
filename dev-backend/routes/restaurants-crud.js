// 레스토랑 CRUD (list/get/create/update/delete) + 조회
// 마운트: /api/restaurants

const express = require('express');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const router = express.Router();

// ─── Receipt logo as PNG raster (server-side conversion) ──────────────────
// SVG / JPG / PNG 무관 — 모두 80mm-thermal-friendly PNG raster 로 변환 응답.
// 매장이 SVG 업로드 + QZ Tray pixel/html render 가 SVG 못 fetch 하거나 못
// rasterize 하던 문제 (2026-05-27 매장 The Fire 영업 critical) 의 근본 해결.
// 익명 endpoint — 영수증 인쇄 흐름 안에서 직접 fetch.
// NOTE: no `.png` extension on the path — nginx routes `*.png` requests to the
// static-file location *before* `/api/` proxy_pass (regex location precedence),
// so a `.png` URL would never reach the backend. We respond with content-type
// image/png regardless and the browser renders fine.
router.get('/:id/receipt-logo', async (req, res) => {
  try {
    const r = await Restaurant.findByPk(req.params.id, { attributes: ['printer_settings'] });
    if (!r) return res.status(404).send();
    const ps = r.printer_settings || {};
    const rs = ps.receiptSettings || {};
    const logoRef = rs.receiptLogo;
    if (!logoRef) return res.status(404).send();
    let buf;
    // 점검 amxwpssvd69-16: 서버가 바깥 주소를 대신 가져오지 않는다. 주소 모양이어도 우리 /uploads/ 파일이면 디스크에서 읽고,
    //   그 밖의 주소는 404 — 화면(StoreContext)이 실패하면 브라우저에서 원래 주소를 직접 받아 쓰는 길이 따로 있다.
    let localRef = logoRef;
    if (/^https?:\/\//i.test(logoRef)) {
      let u; try { u = new URL(logoRef); } catch { return res.status(404).send(); }
      if (!u.pathname.startsWith('/uploads/')) return res.status(404).send();
      try { localRef = decodeURIComponent(u.pathname); } catch { return res.status(404).send(); }
    }
    if (localRef.startsWith('data:')) {
      // base64 data URL — strip header, decode body. Older uploads may have stored this.
      const comma = localRef.indexOf(',');
      if (comma < 0) return res.status(400).send();
      buf = Buffer.from(localRef.slice(comma + 1), 'base64');
    } else {
      // Relative path → shared uploads root (/var/www/uploads), matching server.js
      // `app.use('/uploads', express.static('/var/www/uploads'))`. The previous
      // `path.join(__dirname, '..', ...)` resolved to <backend>/uploads which
      // does not exist — silently 404'd for every restaurant's receipt logo.
      const uploadsRoot = '/var/www/uploads';
      const rel = localRef.replace(/^\/?uploads\//, '').replace(/^\//, '');
      const filePath = path.resolve(uploadsRoot, rel);
      if (!filePath.startsWith(uploadsRoot + path.sep)) return res.status(403).send();
      if (!fs.existsSync(filePath)) return res.status(404).send();
      buf = fs.readFileSync(filePath);
    }
    const png = await sharp(buf, { density: 300 }).resize(480, 160, { fit: 'inside', background: { r: 255, g: 255, b: 255, alpha: 1 } }).flatten({ background: '#fff' }).png().toBuffer();
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.type('png').send(png);
  } catch (e) {
    console.error('[receipt-logo.png]', e.message);
    res.status(500).send();
  }
});

require('../models'); // Load associations
const Restaurant = require('../models/Restaurant');
const User = require('../models/User');
const Brand = require('../models/Brand');
const Foodcourt = require('../models/Foodcourt');
const Invoice = require('../models/Invoice');
const Order = require('../models/Order');
const PlanTemplate = require('../models/PlanTemplate');
const Category = require('../models/Category');
const Product = require('../models/Product');
const AddonModule = require('../models/AddonModule');
const { Recipe, Ingredient, RecipeIngredient } = require('../models');
const CompanySettings = require('../models/CompanySettings');
const { Op } = require('sequelize');
const { authenticateToken, checkRestaurantAccess, requireRole, requireRestaurantScope } = require('../middleware/auth');
const { validateRestaurantCreation } = require('../middleware/validation');
const { getTodayBounds, getRestaurantTimezone } = require('../utils/dateTimeHelper');
const { deleteOldImages } = require('../utils/imageProcessor');
const { newRestaurantPaymentSettings } = require('../utils/newRestaurantPaymentSettings');
const {
  guardPrinterSettings,
  guardPaymentSettings,
  guardOperationSettings,
  guardShallowSettings,
} = require('../utils/settingsGuard');


router.get('/', authenticateToken, async (req, res) => {
  try {
    const { brand_id, search, limit, status } = req.query;
    const { Op } = require('sequelize');

    // Build include options for managers
    const managersInclude = {
      model: User,
      as: 'managers',
      attributes: ['id', 'full_name', 'username', 'email', 'role'],
      through: { attributes: ['is_primary', 'relationship_type'] }
    };

    // Build where clause
    const whereClause = {};

    // Filter by brand_id if provided
    if (brand_id) {
      whereClause.brand_id = brand_id;
    }

    // Filter by status (comma-separated multi-value support, e.g. ?status=active,trial)
    if (status && typeof status === 'string' && status.trim()) {
      const allowed = ['active', 'inactive', 'trial', 'overdue', 'suspended', 'expired', 'cancelled'];
      const values = status.split(',').map(s => s.trim()).filter(v => allowed.includes(v));
      if (values.length === 1) whereClause.status = values[0];
      else if (values.length > 1) whereClause.status = { [Op.in]: values };
    }

    // Server-side text search (name, branch_name, slug, phone, address)
    if (search && typeof search === 'string' && search.trim().length > 0) {
      const term = `%${search.trim()}%`;
      whereClause[Op.or] = [
        { name: { [Op.like]: term } },
        { branch_name: { [Op.like]: term } },
        { slug: { [Op.like]: term } },
        { phone: { [Op.like]: term } },
        { address: { [Op.like]: term } }
      ];
    }

    // Filter restaurants based on user role
    if (req.user && (req.user.role === 'Brand General' || req.user.role === 'Brand Manager')) {
      // 2026-11-01 Fable 설계 §2-1-2: «내 매장» = 브랜드 매장(소유 ∪ 배정 · BM 은 회사/고른 브랜드) ∪ 매니저 행.
      //   예전엔 매니저 행만 봐서 brand_id 로만 붙은 새 매장·브랜드 매니저(행 0)가 빈 목록이었다.
      //   주문 목록(🔒 orders-crud GET /)과 같은 답. search 가 Op.or 를 쓰므로 id 키로 둔다.
      const { restaurantIdsForBrandUser } = require('../utils/managerBrandScope');
      const scopeIds = await restaurantIdsForBrandUser(req.user);
      whereClause.id = { [Op.in]: scopeIds.length ? scopeIds : [0] };
    } else if (req.user && (req.user.role === 'Foodcourt General' || req.user.role === 'Foodcourt Manager') && req.user.foodcourt_id) {
      // Scope to restaurants assigned to this foodcourt
      whereClause.foodcourt_id = req.user.foodcourt_id;
      // Branch-scoped Foodcourt Manager: further limit to restaurants in their branch
      if (req.user.role === 'Foodcourt Manager' && req.user.branch_id) {
        whereClause.branch_id = req.user.branch_id;
      }
    } else if (req.user && req.user.role !== 'System Admin') {
      // 2026-07-25 보안: 위 두 분기에 안 걸리는 역할은 **스코핑이 통째로 없어서 전 매장**을
      // 받아갔다(Supplier·Staff·Restaurant Admin·Owner, 그리고 foodcourt_id/brand_id 가
      // 미배정된 Foodcourt/Brand 역할). 응답이 allowlist 라 게이트웨이 비밀키는 안 나갔지만
      // 타 매장의 email·phone·주소·사업자등록번호·세금ID·플랜금액·거래조건과 **당일 매출·주문수**
      // 까지 나갔다.
      //
      // 또한 이건 "목록엔 보이는데 상세는 403" 의 원인이기도 하다 — 상세는
      // requireRestaurantScope 로 막히므로, 목록만 열려 있으면 클릭하는 순간 죽는다.
      // ⇒ 목록을 상세 게이트와 같은 범위로 좁힌다(list ⊆ detail 불변식).
      //
      // 프론트 실측: 이 목록을 부르는 곳은 SA·BG/BM·FG/FM·매니저 콘솔·계약상세뿐이고
      // Supplier/Staff/RA/POS/모바일 호출부는 0건. Owner 는 별도 /api/owner/restaurants 사용.
      const { Op: ScopeOp } = require('sequelize');
      if (req.user.role === 'Restaurant Admin' || req.user.role === 'Staff') {
        whereClause.id = req.user.restaurant_id || 0;   // 자기 매장만 (미배정이면 0건)
      } else if (req.user.role === 'Restaurant Owner') {
        const { RestaurantManager } = require('../models');
        const owned = await RestaurantManager.findAll({
          where: { manager_id: req.user.id, relationship_type: 'ownership' },
          attributes: ['restaurant_id']
        });
        whereClause.id = { [ScopeOp.in]: owned.map(o => o.restaurant_id).concat([0]) };
      } else {
        // Supplier 등 매장 목록이 업무상 필요 없는 역할 + 스코프 미배정 감독역할 → 0건
        whereClause.id = 0;
      }
    }

    const findOpts = {
      where: whereClause,
      include: [
        {
          model: User,
          as: 'admin',
          attributes: ['id', 'full_name', 'username', 'email', 'phone', 'role']
        },
        managersInclude,
        {
          model: Brand,
          as: 'brand',
          attributes: ['id', 'name', 'code', 'logo_url']
        },
        {
          model: require('../models').FoodcourtBranch,
          as: 'branch',
          attributes: ['id', 'name', 'code']
        }
      ],
      order: [['createdAt', 'DESC']]
    };

    // Apply limit when explicitly requested (e.g., dropdown search)
    const parsedLimit = parseInt(limit, 10);
    if (Number.isFinite(parsedLimit) && parsedLimit > 0 && parsedLimit <= 100) {
      findOpts.limit = parsedLimit;
    }

    const restaurants = await Restaurant.findAll(findOpts);

    // Batch fetch today's sales, orders, and staff count for all restaurants
    const restaurantIds = restaurants.map(r => r.id);
    const todayStatsMap = {};
    const staffCountMap = {};

    if (restaurantIds.length > 0) {
      try {
        const { sequelize } = require('../config/database');
        const { QueryTypes } = require('sequelize');

        // Today's sales & orders (completed/served orders)
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);

        const salesStats = await sequelize.query(`
          SELECT restaurant_id,
            COALESCE(SUM(${require('../utils/staffMealAllowance').REVENUE_SQL}), 0) as total_sales, -- 스탭밀 몫 뺌 (2026-12-15)
            SUM(CASE WHEN ${require('../utils/staffMealAllowance').FULL_STAFF_MEAL_SQL} THEN 0 ELSE 1 END) as order_count
          FROM orders
          WHERE restaurant_id IN (:ids)
            AND status IN ('completed', 'served')
            AND createdAt BETWEEN :start AND :end
          GROUP BY restaurant_id
        `, {
          replacements: { ids: restaurantIds, start: todayStart, end: todayEnd },
          type: QueryTypes.SELECT
        });

        salesStats.forEach(s => {
          todayStatsMap[s.restaurant_id] = {
            sales: parseFloat(s.total_sales) || 0,
            orders: parseInt(s.order_count) || 0
          };
        });

        // Staff count per restaurant
        const staffStats = await sequelize.query(`
          SELECT restaurant_id, COUNT(*) as cnt
          FROM users
          WHERE restaurant_id IN (:ids)
            AND role IN ('Staff', 'Restaurant Admin')
          GROUP BY restaurant_id
        `, {
          replacements: { ids: restaurantIds },
          type: QueryTypes.SELECT
        });

        staffStats.forEach(s => {
          staffCountMap[s.restaurant_id] = parseInt(s.cnt) || 0;
        });
      } catch (err) {
        console.error('Error fetching restaurant stats:', err.message);
      }
    }

    // Batch fetch active/in-progress contracts → primary per restaurant for badge display
    const contractSummaryMap = {};
    if (restaurantIds.length > 0) {
      try {
        const { Contract } = require('../models');
        const { Op: SeqOp } = require('sequelize');
        const stagePriority = { active: 0, setup: 1, contracting: 2, proposal: 3 };
        const linkedContracts = await Contract.findAll({
          where: { restaurant_id: { [SeqOp.in]: restaurantIds }, stage: { [SeqOp.notIn]: ['terminated', 'expired', 'renewed'] } },
          attributes: ['id', 'restaurant_id', 'contract_number', 'entity_type', 'entity_id', 'contract_type', 'stage', 'start_date', 'end_date', 'currency', 'updatedAt'],
          order: [['updatedAt', 'DESC']]
        });
        const grouped = {};
        for (const c of linkedContracts) {
          const rid = c.restaurant_id;
          if (!grouped[rid]) grouped[rid] = [];
          grouped[rid].push(c);
        }
        for (const rid of Object.keys(grouped)) {
          const sorted = grouped[rid].sort((a, b) => (stagePriority[a.stage] ?? 99) - (stagePriority[b.stage] ?? 99));
          const c = sorted[0];
          contractSummaryMap[rid] = {
            id: c.id,
            contract_number: c.contract_number,
            entity_type: c.entity_type,
            entity_id: c.entity_id,
            contract_type: c.contract_type,
            stage: c.stage,
            start_date: c.start_date,
            end_date: c.end_date,
            currency: c.currency
          };
        }
      } catch (err) {
        console.error('Error fetching contract summaries:', err.message);
      }
    }

    // Transform data to match frontend interface
    const transformedRestaurants = restaurants.map(restaurant => {
      const restaurantData = restaurant.toJSON();

      // Restaurant Admin (Owner) - via admin_id (1:1)
      const adminData = restaurantData.admin || null;

      // Oversight managers (Brand/Foodcourt) - via RestaurantManager (N:M)
      // 소유(ownership) 연결은 감독 매니저가 아니다 — 수정 창이 그 목록을 그대로 되돌려 보내면
      // 오너 연결이 감독으로 바뀐다(2026-09-27 R1).
      const managers = (restaurantData.managers || []).filter(m =>
        m.role !== 'Restaurant Admin' && m.role !== 'Staff'
        && m.RestaurantManager?.relationship_type !== 'ownership'
      );
      const primaryManager = managers.find(m => m.RestaurantManager?.is_primary) || managers[0];

      return {
        id: restaurantData.id.toString(),
        name: restaurantData.name,
        branch_name: restaurantData.branch_name || null,
        // 매장 시간대 — 화면이 주문 날짜를 매장 기준으로 가르는 데 쓴다(2026-11-01 · 비밀 아님)
        timeZone: (() => { try { const os = typeof restaurantData.operation_settings === 'string' ? JSON.parse(restaurantData.operation_settings) : restaurantData.operation_settings; return (os && os.timeZone) || null; } catch (e) { return null; } })(),
        // Admin (Owner) 정보
        admin: adminData ? {
          id: adminData.id.toString(),
          name: adminData.full_name || adminData.username,
          username: adminData.username,
          email: adminData.email,
          phone: adminData.phone || '',
          role: adminData.role
        } : null,
        // 하위 호환: managerId/managerName 유지 (프론트엔드 호환)
        managerId: restaurantData.admin_id ? restaurantData.admin_id.toString() : (primaryManager ? primaryManager.id.toString() : ''),
        managerName: restaurantData.admin_name || (adminData ? adminData.full_name || adminData.username : (primaryManager ? primaryManager.full_name || primaryManager.username : 'Unassigned')),
        // 감독 매니저 (Brand/Foodcourt만)
        managers: managers.map(m => ({
          id: m.id.toString(),
          name: m.full_name || m.username,
          email: m.email,
          role: m.role,
          isPrimary: m.RestaurantManager?.is_primary || false
        })),
        brandId: restaurantData.brand_id ? restaurantData.brand_id.toString() : null,
        brand_id: restaurantData.brand_id || null,
        brand: restaurantData.brand ? {
          id: restaurantData.brand.id.toString(),
          name: restaurantData.brand.name,
          code: restaurantData.brand.code,
          logoUrl: restaurantData.brand.logo_url
        } : null,
        location: restaurantData.address || '',
        cuisine: restaurantData.cuisine || 'Various',
        status: restaurantData.status || 'inactive',
        todaySales: todayStatsMap[restaurantData.id]?.sales || 0,
        todayOrders: todayStatsMap[restaurantData.id]?.orders || 0,
        staffCount: staffCountMap[restaurantData.id] || 0,
        rating: 4.5, // Default value
        createdAt: restaurantData.createdAt,
        lastOrder: restaurantData.updatedAt,
        email: restaurantData.email || '',
        phone: restaurantData.phone || '',
        address: restaurantData.address || '',
        planType: restaurantData.plan_type || 'Basic Plan',
        planAmount: restaurantData.plan_amount ? restaurantData.plan_amount.toString() : '29.00',
        subscriptionStart: restaurantData.subscription_start ? restaurantData.subscription_start.toISOString().split('T')[0] : null,
        subscriptionEnd: restaurantData.subscription_end ? restaurantData.subscription_end.toISOString().split('T')[0] : null,
        billing_cycle: restaurantData.billing_cycle || 'monthly',
        auto_renew: restaurantData.auto_renew !== undefined && restaurantData.auto_renew !== null ? restaurantData.auto_renew : true,
        menu_item_limit: restaurantData.menu_item_limit || 50,
        order_limit: restaurantData.order_limit || 1000,
        staff_limit: restaurantData.staff_limit || 5,
        payment_model: restaurantData.payment_model || 'restaurant',
        contract_summary: contractSummaryMap[restaurantData.id] || null,
        foodcourt_id: restaurantData.foodcourt_id || null,
        // BG/FG → Restaurant trade billing terms (see docs/BG_FG_TRADE_BILLING.md)
        brand_billing_terms: restaurantData.brand_billing_terms || null,
        foodcourt_billing_terms: restaurantData.foodcourt_billing_terms || null,
        branch_id: restaurantData.branch_id || null,
        branch: restaurantData.branch ? {
          id: restaurantData.branch.id,
          name: restaurantData.branch.name,
          code: restaurantData.branch.code
        } : null,
        city: restaurantData.city || '',
        state: restaurantData.state || '',
        postalCode: restaurantData.postal_code || '',
        country: restaurantData.country || 'MY',
        latitude: restaurantData.latitude ?? null,
        longitude: restaurantData.longitude ?? null,
        businessRegistration: restaurantData.business_registration || '',
        taxId: restaurantData.tax_id || '',
        currency: restaurantData.currency || 'MYR',
        discount_type: restaurantData.discount_type || 'none',
        discount_value: restaurantData.discount_value ? parseFloat(restaurantData.discount_value) : 0,
        discount_reason: restaurantData.discount_reason || null,
        reservation_settings: restaurantData.reservation_settings || null,
        is_demo: restaurantData.is_demo || false,
        is_test: restaurantData.is_test || false
      };
    });

    res.json(transformedRestaurants);
  } catch (error) {
    console.error('Error fetching restaurants:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch restaurants', code: 'INTERNAL_ERROR' } });
  }
});

// Get restaurants for a specific manager
router.get('/manager/:managerId', authenticateToken, async (req, res) => {
  try {
    const { managerId } = req.params;

    // 2026-07-25 보안: 자기검사가 없어 아무 인증 계정이나 임의 managerId 를 넣어 그 사람 관할
    // 매장 전 컬럼(toJSON 벌크 — payment_settings·printer_settings 포함)을 받아갈 수 있었다.
    // 바로 아래 '/available/:managerId' 가 쓰는 것과 동일한 패턴.
    if (String(managerId) !== String(req.user.id) && req.user.role !== 'System Admin') {
      return res.status(403).json({ success: false, error: { message: 'Not authorized', code: 'FORBIDDEN' } });
    }

    // Get the target user to determine scope strategy
    const targetUser = await User.findByPk(managerId, { attributes: ['id', 'role', 'brand_id', 'foodcourt_id'] });
    if (!targetUser) {
      return res.status(404).json({ success: false, error: { message: 'User not found', code: 'NOT_FOUND' } });
    }

    let restaurants;
    if ((targetUser.role === 'Foodcourt General' || targetUser.role === 'Foodcourt Manager') && targetUser.foodcourt_id) {
      // Foodcourt-scoped: all restaurants in this foodcourt
      restaurants = await Restaurant.findAll({
        where: { foodcourt_id: targetUser.foodcourt_id },
        order: [['createdAt', 'DESC']]
      });
    } else if (targetUser.role === 'Brand General' || targetUser.role === 'Brand Manager') {
      // Brand-scoped: all restaurants under brands owned by this user (multi-brand support)
      // 2026-11-01 Fable 설계 §2-1-2: GET / 와 같은 규칙(브랜드 매장 ∪ 매니저 행). 예전엔 owner_id 만 봐서
      //   브랜드 매니저·배정만 된 BG 는 늘 0개였다. 판정 대상은 DB 에서 다시 읽은 targetUser(brand_id 포함).
      const { restaurantIdsForBrandUser } = require('../utils/managerBrandScope');
      //   본인 요청이면 토큰의 사용자(모자 투영 brand_scope_fixed·managed_brand_ids 포함)로 판정 — GET / 와 같은 입력.
      const scopeUser = (String(managerId) === String(req.user.id) && ['Brand General', 'Brand Manager'].includes(req.user.role)) ? req.user : targetUser;
      const scopeIds = await restaurantIdsForBrandUser(scopeUser);
      restaurants = scopeIds.length === 0 ? [] : await Restaurant.findAll({
        where: { id: scopeIds },
        order: [['createdAt', 'DESC']]
      });
    } else {
      // Default (Restaurant Owner): restaurants via RestaurantManager join
      restaurants = await Restaurant.findAll({
        include: [{
          model: User,
          as: 'managers',
          where: { id: managerId },
          attributes: [],
          through: { attributes: [] }
        }],
        order: [['createdAt', 'DESC']]
      });
    }

    // Batch fetch today's sales, orders, and staff count
    const restaurantIds = restaurants.map(r => r.id);
    const todayStatsMap = {};
    const staffCountMap = {};

    if (restaurantIds.length > 0) {
      try {
        const { sequelize } = require('../config/database');
        const { QueryTypes } = require('sequelize');

        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);

        const salesStats = await sequelize.query(`
          SELECT restaurant_id,
            COALESCE(SUM(${require('../utils/staffMealAllowance').REVENUE_SQL}), 0) as total_sales, -- 스탭밀 몫 뺌 (2026-12-15)
            SUM(CASE WHEN ${require('../utils/staffMealAllowance').FULL_STAFF_MEAL_SQL} THEN 0 ELSE 1 END) as order_count
          FROM orders
          WHERE restaurant_id IN (:ids)
            AND status IN ('completed', 'served')
            AND createdAt BETWEEN :start AND :end
          GROUP BY restaurant_id
        `, {
          replacements: { ids: restaurantIds, start: todayStart, end: todayEnd },
          type: QueryTypes.SELECT
        });

        salesStats.forEach(s => {
          todayStatsMap[s.restaurant_id] = {
            sales: parseFloat(s.total_sales) || 0,
            orders: parseInt(s.order_count) || 0
          };
        });

        const staffStats = await sequelize.query(`
          SELECT restaurant_id, COUNT(*) as cnt
          FROM users
          WHERE restaurant_id IN (:ids)
            AND role IN ('Staff', 'Restaurant Admin')
          GROUP BY restaurant_id
        `, {
          replacements: { ids: restaurantIds },
          type: QueryTypes.SELECT
        });

        staffStats.forEach(s => {
          staffCountMap[s.restaurant_id] = parseInt(s.cnt) || 0;
        });
      } catch (err) {
        console.error('Error fetching manager restaurant stats:', err.message);
      }
    }

    const result = restaurants.map(r => {
      const data = r.toJSON();
      return {
        ...data,
        todaySales: todayStatsMap[data.id]?.sales || 0,
        todayOrders: todayStatsMap[data.id]?.orders || 0,
        staffCount: staffCountMap[data.id] || 0
      };
    });

    res.json(result);
  } catch (error) {
    console.error('[Restaurants] Error fetching manager restaurants:', error.message);
    res.status(500).json({ error: 'Failed to fetch manager restaurants', details: error.message });
  }
});

// Get restaurant details
// Get restaurant by slug
// 공개 라우트 - 모바일 고객이 slug로 레스토랑 정보 조회
// 보안: 민감정보(business_registration, tax_id, bank_account_name 등 일부)는 응답에 포함되지만
// 결제 흐름에 필요. manager 개인정보(email/phone)는 제외.
// 손님(익명)이 모바일 QR URL 의 slug 로 매장을 여는 공개 엔드포인트.
// 2026-07-25 보안: 이전에는 toJSON() 전 컬럼(80개)을 그대로 내보내 **토큰 없이** 매장의
// printer_settings·business_registration·tax_id·legal_*·bank_*·plan_*·payment_settings.online.config
// (stripeSecretKey/paypalClientSecret) 까지 읽혔다. slug 는 QR URL 에 박혀 있어 공개값이므로
// 추측조차 필요 없었다 — 인증이 필요한 /:id 보다 상위 결함.
// 이제 손님 화면이 실제로 쓰는 필드만 내보낸다(모바일 8개 페이지 + StoreContext 실측 기준).
const PUBLIC_SLUG_FIELDS = [
  'id', 'name', 'branch_name', 'slug', 'logo_url', 'country', 'status', 'is_demo',
  'currency', 'cash_rounding', 'rounding_apply_to',
  'operation_settings', 'table_settings', 'mobile_settings', 'reservation_settings', 'floor_plan',
  'address', 'address_line_2', 'city', 'state', 'postal_code', 'phone',
  // 아래 4개는 현재 Restaurant 모델에 컬럼이 없어 실응답엔 안 나온다(모바일이 `|| ''` 로 폴백).
  // 손님 표시용으로 의도된 이름이라, 나중에 컬럼이 생겨도 조용히 누락되지 않도록 미리 넣어 둔다.
  'description', 'logo', 'is_open', 'opening_hours'
];

router.get('/slug/:slug', async (req, res) => {
  try {
    const restaurant = await Restaurant.findOne({
      where: { slug: req.params.slug }
    });

    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Restaurant not found' });
    }

    const full = restaurant.toJSON();
    const restaurantData = {};
    for (const field of PUBLIC_SLUG_FIELDS) {
      if (full[field] !== undefined) restaurantData[field] = full[field];
    }

    // payment_settings 는 손님이 결제수단·계좌번호·QR 이미지를 봐야 하므로 유지한다
    // (bankTransfer.accountNumber 는 설계상 손님에게 보여주는 값 — 비밀이 아니다).
    // 단 게이트웨이 자격증명인 `config`(stripeSecretKey/paypalClientSecret 등)는 제거한다.
    // 서버측 stripeService/paypalService 가 DB 를 직접 읽으므로 결제 실행에 영향 없고,
    // 모바일에서 `payment_settings.*.config` 를 읽는 곳은 0건(전 페이지 실측).
    let ps = full.payment_settings;
    if (typeof ps === 'string') { try { ps = JSON.parse(ps); } catch { ps = null; } }
    if (ps && typeof ps === 'object') {
      const safe = JSON.parse(JSON.stringify(ps));
      for (const key of Object.keys(safe)) {
        const method = safe[key];
        if (method && typeof method === 'object' && 'config' in method) delete method.config;
      }
      restaurantData.payment_settings = safe;
    }

    res.json({ success: true, data: restaurantData });
  } catch (error) {
    console.error('Error fetching restaurant by slug:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch restaurant details' });
  }
});

// Get table status for floor plan - MUST be before /:id route
// 2026-07-25 보안: authenticateToken 만 있어 **아무 인증 계정이나** 남의 매장 실시간 영업정보
// (손님 이름·전화번호·주문 품목·금액·결제수단·payment_proof)를 통째로 읽을 수 있었다.
// 설정값이 아니라 고객 개인정보라 이번 배치에서 같이 막는다.
// 프론트 호출부는 **0건**(FloorPlanPage 가 이 의존을 의도적으로 제거하고 utils/orderStage.ts
// 클라이언트 미러로 대체 — grep 히트는 전부 주석) → 동작 변화 0.
router.get('/:id/table-status', authenticateToken, requireRestaurantScope('id'), async (req, res) => {
  try {
    const restaurantId = req.params.id;

    // 레스토랑 timezone 기준으로 "오늘" 계산
    const restaurant = await Restaurant.findByPk(restaurantId, { attributes: ['operation_settings', 'table_settings'] });
    const timezone = getRestaurantTimezone(restaurant);
    const { startOfDay: todayStartUTC, endOfDay: todayEndUTC } = getTodayBounds(timezone);
    // 2026-05-31 (Irene): "결제 완료 시 테이블 비우기" — when ON, a fully-completed
    // (paid) order no longer occupies its table on the Floor Plan so the board stays
    // clean. The order is NOT deleted — it stays in today's per-table history tab.
    const _tsClear = (restaurant && restaurant.table_settings) || {};
    const clearTableOnPayment = _tsClear.clearTableOnPayment === true;

    const activeOrders = await Order.findAll({
      where: {
        restaurant_id: restaurantId,
        table_number: { [Op.ne]: null },
        // 2026-05-27: order_type filter removed — a takeaway order with a table
        // number is still "on that table" from the floor's perspective (guest
        // grabbing something to-go from their seat). Floor Plan / TableDetail
        // panel needs to see both dine_in AND takeaway-with-table on the same
        // table card so staff don't print two unrelated tickets.
        order_type: { [Op.in]: ['dine_in', 'takeaway'] },
        status: { [Op.notIn]: ['cancelled'] },
        [Op.or]: [{ is_deleted: false }, { is_deleted: null }],
        createdAt: { [Op.between]: [todayStartUTC, todayEndUTC] }
      },
      attributes: [
        'table_number', 'floor_plan_table_id', 'table_cleared', 'status', 'payment_status', 'order_number', 'id',
        'total_amount', 'createdAt', 'customer_name', 'customer_id',
        'guest_count', 'order_items', 'subtotal', 'tax', 'service_charge', 'takeaway_charge',
        'discount', 'coupon_discount', 'discount_policy_amount', 'point_discount',
        'order_type', 'cashier_name',
        'coupon_code', 'discount_policy_name', 'points_used',
        'payment_method', 'card_type', 'source', 'customer_phone',
        'service_charge_rate', 'tax_rate', 'payment_proof'
      ],
      order: [['createdAt', 'DESC']]
    });

    // Build order info helper
    function buildOrderInfo(order) {
      let orderItems = [];
      try {
        orderItems = typeof order.order_items === 'string'
          ? JSON.parse(order.order_items)
          : (order.order_items || []);
      } catch (e) { orderItems = []; }

      const elapsed = Math.round((Date.now() - new Date(order.createdAt).getTime()) / 60000);

      let tableStatus = 'occupied';
      if (order.payment_status === 'failed' || order.status === 'outstanding') {
        tableStatus = 'needs-attention';
      } else if (order.status === 'ready' || order.status === 'served') {
        tableStatus = 'ready';
      } else if (order.status === 'completed') {
        tableStatus = 'completed';
      }

      return {
        tableNumber: order.table_number,
        floorPlanTableId: order.floor_plan_table_id || null,
        status: tableStatus,
        totalAmount: parseFloat(order.total_amount || 0),
        elapsedMinutes: elapsed,
        orderId: order.id,
        orderNumber: order.order_number,
        customerName: order.customer_name,
        customerId: order.customer_id,
        paymentStatus: order.payment_status,
        guestCount: order.guest_count,
        orderItems: orderItems,
        subtotal: parseFloat(order.subtotal || 0),
        tax: parseFloat(order.tax || 0),
        serviceCharge: parseFloat(order.service_charge || 0),
        takeawayCharge: parseFloat(order.takeaway_charge || 0),
        discount: parseFloat(order.discount || 0) + parseFloat(order.coupon_discount || 0) + parseFloat(order.discount_policy_amount || 0) + parseFloat(order.point_discount || 0),
        cashierName: order.cashier_name,
        orderStatus: order.status,
        couponCode: order.coupon_code || null,
        couponDiscount: parseFloat(order.coupon_discount || 0),
        discountPolicyName: order.discount_policy_name || null,
        discountPolicyAmount: parseFloat(order.discount_policy_amount || 0),
        pointDiscount: parseFloat(order.point_discount || 0),
        pointsUsed: parseInt(order.points_used || 0),
        paymentMethod: order.payment_method || null,
        cardType: order.card_type || null,
        orderSource: order.source || 'pos',
        customerPhone: order.customer_phone || null,
        serviceChargeRate: parseFloat(order.service_charge_rate || 0),
        taxRate: parseFloat(order.tax_rate || 0),
        orderCreatedAt: order.createdAt,
        notes: null,
        orderType: order.order_type || 'dine_in',
        paymentProof: order.payment_proof || null
      };
    }

    // Filter: exclude cancelled. Keep completed (Leave button) and served (still at table)
    // — UNLESS the store enabled "clear table on payment", in which case completed
    // (paid) orders are cleared from the floor (still visible in today's history tab).
    const activeOnly = activeOrders.filter(o =>
      o.status !== 'cancelled'
      && !o.table_cleared  // 2026-05-31: "Leave/Clear table" frees the floor non-destructively (keeps table_number)
      && !(clearTableOnPayment && o.status === 'completed'));

    // Group all active orders per table.
    // Key strategy (2026-05-27):
    //   - Prefer floor_plan_table_id (Floor Plan v2 tables[].id) — disambiguates
    //     same table_number across different zones (Zone1-T20 vs Zone2-T20).
    //   - Fall back to table_number for legacy orders (pre-migration).
    // The map is published under BOTH keys so the frontend can look up by either
    // (Floor Plan tables newer than the order use table.id; older tables/orders
    // still work by table_number — old behaviour preserved).
    const tableStatusMap = {};

    function pushToKey(key, info) {
      if (!key) return;
      if (!tableStatusMap[key]) {
        tableStatusMap[key] = { ...info, orderCount: 1, orders: [info] };
      } else {
        tableStatusMap[key].orders.push(info);
        tableStatusMap[key].orderCount = tableStatusMap[key].orders.length;
      }
    }

    for (const order of activeOnly) {
      const info = buildOrderInfo(order);
      const primaryKey = order.floor_plan_table_id || order.table_number;
      pushToKey(primaryKey, info);

      // Also publish under table_number for backward-compat lookups (only if
      // we used the FPTI as primary — otherwise we'd duplicate the same group).
      if (order.floor_plan_table_id && order.table_number && order.floor_plan_table_id !== order.table_number) {
        // Skip duplicate publish — frontend should prefer FPTI key.
        // This keeps the map deterministic and avoids cross-zone bleed
        // (the whole point of the migration).
      }
    }

    // 오늘 per-table 이력 맵 — 점유(data)와 분리. 완료/cleared 포함한 오늘 전체 주문을
    // 테이블별로 모아, 빈 테이블을 눌러도 우측 패널 탭으로 오늘 주문을 다 볼 수 있게 한다.
    // (보드 점유 색은 data 기준 — 여기는 보드에 영향 없음. Irene 2026-06-02)
    const historyMap = {};
    for (const order of activeOrders) {  // activeOrders = 오늘 non-cancelled 전체(완료/cleared 포함)
      const key = order.floor_plan_table_id || order.table_number;
      if (!key) continue;
      if (!historyMap[key]) historyMap[key] = [];
      historyMap[key].push(buildOrderInfo(order));  // 이미 createdAt DESC 정렬
    }

    res.json({ success: true, data: tableStatusMap, history: historyMap });
  } catch (error) {
    console.error('Error fetching table status:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get restaurant company info (for invoices) - MUST be before /:id route
// 보안: 사업자등록번호, 은행계좌 등 민감정보 → 인증 + 레스토랑 접근권한 필수
router.get('/:id/company-info', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const restaurant = await Restaurant.findByPk(req.params.id, {
      attributes: [
        'id', 'name', 'trade_name', 'email', 'phone', 'address', 'address_line_2',
        'city', 'state', 'postal_code', 'country',
        'business_registration', 'tax_id', 'website',
        'bank_name', 'bank_account', 'bank_account_name', 'logo_url'
      ]
    });

    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // Format response similar to brand/foodcourt company-info
    const companyInfo = {
      id: restaurant.id,
      name: restaurant.name,
      trade_name: restaurant.trade_name || restaurant.name,
      email: restaurant.email || '',
      phone: restaurant.phone || '',
      address: restaurant.address || '',
      address_line_2: restaurant.address_line_2 || '',
      city: restaurant.city || '',
      state: restaurant.state || '',
      postal_code: restaurant.postal_code || '',
      country: restaurant.country || 'MY',
      business_registration: restaurant.business_registration || '',
      tax_id: restaurant.tax_id || '',
      website: restaurant.website || '',
      bank_name: restaurant.bank_name || '',
      bank_account: restaurant.bank_account || '',
      bank_account_name: restaurant.bank_account_name || '',
      logo_url: restaurant.logo_url || ''
    };

    res.json(companyInfo);
  } catch (error) {
    console.error('Error fetching restaurant company info:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch restaurant company info', code: 'INTERNAL_ERROR' } });
  }
});

// Get restaurant details
// 2026-07-25 보안: authenticateToken 만 있어 아무 인증 계정이나 남의 매장 전 컬럼(88개 —
// payment_settings 의 stripeSecretKey/paypalClientSecret, printer_settings, bank_*, tax_id 포함)을
// 읽을 수 있었다. requireRestaurantScope 가 비숫자 id 를 next('route') 로 흘려보내므로 아래
// 폴스루 계약은 그대로 유지된다. 응답 필드는 축소하지 않는다 — Settings 프린터탭·POS 결제화면·
// LiveOrders 가 이 응답을 1차 소스로 쓰기 때문(축소하면 프린터설정 wipe 사고 경로 재현).
router.get('/:id', authenticateToken, requireRestaurantScope('id'), async (req, res, next) => {
  // Guard: skip non-numeric IDs so concrete routes below (e.g. /subscriptions/manager/:id, /available/:id) can match
  if (isNaN(req.params.id)) return next('route');
  try {
    const restaurant = await Restaurant.findByPk(req.params.id, {
      include: [
        {
          model: User,
          as: 'admin',
          attributes: ['id', 'full_name', 'username', 'email', 'role', 'phone']
        },
        {
          model: User,
          as: 'managers',
          attributes: ['id', 'full_name', 'username', 'email', 'role', 'company_name', 'phone'],
          through: { attributes: ['is_primary', 'relationship_type'] }
        },
        {
          model: Brand,
          as: 'brand',
          attributes: ['id', 'name', 'logo_url', 'email', 'phone']
        },
        {
          model: Foodcourt,
          as: 'foodcourt',
          attributes: ['id', 'name', 'logo_url', 'email', 'phone'],
          required: false
        }
      ]
    });

    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // Branch-scoped Foodcourt Manager: restrict to restaurants in their branch
    if (req.user.role === 'Foodcourt Manager' && req.user.branch_id) {
      if (restaurant.branch_id !== req.user.branch_id) {
        return res.status(403).json({ success: false, error: { message: 'No access to this restaurant', code: 'FORBIDDEN' } });
      }
    }

    const restaurantData = restaurant.toJSON();

    // Normalize payment_settings: sync enabled flag with availableIn
    if (restaurantData.payment_settings) {
      const ps = typeof restaurantData.payment_settings === 'string'
        ? JSON.parse(restaurantData.payment_settings) : restaurantData.payment_settings;
      Object.keys(ps).forEach(key => {
        if (key === '_order') return;
        const m = ps[key];
        if (m && typeof m === 'object' && 'enabled' in m && 'availableIn' in m) {
          m.enabled = Array.isArray(m.availableIn) && m.availableIn.length > 0;
        }
      });
      restaurantData.payment_settings = ps;
    }

    const adminData = restaurantData.admin || null;
    const oversightManagers = (restaurantData.managers || []).filter(m =>
      m.role !== 'Restaurant Admin' && m.role !== 'Staff'
      && m.RestaurantManager?.relationship_type !== 'ownership'
    );

    // Phase A (Restaurant-Contract-Plan linking): attach summary of current Contract +
    // Franchise/Tenancy Plan linked to this restaurant. Restaurant Edit modal and
    // Profile > Subscription tab use these to render the Franchise/Tenancy sections.
    let contract_summary = null;
    let contract_summaries = [];
    let entity_plan_summary = null;
    try {
      const { Contract, ContractPlan, EntityPlan, EntityPlanRestaurant, EntityPlanPrice } = require('../models');
      const { Op: SeqOp } = require('sequelize');
      // Find all linked contracts EXCEPT terminal stages — show active + in-progress (proposal/contracting/setup).
      // Primary = first by priority (active → setup → contracting → proposal), tie-break by latest updated.
      const stagePriority = { active: 0, setup: 1, contracting: 2, proposal: 3 };
      const linkedContracts = await Contract.findAll({
        where: { restaurant_id: restaurant.id, stage: { [SeqOp.notIn]: ['terminated', 'expired', 'renewed'] } },
        attributes: ['id', 'contract_number', 'entity_type', 'entity_id', 'contract_type', 'stage', 'start_date', 'end_date', 'currency', 'financial_terms', 'updatedAt'],
        order: [['updatedAt', 'DESC']]
      });
      if (linkedContracts.length > 0) {
        const sorted = [...linkedContracts].sort((a, b) =>
          (stagePriority[a.stage] ?? 99) - (stagePriority[b.stage] ?? 99)
        );
        const pick = (c) => ({
          id: c.id,
          contract_number: c.contract_number,
          entity_type: c.entity_type,
          entity_id: c.entity_id,
          contract_type: c.contract_type,
          stage: c.stage,
          start_date: c.start_date,
          end_date: c.end_date,
          currency: c.currency,
          financial_terms: c.financial_terms
        });
        contract_summary = pick(sorted[0]);
        contract_summaries = sorted.map(pick);
      }
      // Open entity-plan assignment (brand or foodcourt franchise/tenancy plan)
      const epr = await EntityPlanRestaurant.findOne({
        where: { restaurant_id: restaurant.id, is_active: true },
        include: [{ model: EntityPlan, as: 'plan', include: [{ model: EntityPlanPrice, as: 'prices' }] }]
      });
      if (epr && epr.plan) {
        const p = epr.plan;
        entity_plan_summary = {
          id: p.id,
          name: p.name,
          entity_type: p.entity_type,
          entity_id: p.entity_id,
          charge_type: p.charge_type,
          percentage_value: p.percentage_value,
          billing_day: p.billing_day,
          currency: p.currency,
          prices: (p.prices || []).map(r => ({ currency: r.currency, monthly_price: r.monthly_price, annual_price: r.annual_price, is_active: r.is_active }))
        };
      }
    } catch (e) {
      console.error('Restaurant contract/plan summary load error:', e.message);
    }

    // 이 응답은 POS·프린터 설정의 1차 소스라 문의 대상 계산이 실패해도 상세는 그대로 내려준다
    let inquiry_targets = [];
    try {
      inquiry_targets = await require('../utils/inquiryTargets').getInquiryTargets(restaurantData);
    } catch (e) {
      console.error('Restaurant inquiry targets load error:', e.message);
    }

    const response = {
      ...restaurantData,
      admin: adminData ? {
        id: adminData.id.toString(),
        name: adminData.full_name || adminData.username,
        username: adminData.username,
        email: adminData.email,
        phone: adminData.phone || '',
        role: adminData.role
      } : null,
      managers: oversightManagers.map(m => ({
        id: m.id.toString(),
        name: m.full_name || m.username,
        email: m.email,
        role: m.role,
        company: m.company_name || '',
        phone: m.phone || '',
        isPrimary: m.RestaurantManager?.is_primary || false
      })),
      contract_summary,
      contract_summaries,
      entity_plan_summary,
      // 운영 문의 대상(감독 + 소유 + 브랜드·푸드코트 주인) — `managers` 는 수정 창 계약이라 따로 둔다
      inquiry_targets
    };

    res.json(response);
  } catch (error) {
    console.error('Error fetching restaurant details:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch restaurant details', code: 'INTERNAL_ERROR' } });
  }
});

// Helper function to validate brand_id permission
// Brand General/Manager can only set brand_id to their own brand
const validateBrandPermission = async (brandId, userId, userRole) => {
  if (!brandId) return { valid: true };

  // System Admin can set any brand
  if (userRole === 'System Admin') return { valid: true };

  // Brand General/Manager must own the brand
  if (userRole === 'Brand General' || userRole === 'Brand Manager') {
    const brand = await Brand.findByPk(brandId);
    if (!brand) {
      return { valid: false, error: 'Brand not found' };
    }
    if (brand.owner_id !== userId) {
      return { valid: false, error: 'You can only assign restaurants to your own brand' };
    }
    return { valid: true };
  }

  return { valid: false, error: 'Unauthorized to set brand' };
};

// Helper function to validate foodcourt_id permission
const validateFoodcourtPermission = async (foodcourtId, userId, userRole) => {
  if (!foodcourtId) return { valid: true };
  if (userRole === 'System Admin') return { valid: true };
  if (userRole === 'Foodcourt General' || userRole === 'Foodcourt Manager') {
    const foodcourt = await Foodcourt.findByPk(foodcourtId);
    if (!foodcourt) return { valid: false, error: 'Foodcourt not found' };
    if (foodcourt.owner_id !== userId) return { valid: false, error: 'You can only assign restaurants to your own foodcourt' };
    return { valid: true };
  }
  return { valid: false, error: 'Unauthorized to set foodcourt' };
};

// Create new restaurant (with Restaurant Admin 1:1 coupling).
// Manager-tier roles (Brand Manager / Foodcourt Manager) are intentionally NOT
// allowed to create restaurants — they must request their General to do it.
// This closes the gap noted in DEVELOPMENT_PLAN.md > 선행 보안 이슈.
router.post('/', authenticateToken, requireRole(
  'System Admin',
  'Brand General',
  'Foodcourt General',
  'Restaurant Owner'
), validateRestaurantCreation, async (req, res) => {
  const { sequelize } = require('../config/database');
  const bcrypt = require('bcrypt');
  const isSystemAdminCaller = req.user.role === 'System Admin';
  const transaction = await sequelize.transaction();

  try {
    // Auto-link brand_id/foodcourt_id based on creator's role if not explicitly provided
    if (!req.body.brand_id && (req.user.role === 'Brand General' || req.user.role === 'Brand Manager')) {
      const userBrand = await Brand.findOne({ where: { owner_id: req.user.id } });
      if (userBrand) req.body.brand_id = userBrand.id;
    }
    if (!req.body.foodcourt_id && (req.user.role === 'Foodcourt General' || req.user.role === 'Foodcourt Manager')) {
      const userFoodcourt = await Foodcourt.findOne({ where: { owner_id: req.user.id } });
      if (userFoodcourt) req.body.foodcourt_id = userFoodcourt.id;
    }

    // Validate brand_id permission if provided
    if (req.body.brand_id) {
      const brandCheck = await validateBrandPermission(req.body.brand_id, req.user.id, req.user.role);
      if (!brandCheck.valid) {
        await transaction.rollback();
        return res.status(403).json({ error: brandCheck.error });
      }
    }

    // Validate branch_id — must belong to the target foodcourt
    if (req.body.branch_id) {
      const FoodcourtBranch = require('../models/FoodcourtBranch');
      const branch = await FoodcourtBranch.findByPk(req.body.branch_id);
      if (!branch) {
        return res.status(400).json({ success: false, message: 'Branch not found' });
      }
      if (req.body.foodcourt_id && Number(branch.foodcourt_id) !== Number(req.body.foodcourt_id)) {
        return res.status(400).json({ success: false, message: 'Branch does not belong to the selected foodcourt' });
      }
      if (branch.status === 'inactive') {
        return res.status(400).json({ success: false, message: 'Cannot assign restaurant to an inactive branch' });
      }
      // Branch-scoped Foodcourt Manager: must match their assigned branch
      if (req.user.role === 'Foodcourt Manager' && req.user.branch_id && Number(req.body.branch_id) !== Number(req.user.branch_id)) {
        await transaction.rollback();
        return res.status(403).json({ success: false, message: 'Cannot assign restaurant to a different branch' });
      }
    }

    // Validate foodcourt_id permission if provided
    if (req.body.foodcourt_id) {
      const foodcourtCheck = await validateFoodcourtPermission(req.body.foodcourt_id, req.user.id, req.user.role);
      if (!foodcourtCheck.valid) {
        await transaction.rollback();
        return res.status(403).json({ error: foodcourtCheck.error });
      }
    }

    // Get plan template if specified
    let planSnapshot = null;
    let planLimits = {
      order_limit: 1000,
      menu_item_limit: 50,
      staff_limit: 5
    };

    const incomingPlanType = req.body.planType || req.body.plan_type;
    if (incomingPlanType) {
      const planName = incomingPlanType.toLowerCase().replace(' plan', '');
      const planTemplate = await PlanTemplate.findOne({ where: { name: planName } });

      if (planTemplate) {
        planSnapshot = {
          plan_id: planTemplate.id,
          name: planTemplate.name,
          display_name: planTemplate.display_name,
          base_price_monthly: planTemplate.base_price_monthly,
          base_price_annual: planTemplate.base_price_annual,
          features: planTemplate.features,
          limits: {
            order_limit: planTemplate.order_limit,
            menu_item_limit: planTemplate.menu_item_limit,
            staff_limit: planTemplate.staff_limit
          },
          captured_at: new Date()
        };
        planLimits = {
          order_limit: planTemplate.order_limit,
          menu_item_limit: planTemplate.menu_item_limit,
          staff_limit: planTemplate.staff_limit
        };
      }
    }

    // === Restaurant Admin (Owner) 처리 ===
    let adminUser = null;
    let inviteTarget = null;
    const adminAction = req.body.adminAction; // 'create' | 'assign' | undefined(하위 호환)

    if (adminAction === 'create') {
      // 새 Restaurant Admin 계정 생성
      const { adminEmail, adminUsername, adminFullName, adminPhone } = req.body;

      if (!adminEmail || !adminUsername || !adminFullName) {
        await transaction.rollback();
        return res.status(400).json({ success: false, error: { message: 'Admin email, username, and full name are required', code: 'VALIDATION_ERROR' } });
      }

      // 이메일/유저네임 중복 체크
      const existingEmail = await User.findOne({ where: { email: adminEmail } });
      if (existingEmail) {
        await transaction.rollback();
        return res.status(400).json({ success: false, error: { message: 'Admin email is already in use', code: 'VALIDATION_ERROR' } });
      }
      const existingUsername = await User.findOne({ where: { username: adminUsername } });
      if (existingUsername) {
        await transaction.rollback();
        return res.status(400).json({ success: false, error: { message: 'Admin username is already in use', code: 'VALIDATION_ERROR' } });
      }

      // 비밀번호 자동 생성 (12자, 대소문자+숫자+특수문자)
      const pwChars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
      let generatedAdminPassword = '';
      generatedAdminPassword += 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)];
      generatedAdminPassword += 'abcdefghjkmnpqrstuvwxyz'[Math.floor(Math.random() * 23)];
      generatedAdminPassword += '23456789'[Math.floor(Math.random() * 8)];
      generatedAdminPassword += '!@#$%'[Math.floor(Math.random() * 5)];
      for (let i = 0; i < 8; i++) {
        generatedAdminPassword += pwChars.charAt(Math.floor(Math.random() * pwChars.length));
      }
      generatedAdminPassword = generatedAdminPassword.split('').sort(() => Math.random() - 0.5).join('');

      const hashedPassword = await bcrypt.hash(generatedAdminPassword, 10);
      adminUser = await User.create({
        username: adminUsername,
        email: adminEmail,
        password: hashedPassword,
        role: 'Restaurant Admin',
        full_name: adminFullName,
        phone: adminPhone || null,
        email_verified: false   // 인증 정책(2026-06-01): 등록 관리자도 인증 필요. commit 후 인증메일 발송.
      }, { transaction });
      adminUser._generatedPassword = generatedAdminPassword;

    } else if (adminAction === 'assign') {
      // 기존 유저를 Restaurant Admin으로 배정
      const { adminUserId } = req.body;
      if (!adminUserId) {
        await transaction.rollback();
        return res.status(400).json({ success: false, error: { message: 'adminUserId is required when assigning existing user', code: 'VALIDATION_ERROR' } });
      }

      adminUser = await User.findByPk(adminUserId);
      if (!adminUser) {
        await transaction.rollback();
        return res.status(404).json({ success: false, error: { message: 'Admin user not found', code: 'NOT_FOUND' } });
      }
      if (adminUser.restaurant_id) {
        await transaction.rollback();
        return res.status(400).json({ error: `This user is already assigned to another restaurant (ID: ${adminUser.restaurant_id})` });
      }
      // 2026-11-30 Fable 설계 §3: assign 은 계정 역할을 RA 로 덮어쓴다 — 매장 없는 RA·Staff · 활성 · 데모 아님 · 본인 아님 일 때만.
      //   (전에는 번호만 넣으면 Brand Manager·다른 BG·SA 까지 동의 없이 RA 로 바뀌었다 — dev 재현 2026-11-30.)
      {
        const { linkFor } = require('../utils/restaurantAdminLink');
        const okAssign = linkFor(adminUser) === 'assign'
          && !(adminUser.is_active === false || adminUser.is_active === 0)
          && !adminUser.is_demo
          && Number(adminUser.id) !== Number(req.user.id);
        if (!okAssign) {
          await transaction.rollback();
          return res.status(400).json({ success: false, message: 'Use an invitation for this account' });
        }
      }
    } else if (adminAction === 'invite') {
      // 이미 다른 매장이 있는 기존 계정을 이 매장 관리자로 (2026-10-29 Fable 판정 · Irene «권고대로»).
      //   계정 소속은 옮기지 않는다 — commit 뒤 매장 관리자 모자를 SA 는 바로 주고, 그 외는 초대(본인 수락).
      const email = typeof req.body.adminEmail === 'string' ? req.body.adminEmail.trim().toLowerCase() : '';
      inviteTarget = email ? await User.findOne({ where: { email } }) : null;
      const bad = async (status, message) => { await transaction.rollback(); return res.status(status).json({ success: false, message }); };
      if (!inviteTarget) return bad(404, 'No account with this email');
      // 2026-11-30 Fable 설계 §2-2: 브랜드·푸드코트·오너 계정도 초대로 붙인다. 매장 없는 RA·Staff 는 assign 길(구분 유지).
      const link = require('../utils/restaurantAdminLink').linkFor(inviteTarget);
      if (!link) return bad(400, 'This account cannot be added as a restaurant admin');
      if (link === 'assign') return bad(400, 'This account has no restaurant yet — select it to assign directly');
      if (Number(inviteTarget.id) === Number(req.user.id)) return bad(400, 'You cannot invite yourself');
      if (inviteTarget.is_demo) return bad(400, 'Demo accounts cannot be invited');
      if (inviteTarget.is_active === false || inviteTarget.is_active === 0) return bad(400, 'Cannot grant to a deactivated account');
      if (req.user.is_demo && !isSystemAdminCaller) return bad(403, 'Demo accounts cannot invite');
    }
    // else: 하위 호환 - adminAction 없으면 기존 managerId 방식 사용

    // Subscription mode: activate_subscription=false → self-managed mode.
    // Restaurant record is created without a POS plan (BG/FG/Owner manages data only).
    // Subscription can be activated later via PUT.
    const activateSubscription = req.body.activate_subscription !== false;

    // Derive subscription start / status / trial from the requested service start date.
    // A FUTURE service start => account is in TRIAL until that date, then billed from the
    // start date (invoice created from subscription_start by createInitialInvoice below).
    // Mirrors the PUT handler and applies to ALL roles (not System-Admin-only).
    let subStartDate = null, subEndDate = null, derivedStatus = null, derivedTrialEnd = null;
    if (activateSubscription) {
      // Accept BOTH camelCase and snake_case — the Manager/RestaurantsPage form sends
      // subscription_start/subscription_end (snake), like it does plan_type/billing_cycle.
      // Without the snake fallback the future service date never reached this logic, so a
      // future start silently defaulted to today → no trial, immediate billing (the
      // thefire branch bug). Mirrors the planType/billingCycle dual-read above.
      const _subStart = req.body.subscriptionStart || req.body.subscription_start;
      const _subEnd = req.body.subscriptionEnd || req.body.subscription_end;
      subStartDate = _subStart ? new Date(_subStart) : new Date();
      if (_subEnd) {
        subEndDate = new Date(_subEnd);
      } else {
        const cycle = req.body.billingCycle || req.body.billing_cycle || 'monthly';
        subEndDate = new Date(subStartDate);
        if (cycle === 'annual') subEndDate.setFullYear(subEndDate.getFullYear() + 1);
        else subEndDate.setMonth(subEndDate.getMonth() + 1);
        subEndDate.setDate(subEndDate.getDate() - 1);
      }
      const todayMid = new Date(); todayMid.setHours(0, 0, 0, 0);
      const startMid = new Date(subStartDate); startMid.setHours(0, 0, 0, 0);
      if (startMid > todayMid) {
        // Service hasn't started yet → trial until the day before the start date
        derivedStatus = 'trial';
        const tEnd = new Date(startMid); tEnd.setDate(tEnd.getDate() - 1);
        derivedTrialEnd = tEnd;
      } else {
        // Starts today/past → honor requested status (trial requires a future start)
        const requested = req.body.status;
        const validStatuses = ['active', 'inactive', 'overdue', 'suspended', 'expired', 'cancelled'];
        derivedStatus = validStatuses.includes(requested) ? requested : 'active';
        derivedTrialEnd = null;
      }
    }

    // Map frontend fields to database fields
    const restaurantData = {
      name: req.body.name,
      branch_name: req.body.branch_name || null,
      admin_id: adminUser ? adminUser.id : (req.body.managerId || null),
      admin_name: adminUser ? (adminUser.full_name || adminUser.username) : null,
      email: req.body.email,
      phone: req.body.phone,
      address: req.body.address,
      address_line_2: req.body.address_line_2 || null,
      city: req.body.city || null,
      state: req.body.state || null,
      postal_code: req.body.postal_code || null,
      country: req.body.country ? String(req.body.country).toUpperCase().slice(0, 2) : 'MY',
      latitude: req.body.latitude != null && req.body.latitude !== '' ? Number(req.body.latitude) : null,
      longitude: req.body.longitude != null && req.body.longitude !== '' ? Number(req.body.longitude) : null,
      business_registration: req.body.business_registration || null,
      tax_id: req.body.tax_id || null,
      plan_type: activateSubscription ? (incomingPlanType || 'Basic Plan') : null,
      plan_amount: activateSubscription
        ? (parseFloat(req.body.planAmount || req.body.plan_amount) || (planSnapshot ? planSnapshot.base_price_monthly : 29.00))
        : null,
      currency: req.body.currency || 'MYR',
      billing_cycle: activateSubscription ? (req.body.billingCycle || req.body.billing_cycle || 'monthly') : null,
      status: activateSubscription ? derivedStatus : (() => {
        const requestedStatus = req.body.status;
        const validStatuses = ['active', 'inactive', 'trial', 'overdue', 'suspended', 'expired', 'cancelled'];
        if (!validStatuses.includes(requestedStatus)) return 'active';
        // Trial status is System Admin only
        if (requestedStatus === 'trial' && req.user.role !== 'System Admin') return 'active';
        return requestedStatus;
      })(),
      subscription_start: activateSubscription ? subStartDate : null,
      subscription_end: activateSubscription ? subEndDate : null,
      trial_end_date: activateSubscription ? derivedTrialEnd : null,
      subscription_snapshot: activateSubscription ? planSnapshot : null,
      brand_id: req.body.brand_id || null,
      foodcourt_id: req.body.foodcourt_id || null,
      branch_id: req.body.branch_id || null,
      payment_model: req.body.payment_model || 'restaurant',
      // 구독 할인은 System Admin 만 정한다 — 다른 역할이 보낸 값은 무시(청구서 금액에 그대로 쓰임 · invoiceScheduler).
      discount_type: isSystemAdminCaller ? (req.body.discount_type || 'none') : 'none',
      discount_value: isSystemAdminCaller && req.body.discount_value !== undefined ? (parseFloat(req.body.discount_value) || 0) : 0,
      discount_reason: isSystemAdminCaller ? (req.body.discount_reason || null) : null,
      ...(activateSubscription ? planLimits : { order_limit: null, menu_item_limit: null, staff_limit: null }),
      payment_settings: newRestaurantPaymentSettings()
    };

    // 하위 호환: adminAction 없이 managerId만 전송된 경우 admin_name 조회
    if (!adminUser && restaurantData.admin_id) {
      const adminLookup = await User.findByPk(restaurantData.admin_id);
      if (adminLookup) {
        restaurantData.admin_name = adminLookup.full_name || adminLookup.username;
      }
    }

    const restaurant = await Restaurant.create(restaurantData, { transaction });

    // Auto-geocode in background (non-blocking) if lat/lng not explicitly provided
    if (!restaurantData.latitude && !restaurantData.longitude && restaurantData.address) {
      const { geocodeAddress } = require('../utils/geocoding');
      geocodeAddress(restaurantData).then(async (coords) => {
        if (coords) {
          try { await restaurant.update({ latitude: coords.latitude, longitude: coords.longitude }); }
          catch (e) { console.warn('[geocoding] update failed:', e.message); }
        }
      }).catch(e => console.warn('[geocoding] bg fail:', e.message));
    }

    // Admin User의 restaurant_id를 생성된 레스토랑으로 설정
    if (adminUser) {
      await adminUser.update({
        restaurant_id: restaurant.id,
        role: 'Restaurant Admin'
      }, { transaction });
    }

    // Brand/Foodcourt 감독 매니저 처리 (RestaurantManager N:M 유지)
    if (req.body.managerIds && Array.isArray(req.body.managerIds) && req.body.managerIds.length > 0) {
      const RestaurantManager = require('../models/RestaurantManager');

      const managerAssociations = req.body.managerIds.map((managerId, index) => ({
        restaurant_id: restaurant.id,
        manager_id: managerId,
        is_primary: index === 0
      }));

      await RestaurantManager.bulkCreate(managerAssociations, { transaction });
    }

    await transaction.commit();

    // 신규 등록 관리자(생성된 경우만)에게 인증메일 발송 — commit 후, best-effort.
    if (adminUser && adminUser._generatedPassword) {
      try { require('../services/authService').sendVerificationEmail(adminUser); }
      catch (e) { console.warn('[restaurant create] admin verification email skip:', e && e.message); }
    }

    // 브랜드 신규 매장 → scope_mode='all' 활성 브랜드메뉴 자동 적용(비활성 상품 생성). §14.7 #6
    // best-effort: 실패해도 매장 생성에 영향 없음. 'selected' 메뉴는 BG가 직접 범위에 추가해야 함.
    if (restaurant.brand_id) {
      try {
        const { syncAllScopedMenusToNewRestaurant } = require('../services/brandMenuSyncService');
        const r = await syncAllScopedMenusToNewRestaurant({ restaurantId: restaurant.id, brandId: restaurant.brand_id });
        if (r.created > 0) console.log(`[restaurant create] auto-applied ${r.created} brand menus (scope=all) to restaurant ${restaurant.id}`);
      } catch (e) { console.warn('[restaurant create] brand menu scope auto-apply skip:', e && e.message); }
    }

    // NOTE: Do NOT call subscriptionScheduler.startTrial() here.
    // Trial status, trial_end_date and subscription_start are already set correctly
    // above (future service start => trial until the day before start). startTrial()
    // would clobber subscription_start back to today and generate a duplicate invoice
    // from today (the canonical invoice is created from subscription_start by
    // createInitialInvoice below). The signup path (authService) still uses startTrial.

    // Send Welcome Email (non-blocking, uses creator's SMTP)
    if (adminUser && (adminAction === 'create' || adminAction === 'assign')) {
      try {
        const { sendIssuerEmail } = require('../utils/emailService');
        const { welcomeEmail } = require('../utils/emailTemplates');

        // Determine issuer based on who created the restaurant
        let issuerType = 'system_admin';
        let issuerId = null;
        let issuerInfo = null;

        if (req.user.role === 'Brand General' || req.user.role === 'Brand Manager') {
          issuerType = 'brand';
          issuerId = req.user.brand_id || restaurant.brand_id;
          if (issuerId) {
            const Brand = require('../models/Brand');
            const brand = await Brand.findByPk(issuerId);
            if (brand) {
              issuerInfo = { name: brand.name, logoUrl: brand.logo_url, companyName: brand.company_name, color: '#635BFF' };
            }
          }
        } else if (req.user.role === 'Foodcourt General' || req.user.role === 'Foodcourt Manager') {
          issuerType = 'foodcourt';
          issuerId = req.user.foodcourt_id || restaurant.foodcourt_id;
          if (issuerId) {
            const Foodcourt = require('../models/Foodcourt');
            const foodcourt = await Foodcourt.findByPk(issuerId);
            if (foodcourt) {
              issuerInfo = { name: foodcourt.name, logoUrl: foodcourt.logo_url, companyName: foodcourt.company_name, color: '#059669' };
            }
          }
        }

        const siteUrl = process.env.SITE_URL || 'https://purplehere.com';
        const emailData = {
          adminName: adminUser.full_name || adminUser.username,
          restaurantName: restaurant.name,
          email: adminUser.email,
          username: adminUser.username,
          temporaryPassword: adminAction === 'create' ? adminUser._generatedPassword : null,
          planType: restaurant.plan_type || 'Basic Plan',
          dashboardUrl: siteUrl + '/pos/login',
          issuerInfo
        };

        const { subject, html, text } = welcomeEmail(emailData);
        sendIssuerEmail(issuerType, issuerId, { to: adminUser.email, subject, html, text })
          .then(result => console.log(`[Email] Welcome email sent to ${adminUser.email} via ${issuerType} SMTP (${result.messageId})`))
          .catch(err => console.error('[Email] Welcome email failed:', err.message));
      } catch (emailError) {
        console.error('[Email] Welcome email setup failed:', emailError.message);
      }
    }

    // Auto-generate first POS subscription invoice for restaurants with subscription info (non-blocking).
    // Creates invoice for both 'active' and 'trial' statuses — trial users see their upcoming invoice.
    // activate_subscription=false skips this entirely — see self-managed mode at top of handler.
    if (activateSubscription && restaurant.subscription_start && restaurant.plan_type) {
      try {
        const { createInitialInvoice } = require('../services/subscriptionInvoiceService');
        const result = await createInitialInvoice({
          kind: 'restaurant',
          id: restaurant.id,
          plan_type: restaurant.plan_type,
          plan_amount: restaurant.plan_amount,
          billing_cycle: restaurant.billing_cycle || 'monthly',
          currency: restaurant.currency || 'MYR',
          subscription_start: restaurant.subscription_start,
          discount_type: restaurant.discount_type,
          discount_value: restaurant.discount_value,
          discount_reason: restaurant.discount_reason,
          restaurant: {
            id: restaurant.id,
            payment_model: restaurant.payment_model,
            brand_id: restaurant.brand_id,
            foodcourt_id: restaurant.foodcourt_id
          }
        });
        if (result && result.invoice) {
          console.log(`[Auto-Invoice] Created ${result.invoiceNumber} for new restaurant "${restaurant.name}"`);
        }
      } catch (invoiceError) {
        console.error('[Auto-Invoice] Failed to generate initial invoice:', invoiceError.message);
      }
    }

    const responseData = { success: true, restaurant };
    // 이미 다른 매장이 있는 계정 → 매장 관리자 모자(SA 바로 · 그 외 초대). 매장은 이미 만들어졌으니 실패해도 201 + 사유.
    if (inviteTarget) {
      try {
        const { attachRestaurantAdmin } = require('./context-requests');
        const r = await attachRestaurantAdmin({ req, target: inviteTarget, restaurantId: restaurant.id });
        responseData.adminInvite = r.ok
          ? { status: r.mode, email: inviteTarget.email }
          : { status: 'failed', email: inviteTarget.email, message: r.message };
      } catch (e) {
        console.error('[restaurant create] admin attach failed:', e.message);
        responseData.adminInvite = { status: 'failed', email: inviteTarget.email, message: 'Internal server error' };
      }
    }
    if (adminUser) {
      responseData.adminUser = {
        id: adminUser.id,
        email: adminUser.email,
        username: adminUser.username,
        fullName: adminUser.full_name
      };
      if (adminUser._generatedPassword) {
        responseData.generatedPassword = adminUser._generatedPassword;
      }
    }

    res.status(201).json(responseData);
  } catch (error) {
    await transaction.rollback();
    console.error('[Restaurants] Error creating restaurant:', error.message);
    res.status(500).json({ error: 'Failed to create restaurant', details: error.message });
  }
});

// Phase A (Restaurant-Contract-Plan linking): cancel any scheduled POS plan change.
// Clears pending_* + plan_change_date/type. Writes ActivityLog audit trail.
router.post('/:id/cancel-pending-change', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const ActivityLog = require('../models/ActivityLog');
    const restaurant = await Restaurant.findByPk(req.params.id);
    if (!restaurant) return res.status(404).json({ success: false, message: 'Restaurant not found' });

    const hasPending = restaurant.pending_plan_type || restaurant.pending_plan_amount || restaurant.pending_billing_cycle || restaurant.plan_change_date;
    if (!hasPending) {
      return res.status(400).json({ success: false, message: 'No pending plan change to cancel' });
    }

    const before = {
      pending_plan_type: restaurant.pending_plan_type,
      pending_plan_amount: restaurant.pending_plan_amount != null ? Number(restaurant.pending_plan_amount) : null,
      pending_billing_cycle: restaurant.pending_billing_cycle,
      plan_change_date: restaurant.plan_change_date,
      plan_change_type: restaurant.plan_change_type
    };

    await restaurant.update({
      pending_plan_type: null,
      pending_plan_amount: null,
      pending_billing_cycle: null,
      plan_change_date: null,
      plan_change_type: null
    });

    await ActivityLog.create({
      restaurant_id: restaurant.id,
      user_id: req.user.id,
      username: req.user.username || req.user.email || 'unknown',
      full_name: req.user.full_name || req.user.username || req.user.email || null,
      action_type: 'update',
      entity_type: 'subscription',
      entity_id: String(restaurant.id),
      entity_name: restaurant.plan_type,
      changes: { before, after: null, action: 'cancel_pending' },
      description: 'Cancelled scheduled plan change'
    });

    res.json({ success: true, message: 'Pending plan change cancelled' });
  } catch (error) {
    console.error('Cancel pending plan change error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Update restaurant (no creation validation — fields are all optional on update)
router.put('/:id', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    // Sanitize string inputs to prevent XSS
    const { sanitizeString } = require('../middleware/validation');
    const stringFields = ['name', 'address', 'address_line_2', 'phone', 'email', 'cuisine', 'description', 'slug'];
    stringFields.forEach(field => {
      if (typeof req.body[field] === 'string') {
        req.body[field] = sanitizeString(req.body[field]);
      }
    });

    const restaurant = await Restaurant.findByPk(req.params.id);
    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // Validate brand_id permission only when it actually changes.
    // The edit form always re-sends the current brand_id; a Brand General who reaches the
    // restaurant through brand ownership (no RestaurantManager row) was blocked from saving
    // unrelated fields like the address (2026-11-15 «주소가 등록이 안돼» · 403).
    const brandChanging = req.body.brand_id !== undefined && req.body.brand_id
      && Number(req.body.brand_id) !== Number(restaurant.brand_id);
    if (brandChanging) {
      const brandCheck = await validateBrandPermission(req.body.brand_id, req.user.id, req.user.role);
      if (!brandCheck.valid) {
        return res.status(403).json({ error: brandCheck.error });
      }

      // Also verify user is a manager of this restaurant (for Brand General/Manager)
      if (req.user.role === 'Brand General' || req.user.role === 'Brand Manager') {
        const RestaurantManager = require('../models/RestaurantManager');
        const isManager = await RestaurantManager.findOne({
          where: {
            restaurant_id: req.params.id,
            manager_id: req.user.id
          }
        });
        if (!isManager) {
          return res.status(403).json({ success: false, error: { message: 'You can only set brand for restaurants you manage', code: 'FORBIDDEN' } });
        }
      }

      // Restaurant is source of truth for its brand identity. Brand/concept/tax info
      // are flexible attributes of the restaurant that can change over time.
      // Existing contracts and plan assignments remain as historical records and are
      // NOT re-validated here — see docs/ADDRESS_STANDARDIZATION.md §2 (retrospective).
    }

    // Branch-scoped Foodcourt Manager: block edits outside their branch + block moving to another branch
    if (req.user.role === 'Foodcourt Manager' && req.user.branch_id) {
      if (restaurant.branch_id !== req.user.branch_id) {
        return res.status(403).json({ success: false, error: { message: 'No access to this restaurant', code: 'FORBIDDEN' } });
      }
      if (req.body.branch_id !== undefined && req.body.branch_id !== null && Number(req.body.branch_id) !== Number(req.user.branch_id)) {
        return res.status(403).json({ success: false, error: { message: 'Cannot move restaurant to another branch', code: 'FORBIDDEN' } });
      }
    }

    // Map frontend fields to database fields - only include fields that are explicitly provided
    const updateData = {};

    // Basic info fields
    if (req.body.name !== undefined) updateData.name = req.body.name;
    if (req.body.managerId !== undefined) updateData.admin_id = req.body.managerId ? parseInt(req.body.managerId) : null;
    if (req.body.email !== undefined) updateData.email = req.body.email;
    if (req.body.phone !== undefined) updateData.phone = req.body.phone;
    if (req.body.location !== undefined || req.body.address !== undefined) {
      updateData.address = req.body.location || req.body.address;
    }
    if (req.body.address_line_2 !== undefined) updateData.address_line_2 = req.body.address_line_2;
    if (req.body.delivery_address !== undefined) {
      const v = req.body.delivery_address;
      updateData.delivery_address = (v == null || (typeof v === 'string' && v.trim() === '')) ? null : String(v);
    }
    if (req.body.city !== undefined) updateData.city = req.body.city;
    if (req.body.state !== undefined) updateData.state = req.body.state;
    if (req.body.postal_code !== undefined) updateData.postal_code = req.body.postal_code;
    if (req.body.country !== undefined) {
      // Country is now CHAR(2) ISO. Uppercase and take first 2 chars.
      updateData.country = req.body.country ? String(req.body.country).toUpperCase().slice(0, 2) : null;
    }
    if (req.body.latitude !== undefined) {
      updateData.latitude = req.body.latitude === null || req.body.latitude === '' ? null : Number(req.body.latitude);
    }
    if (req.body.longitude !== undefined) {
      updateData.longitude = req.body.longitude === null || req.body.longitude === '' ? null : Number(req.body.longitude);
    }
    if (req.body.business_registration !== undefined) updateData.business_registration = req.body.business_registration;
    if (req.body.branch_name !== undefined) updateData.branch_name = req.body.branch_name;
    if (req.body.trade_name !== undefined) updateData.trade_name = req.body.trade_name;
    if (req.body.tax_id !== undefined) updateData.tax_id = req.body.tax_id;
    if (req.body.website !== undefined) updateData.website = req.body.website;
    if (req.body.bank_name !== undefined) updateData.bank_name = req.body.bank_name;
    if (req.body.bank_account !== undefined) updateData.bank_account = req.body.bank_account;
    if (req.body.bank_account_name !== undefined) updateData.bank_account_name = req.body.bank_account_name;
    if (req.body.logo_url !== undefined) {
      // 로고 변경 시 이전 파일 삭제
      if (req.body.logo_url && restaurant.logo_url && req.body.logo_url !== restaurant.logo_url) {
        await deleteOldImages(restaurant.logo_url);
      }
      updateData.logo_url = req.body.logo_url;
    }
    // Store landline + Legal entity (company) fields — see Restaurant model comments.
    if (req.body.telephone !== undefined) updateData.telephone = req.body.telephone;
    if (req.body.legal_name !== undefined) updateData.legal_name = req.body.legal_name;
    if (req.body.legal_address !== undefined) updateData.legal_address = req.body.legal_address;
    if (req.body.legal_address_line_2 !== undefined) updateData.legal_address_line_2 = req.body.legal_address_line_2;
    if (req.body.legal_city !== undefined) updateData.legal_city = req.body.legal_city;
    if (req.body.legal_state !== undefined) updateData.legal_state = req.body.legal_state;
    if (req.body.legal_postal_code !== undefined) updateData.legal_postal_code = req.body.legal_postal_code;
    if (req.body.legal_country !== undefined) {
      updateData.legal_country = req.body.legal_country ? String(req.body.legal_country).toUpperCase().slice(0, 2) : null;
    }
    if (req.body.legal_phone !== undefined) updateData.legal_phone = req.body.legal_phone;
    if (req.body.legal_email !== undefined) updateData.legal_email = req.body.legal_email;

    // Subscription fields - only update if explicitly provided (prevents accidental overwrites)
    // Accept both camelCase and snake_case for plan_type and plan_amount
    if (req.body.planType !== undefined || req.body.plan_type !== undefined) {
      updateData.plan_type = req.body.planType || req.body.plan_type;
    }
    if (req.body.planAmount !== undefined || req.body.plan_amount !== undefined) {
      updateData.plan_amount = parseFloat(req.body.planAmount || req.body.plan_amount);
    }
    if (req.body.status !== undefined) {
      updateData.status = req.body.status;
      // When restoring from suspended/overdue to active, clear grace period
      if (['active', 'trial'].includes(req.body.status) && ['suspended', 'overdue'].includes(restaurant.status)) {
        updateData.grace_period_start = null;
      }
      // Suspending/cancelling drops any scheduled plan change — otherwise a downgrade
      // booked before the suspension silently applies later (subscriptionScheduler does
      // the same when it suspends for non-payment).
      if (['suspended', 'cancelled'].includes(req.body.status) && restaurant.pending_plan_type) {
        updateData.pending_plan_type = null;
        updateData.pending_plan_amount = null;
        updateData.pending_billing_cycle = null;
        updateData.plan_change_date = null;
        updateData.plan_change_type = null;
      }
    }
    // Accept BOTH camelCase and snake_case (mirrors billing_cycle below + the create handler).
    const _putSubStart = req.body.subscriptionStart !== undefined ? req.body.subscriptionStart : req.body.subscription_start;
    const _putSubEnd = req.body.subscriptionEnd !== undefined ? req.body.subscriptionEnd : req.body.subscription_end;
    if (_putSubStart !== undefined) {
      updateData.subscription_start = _putSubStart ? new Date(_putSubStart) : null;
    }
    if (_putSubEnd !== undefined) {
      updateData.subscription_end = _putSubEnd ? new Date(_putSubEnd) : null;
    }
    if (req.body.billingCycle !== undefined || req.body.billing_cycle !== undefined) {
      updateData.billing_cycle = req.body.billingCycle || req.body.billing_cycle;
    }
    if (req.body.currency !== undefined) {
      updateData.currency = req.body.currency;
    }
    if (req.body.autoRenew !== undefined || req.body.auto_renew !== undefined) {
      updateData.auto_renew = req.body.autoRenew !== undefined ? req.body.autoRenew : req.body.auto_renew;
    }

    // Self-managed mode: activate_subscription=false → wipe plan/billing/period to NULL.
    // Used when reverting a restaurant to data-only management. Bypasses divertToPending below.
    const wipeSubscription = req.body.activate_subscription === false;
    if (wipeSubscription) {
      updateData.plan_type = null;
      updateData.plan_amount = null;
      updateData.billing_cycle = null;
      updateData.subscription_start = null;
      updateData.subscription_end = null;
      updateData.subscription_snapshot = null;
      updateData.auto_renew = false;
      updateData.trial_end_date = null;
      updateData.plan_change_date = null;
      updateData.plan_change_type = null;
      updateData.pending_plan_type = null;
      updateData.pending_plan_amount = null;
      updateData.pending_billing_cycle = null;
    }

    // Phase A (Restaurant-Contract-Plan linking): Brand General / Foodcourt General cannot
    // change POS plan fields immediately — the change is deferred to the next billing cycle
    // via pending_* fields. The existing invoiceScheduler.applyPendingPlanChanges() daily job
    // applies them + writes ActivityLog. System Admin retains direct edit.
    const ActivityLog = require('../models/ActivityLog');
    const isPlatformAdmin = req.user.role === 'System Admin';

    const planTypeChanged = updateData.plan_type !== undefined && String(updateData.plan_type) !== String(restaurant.plan_type || '');
    const planAmountChanged = updateData.plan_amount !== undefined && Number(updateData.plan_amount) !== Number(restaurant.plan_amount || 0);
    const billingCycleChanged = updateData.billing_cycle !== undefined && String(updateData.billing_cycle) !== String(restaurant.billing_cycle || '');
    const divertToPending = !isPlatformAdmin && !wipeSubscription && (planTypeChanged || planAmountChanged || billingCycleChanged);

    let pendingLogEntry = null;
    if (divertToPending && restaurant.subscription_start) {
      const substart = new Date(restaurant.subscription_start);
      const now = new Date();
      const effDay = Math.min(28, substart.getDate());
      let nextBillingDate = new Date(now.getFullYear(), now.getMonth(), effDay);
      if (nextBillingDate <= now) {
        nextBillingDate = new Date(now.getFullYear(), now.getMonth() + 1, effDay);
      }

      const before = {
        plan_type: restaurant.plan_type,
        plan_amount: Number(restaurant.plan_amount || 0),
        billing_cycle: restaurant.billing_cycle
      };
      const after = { ...before };

      if (planTypeChanged) {
        updateData.pending_plan_type = updateData.plan_type;
        after.plan_type = updateData.plan_type;
        delete updateData.plan_type;
      }
      if (planAmountChanged) {
        updateData.pending_plan_amount = updateData.plan_amount;
        after.plan_amount = Number(updateData.plan_amount);
        delete updateData.plan_amount;
      }
      if (billingCycleChanged) {
        updateData.pending_billing_cycle = updateData.billing_cycle;
        after.billing_cycle = updateData.billing_cycle;
        delete updateData.billing_cycle;
      }
      updateData.plan_change_date = nextBillingDate;
      updateData.plan_change_type = billingCycleChanged ? 'cycle_change' : 'downgrade';

      const bits = [];
      if (planTypeChanged) bits.push(`plan ${before.plan_type} → ${after.plan_type}`);
      if (planAmountChanged) bits.push(`amount ${before.plan_amount} → ${after.plan_amount}`);
      if (billingCycleChanged) bits.push(`cycle ${before.billing_cycle} → ${after.billing_cycle}`);
      pendingLogEntry = {
        restaurant_id: restaurant.id,
        user_id: req.user.id,
        username: req.user.username || req.user.email || 'unknown',
        full_name: req.user.full_name || req.user.username || req.user.email || null,
        action_type: 'update',
        entity_type: 'subscription',
        entity_id: String(restaurant.id),
        entity_name: after.plan_type || restaurant.plan_type,
        changes: { before, after, effective_at: nextBillingDate.toISOString().slice(0, 10) },
        description: `Scheduled plan change (effective ${nextBillingDate.toISOString().slice(0, 10)}): ${bits.join(', ')}`
      };
    }

    // Auto-calculate subscription_end if start + billing_cycle changed.
    // Rule: Monthly = start + 1 month - 1 day. Annual = start + 1 year - 1 day.
    const effectiveStart = updateData.subscription_start || restaurant.subscription_start;
    const effectiveCycle = updateData.billing_cycle || restaurant.billing_cycle;
    if (!wipeSubscription && effectiveStart && effectiveCycle && (updateData.subscription_start !== undefined || updateData.billing_cycle !== undefined)) {
      const startDate = new Date(effectiveStart);
      if (effectiveCycle === 'annual') {
        startDate.setFullYear(startDate.getFullYear() + 1);
      } else {
        startDate.setMonth(startDate.getMonth() + 1);
      }
      startDate.setDate(startDate.getDate() - 1);
      updateData.subscription_end = startDate;

      // Re-derive status from start vs today
      const todayMid = new Date();
      todayMid.setHours(0, 0, 0, 0);
      const startMid = new Date(effectiveStart);
      startMid.setHours(0, 0, 0, 0);
      if (startMid > todayMid) {
        // Future service start must be trial (service hasn't begun) — force it even if
        // the client sent status='active', so billing waits until the start date.
        updateData.status = 'trial';
        const tEnd = new Date(startMid);
        tEnd.setDate(tEnd.getDate() - 1);
        updateData.trial_end_date = tEnd;
      } else {
        if (updateData.status === undefined) updateData.status = 'active';
        updateData.trial_end_date = null;
      }
    }

    // Detect subscription changes for invoice sync (after update)
    const subscriptionFieldsChanged =
      updateData.plan_type !== undefined ||
      updateData.plan_amount !== undefined ||
      updateData.billing_cycle !== undefined ||
      updateData.subscription_start !== undefined ||
      updateData.currency !== undefined;

    // Limit fields
    if (req.body.menuItemLimit !== undefined || req.body.menu_item_limit !== undefined) {
      updateData.menu_item_limit = req.body.menuItemLimit || req.body.menu_item_limit;
    }
    if (req.body.orderLimit !== undefined || req.body.order_limit !== undefined) {
      updateData.order_limit = req.body.orderLimit || req.body.order_limit;
    }
    if (req.body.staffLimit !== undefined || req.body.staff_limit !== undefined) {
      updateData.staff_limit = req.body.staffLimit || req.body.staff_limit;
    }

    // 2026-05-31 — anti-wipe guards moved to utils/settingsGuard.js (공용).
    // store.js (Settings 페이지 저장 경로) 와 동일한 함수를 쓴다. 두 라우트
    // 가드 분기/임계값 drift 차단. 5/31 The Fire 설정 소실 사고 영구 차단.
    if (req.body.payment_settings !== undefined) {
      const r = guardPaymentSettings(req.body.payment_settings, restaurant.getDataValue('payment_settings'), req.params.id);
      if (r.action !== 'reject') {
        // 스탭밀 한도 값 정리(모드 3개 · 금액 0 이상) — store.js 와 같은 함수(스탭밀 한도 설계 §5-2 · 2026-12-11)
        const sm = r.value && typeof r.value === 'object' ? r.value.staffMeal : null;
        if (sm && typeof sm === 'object' && Object.prototype.hasOwnProperty.call(sm, 'limit')) {
          sm.limit = require('../utils/staffMealAllowance').sanitizeLimit(sm.limit);
        }
        updateData.payment_settings = r.value;
      }
    }
    if (req.body.operation_settings !== undefined) {
      const r = guardOperationSettings(req.body.operation_settings, restaurant.getDataValue('operation_settings'), req.params.id);
      if (r.action !== 'reject') {
        // 발주 오너 승인 스위치 — 오너 연결 매장이면 오너·SA 만 바꾼다(2026-11-01 §G-7-8 A · store.js 와 같은 함수)
        await require('../utils/poOwnerApproval').keepPoMasterUnlessOwner(r.value, restaurant.getDataValue('operation_settings'), req.user, req.params.id);
        updateData.operation_settings = r.value;
      }
    }
    if (req.body.table_settings !== undefined) {
      const r = guardShallowSettings('table_settings', req.body.table_settings, restaurant.getDataValue('table_settings'), req.params.id);
      if (r.action !== 'reject') updateData.table_settings = r.value;
    }
    if (req.body.mobile_settings !== undefined) {
      const r = guardShallowSettings('mobile_settings', req.body.mobile_settings, restaurant.getDataValue('mobile_settings'), req.params.id);
      // 카테고리 할인(2026-12-15) — 할인율(%)만 · 카테고리당 1개 · 잘못된 값은 저장 전에 400.
      //   보낸 본문에 이 키가 있을 때만 검사한다(Fable §13 R2) — 다른 모바일 설정 저장이 옛 목록 때문에 막히지 않게.
      const sentRules = req.body.mobile_settings && typeof req.body.mobile_settings === 'object'
        && Object.prototype.hasOwnProperty.call(req.body.mobile_settings, 'category_price_rules');
      const cpr = r.value && r.value.category_price_rules;
      if (r.action !== 'reject' && sentRules && cpr !== undefined) {
        const { priceRuleError, normalizeRule } = require('../utils/menuPricing');
        if (!Array.isArray(cpr)) return res.status(400).json({ success: false, message: 'category_price_rules must be a list' });
        const seen = new Set();
        const clean = [];
        for (const e of cpr) {
          const msg = !e || e.category_id == null ? 'Category is required'
            : e.mode !== 'percent' ? 'Category discount must be a percent'
              : seen.has(String(e.category_id)) ? 'Only one discount per category'
                : priceRuleError(e);
          if (msg) return res.status(400).json({ success: false, message: msg });
          seen.add(String(e.category_id));
          clean.push({ category_id: Number(e.category_id), ...normalizeRule(e) });
        }
        r.value = { ...r.value, category_price_rules: clean };
      }
      if (r.action !== 'reject') updateData.mobile_settings = r.value;
    }
    if (req.body.reservation_settings !== undefined) {
      const r = guardShallowSettings('reservation_settings', req.body.reservation_settings, restaurant.getDataValue('reservation_settings'), req.params.id);
      if (r.action !== 'reject') updateData.reservation_settings = r.value;
    }
    if (req.body.floor_plan !== undefined) updateData.floor_plan = req.body.floor_plan;
    let printerSettingsSkipped;
    if (req.body.printer_settings !== undefined) {
      // 판정 한 곳(utils/printerSetupDevice · 2026-11-10 Fable 설계) — store.js PUT /settings 와 같은 함수.
      // 이 길에는 «관리자만» 문이 없어 직원의 비상 스위치·옛 화면이 프린터 설정을 통째로 덮을 수 있었다.
      const r = require('../utils/printerSetupDevice').applyPrinterWrite({
        user: req.user, body: req.body,
        existingRaw: restaurant.getDataValue('printer_settings'),
        guard: guardPrinterSettings, restaurantId: req.params.id,
      });
      if (r.skipped) printerSettingsSkipped = r.skipped;
      if (r.blockedChange) require('../utils/printerSetupDevice').recordBlockedPrinterChange(req.user, req.params.id); // 인쇄 지킴이 settings_blocked
      if (r.action === 'save') updateData.printer_settings = r.value;
      else console.warn(`[restaurant update] printer_settings skipped (${r.reason}, role=${req.user.role}, restaurant=${req.params.id})`);
    }

    // Brand association
    if (req.body.brand_id !== undefined) {
      updateData.brand_id = req.body.brand_id ? parseInt(req.body.brand_id) : null;
    }

    // Foodcourt association
    if (req.body.foodcourt_id !== undefined) {
      updateData.foodcourt_id = req.body.foodcourt_id ? parseInt(req.body.foodcourt_id) : null;
    }

    // Branch association (within a foodcourt)
    if (req.body.branch_id !== undefined) {
      if (req.body.branch_id) {
        const FoodcourtBranch = require('../models/FoodcourtBranch');
        const branch = await FoodcourtBranch.findByPk(req.body.branch_id);
        if (!branch) {
          return res.status(400).json({ success: false, message: 'Branch not found' });
        }
        const targetFcId = updateData.foodcourt_id !== undefined ? updateData.foodcourt_id : restaurant.foodcourt_id;
        if (targetFcId && Number(branch.foodcourt_id) !== Number(targetFcId)) {
          return res.status(400).json({ success: false, message: 'Branch does not belong to the restaurant\'s foodcourt' });
        }
        if (branch.status === 'inactive') {
          return res.status(400).json({ success: false, message: 'Cannot assign restaurant to an inactive branch' });
        }
        updateData.branch_id = parseInt(req.body.branch_id);
      } else {
        updateData.branch_id = null;
      }
    }

    // Payment model (who pays invoices)
    if (req.body.payment_model !== undefined) {
      updateData.payment_model = req.body.payment_model;
    }

    // Discount fields — System Admin 만 (매장 관리자가 자기 구독 할인을 바꾸던 구멍 · 2026-10-29 Fable 판정).
    // 다른 역할이 보낸 값은 400 대신 무시 — 옛 화면이 기본값을 함께 보내도 저장이 깨지지 않게.
    const _discountKeys = ['discount_type', 'discount_value', 'discount_reason'].filter(k => req.body[k] !== undefined);
    if (req.user.role === 'System Admin') {
      if (req.body.discount_type !== undefined) {
        updateData.discount_type = req.body.discount_type;
      }
      if (req.body.discount_value !== undefined) {
        updateData.discount_value = parseFloat(req.body.discount_value) || 0;
      }
      if (req.body.discount_reason !== undefined) {
        updateData.discount_reason = req.body.discount_reason || null;
      }
    } else if (_discountKeys.length) {
      console.warn(`[restaurant update] discount fields ignored (role=${req.user.role}, user=${req.user.id}, restaurant=${req.params.id})`);
    }

    // Cuisine field
    if (req.body.cuisine !== undefined) updateData.cuisine = req.body.cuisine;

    // Kitchen station assignment mode
    if (req.body.kitchen_assignment_mode !== undefined) updateData.kitchen_assignment_mode = req.body.kitchen_assignment_mode;
    if (req.body.kitchen_item_merge !== undefined) {
      const merge = req.body.kitchen_item_merge;
      updateData.kitchen_item_merge = {
        time_limit: Math.max(0, parseInt(merge.time_limit) || 0),
        max_count: Math.max(0, parseInt(merge.max_count) || 0)
      };
    }

    // === Restaurant Admin (Owner) 변경 처리 ===
    const adminAction = req.body.adminAction; // 'create' | 'change' | undefined

    if (adminAction === 'create' || adminAction === 'change') {
      const bcrypt = require('bcrypt');
      const { sequelize } = require('../config/database');
      const adminTransaction = await sequelize.transaction();

      try {
        let newAdminUser = null;

        if (adminAction === 'create') {
          const { adminEmail, adminUsername, adminFullName, adminPhone } = req.body;
          if (!adminEmail || !adminUsername || !adminFullName) {
            await adminTransaction.rollback();
            return res.status(400).json({ success: false, error: { message: 'Admin email, username, and full name are required', code: 'VALIDATION_ERROR' } });
          }
          const existingEmail = await User.findOne({ where: { email: adminEmail } });
          if (existingEmail) {
            await adminTransaction.rollback();
            return res.status(400).json({ success: false, error: { message: 'Admin email is already in use', code: 'VALIDATION_ERROR' } });
          }
          const existingUsername = await User.findOne({ where: { username: adminUsername } });
          if (existingUsername) {
            await adminTransaction.rollback();
            return res.status(400).json({ success: false, error: { message: 'Admin username is already in use', code: 'VALIDATION_ERROR' } });
          }
          // 비밀번호 자동 생성
          const pwChars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
          let generatedAdminPassword = '';
          generatedAdminPassword += 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)];
          generatedAdminPassword += 'abcdefghjkmnpqrstuvwxyz'[Math.floor(Math.random() * 23)];
          generatedAdminPassword += '23456789'[Math.floor(Math.random() * 8)];
          generatedAdminPassword += '!@#$%'[Math.floor(Math.random() * 5)];
          for (let i = 0; i < 8; i++) {
            generatedAdminPassword += pwChars.charAt(Math.floor(Math.random() * pwChars.length));
          }
          generatedAdminPassword = generatedAdminPassword.split('').sort(() => Math.random() - 0.5).join('');

          const hashedPassword = await bcrypt.hash(generatedAdminPassword, 10);
          newAdminUser = await User.create({
            username: adminUsername,
            email: adminEmail,
            password: hashedPassword,
            role: 'Restaurant Admin',
            full_name: adminFullName,
            phone: adminPhone || null,
            restaurant_id: restaurant.id,
            email_verified: false   // 인증 정책(2026-06-01): 등록 관리자도 인증 필요. commit 후 인증메일.
          }, { transaction: adminTransaction });
          newAdminUser._generatedPassword = generatedAdminPassword;
        } else if (adminAction === 'change') {
          const { adminUserId } = req.body;
          if (!adminUserId) {
            await adminTransaction.rollback();
            return res.status(400).json({ success: false, error: { message: 'adminUserId is required', code: 'VALIDATION_ERROR' } });
          }
          newAdminUser = await User.findByPk(adminUserId);
          if (!newAdminUser) {
            await adminTransaction.rollback();
            return res.status(404).json({ success: false, error: { message: 'Admin user not found', code: 'NOT_FOUND' } });
          }
          if (newAdminUser.restaurant_id && newAdminUser.restaurant_id !== restaurant.id) {
            await adminTransaction.rollback();
            return res.status(400).json({ error: `This user is already assigned to another restaurant (ID: ${newAdminUser.restaurant_id})` });
          }
          // 2026-11-30 Fable gate 별건: POST assign 과 같은 가드 — 이 길도 계정 역할을 RA 로 덮어쓴다.
          //   RA·Staff(매장 없음 또는 이미 이 매장) · 활성 · 데모 아님 · 본인 아님 일 때만. (전엔 Brand Manager 번호도 200 · dev 재현)
          {
            const { ASSIGNABLE_ROLES } = require('../utils/restaurantAdminLink');
            const okChange = ASSIGNABLE_ROLES.includes(newAdminUser.role)
              && !(newAdminUser.is_active === false || newAdminUser.is_active === 0)
              && !newAdminUser.is_demo
              && Number(newAdminUser.id) !== Number(req.user.id);
            if (!okChange) {
              await adminTransaction.rollback();
              return res.status(400).json({ success: false, message: 'Use an invitation for this account' });
            }
          }
          await newAdminUser.update({
            restaurant_id: restaurant.id,
            role: 'Restaurant Admin'
          }, { transaction: adminTransaction });
        }

        // 기존 admin 해제
        if (restaurant.admin_id && (!newAdminUser || restaurant.admin_id !== newAdminUser.id)) {
          const oldAdmin = await User.findByPk(restaurant.admin_id);
          if (oldAdmin && oldAdmin.role === 'Restaurant Admin') {
            await oldAdmin.update({ restaurant_id: null }, { transaction: adminTransaction });
          }
        }

        // Restaurant의 admin_id 갱신
        if (newAdminUser) {
          updateData.admin_id = newAdminUser.id;
          updateData.admin_name = newAdminUser.full_name || newAdminUser.username;
        }

        await restaurant.update(updateData, { transaction: adminTransaction });

        // Handle oversight managers
        if (req.body.managerIds && Array.isArray(req.body.managerIds)) {
          const RestaurantManager = require('../models/RestaurantManager');
          // 2026-09-27 R1 — 이 칸은 «감독 매니저» 목록이다. 소유(오너) 연결까지 지우고 감독으로 다시 만들면
          //   오너 모자가 조용히 벗겨진다. 감독 행만 지우고, 이미 소유 행이 있는 사람은 다시 만들지 않는다.
          await RestaurantManager.destroy({ where: { restaurant_id: restaurant.id, relationship_type: 'oversight' }, transaction: adminTransaction });
          const ownerRows = await RestaurantManager.findAll({ where: { restaurant_id: restaurant.id, relationship_type: 'ownership' }, attributes: ['manager_id'], transaction: adminTransaction });
          const ownerIds = new Set(ownerRows.map(r => Number(r.manager_id)));
          const oversightIds = req.body.managerIds.filter(id => !ownerIds.has(Number(id)));
          if (oversightIds.length > 0) {
            const managerAssociations = oversightIds.map((managerId, index) => ({
              restaurant_id: restaurant.id,
              manager_id: managerId,
              is_primary: index === 0
            }));
            await RestaurantManager.bulkCreate(managerAssociations, { transaction: adminTransaction });
          }
        }

        await adminTransaction.commit();
        // 신규 등록 관리자에게 인증메일 (생성된 경우만, best-effort).
        if (newAdminUser && newAdminUser._generatedPassword) {
          try { require('../services/authService').sendVerificationEmail(newAdminUser); }
          catch (e) { console.warn('[restaurant admin change] verification email skip:', e && e.message); }
        }
        return res.json({ success: true, restaurant });
      } catch (adminError) {
        await adminTransaction.rollback();
        throw adminError;
      }
    }

    // 기존 방식 (adminAction 없음) - 하위 호환
    if (updateData.admin_id) {
      const adminLookup = await User.findByPk(updateData.admin_id);
      if (adminLookup) {
        updateData.admin_name = adminLookup.full_name || adminLookup.username;
      }
    } else if (req.body.managerId !== undefined) {
      updateData.admin_name = null;
    }

    // Capture pre-update values for address-change detection
    const prevAddr = {
      address: restaurant.address, city: restaurant.city, state: restaurant.state,
      postal_code: restaurant.postal_code, country: restaurant.country
    };
    // 좌표가 없는 매장은 주소가 그대로여도 주소를 보내면 다시 찾는다(2026-11-15 — 옛 찾기가 실패해 비어 있던 매장 27 같은 경우)
    const hadNoCoords = restaurant.latitude == null || restaurant.longitude == null;

    await restaurant.update(updateData);

    // Phase A: write ActivityLog for pending plan change schedule (non-admin path)
    if (pendingLogEntry) {
      try {
        await ActivityLog.create(pendingLogEntry);
      } catch (e) {
        console.error('Failed to write pending plan ActivityLog:', e.message);
      }
    }

    // Auto-geocode in background when address changed and coords not manually set
    const { addressChanged, geocodeAddress } = require('../utils/geocoding');
    const latLngManuallyProvided = updateData.latitude !== undefined || updateData.longitude !== undefined;
    const retryMissingCoords = hadNoCoords && updateData.address !== undefined && !!String(restaurant.address || '').trim();
    if (!latLngManuallyProvided && (addressChanged(prevAddr, updateData) || retryMissingCoords)) {
      geocodeAddress({
        address: restaurant.address, city: restaurant.city, state: restaurant.state,
        postal_code: restaurant.postal_code, country: restaurant.country
      }).then(async (coords) => {
        if (coords) {
          try { await restaurant.update({ latitude: coords.latitude, longitude: coords.longitude }); }
          catch (e) { console.warn('[geocoding] update failed:', e.message); }
        }
      }).catch(e => console.warn('[geocoding] bg fail:', e.message));
    }

    // Handle multiple managers if managerIds array is provided
    if (req.body.managerIds && Array.isArray(req.body.managerIds)) {
      const RestaurantManager = require('../models/RestaurantManager');

      // 2026-09-27 R1 — 감독 행만 지우고, 소유(오너) 행이 있는 사람은 감독으로 다시 만들지 않는다(위 PUT 과 같은 규칙).
      await RestaurantManager.destroy({
        where: { restaurant_id: restaurant.id, relationship_type: 'oversight' }
      });
      const ownerRows = await RestaurantManager.findAll({ where: { restaurant_id: restaurant.id, relationship_type: 'ownership' }, attributes: ['manager_id'] });
      const ownerIds = new Set(ownerRows.map(r => Number(r.manager_id)));
      const oversightIds = req.body.managerIds.filter(id => !ownerIds.has(Number(id)));

      if (oversightIds.length > 0) {
        const managerAssociations = oversightIds.map((managerId, index) => ({
          restaurant_id: restaurant.id,
          manager_id: managerId,
          is_primary: index === 0
        }));

        await RestaurantManager.bulkCreate(managerAssociations);
      }
    }

    // Sync pending invoice if subscription fields changed
    //   구독 할인(System Admin 만 바꿈)도 열린 구독 청구서 금액을 바꾼다 — 2026-11-08 할인 반영 고침.
    const discountFieldsChanged = updateData.discount_type !== undefined || updateData.discount_value !== undefined;
    if ((subscriptionFieldsChanged || discountFieldsChanged) && restaurant.subscription_start && restaurant.plan_type) {
      try {
        const { syncPendingInvoice, createInitialInvoice } = require('../services/subscriptionInvoiceService');
        const subject = {
          kind: 'restaurant',
          id: restaurant.id,
          plan_type: restaurant.plan_type,
          plan_amount: restaurant.plan_amount,
          billing_cycle: restaurant.billing_cycle,
          currency: restaurant.currency,
          subscription_start: restaurant.subscription_start,
          discount_type: restaurant.discount_type,
          discount_value: restaurant.discount_value,
          discount_reason: restaurant.discount_reason,
          restaurant: {
            id: restaurant.id,
            payment_model: restaurant.payment_model,
            brand_id: restaurant.brand_id,
            foodcourt_id: restaurant.foodcourt_id
          }
        };
        const syncResult = await syncPendingInvoice(subject);
        if (syncResult.updated) {
          console.log(`[Auto-Invoice Sync] Updated ${syncResult.invoiceNumber} after subscription change for restaurant ${restaurant.id}`);
        } else if (syncResult.reason === 'no_pending') {
          // No pending invoice — create new (happens when editing a restaurant that had no subscription before)
          const createResult = await createInitialInvoice(subject);
          if (createResult && createResult.invoice) {
            console.log(`[Auto-Invoice] Created ${createResult.invoiceNumber} on subscription edit for restaurant ${restaurant.id}`);
          }
        }
      } catch (invoiceError) {
        console.error('[Auto-Invoice Sync] Error syncing invoice for restaurant:', invoiceError.message);
      }
    }

    res.json({ success: true, restaurant, ...(printerSettingsSkipped ? { printerSettingsSkipped } : {}) });
  } catch (error) {
    console.error('[Restaurants] Error updating restaurant:', error.message);
    res.status(500).json({ error: 'Failed to update restaurant', details: error.message });
  }
});

// Delete restaurant (with cascade cleanup)
// 권한: System Admin(전체), Brand General(자기 브랜드 소속만), Foodcourt General(자기 푸드코트 소속만)
router.delete('/:id', authenticateToken, async (req, res) => {
  const { sequelize } = require('../config/database');
  const RestaurantManager = require('../models/RestaurantManager');
  const RestaurantCustomer = require('../models/RestaurantCustomer');
  const OptionGroup = require('../models/OptionGroup');
  const OperationTicket = require('../models/OperationTicket');
  const MembershipSettings = require('../models/MembershipSettings');
  const PointTransaction = require('../models/PointTransaction');
  const EntityPlanRestaurant = require('../models/EntityPlanRestaurant');
  const RestaurantIngredientCost = require('../models/RestaurantIngredientCost');
  const NoticeRecipient = require('../models/NoticeRecipient');
  const RecipeCategory = require('../models/RecipeCategory');
  const IngredientCategory = require('../models/IngredientCategory');
  const Supplier = require('../models/Supplier');
  const SupplierCategory = require('../models/SupplierCategory');
  const InventoryTransaction = require('../models/InventoryTransaction');
  const StockShortfall = require('../models/StockShortfall');
  const StockTake = require('../models/StockTake');
  const StockAlert = require('../models/StockAlert');
  const InventoryBatch = require('../models/InventoryBatch');
  const GeneralStock = require('../models/GeneralStock');
  const GeneralStockCategory = require('../models/GeneralStockCategory');
  const Coupon = require('../models/Coupon');

  const t = await sequelize.transaction();

  try {
    const restaurant = await Restaurant.findByPk(req.params.id);
    if (!restaurant) {
      await t.rollback();
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // 권한 체크: System Admin은 전체, Brand General/Foodcourt General은 자기 소속만
    const user = req.user;
    if (user.role !== 'System Admin') {
      if (user.role === 'Brand General' || user.role === 'Brand Manager') {
        const Brand = require('../models/Brand');
        const ownedBrands = await Brand.findAll({ where: { owner_id: user.id }, attributes: ['id'], transaction: t });
        const ownedBrandIds = ownedBrands.map(b => b.id);
        if (!restaurant.brand_id || !ownedBrandIds.includes(restaurant.brand_id)) {
          await t.rollback();
          return res.status(403).json({ success: false, error: { message: 'You can only delete restaurants belonging to your brand', code: 'FORBIDDEN' } });
        }
      } else if (user.role === 'Foodcourt General') {
        const Foodcourt = require('../models/Foodcourt');
        const ownedFoodcourts = await Foodcourt.findAll({ where: { owner_id: user.id }, attributes: ['id'], transaction: t });
        const ownedFoodcourtIds = ownedFoodcourts.map(f => f.id);
        if (!restaurant.foodcourt_id || !ownedFoodcourtIds.includes(restaurant.foodcourt_id)) {
          await t.rollback();
          return res.status(403).json({ success: false, error: { message: 'You can only delete restaurants belonging to your foodcourt', code: 'FORBIDDEN' } });
        }
      } else {
        await t.rollback();
        return res.status(403).json({ success: false, error: { message: 'Permission denied', code: 'FORBIDDEN' } });
      }
    }

    const rid = restaurant.id;

    // 1. Remove junction table records
    await RestaurantManager.destroy({ where: { restaurant_id: rid }, transaction: t });
    await RestaurantCustomer.destroy({ where: { restaurant_id: rid }, transaction: t });
    await EntityPlanRestaurant.destroy({ where: { restaurant_id: rid }, transaction: t });
    await NoticeRecipient.destroy({ where: { restaurant_id: rid }, transaction: t });

    // 2. Remove related business data
    await PointTransaction.destroy({ where: { restaurant_id: rid }, transaction: t });
    await MembershipSettings.destroy({ where: { restaurant_id: rid }, transaction: t });
    await RestaurantIngredientCost.destroy({ where: { restaurant_id: rid }, transaction: t });
    await Coupon.destroy({ where: { restaurant_id: rid }, transaction: t });

    // 3. Remove inventory-related data
    await StockAlert.destroy({ where: { restaurant_id: rid }, transaction: t });
    await InventoryBatch.destroy({ where: { restaurant_id: rid }, transaction: t });
    await InventoryTransaction.destroy({ where: { restaurant_id: rid }, transaction: t });
    await StockShortfall.destroy({ where: { restaurant_id: rid }, transaction: t });
    await StockTake.destroy({ where: { restaurant_id: rid }, transaction: t });
    await Supplier.destroy({ where: { restaurant_id: rid }, transaction: t });
    await SupplierCategory.destroy({ where: { restaurant_id: rid }, transaction: t });
    await GeneralStock.destroy({ where: { restaurant_id: rid }, transaction: t });
    await GeneralStockCategory.destroy({ where: { restaurant_id: rid }, transaction: t });

    // 4. Remove recipe/ingredient categories
    await RecipeCategory.destroy({ where: { restaurant_id: rid }, transaction: t });
    await IngredientCategory.destroy({ where: { restaurant_id: rid }, transaction: t });

    // 5. Remove menu data (options → option groups → products → categories)
    const KitchenStation = require('../models/KitchenStation');
    const ActivityLog = require('../models/ActivityLog');
    const ImportHistory = require('../models/ImportHistory');
    await KitchenStation.destroy({ where: { restaurant_id: rid }, transaction: t });
    await OptionGroup.destroy({ where: { restaurant_id: rid }, transaction: t });
    await Product.destroy({ where: { restaurant_id: rid }, transaction: t });
    await Category.destroy({ where: { restaurant_id: rid }, transaction: t });

    // 6. Remove orders and invoices (child tables first)
    const InvoiceItem = require('../models/InvoiceItem');
    const invoiceIds = (await Invoice.findAll({ where: { restaurant_id: rid }, attributes: ['id'], transaction: t })).map(i => i.id);
    if (invoiceIds.length > 0) {
      await InvoiceItem.destroy({ where: { invoice_id: invoiceIds }, transaction: t });
    }
    await Invoice.destroy({ where: { restaurant_id: rid }, transaction: t });
    await Order.destroy({ where: { restaurant_id: rid }, transaction: t });

    // 6b. Remove subscriptions
    await sequelize.query('DELETE FROM subscriptions WHERE restaurant_id = ?', { replacements: [rid], transaction: t });

    // 7. Remove activity logs and import history
    await ActivityLog.destroy({ where: { restaurant_id: rid }, transaction: t });
    await ImportHistory.destroy({ where: { restaurant_id: rid }, transaction: t });

    // 8. Unlink operation tickets (set NULL instead of delete)
    await OperationTicket.update({ restaurantId: null }, { where: { restaurantId: rid }, transaction: t });

    // 9. Unlink admin user
    await User.update({ restaurant_id: null }, { where: { restaurant_id: rid }, transaction: t });

    // 9. Delete the restaurant
    await restaurant.destroy({ transaction: t });

    await t.commit();
    res.json({ success: true, message: 'Restaurant deleted successfully' });
  } catch (error) {
    await t.rollback();
    console.error('[Restaurants] Error deleting restaurant:', error.message);
    res.status(500).json({ error: 'Failed to delete restaurant', details: error.message });
  }
});

// Update restaurant status
// 2026-07-25 보안: 게이트가 전무해 아무 인증 계정(타 매장 Staff 포함)이나 임의 매장을 'suspended'
// 로 밀어 그 매장 로그인을 차단할 수 있었다(임의 테넌트 영업정지 = 읽기 유출보다 심각).
// 프론트 호출부는 **0건**(매장 상태 변경은 PUT /restaurants/:id 로 나간다) — 역할 제한으로
// 인한 동작 변화 0. (Fable 검증 시 "Admin 화면 2곳" 이라 적었던 것은 오기.)
router.patch('/:id/status', authenticateToken, requireRole('System Admin', 'Brand General', 'Foodcourt General'), requireRestaurantScope('id'), async (req, res) => {
  try {
    const { status } = req.body;
    const restaurant = await Restaurant.findByPk(req.params.id);
    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    await restaurant.update({ status });
    res.json({ success: true, restaurant });
  } catch (error) {
    console.error('Error updating restaurant status:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update restaurant status', code: 'INTERNAL_ERROR' } });
  }
});

// Get subscription data for manager

router.get('/available/:managerId', authenticateToken, async (req, res) => {
  try {
    const { managerId } = req.params;

    // A manager may only query their own available list; System Admin may query any.
    if (String(managerId) !== String(req.user.id) && req.user.role !== 'System Admin') {
      return res.status(403).json({ success: false, error: { message: 'Not authorized', code: 'FORBIDDEN' } });
    }

    // Base availability filter (unassigned or inactive restaurants).
    const availabilityWhere = {
      [Op.or]: [
        { admin_id: null },
        { status: 'inactive' }
      ]
    };

    // Scope to the manager's own brand/foodcourt restaurants — never leak other
    // tenants' restaurants into the Add-Subscription dropdown. System Admin = all.
    let where = availabilityWhere;
    if (req.user.role !== 'System Admin') {
      const [brands, foodcourts] = await Promise.all([
        Brand.findAll({ where: { owner_id: req.user.id }, attributes: ['id'] }),
        Foodcourt.findAll({ where: { owner_id: req.user.id }, attributes: ['id'] })
      ]);
      const scopeOr = [];
      if (brands.length) scopeOr.push({ brand_id: brands.map(b => b.id) });
      if (foodcourts.length) scopeOr.push({ foodcourt_id: foodcourts.map(f => f.id) });
      if (!scopeOr.length) return res.json([]); // manages no brand/foodcourt → nothing available
      where = { [Op.and]: [availabilityWhere, { [Op.or]: scopeOr }] };
    }

    const availableRestaurants = await Restaurant.findAll({
      where,
      attributes: ['id', 'name', 'address', 'status']
    });
    
    res.json(availableRestaurants.map(restaurant => ({
      id: restaurant.id.toString(),
      name: restaurant.name,
      location: restaurant.address || 'No address provided'
    })));
  } catch (error) {
    console.error('Error fetching available restaurants:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch available restaurants', code: 'INTERNAL_ERROR' } });
  }
});

// Get categories for a specific restaurant
// 2026-07-25 보안: 크로스테넌트 조회 가능했음. 프론트 호출부 0건 → 동작 변화 0.
router.get('/:id/categories', authenticateToken, requireRestaurantScope('id'), async (req, res) => {
  try {
    const { id } = req.params;

    // Verify restaurant exists
    const restaurant = await Restaurant.findByPk(id);
    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // Get categories from categories table filtered by restaurant
    const categories = await Category.findAll({
      where: {
        isActive: true,
        restaurant_id: id
      },
      order: [['displayOrder', 'ASC'], ['name', 'ASC']]
    });

    // Get product counts for each category
    const categoryData = await Promise.all(
      categories.map(async (cat) => {
        const count = await Product.count({
          where: {
            category: cat.name,
            restaurant_id: id
          }
        });
        return {
          id: cat.id,
          name: cat.name,
          emoji: cat.emoji || '🍽️',
          description: cat.description,
          displayOrder: cat.displayOrder,
          isActive: cat.isActive,
          productCount: count
        };
      })
    );

    res.json({ success: true, data: categoryData });
  } catch (error) {
    console.error('Error fetching restaurant categories:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get allowed routes for a restaurant based on their plan
// 2026-07-25 보안: 크로스테넌트 조회 가능했음. 유일 호출부(useAllowedRoutes.ts:60)는
// RA/Staff 가 **자기 매장** id 로만 부르므로 게이트 추가는 무영향.
router.get('/:id/allowed-routes', authenticateToken, requireRestaurantScope('id'), async (req, res) => {
  try {
    const { id } = req.params;

    // Find restaurant
    const restaurant = await Restaurant.findByPk(id);
    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // Effective modules = restaurant's own plan ∪ brand/foodcourt entity plan
    // (P0-2 union, 2026-06-08). Mirrors the backend gate resolveRestaurantModules
    // so the UI never hides a feature the API would actually allow for a
    // brand-owned branch entitled via the brand/foodcourt plan.
    const { resolveRestaurantModules } = require('../middleware/requireModule');
    const effectivePlanType = restaurant.is_demo ? 'Enterprise Plan' : restaurant.plan_type;

    let includedModuleCodes;
    if (restaurant.is_demo) {
      const entPlan = await PlanTemplate.findOne({
        where: { display_name: 'Enterprise Plan', plan_target: 'restaurant' }
      });
      includedModuleCodes = entPlan?.included_modules || [];
    } else {
      includedModuleCodes = await resolveRestaurantModules(restaurant);
    }

    if (!includedModuleCodes || includedModuleCodes.length === 0) {
      // No modules → restricted access (empty routes)
      return res.json({
        restaurant_id: restaurant.id,
        plan_type: effectivePlanType,
        included_modules: [],
        allowed_routes: []
      });
    }

    // Find all modules with these codes
    const modules = await AddonModule.findAll({
      where: {
        module_code: includedModuleCodes,
        is_active: true
      }
    });

    // Collect all UI routes from modules
    const allowedRoutes = modules.reduce((routes, module) => {
      const moduleRoutes = module.ui_routes || [];
      return [...routes, ...moduleRoutes];
    }, []);

    // Remove duplicates
    const uniqueRoutes = [...new Set(allowedRoutes)];

    res.json({
      restaurant_id: restaurant.id,
      plan_type: effectivePlanType,
      included_modules: includedModuleCodes,
      allowed_routes: uniqueRoutes,
      modules: modules.map(m => ({
        code: m.module_code,
        name: m.name,
        category: m.category
      }))
    });
  } catch (error) {
    console.error('Error fetching allowed routes:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch allowed routes', code: 'INTERNAL_ERROR' } });
  }
});

// ============================================
// Restaurant Ingredients Routes
// ============================================


module.exports = router;
