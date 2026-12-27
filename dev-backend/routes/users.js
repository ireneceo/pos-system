const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Brand = require('../models/Brand');
const Foodcourt = require('../models/Foodcourt');
const bcrypt = require('bcrypt');
const { authenticateToken, requireRole, demoProtection, userCanAccessRestaurant } = require('../middleware/auth');
const { findTooLong, tooLongFromDbError } = require('../utils/fieldLimits');
const { logActivity } = require('../utils/activityLogger');
const { currencySymbol } = require('../utils/currency');
const { emitContextChanged } = require('../services/contextSignals');

// 저장 실패 응답 — 글자 칸 길이·DB 오류 (2026-12-27 «직원 추가» 창에 DB 오류 원문이 그대로 뜨던 것).
//   이 파일을 부르는 화면들은 error 를 글자로 읽으므로 글자로 두고, code·field 는 바깥에 둔다(EMAIL_IN_USE 와 같은 모양).
const USER_FIELD_LABELS = {
  username: 'Staff ID', email: 'Email', full_name: 'Name', phone: 'Phone number',
  department: 'Department', company_name: 'Company name', position: 'Position', pin_code: 'PIN'
};
const flatTooLong = (body) => {
  if (!body) return null;
  const { message, ...rest } = body.error;
  return { success: false, error: message, message, ...rest };
};
const userTooLong = (values) => {
  const picked = Object.fromEntries(Object.keys(USER_FIELD_LABELS).map((k) => [k, values[k]]));
  return flatTooLong(findTooLong(User, picked, USER_FIELD_LABELS));
};
const userSaveError = (error) => {
  const tooLong = flatTooLong(tooLongFromDbError(error));
  if (tooLong) return tooLong;
  const dup = error?.original?.code === 'ER_DUP_ENTRY' && /Duplicate entry '(.+?)' for key/.exec(error.original.message);
  if (dup) return { success: false, error: `"${dup[1].replace(/^r\d+:/i, '')}" is already in use by another user`, code: 'ALREADY_IN_USE' };
  return { success: false, error: 'Could not save. Please try again.', code: 'SAVE_FAILED' };
};

// Get all users (System Admin only)
router.get('/', authenticateToken, async (req, res) => {
  console.log('🔄 GET /api/users - Request received');
  console.log('📝 Query params:', req.query);

  // Tenant-scoped management: Restaurant Admin / Brand (General|Manager) /
  // Foodcourt (General|Manager) can list users within their own scope.
  const ALLOWED_LIST_ROLES = ['System Admin', 'Restaurant Admin', 'Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager'];
  if (!ALLOWED_LIST_ROLES.includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      error: `This action requires a tenant-management role. Your role is ${req.user.role}.`,
      code: 'INSUFFICIENT_ROLE'
    });
  }
  if (req.user.role === 'Restaurant Admin' && !req.user.restaurant_id) {
    return res.status(403).json({
      success: false,
      error: 'Your account is not assigned to a restaurant. Contact your administrator.',
      code: 'RESTAURANT_NOT_ASSIGNED'
    });
  }

  try {
    const { sequelize } = require('../config/database');

    // Build WHERE clauses for role filter + search
    const conditions = [];
    const replacements = [];

    // 퇴사 처리된 계정(removed_at)은 어느 역할 목록에도 안 나온다(2026-12-20 fable-design-20261220-staff-remove §2-3).
    conditions.push('u.removed_at IS NULL');

    // Tenant isolation
    if (req.user.role === 'Restaurant Admin') {
      conditions.push('u.restaurant_id = ?');
      replacements.push(req.user.restaurant_id);
    } else if (req.user.role === 'Brand General' || req.user.role === 'Brand Manager') {
      // Brand 측: owner 인 brand 들의 restaurants 안의 user
      const { Brand, Restaurant } = require('../models');
      const brands = await Brand.findAll({ where: { owner_id: req.user.id }, attributes: ['id'] });
      const brandIds = brands.map(b => b.id);
      const rests = brandIds.length === 0 ? [] : await Restaurant.findAll({ where: { brand_id: brandIds }, attributes: ['id'] });
      const restIds = rests.map(r => r.id);
      if (restIds.length === 0) {
        conditions.push('1=0');
      } else {
        conditions.push(`u.restaurant_id IN (${restIds.map(() => '?').join(',')})`);
        replacements.push(...restIds);
      }
    } else if (req.user.role === 'Foodcourt General' || req.user.role === 'Foodcourt Manager') {
      const { Restaurant } = require('../models');
      const rests = !req.user.foodcourt_id ? [] : await Restaurant.findAll({ where: { foodcourt_id: req.user.foodcourt_id }, attributes: ['id'] });
      const restIds = rests.map(r => r.id);
      if (restIds.length === 0) {
        conditions.push('1=0');
      } else {
        conditions.push(`u.restaurant_id IN (${restIds.map(() => '?').join(',')})`);
        replacements.push(...restIds);
      }
    }

    if (req.query.role) {
      if (req.query.role === 'Manager') {
        // Map 'Manager' to all manager-level roles (including Restaurant Owner)
        conditions.push('u.role IN (?, ?, ?, ?, ?)');
        replacements.push('Foodcourt General', 'Foodcourt Manager', 'Brand General', 'Brand Manager', 'Restaurant Owner');
      } else {
        conditions.push('u.role = ?');
        replacements.push(req.query.role);
      }
    }

    // Search filter — substring match (works for middle characters)
    // Accepts both `search` and `q` for backward compat
    const searchTerm = (req.query.search || req.query.q || '').trim();
    if (searchTerm) {
      conditions.push('(u.full_name LIKE ? OR u.email LIKE ? OR u.username LIKE ?)');
      const pattern = `%${searchTerm}%`;
      replacements.push(pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Get users first (no brand/foodcourt join to avoid duplicates)
    const users = await sequelize.query(`
      SELECT u.*, r.name as restaurant_name
      FROM users u
      LEFT JOIN restaurants r ON u.restaurant_id = r.id
      ${whereClause}
      ORDER BY u.full_name
    `, {
      replacements,
      type: sequelize.QueryTypes.SELECT
    });

    // Fetch brand/foodcourt data separately and merge (first brand/fc per user for display)
    const brandGeneralIds = users.filter(u => u.role === 'Brand General').map(u => u.id);
    const fcGeneralIds = users.filter(u => u.role === 'Foodcourt General').map(u => u.id);

    let brandsMap = {};    // first brand per user (backward compat)
    let brandsAllMap = {}; // all brands per user
    if (brandGeneralIds.length > 0) {
      const brands = await sequelize.query(`
        SELECT b.* FROM brands b WHERE b.owner_id IN (?) ORDER BY b.id ASC
      `, { replacements: [brandGeneralIds], type: sequelize.QueryTypes.SELECT });
      for (const b of brands) {
        if (!brandsMap[b.owner_id]) brandsMap[b.owner_id] = b;
        if (!brandsAllMap[b.owner_id]) brandsAllMap[b.owner_id] = [];
        brandsAllMap[b.owner_id].push(b);
      }
    }

    let fcMap = {};
    let fcAllMap = {};
    if (fcGeneralIds.length > 0) {
      const fcs = await sequelize.query(`
        SELECT f.* FROM foodcourts f WHERE f.owner_id IN (?) ORDER BY f.id ASC
      `, { replacements: [fcGeneralIds], type: sequelize.QueryTypes.SELECT });
      for (const f of fcs) {
        if (!fcMap[f.owner_id]) fcMap[f.owner_id] = f;
        if (!fcAllMap[f.owner_id]) fcAllMap[f.owner_id] = [];
        fcAllMap[f.owner_id].push(f);
      }
    }

    // Merge brand/foodcourt entity info + map subscription from users table with backward-compat field names
    const usersWithoutPassword = users.map(user => {
      const { password, ...u } = user;
      const b = brandsMap[u.id];
      const f = fcMap[u.id];
      if (b) {
        u.brand_entity_id = b.id;
        u.brand_name = b.name;
      }
      if (brandsAllMap[u.id]) {
        u.brands = brandsAllMap[u.id].map(br => ({ id: br.id, name: br.name }));
      }
      if (f) {
        u.fc_entity_id = f.id;
        u.fc_name = f.name;
      }
      if (fcAllMap[u.id]) {
        u.foodcourts = fcAllMap[u.id].map(fc => ({ id: fc.id, name: fc.name }));
      }
      // Backward compat: map users table subscription fields to prefixed names for frontend
      if (u.role === 'Brand General') {
        u.brand_plan_type = u.plan_type;
        u.brand_plan_amount = u.plan_amount;
        u.brand_billing_cycle = u.billing_cycle;
        u.brand_subscription_status = u.subscription_status;
        u.brand_subscription_start = u.subscription_start;
        u.brand_subscription_end = u.subscription_end;
        u.brand_currency = u.currency;
      }
      if (u.role === 'Foodcourt General') {
        u.fc_plan_type = u.plan_type;
        u.fc_plan_amount = u.plan_amount;
        u.fc_billing_cycle = u.billing_cycle;
        u.fc_subscription_status = u.subscription_status;
        u.fc_subscription_start = u.subscription_start;
        u.fc_subscription_end = u.subscription_end;
        u.fc_currency = u.currency;
      }
      return u;
    });

    // 승인·부여로 이 매장 Staff 모자를 가진 «연결 계정» — RA 의 직원 화면만 opt-in(include_contexts=1).
    // 그 외 호출자(BG/FG/SA · 플래그 없는 RA)는 바이트 동일. .claude/fable-design-20261016-staff-approval-live.md §3.3
    if (req.user.role === 'Restaurant Admin' && req.query.include_contexts === '1'
        && (!req.query.role || req.query.role === 'Staff')) {
      const rid = req.user.restaurant_id;
      const linked = await sequelize.query(`
        SELECT u.id, u.username, u.email, u.full_name, u.phone, u.role AS native_role, u.is_active,
               uc.id AS context_id, uc.permissions, uc.created_at AS linked_at, r.name AS restaurant_name,
               uc.role AS hat_role, (uc.pin_code IS NOT NULL AND uc.pin_code <> '') AS has_pin
          FROM user_contexts uc
          JOIN users u ON u.id = uc.user_id
          LEFT JOIN restaurants r ON r.id = uc.entity_id
         WHERE uc.entity_type = 'restaurant' AND uc.entity_id = ? AND uc.role IN ('Staff', 'Restaurant Admin')
           AND u.removed_at IS NULL
         ORDER BY u.full_name
      `, { replacements: [rid], type: sequelize.QueryTypes.SELECT });
      const term = searchTerm.toLowerCase();
      for (const l of linked) {
        if (term && ![l.full_name, l.email, l.username].some(v => v && String(v).toLowerCase().includes(term))) continue;
        let perms = l.permissions;
        for (let i = 0; i < 3 && typeof perms === 'string'; i++) { try { perms = JSON.parse(perms); } catch { perms = []; } }
        usersWithoutPassword.push({
          id: l.id,
          username: l.username,
          email: l.email,
          full_name: l.full_name,
          phone: l.phone,
          // 연결 관리자(2026-11-13 hat-admin-pin §2.7): 읽기 전용 행 — 역할·PIN 있음/없음만(PIN 값은 안 내려보냄)
          role: l.hat_role === 'Restaurant Admin' ? 'Restaurant Admin' : 'Staff',
          linked_admin: l.hat_role === 'Restaurant Admin',
          has_pin: !!Number(l.has_pin),
          is_self: l.id === req.user.id,
          restaurant_id: rid,
          restaurant_name: l.restaurant_name,
          permissions: Array.isArray(perms) ? perms : [],
          access_kind: 'context',
          context_id: l.context_id,
          native_role: l.native_role,
          linked_at: l.linked_at,
          createdAt: l.linked_at,
          pin_code: null,
          department: null,
          is_active: l.is_active
        });
      }
    }

    console.log(`✓ Found ${usersWithoutPassword.length} users with role: ${req.query.role || 'all'}`);
    res.json({ success: true, data: usersWithoutPassword });
  } catch (error) {
    console.error('✗ Error fetching users:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get available admin candidates (Restaurant Admin·Staff — assigned=true 면 이미 다른 매장이 있는 계정)
// 2026-10-29 Fable 판정: 매장을 만들 수 있는 역할만(POST /restaurants 와 같은 4역할).
//   System Admin = 이름·이메일·아이디 검색(종전과 같음). 그 외 = 미배정 계정은 어느 회사에도 안 속해
//   «내 회사 사람만» 으로 좁힐 수 없으므로 자유 검색 대신 «정확한 이메일 1건» 만(직원 초대 /invite 와 같은 원칙).
router.get('/available-admins', authenticateToken,
  requireRole('System Admin', 'Brand General', 'Foodcourt General', 'Restaurant Owner'),
  async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const { sequelize } = require('../config/database');
    // 2단계(Irene «권고대로»): 이미 다른 매장이 있는 계정도 찾는다 — assigned=1 이면 화면이 «초대» 로 보낸다
    //   (계정 소속은 그대로, 매장 관리자 모자만 · POST /restaurants adminAction='invite').
    // 2026-11-30 Fable 설계(fable-design-20261130-add-restaurant-existing-user.md): 역할 확대 — 브랜드·푸드코트·오너 계정도
    //   매장 관리자 모자 초대로 붙일 수 있다(link='invite'). 길은 utils/restaurantAdminLink 한 곳이 정한다.
    const { LINKABLE_ROLES, linkFor } = require('../utils/restaurantAdminLink');
    const roleList = LINKABLE_ROLES.map(r => sequelize.escape(r)).join(', ');
    const baseWhere = `u.role IN (${roleList}) AND u.is_active = 1 AND u.id <> ${Number(req.user.id) || 0}`;
    const cols = 'u.id, u.email, u.role, u.full_name, u.restaurant_id';
    // 화면 세 곳이 읽는 assigned 는 link === 'invite' 와 같은 값(화면 분기 무변경). restaurant_id 는 싣지 않는다.
    const shape = (u) => {
      const link = linkFor(u);
      return { id: u.id, email: u.email, role: u.role, full_name: u.full_name, link, assigned: link === 'invite',
        ...(u.username !== undefined ? { username: u.username } : {}), ...(u.phone !== undefined ? { phone: u.phone } : {}) };
    };

    if (req.user.role !== 'System Admin') {
      const notDemo = '(u.is_demo = 0 OR u.is_demo IS NULL)';
      const out = [];
      // BG 만: 내 브랜드의 Brand Manager 는 이름·이메일·아이디 일부로 찾는다(2글자 이상 · 10건).
      //   «내 브랜드» = managerBrandScope.brandIdsForUser(소유 ∪ 배정) 만. 사람 = 본래 소속 users.brand_id ∪ 브랜드 매니저 모자.
      if (req.user.role === 'Brand General' && q.length >= 2) {
        const { brandIdsForUser } = require('../utils/managerBrandScope');
        const brandIds = (await brandIdsForUser(req.user)).map(Number).filter(Number.isFinite);
        if (brandIds.length) {
          const term = '%' + q.replace(/[\\%_]/g, m => '\\' + m) + '%';
          const mine = await sequelize.query(`
            SELECT ${cols}
            FROM users u
            WHERE ${baseWhere} AND ${notDemo} AND u.role = 'Brand Manager'
              AND (u.brand_id IN (:brandIds)
                   OR u.id IN (SELECT uc.user_id FROM user_contexts uc
                                WHERE uc.entity_type = 'brand' AND uc.role = 'Brand Manager' AND uc.entity_id IN (:brandIds)))
              AND (u.full_name LIKE :term OR u.email LIKE :term OR u.username LIKE :term)
            ORDER BY u.full_name
            LIMIT 10
          `, { replacements: { brandIds, term }, type: sequelize.QueryTypes.SELECT });
          out.push(...mine);
        }
      }
      // 남의 계정: 정확한 이메일 1건(2026-10-29 판정 그대로).
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q)) {
        const exact = await sequelize.query(`
          SELECT ${cols}
          FROM users u
          WHERE ${baseWhere} AND ${notDemo} AND LOWER(u.email) = LOWER(?)
          LIMIT 1
        `, { replacements: [q], type: sequelize.QueryTypes.SELECT });
        for (const u of exact) if (!out.some(o => Number(o.id) === Number(u.id))) out.push(u);
      }
      return res.json({ success: true, data: out.map(shape) });
    }

    let searchFilter = '';
    let replacements = [];
    if (q) {
      searchFilter = 'AND (u.full_name LIKE ? OR u.email LIKE ? OR u.username LIKE ?)';
      const searchTerm = '%' + q.replace(/[\\%_]/g, m => '\\' + m) + '%';
      replacements = [searchTerm, searchTerm, searchTerm];
    }

    const users = await sequelize.query(`
      SELECT ${cols}, u.username, u.phone
      FROM users u
      WHERE ${baseWhere}
        ${searchFilter}
      ORDER BY (u.restaurant_id IS NOT NULL), u.full_name
      LIMIT 20
    `, {
      replacements,
      type: sequelize.QueryTypes.SELECT
    });

    res.json({ success: true, data: users.map(shape) });
  } catch (error) {
    console.error('Error fetching available admins:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// Tutorial / walkthrough progress — per-tour completion state.
// Read: own progress only. Patch a single tour_key without disturbing other keys.
// Must be declared BEFORE /:id routes (Express routing order).
router.get('/me/tutorial-progress', authenticateToken, async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id, { attributes: ['tutorial_progress'] });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    res.json({ success: true, data: user.tutorial_progress || {} });
  } catch (error) {
    console.error('[Users] tutorial-progress GET error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to load tutorial progress' });
  }
});

router.put('/me/tutorial-progress', authenticateToken, async (req, res) => {
  try {
    const { tour_key, completed, skipped, version } = req.body || {};
    if (!tour_key || typeof tour_key !== 'string' || !/^[a-z0-9_]{2,40}$/i.test(tour_key)) {
      return res.status(400).json({ success: false, message: 'Invalid tour_key' });
    }
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const current = user.tutorial_progress && typeof user.tutorial_progress === 'object'
      ? { ...user.tutorial_progress } : {};
    const prev = current[tour_key] && typeof current[tour_key] === 'object' ? current[tour_key] : {};
    current[tour_key] = {
      ...prev,
      ...(typeof completed === 'boolean' ? { completed } : {}),
      ...(typeof skipped === 'boolean' ? { skipped } : {}),
      ...(typeof version === 'number' && Number.isFinite(version) ? { version } : {}),
      last_seen: new Date().toISOString()
    };

    user.tutorial_progress = current;
    await user.save();
    res.json({ success: true, data: current });
  } catch (error) {
    console.error('[Users] tutorial-progress PUT error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to update tutorial progress' });
  }
});

// Update user language preference (must be before /:id routes)
router.put('/language', authenticateToken, async (req, res) => {
  try {
    const { language } = req.body;
    const validLanguages = ['en', 'ko', 'zh', 'ms'];

    if (!language || !validLanguages.includes(language)) {
      return res.status(400).json({ success: false, message: `Invalid language. Must be one of: ${validLanguages.join(', ')}` });
    }

    await User.update(
      { preferred_language: language },
      { where: { id: req.user.id } }
    );

    res.json({ success: true, data: { preferred_language: language } });
  } catch (error) {
    console.error('[Users] Error updating language:', error.message);
    res.status(500).json({ success: false, message: 'Failed to update language preference' });
  }
});

// Get single user
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    // 본인 정보 또는 System Admin만 조회 가능
    if (req.user.id.toString() !== req.params.id && req.user.role !== 'System Admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    const user = await User.findByPk(req.params.id, {
      attributes: { exclude: ['password'] }
    });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    res.json({ success: true, data: user });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create user — System Admin (any role) or Restaurant Admin (own restaurant, Staff only)
router.post('/', authenticateToken, async (req, res) => {
  console.log('🔄 POST /api/users - Request received');
  console.log('📝 Request body:', req.body);

  // Tenant guard: System Admin (any role), Restaurant Admin (own Staff), and
  // Brand/Foodcourt General (Restaurant Admins under their owned brand/foodcourt).
  // BG/FG were previously excluded → "Add Admin" always 403'd, blocking franchise
  // admin creation (chicken-and-egg with restaurant create). Scope enforced below.
  if (!['System Admin', 'Restaurant Admin', 'Brand General', 'Foodcourt General'].includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      error: `This action requires System Admin, Restaurant Admin, or Brand/Foodcourt General. Your role is ${req.user.role}.`,
      code: 'INSUFFICIENT_ROLE'
    });
  }

  try {
    const { username, email, password, role, full_name, first_name, last_name, phone, permissions, restaurantId, restaurant_id, department, company_name, manager_id, pin_code } = req.body;  // skip_verification 은 2026-09-06 폐쇄 — 읽지 않는다(항상 미인증 생성)
    // Support both camelCase (new) and snake_case (legacy) for restaurant ID
    let finalRestaurantId = restaurantId || restaurant_id;

    // Restaurant Admin extra guards:
    //   - cannot create users in another restaurant — restaurant_id is FORCED
    //     to their own, ignoring whatever the client sent
    //   - can only create role='Staff' (cannot escalate to Restaurant Admin or
    //     anything more privileged)
    if (req.user.role === 'Restaurant Admin') {
      if (!req.user.restaurant_id) {
        return res.status(403).json({
          success: false,
          error: 'Your account is not assigned to a restaurant.',
          code: 'RESTAURANT_NOT_ASSIGNED'
        });
      }
      finalRestaurantId = req.user.restaurant_id; // ignore client value, prevent cross-tenant creation
      if (role && role !== 'Staff') {
        return res.status(403).json({
          success: false,
          error: 'Restaurant Admin can only create staff members (role=Staff). To add another admin, contact System Admin.',
          code: 'ROLE_NOT_ALLOWED'
        });
      }
    }

    // Brand/Foodcourt General guards: may create Restaurant Admins only, and only for
    // restaurants under their owned brand/foodcourt. restaurant_id may be omitted
    // (deferred assignment — admin created first, restaurant later). Cannot escalate.
    if (req.user.role === 'Brand General' || req.user.role === 'Foodcourt General') {
      if (role !== 'Restaurant Admin') {
        return res.status(403).json({
          success: false,
          error: `${req.user.role} can only create Restaurant Admin accounts.`,
          code: 'ROLE_NOT_ALLOWED'
        });
      }
      if (finalRestaurantId) {
        const allowed = await userCanAccessRestaurant(req.user, finalRestaurantId);
        if (!allowed) {
          return res.status(403).json({
            success: false,
            error: 'You can only add admins to restaurants under your own brand or foodcourt.',
            code: 'NOT_PERMITTED'
          });
        }
      }
    }

    // Validate required fields — 2026-06-03: 직원(Staff)은 이메일 선택(username/PIN 로그인).
    // 그 외 모든 역할은 이메일 필수 유지. docs/STAFF_ACCESS_AND_IDENTITY_DESIGN.md §3-A.
    if (!email && (role || 'Staff') !== 'Staff') {
      return res.status(400).json({ success: false, error: { message: 'Email is required', code: 'VALIDATION_ERROR' } });
    }

    // Staff 는 restaurant_id 가 필수 — 내부 username 네임스페이스(r{rid}:{id})와 PIN 전환이
    // restaurant_id 에 묶이기 때문(아래 effectiveUsername). 레스토랑 없으면 staff 식별 불가.
    // Restaurant Admin 은 2026-06-16 부터 레스토랑 선택식(Irene 결정): BG 가 가맹점 배정 전에
    // Admin 계정을 먼저 만들 수 있어야 함(레스토랑 등록 시 Admin 이 필수라 닭-달걀 모순 해소).
    // 미배정 Admin 은 로그인되나 매장 기능은 배정 전까지 제한됨(프론트에서 안내).
    if (role === 'Staff' && !finalRestaurantId) {
      return res.status(400).json({
        success: false,
        error: 'Staff requires a restaurant. Please select the restaurant this account belongs to.'
      });
    }

    // Auto-generate strong password if not provided
    let generatedPassword = null;
    let finalPassword = password;
    if (!password) {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
      generatedPassword = '';
      // Ensure at least one of each required type
      generatedPassword += 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)];
      generatedPassword += 'abcdefghjkmnpqrstuvwxyz'[Math.floor(Math.random() * 23)];
      generatedPassword += '23456789'[Math.floor(Math.random() * 8)];
      generatedPassword += '!@#$%'[Math.floor(Math.random() * 5)];
      for (let i = 0; i < 8; i++) {
        generatedPassword += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      // Shuffle the password
      generatedPassword = generatedPassword.split('').sort(() => Math.random() - 0.5).join('');
      finalPassword = generatedPassword;
    }

    if (!username) {
      return res.status(400).json({ success: false, error: { message: 'Username is required', code: 'VALIDATION_ERROR' } });
    }

    // 2026-06-03: Staff ID 매장 네임스페이스 — 내부 username = r{restaurant_id}:{staffId}.
    // 매장마다 같은 ID(counter 등) 자유롭게 재사용 가능(전역 UNIQUE 우회). 화면엔 prefix 벗긴 ID 표시.
    // 로그인은 공용 단말 + PIN 전환(restaurant_id+pin_code)이라 username 직접 입력 불필요.
    // docs/STAFF_ACCESS_AND_IDENTITY_DESIGN.md §6.
    let effectiveUsername = username;
    if ((role || 'Staff') === 'Staff' && finalRestaurantId) {
      const bare = String(username).replace(/^r\d+:/i, '');
      effectiveUsername = `r${finalRestaurantId}:${bare}`;
    }

    console.log('📝 Parsed username:', username, '→ effective:', effectiveUsername);
    console.log('📝 Parsed email:', email);

    // 칸 길이 — DB 오류로 가기 전에 어느 칸인지 알려 준다
    const tooLong = userTooLong({
      username: effectiveUsername, email, phone, department, company_name, pin_code,
      full_name: full_name || [first_name, last_name].filter(Boolean).join(' ')
    });
    if (tooLong) {
      // 매장 앞머리(r38:)는 사람이 친 글자가 아니다 — 화면에 보이는 ID 기준 수로
      const ns = tooLong.field === 'username' ? (/^r\d+:/i.exec(effectiveUsername) || [''])[0].length : 0;
      if (ns) {
        tooLong.max -= ns; tooLong.length -= ns;
        tooLong.error = tooLong.message = `Staff ID is too long — ${tooLong.length} characters, the limit is ${tooLong.max}.`;
      }
      return res.status(400).json(tooLong);
    }

    // Check if user already exists (by email or username).
    // 2026-06-03: 무이메일 직원 지원 — email 이 있을 때만 OR 조건에 포함(NULL 매칭 방지).
    const _orConds = [{ username: effectiveUsername }];
    if (email) _orConds.push({ email });
    const existingUser = await User.findOne({
      where: { [require('sequelize').Op.or]: _orConds }
    });

    if (existingUser) {
      // v1.4(.claude/fable-design-20261016-link-existing-account-staff.md §5.1): 기존 계정의 역할·매장 번호를
      // 문구에 싣지 않는다(남의 계정 정보 노출). 코드로 화면이 분기 — RA + 이메일 중복이면 «초대» 로 잇는다.
      // 화면 표시는 매장 prefix(r5:) 벗긴 친근한 ID 로.
      const displayId = String(effectiveUsername).replace(/^r\d+:/i, '');
      const emailTaken = !!email && existingUser.email === email;
      const idTaken = existingUser.username === effectiveUsername;
      const parts = [];
      if (emailTaken) parts.push('An account with this email already exists.');
      if (idTaken) parts.push(`Staff ID "${displayId}" is already in use in this restaurant.`);
      if (!parts.length) parts.push('An account with this email already exists.');
      const code = emailTaken && idTaken ? 'EMAIL_AND_STAFF_ID_IN_USE' : (idTaken ? 'STAFF_ID_IN_USE' : 'EMAIL_IN_USE');

      const body = { success: false, error: parts.join(' '), code };
      if (code === 'EMAIL_IN_USE' && req.user.role === 'Restaurant Admin') body.canInvite = true;
      return res.status(400).json(body);
    }

    // PIN duplicate check within same restaurant
    if (pin_code && finalRestaurantId) {
      // 겹침 = 본래 계정 ∪ 연결(모자) PIN — utils/storePin 한 곳(2026-11-13)
      const pinExists = await require('../utils/storePin').isPinTaken(finalRestaurantId, pin_code);
      if (pinExists) {
        return res.status(400).json({
          success: false,
          error: `PIN ${pin_code} is already used by another staff member in this restaurant`,
          code: 'PIN_IN_USE'
        });
      }
    }

    // Staff / Restaurant Admin creation — enforce staff_limit from restaurant plan
    if (finalRestaurantId && (role === 'Staff' || role === 'Restaurant Admin')) {
      const Restaurant = require('../models/Restaurant');
      const restaurant = await Restaurant.findByPk(finalRestaurantId, {
        attributes: ['id', 'name', 'staff_limit']
      });
      if (restaurant && restaurant.staff_limit && restaurant.staff_limit > 0) {
        // 좌석 = 소속 사용자(Staff·RA) + 그 매장 모자(Staff·RA) — 모자 승인과 **같은 함수**(v1.3 §3 D3)
        const currentStaffCount = await require('../services/userContexts').countRestaurantSeats(finalRestaurantId);
        if (currentStaffCount >= restaurant.staff_limit) {
          return res.status(403).json({
            success: false,
            code: 'STAFF_LIMIT_REACHED',
            error: `Staff limit reached. Your plan allows up to ${restaurant.staff_limit} staff members (including Restaurant Admin). Currently: ${currentStaffCount}.`,
            limit: restaurant.staff_limit,
            current: currentStaffCount,
            upgradeRequired: true
          });
        }
      }
    }

    // MX 레코드 검증: 이메일 도메인에 메일 서버가 존재하는지 확인 (이메일 있을 때만 — 무이메일 직원 스킵)
    const { verifyMxRecord, generateVerificationToken, getVerificationUrl } = require('../utils/emailValidator');
    if (email) {
      const mxResult = await verifyMxRecord(email);
      if (!mxResult.valid) {
        return res.status(400).json({ success: false, error: mxResult.message, message: mxResult.message, code: 'EMAIL_DOMAIN_INVALID' });
      }
    }

    const hashedPassword = await bcrypt.hash(finalPassword, 10);

    // Generate full_name from first_name and last_name if not provided
    const generatedFullName = full_name ||
      (first_name && last_name ? `${first_name} ${last_name}` :
       first_name || last_name || null);

    // Subscription fields from request
    const { plan_type, plan_amount, billing_cycle, currency, subscription_start, auto_renew,
            discount_type, discount_value, discount_reason } = req.body;

    // Roles that have their own subscription stored on the User model
    const SUBSCRIBING_ROLES = ['Brand General', 'Foodcourt General', 'Restaurant Owner', 'Supplier Admin'];
    const hasSubscription = SUBSCRIBING_ROLES.includes(role) && subscription_start && plan_type;

    // Calculate subscription end date (Monthly: +1 month - 1 day, Annual: +1 year - 1 day)
    // Derive subscription_status from subscription_start vs today
    let calcSubscriptionStartDate = null;
    let calcSubscriptionEndDate = null;
    let calcSubscriptionStatus = null;
    let calcTrialEndDate = null;

    if (hasSubscription) {
      calcSubscriptionStartDate = new Date(subscription_start);
      const cycle = billing_cycle || 'monthly';

      const endD = new Date(calcSubscriptionStartDate);
      if (cycle === 'annual') {
        endD.setFullYear(endD.getFullYear() + 1);
      } else {
        endD.setMonth(endD.getMonth() + 1);
      }
      endD.setDate(endD.getDate() - 1);
      calcSubscriptionEndDate = endD;

      // Derive status: if start is in the future → trial, else active
      const todayMid = new Date();
      todayMid.setHours(0, 0, 0, 0);
      const startMid = new Date(calcSubscriptionStartDate);
      startMid.setHours(0, 0, 0, 0);

      if (startMid > todayMid) {
        calcSubscriptionStatus = 'trial';
        calcTrialEndDate = new Date(startMid);
        calcTrialEndDate.setDate(calcTrialEndDate.getDate() - 1);
      } else {
        calcSubscriptionStatus = 'active';
        calcTrialEndDate = null;
      }
    }

    // 2026-06-03: 신규 Staff 는 "베이직 다 포함" 폐기 — admin 이 폼에서 작업 접근(access_pos/
    // access_serving/access_kitchen)을 직접 선택해 보낸다. 자동 부여 없음.
    // docs/STAFF_ACCESS_AND_IDENTITY_DESIGN.md §5.
    const finalPermissions = permissions || null;

    // Build user create data
    const userCreateData = {
      username: effectiveUsername,
      email: email || null,
      password: hashedPassword,
      role: role || 'Staff',
      full_name: generatedFullName,
      phone: phone || null,
      permissions: finalPermissions,
      restaurant_id: finalRestaurantId || null,
      department: department || null,
      company_name: company_name || null,
      manager_id: manager_id || null,
      pin_code: pin_code || null
    };

    // Subscription fields — applies to Brand General / Foodcourt General / Restaurant Owner / Supplier Admin
    if (hasSubscription) {
      userCreateData.plan_type = plan_type;
      userCreateData.plan_amount = plan_amount ? parseFloat(plan_amount) : null;
      userCreateData.billing_cycle = billing_cycle || 'monthly';
      userCreateData.currency = currency || 'MYR';
      userCreateData.subscription_status = calcSubscriptionStatus;
      userCreateData.subscription_start = calcSubscriptionStartDate;
      userCreateData.subscription_end = calcSubscriptionEndDate;
      userCreateData.trial_end_date = calcTrialEndDate;
      userCreateData.auto_renew = auto_renew !== false;

      // Discount (none/percentage/fixed) — mirrors Restaurant.discount_*
      // System Admin 만 정한다(PUT 의 ADMIN_ONLY_FIELDS 와 같은 규칙 · 2026-10-29).
      const validDt = req.user.role === 'System Admin' && ['none', 'percentage', 'fixed'].includes(discount_type) ? discount_type : 'none';
      userCreateData.discount_type = validDt;
      userCreateData.discount_value = (validDt === 'none') ? 0 : (Number(discount_value) || 0);
      userCreateData.discount_reason = (validDt === 'none') ? null : (discount_reason || null);
    }

    // 이메일 인증 정책 (2026-06-01): 등록 계정도 인증 필요.
    // 미인증이어도 로그인 가능 + 알림 메일 미수신 + 화면 안내 배너. 아래서 인증메일 발송.
    //
    // 2026-09-06: `skip_verification` 뒷문 폐쇄. 이 옵션은 **본인이 링크를 누른 적 없는 주소**에
    // `email_verified = 1` 을 박아 넣었다 — 그러면 "인증 안 했으면 발송 안 한다"는 기준이
    // 데이터한테 배신당한다(demo-brand@purplehere.com 반송 사고의 부류 원인). 프론트에서
    // 이 옵션을 보내는 화면은 없었다(참조 0) — API 전용 뒷문이라 화면 영향도 없다.
    // 인증은 오직 본인이 링크를 눌러야 선다. 요청에 무엇이 오든 생성 시점엔 항상 미인증.
    userCreateData.email_verified = false;

    const user = await User.create(userCreateData);

    // 이메일 인증 토큰 생성 + 발송 (이메일 있을 때만 — 무이메일 직원 스킵)
    if (user.email) {
      try {
        const { rawToken, hashedToken, expires } = await generateVerificationToken();
        await user.update({
          email_verification_token: hashedToken,
          email_verification_expires: expires
        });

        const verificationUrl = getVerificationUrl(rawToken, user.email);
        const { emailVerificationEmail } = require('../utils/notificationTemplates');
        const { sendPlatformEmail } = require('../utils/emailService');
        const emailContent = emailVerificationEmail(user.full_name || user.username, verificationUrl);

        await sendPlatformEmail({
          to: user.email,
          subject: emailContent.subject,
          html: emailContent.html,
          text: emailContent.text,
          allowUnverified: true   // 인증메일은 미인증 본인 주소에 도달해야 함
        }).catch(err => console.error('[USERS] Verification email failed:', err.message));
      } catch (verifyErr) {
        console.error('[USERS] Verification setup failed:', verifyErr.message);
      }
    }

    // Brand General / Foodcourt General: 유저만 생성
    // Brand/Foodcourt 엔티티는 본인이 로그인 후 직접 추가 (Brand Management / Foodcourt Management 페이지)

    // Auto-generate first subscription invoice for subscribing users (non-blocking)
    if (hasSubscription) {
      try {
        const { createInitialInvoice } = require('../services/subscriptionInvoiceService');
        const result = await createInitialInvoice({
          kind: 'user',
          id: user.id,
          role: user.role,
          plan_type: user.plan_type,
          plan_amount: user.plan_amount,
          billing_cycle: user.billing_cycle,
          currency: user.currency,
          subscription_start: user.subscription_start,
          discount_type: user.discount_type,
          discount_value: user.discount_value,
          discount_reason: user.discount_reason
        });
        if (result && result.invoice) {
          console.log(`[Auto-Invoice] Created ${result.invoiceNumber} for new ${role} "${user.full_name || user.email}"`);
        }
      } catch (invoiceError) {
        console.error('[Auto-Invoice] Failed to generate initial invoice for user:', invoiceError.message);
      }
    }

    console.log('✓ User created successfully:', user.id, user.username);

    logActivity(req, {
      action_type: 'create',
      entity_type: 'staff',
      entity_id: user.id,
      entity_name: user.full_name || user.username,
      description: `Created ${role || 'Staff'} "${user.full_name || user.username}" (${email})`,
      restaurant_id: finalRestaurantId
    });

    // Return user without password (include generated password if auto-generated)
    const { password: _, ...userWithoutPassword } = user.toJSON();
    const response = { success: true, data: userWithoutPassword };
    if (generatedPassword) {
      response.generatedPassword = generatedPassword;
    }
    res.status(201).json(response);
  } catch (error) {
    console.error('✗ Error creating user:', error);
    res.status(400).json(userSaveError(error));
  }
});

// Update user (본인 또는 System Admin만)
router.put('/:id', authenticateToken, demoProtection, async (req, res) => {
  // Permission gate: self / System Admin / Restaurant Admin (same restaurant, staff only)
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const isSelf = req.user.id.toString() === req.params.id;
    const isSysAdmin = req.user.role === 'System Admin';
    const isRestaurantAdminMatch =
      req.user.role === 'Restaurant Admin' &&
      req.user.restaurant_id &&
      user.restaurant_id === req.user.restaurant_id &&
      user.role === 'Staff';

    // 2026-06-16 BG-1-2/1-3: BG/FG 가 자기 산하 매장의 Restaurant Admin 을 수정/비활성할 수 있어야 함.
    // (목록 조회는 허용하면서 수정만 403 이던 비대칭 — 가맹점 Admin 정보수정/Deactivate 가 막혔음)
    // userCanAccessRestaurant 가 BG=brand 소유, FG=foodcourt 소유, Owner=ownership 을 검증.
    let isSupervisorMatch = false;
    const supervisorRoles = ['Brand General', 'Brand Manager', 'Foodcourt General', 'Foodcourt Manager', 'Restaurant Owner'];
    if (!isSelf && !isSysAdmin && !isRestaurantAdminMatch &&
        supervisorRoles.includes(req.user.role) &&
        user.restaurant_id && ['Restaurant Admin', 'Staff'].includes(user.role)) {
      try { isSupervisorMatch = await userCanAccessRestaurant(req.user, user.restaurant_id); } catch { isSupervisorMatch = false; }
    }

    if (!isSelf && !isSysAdmin && !isRestaurantAdminMatch && !isSupervisorMatch) {
      return res.status(403).json({
        success: false,
        message: 'You can only edit your own account, staff in your restaurant, or admins of restaurants you oversee.',
        code: 'NOT_PERMITTED'
      });
    }

    // Restaurant Admin cannot promote a Staff into a higher role
    if (isRestaurantAdminMatch && req.body.role && req.body.role !== 'Staff') {
      return res.status(403).json({
        success: false,
        message: 'Restaurant Admin cannot change a staff member\'s role.',
        code: 'ROLE_CHANGE_NOT_ALLOWED'
      });
    }
    // Same guard for restaurant_id changes — Restaurant Admin must not move
    // staff to another restaurant.
    if (isRestaurantAdminMatch && req.body.restaurant_id !== undefined && req.body.restaurant_id !== user.restaurant_id) {
      return res.status(403).json({
        success: false,
        message: 'Restaurant Admin cannot reassign staff to another restaurant.',
        code: 'TENANT_CHANGE_NOT_ALLOWED'
      });
    }
    // 2026-06-16 (BG-1-3): can't deactivate your own account (would lock yourself out).
    if (isSelf && req.body.is_active === false) {
      return res.status(400).json({
        success: false,
        message: 'You cannot deactivate your own account.',
        code: 'CANNOT_DEACTIVATE_SELF'
      });
    }
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Permission check failed' });
  }

  try {
    const user = await User.findByPk(req.params.id);
    // 퇴사 처리된 계정은 고칠 수 없다(되살리기 없음 · 2026-12-20 Fable gate C1 — is_active:true 로 되살리면
    //   목록·자리 수에서 빠진 채 로그인되는 계정이 생김)
    if (!user || user.removed_at) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    console.log('✓ User found:', user.username, user.email);

    let { password, first_name, last_name, ...updateData } = req.body;
    delete updateData.removed_at; // 퇴사 표식은 DELETE(퇴사 처리)만 찍는다

    // Mass-assignment guard: account-classification and subscription/billing fields are
    // System-Admin-only. A non-admin caller (a user editing their own account, or a
    // Restaurant Admin / supervisor editing a sub-account) must never set these — otherwise
    // a BG could self-grant is_test (→ Enterprise gate) or edit plan_type/subscription_status.
    // A user also must not change their OWN role/permissions. (Fable 2026-07-05)
    const isSysAdminCaller = req.user.role === 'System Admin';
    const isSelfCaller = req.user.id.toString() === req.params.id;
    if (!isSysAdminCaller) {
      const ADMIN_ONLY_FIELDS = [
        'is_test', 'is_demo', 'plan_type', 'subscription_status', 'subscription_start',
        'subscription_end', 'plan_amount', 'pending_plan_type', 'pending_plan_amount',
        'plan_change_date', 'plan_change_type', 'discount_type', 'discount_value', 'discount_reason'
      ];
      for (const f of ADMIN_ONLY_FIELDS) delete updateData[f];
      if (isSelfCaller) { delete updateData.role; delete updateData.permissions; }

      // 2026-10-09 사전점검 S2: 소속 칸(매장·브랜드·푸드코트·공급업체·지점·담당자)과 이메일 인증 표시는
      //   System Admin 만 바꾼다. 본인이 restaurant_id 를 바꾸면 접근판정(auth.js)이 그 매장을 열어 줬다.
      const TENANCY_FIELDS = ['brand_id', 'foodcourt_id', 'supplier_company_id', 'branch_id', 'manager_id', 'email_verified'];
      for (const f of TENANCY_FIELDS) delete updateData[f];
      if (isSelfCaller) {
        delete updateData.restaurant_id;
      } else if (updateData.restaurant_id !== undefined && String(updateData.restaurant_id) !== String(user.restaurant_id)) {
        // 상위 관리자가 산하 계정을 다른 매장으로 옮길 때는 옮길 매장도 자기 산하여야 한다.
        let canMove = false;
        if (updateData.restaurant_id) {
          try { canMove = await userCanAccessRestaurant(req.user, updateData.restaurant_id); } catch { canMove = false; }
        }
        if (!canMove) {
          return res.status(403).json({ success: false, message: 'You cannot move this account to that restaurant.', code: 'TENANT_CHANGE_NOT_ALLOWED' });
        }
      }
      // 상위 관리자·매장관리자는 역할을 매장 역할(Restaurant Admin / Staff) 안에서만 정한다 — System Admin 승격 차단.
      if (!isSelfCaller && updateData.role !== undefined && !['Restaurant Admin', 'Staff'].includes(updateData.role)) {
        return res.status(403).json({ success: false, message: 'You cannot assign that role.', code: 'ROLE_CHANGE_NOT_ALLOWED' });
      }
      // 비밀번호는 본인 또는 System Admin 만 직접 정한다(다른 사람은 reset-password 경로).
      if (!isSelfCaller) password = undefined;
    }

    // Prevent leaving restaurant-scoped roles without a restaurant.
    // Covers both direct restaurant_id clears and role promotions/demotions that
    // would result in a Restaurant Admin / Staff with no restaurant.
    const nextRole = updateData.role !== undefined ? updateData.role : user.role;
    const nextRestaurantId = updateData.restaurant_id !== undefined
      ? updateData.restaurant_id
      : user.restaurant_id;
    if ((nextRole === 'Restaurant Admin' || nextRole === 'Staff') && !nextRestaurantId) {
      return res.status(400).json({
        success: false,
        error: `${nextRole} requires a restaurant. Please assign the account to a restaurant before saving.`
      });
    }

    // If password is being updated, hash it
    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
    }

    // Generate full_name from first_name and last_name if provided
    if (first_name || last_name) {
      updateData.full_name = (first_name && last_name) ?
        `${first_name} ${last_name}` :
        (first_name || last_name);
    }

    const { Op } = require('sequelize');

    // 칸 길이 — DB 오류로 가기 전에 어느 칸인지 알려 준다
    const tooLong = userTooLong(updateData);
    if (tooLong) return res.status(400).json(tooLong);

    // Email duplicate check (only if email is being changed)
    if (updateData.email && updateData.email !== user.email) {
      const emailExists = await User.findOne({
        where: {
          email: updateData.email,
          id: { [Op.ne]: user.id }
        }
      });
      if (emailExists) {
        return res.status(400).json({
          success: false,
          error: `Email "${updateData.email}" is already used by another user`,
          code: 'EMAIL_IN_USE'
        });
      }
      // 이메일 변경 → 재인증 필요 (Irene 2026-06-01: "변경하려면 인증해야"). 미인증 처리.
      updateData.email_verified = false;
    }

    // PIN duplicate check within same restaurant (only if pin_code is being changed)
    if (updateData.pin_code && user.restaurant_id) {
      // 겹침 = 본래 계정(자기 제외) ∪ 연결(모자) PIN — utils/storePin 한 곳(2026-11-13)
      const pinExists = await require('../utils/storePin').isPinTaken(user.restaurant_id, updateData.pin_code, { exceptUserId: user.id });
      if (pinExists) {
        return res.status(400).json({
          success: false,
          error: `PIN ${updateData.pin_code} is already used by another staff member`,
          code: 'PIN_IN_USE'
        });
      }
    }

    // Subscription fields — all roles store on users table directly
    if (updateData.plan_amount !== undefined) {
      updateData.plan_amount = updateData.plan_amount ? parseFloat(updateData.plan_amount) : null;
    }

    // Discount fields (mirror Restaurant.discount_*)
    if (updateData.discount_type !== undefined) {
      const validDt = ['none', 'percentage', 'fixed'].includes(updateData.discount_type) ? updateData.discount_type : 'none';
      updateData.discount_type = validDt;
      if (validDt === 'none') {
        updateData.discount_value = 0;
        updateData.discount_reason = null;
      } else {
        updateData.discount_value = Number(updateData.discount_value) || 0;
      }
    }

    // Detect subscription field changes (for invoice sync later)
    const subscriptionFieldsChanged =
      updateData.plan_type !== undefined ||
      updateData.plan_amount !== undefined ||
      updateData.billing_cycle !== undefined ||
      updateData.subscription_start !== undefined ||
      updateData.currency !== undefined ||
      updateData.discount_type !== undefined ||
      updateData.discount_value !== undefined;

    // Auto-calculate subscription_end if start + billing_cycle provided
    // Monthly: +1 month - 1 day. Annual: +1 year - 1 day.
    const effectiveBillingCycle = updateData.billing_cycle || user.billing_cycle;
    const effectiveStart = updateData.subscription_start;
    if (effectiveStart && effectiveBillingCycle) {
      const startDate = new Date(effectiveStart);
      if (effectiveBillingCycle === 'annual') {
        startDate.setFullYear(startDate.getFullYear() + 1);
      } else {
        startDate.setMonth(startDate.getMonth() + 1);
      }
      startDate.setDate(startDate.getDate() - 1);
      updateData.subscription_end = startDate;

      // Re-derive subscription_status from start vs today
      const todayMid = new Date();
      todayMid.setHours(0, 0, 0, 0);
      const startMid = new Date(effectiveStart);
      startMid.setHours(0, 0, 0, 0);
      if (startMid > todayMid) {
        // Future service start MUST be trial (service hasn't begun) — force it even
        // if the client/form sent status='active'/'suspended', mirroring the create
        // path (line ~516) and restaurants-crud PUT. A soft (=== undefined) guard let
        // a future-start BG/FG account be saved active/suspended → the user 29 (thefire
        // BG) drift on 2026-06-13. Billing must wait until the start date.
        updateData.subscription_status = 'trial';
        const tEnd = new Date(startMid);
        tEnd.setDate(tEnd.getDate() - 1);
        updateData.trial_end_date = tEnd;
      } else {
        // Starts today/past → honor requested status (trial requires a future start)
        if (updateData.subscription_status === undefined) updateData.subscription_status = 'active';
        updateData.trial_end_date = null;
      }
    }

    await user.update(updateData);

    // 이메일 변경 시 새 주소로 인증메일 발송 (위 블록에서 email_verified=false 설정된 경우만).
    if (updateData.email_verified === false && updateData.email) {
      try { require('../services/authService').sendVerificationEmail(user); }
      catch (e) { console.warn('[profile email change] verification email skip:', e && e.message); }
    }

    // Sync pending invoice if subscription changed (for subscribing roles)
    const SUBSCRIBING_ROLES = ['Brand General', 'Foodcourt General', 'Restaurant Owner', 'Supplier Admin'];
    if (subscriptionFieldsChanged && SUBSCRIBING_ROLES.includes(user.role) && user.subscription_start && user.plan_type) {
      try {
        const { syncPendingInvoice, createInitialInvoice } = require('../services/subscriptionInvoiceService');
        const subject = {
          kind: 'user',
          id: user.id,
          role: user.role,
          plan_type: user.plan_type,
          plan_amount: user.plan_amount,
          billing_cycle: user.billing_cycle,
          currency: user.currency,
          subscription_start: user.subscription_start,
          discount_type: user.discount_type,
          discount_value: user.discount_value,
          discount_reason: user.discount_reason
        };
        const syncResult = await syncPendingInvoice(subject);
        if (syncResult.updated) {
          console.log(`[Auto-Invoice Sync] Updated ${syncResult.invoiceNumber} after subscription change for user ${user.id}`);
          logActivity(req, {
            action_type: 'update',
            entity_type: 'invoice',
            entity_id: syncResult.updated.id,
            entity_name: syncResult.invoiceNumber,
            description: `Auto-synced invoice ${syncResult.invoiceNumber} due to subscription update for ${user.role} "${user.full_name || user.username}"`
          });
        } else if (syncResult.reason === 'no_pending') {
          // No pending invoice — create a new one (first-time subscription activation via edit)
          const createResult = await createInitialInvoice(subject);
          if (createResult && createResult.invoice) {
            console.log(`[Auto-Invoice] Created ${createResult.invoiceNumber} on subscription edit for user ${user.id}`);
          }
        }
      } catch (invoiceError) {
        console.error('[Auto-Invoice Sync] Error syncing invoice for user:', invoiceError.message);
      }
    }

    logActivity(req, {
      action_type: 'update',
      entity_type: 'staff',
      entity_id: user.id,
      entity_name: user.full_name || user.username,
      description: `Updated ${user.role} "${user.full_name || user.username}"`,
      restaurant_id: user.restaurant_id
    });

    console.log('✓ User updated successfully');

    // Return user without password
    const { password: _, ...userWithoutPassword } = user.toJSON();
    res.json({ success: true, data: userWithoutPassword });
  } catch (error) {
    console.error('✗ Error updating user:', error);
    res.status(400).json(userSaveError(error));
  }
});

// Delete user (with cascade cleanup)
router.delete('/:id', authenticateToken, async (req, res) => {
  // Permission gate: System Admin (any) or Restaurant Admin (own staff only).
  // Self-delete blocked further below for both roles.
  if (!['System Admin', 'Restaurant Admin'].includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      error: `This action requires System Admin or Restaurant Admin. Your role is ${req.user.role}.`,
      code: 'INSUFFICIENT_ROLE'
    });
  }
  if (req.user.role === 'Restaurant Admin') {
    try {
      const target = await User.findByPk(req.params.id, { attributes: ['id', 'restaurant_id', 'role'] });
      if (!target) return res.status(404).json({ success: false, error: { message: 'User not found', code: 'NOT_FOUND' } });
      if (!req.user.restaurant_id || target.restaurant_id !== req.user.restaurant_id) {
        return res.status(403).json({
          success: false,
          error: 'You can only remove staff in your own restaurant.',
          code: 'TENANT_MISMATCH'
        });
      }
      if (target.role !== 'Staff') {
        return res.status(403).json({
          success: false,
          error: 'Restaurant Admin can only remove members with role=Staff.',
          code: 'ROLE_NOT_ALLOWED'
        });
      }
    } catch (e) {
      return res.status(500).json({ success: false, error: { message: 'Permission check failed', code: 'INTERNAL_ERROR' } });
    }
  }
  return deleteUserHandler(req, res);
});

// 직원 «Remove» = 퇴사 처리 — 행을 지우지 않는다(2026-12-20 · .claude/fable-design-20261220-staff-remove.md §2-1 A).
//   출퇴근·급여·근무·주문 기록은 user_id 로만 사람을 가리켜, 행을 지우면 이름 없는 줄이 된다(Irene «기존 데이터 보존이 우선»).
//   users 행 하나만 닫는다: is_active=false · removed_at · Login ID·이메일·PIN 자리 반납. 다른 표는 기기 알림 구독만 지운다.
//   반환: { ok:true, before:{username,email} } 또는 { ok:false, status, code, message }
async function removeStaffAccount(user, t) {
  const { QueryTypes } = require('sequelize');
  const { sequelize } = require('../config/database');
  const uid = user.id;
  const [open] = await sequelize.query(
    `SELECT COUNT(*) AS n FROM attendance_records WHERE user_id = :uid AND clock_out_at IS NULL AND left_open_at IS NULL`,
    { replacements: { uid }, type: QueryTypes.SELECT, transaction: t }
  );
  if (Number(open.n) > 0) {
    return { ok: false, status: 409, code: 'STAFF_CLOCKED_IN', message: 'This staff member is still clocked in. Clock them out first, then remove.' };
  }
  const [hats] = await sequelize.query(
    `SELECT COUNT(*) AS n FROM user_contexts WHERE user_id = :uid`,
    { replacements: { uid }, type: QueryTypes.SELECT, transaction: t }
  );
  if (Number(hats.n) > 0) {
    return { ok: false, status: 409, code: 'STAFF_LINKED_ELSEWHERE', message: 'This account is also linked to another store. Remove that link first.' };
  }
  const before = { username: user.username, email: user.email || null };
  const suffix = `~x${uid}`;
  const base = String(user.username || '').slice(0, Math.max(0, 50 - suffix.length));
  await User.update({
    is_active: false,
    removed_at: new Date(),
    username: `${base}${suffix}`,
    email: null,
    pin_code: null,
    reset_token: null,
    reset_token_expires: null,
  }, { where: { id: uid }, transaction: t });
  const PushSubscription = require('../models/PushSubscription');
  await PushSubscription.destroy({ where: { user_id: uid }, transaction: t });
  return { ok: true, before };
}

function failRemove(res, status, code, message) {
  return res.status(status).json({ success: false, message, code });
}

async function deleteUserHandler(req, res) {
  const { sequelize } = require('../config/database');
  const RestaurantManager = require('../models/RestaurantManager');
  const Restaurant = require('../models/Restaurant');
  const Brand = require('../models/Brand');
  const Foodcourt = require('../models/Foodcourt');
  const OperationTicket = require('../models/OperationTicket');
  const Comment = require('../models/Comment');
  const Notice = require('../models/Notice');
  const NoticeRecipient = require('../models/NoticeRecipient');
  const EntityPlan = require('../models/EntityPlan');
  const RestaurantIngredientCost = require('../models/RestaurantIngredientCost');

  // Self-delete 차단 (System Admin이라도 자기 계정은 못 지움)
  if (req.user.id.toString() === req.params.id.toString()) {
    return failRemove(res, 400, 'CANNOT_DELETE_SELF', 'You cannot delete your own account.');
  }

  const t = await sequelize.transaction();

  try {
    const user = await User.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!user || user.removed_at) {
      await t.rollback();
      return failRemove(res, 404, 'NOT_FOUND', 'Staff not found');
    }

    const uid = user.id;

    // 0. Referral safety net — never delete a partner with unsettled balance or
    //    pending payout. Locking the wallet rows prevents a concurrent commission
    //    credit from sneaking in between this check and the user.destroy below.
    const ReferralWallet = require('../models/ReferralWallet');
    const ReferralPayout = require('../models/ReferralPayout');
    const wallets = await ReferralWallet.findAll({
      where: { user_id: uid },
      transaction: t,
      lock: t.LOCK.UPDATE
    });
    const nonZeroWallets = wallets.filter(w => parseFloat(w.balance) > 0);
    const inflightPayout = await ReferralPayout.findOne({
      where: { user_id: uid, status: { [require('sequelize').Op.in]: ['requested', 'approved'] } },
      transaction: t,
      lock: t.LOCK.UPDATE
    });
    if (nonZeroWallets.length > 0 || inflightPayout) {
      await t.rollback();
      const balanceSummary = nonZeroWallets
        .map(w => `${currencySymbol(w.currency)} ${parseFloat(w.balance).toFixed(2)}`)
        .join(', ');
      const reasons = [];
      if (nonZeroWallets.length > 0) reasons.push(`unsettled wallet balance (${balanceSummary})`);
      if (inflightPayout) reasons.push(`pending payout #${inflightPayout.id} (${inflightPayout.status})`);
      return res.status(409).json({
        success: false,
        message: `Cannot delete user — ${reasons.join(' and ')}. Settle the payout(s) first, then retry.`,
        error: `Cannot delete user — ${reasons.join(' and ')}. Settle the payout(s) first, then retry.`,
        code: 'REFERRAL_BALANCE_NOT_SETTLED',
        details: {
          unsettled_balances: nonZeroWallets.map(w => ({ currency: w.currency, balance: parseFloat(w.balance) })),
          pending_payout_id: inflightPayout?.id || null,
          pending_payout_status: inflightPayout?.status || null
        }
      });
    }

    const userName = user.full_name || user.username;
    const userRole = user.role;
    const userRestaurantId = user.restaurant_id;

    // A. 직원(Staff) = 퇴사 처리(행 보존) — 부른 사람이 RA 든 SA 든 같다.
    if (userRole === 'Staff') {
      const r = await removeStaffAccount(user, t);
      if (!r.ok) {
        await t.rollback();
        return failRemove(res, r.status, r.code, r.message);
      }
      await t.commit();
      logActivity(req, {
        action_type: 'delete',
        entity_type: 'staff',
        entity_id: uid,
        entity_name: userName,
        description: `Removed Staff "${userName}"`,
        changes: r.before,
        restaurant_id: userRestaurantId
      });
      return res.json({ success: true, message: 'Staff removed' });
    }

    // B. 그 밖의 역할(SA 전용 하드 삭제) — 활동 기록이 있으면 지우지 않는다(운영 activity_logs.user_id NOT NULL ·
    //    감사 기록의 사람 번호를 지키는 쪽). §2-1 B
    const ActivityLog = require('../models/ActivityLog');
    const historyCount = await ActivityLog.count({ where: { user_id: uid }, transaction: t });
    if (historyCount > 0) {
      await t.rollback();
      return failRemove(res, 409, 'USER_HAS_HISTORY', 'This account has activity history and cannot be deleted. Deactivate it instead.');
    }

    // 1. Remove junction table records
    await RestaurantManager.destroy({ where: { manager_id: uid }, transaction: t });
    await NoticeRecipient.destroy({ where: { user_id: uid }, transaction: t });

    // 2. Unlink restaurants admin_id
    await Restaurant.update({ admin_id: null, admin_name: null }, { where: { admin_id: uid }, transaction: t });

    // 3. Unlink brand/foodcourt ownership
    await Brand.update({ owner_id: null }, { where: { owner_id: uid }, transaction: t });
    await Foodcourt.update({ owner_id: null }, { where: { owner_id: uid }, transaction: t });

    // 4. Unlink operation tickets
    await OperationTicket.update({ managerId: null }, { where: { managerId: uid }, transaction: t });
    await OperationTicket.update({ requesterId: null }, { where: { requesterId: uid }, transaction: t });

    // 5. Unlink comments and notices (set NULL for read_by)
    await Comment.update({ author_id: null }, { where: { author_id: uid }, transaction: t });
    await Notice.update({ author_id: null }, { where: { author_id: uid }, transaction: t });
    await NoticeRecipient.update({ read_by: null }, { where: { read_by: uid }, transaction: t });

    // 6. Unlink entity plans and ingredient costs
    await EntityPlan.update({ created_by: null }, { where: { created_by: uid }, transaction: t });
    await RestaurantIngredientCost.update({ updated_by: null }, { where: { updated_by: uid }, transaction: t });

    // 6b. Unlink orders (cashier)
    const Order = require('../models/Order');
    await Order.update({ cashier_id: null }, { where: { cashier_id: uid }, transaction: t });

    // 6c. 댓글 «읽음» 표시는 사람이 없으면 뜻이 없다 → 줄을 지운다(NULL 로 바꾸면 운영 NOT NULL·UNIQUE 에 걸림).
    //     import history, inventory, stock takes 는 NULL 허용 칸이라 끊는다.
    const CommentRead = require('../models/CommentRead');
    await CommentRead.destroy({ where: { user_id: uid }, transaction: t });
    const ImportHistory = require('../models/ImportHistory');
    await ImportHistory.update({ user_id: null }, { where: { user_id: uid }, transaction: t });
    const InventoryTransaction = require('../models/InventoryTransaction');
    await InventoryTransaction.update({ created_by: null }, { where: { created_by: uid }, transaction: t });
    const StockTake = require('../models/StockTake');
    await StockTake.update({ created_by: null }, { where: { created_by: uid }, transaction: t });

    // 7. Delete the user
    await user.destroy({ transaction: t });

    await t.commit();

    logActivity(req, {
      action_type: 'delete',
      entity_type: 'staff',
      entity_id: uid,
      entity_name: userName,
      description: `Deleted ${userRole} "${userName}"`,
      restaurant_id: userRestaurantId
    });

    res.json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    try { await t.rollback(); } catch (_) { /* already finished */ }
    // DB 원문(«Column … cannot be null» 류)은 화면에 보내지 않는다 — 서버 기록에만.
    console.error('[Users] Error deleting user:', error && error.message);
    const dbCode = error && (error.original?.code || error.parent?.code);
    if ((error && error.name === 'SequelizeForeignKeyConstraintError') || dbCode === 'ER_BAD_NULL_ERROR' || dbCode === 'ER_ROW_IS_REFERENCED_2') {
      return failRemove(res, 409, 'USER_HAS_RECORDS', 'This account is referenced by existing records and cannot be deleted. Deactivate it instead.');
    }
    return failRemove(res, 500, 'REMOVE_FAILED', 'Could not remove this account. Please try again.');
  }
}

// Update user password — 본인만(내 프로필 «Change Password»). 다른 사람 비밀번호는 reset-password 경로(관리자).
//   응답은 표준 { success, message } — 예전 error 객체({message,code})를 화면이 글자로 그리려다 깨졌다(2026-11-01, 모든 역할).
router.patch('/:id/password', authenticateToken, demoProtection, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    // 모자(멀티아이디)로 들어와도 req.user.id 는 본래 계정 id 다(projectContext 가 id 를 바꾸지 않음).
    if (String(req.params.id) !== String(req.user.id)) {
      return res.status(403).json({ success: false, message: 'You can only change your own password.' });
    }
    const user = await User.findByPk(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Current password and new password are required' });
    }

    // Verify current password
    const isValidPassword = await bcrypt.compare(String(currentPassword), user.password);
    if (!isValidPassword) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect' });
    }

    // Validate new password strength (가입·재설정과 같은 규칙)
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters long' });
    }
    if (!/[a-z]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one lowercase letter' });
    }
    if (!/[A-Z]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one uppercase letter' });
    }
    if (!/[0-9]/.test(newPassword)) {
      return res.status(400).json({ success: false, message: 'Password must contain at least one number' });
    }

    // Hash and update new password (남아 있던 찾기 링크도 무효)
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await user.update({ password: hashedPassword, reset_token: null, reset_token_expires: null });

    res.json({ success: true, message: 'Password updated successfully' });
  } catch (error) {
    console.error('[Users] Error changing password:', error.message);
    res.status(500).json({ success: false, message: 'Failed to change password' });
  }
});

// What and Why: 패스워드 리셋 - System Admin 또는 Restaurant Admin(자기 스태프만)
// - 강력한 임시 비밀번호 생성 (12자, 대소문자+숫자+특수문자)
// - 응답에 임시 비밀번호 포함하여 관리자가 사용자에게 전달
// Permission handled inline (System Admin OR Restaurant Admin for own staff).
// Removed router-level requireRole guard which previously contradicted the
// inline Restaurant Admin branch and made it unreachable.
router.post('/:id/reset-password', authenticateToken, async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);

    // 퇴사 처리된 계정은 비밀번호도 다시 정하지 않는다(2026-12-20 Fable gate C1)
    if (!user || user.removed_at) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // 데모 계정만 비밀번호 리셋 차단 (자정마다 자동 리셋되는 계정이라 의미 없음).
    // is_test 는 통계 제외용 표시일 뿐 — 실제 staff 계정이므로 admin 이 비번 리셋 가능해야 함.
    if (user.is_demo) {
      return res.status(403).json({ success: false, message: 'Demo account passwords cannot be changed.' });
    }

    // 권한 체크 (계층):
    //   System Admin     → 모든 user
    //   Brand General    → 본인 brand 산하 매장의 user (Restaurant Admin / Staff / Brand Manager)
    //   Foodcourt General→ 본인 foodcourt 산하 매장의 user + Foodcourt Manager
    //   Restaurant Admin → 본인 매장의 Staff (+ 본인 자신)
    //   Restaurant Owner → 본인 소유 매장의 user
    //   기타             → 차단
    const FORBIDDEN_RESP = { success: false, message: 'Not authorized to reset this user\'s password' };

    if (req.user.role === 'System Admin') {
      // OK
    } else if (req.user.role === 'Brand General') {
      const Brand = require('../models/Brand');
      const myBrands = await Brand.findAll({ where: { owner_id: req.user.id }, attributes: ['id'] });
      const myBrandIds = myBrands.map(b => b.id);
      if (myBrandIds.length === 0) return res.status(403).json(FORBIDDEN_RESP);

      // 분기 by target role:
      //   Brand Manager / Brand General → user.brand_id 가 myBrandIds 에 있어야
      //   Restaurant Admin / Staff      → restaurant.brand_id 가 myBrandIds 에 있어야
      //   그 외 (System Admin / Owner / Supplier 등) → 차단
      let allowed = false;
      if (['Brand Manager', 'Brand General'].includes(user.role)) {
        allowed = !!user.brand_id && myBrandIds.includes(user.brand_id);
      } else if (['Restaurant Admin', 'Staff'].includes(user.role) && user.restaurant_id) {
        const Restaurant = require('../models/Restaurant');
        const r = await Restaurant.findByPk(user.restaurant_id, { attributes: ['brand_id'] });
        allowed = !!r && myBrandIds.includes(r.brand_id);
      }
      if (!allowed) return res.status(403).json(FORBIDDEN_RESP);
    } else if (req.user.role === 'Foodcourt General') {
      const Foodcourt = require('../models/Foodcourt');
      const myFoodcourts = await Foodcourt.findAll({ where: { owner_id: req.user.id }, attributes: ['id'] });
      const myFoodcourtIds = myFoodcourts.map(f => f.id);
      if (myFoodcourtIds.length === 0) return res.status(403).json(FORBIDDEN_RESP);

      let allowed = false;
      if (['Foodcourt Manager', 'Foodcourt General'].includes(user.role)) {
        allowed = !!user.foodcourt_id && myFoodcourtIds.includes(user.foodcourt_id);
      } else if (['Restaurant Admin', 'Staff'].includes(user.role) && user.restaurant_id) {
        const Restaurant = require('../models/Restaurant');
        const r = await Restaurant.findByPk(user.restaurant_id, { attributes: ['foodcourt_id'] });
        allowed = !!r && myFoodcourtIds.includes(r.foodcourt_id);
      }
      if (!allowed) return res.status(403).json(FORBIDDEN_RESP);
    } else if (req.user.role === 'Restaurant Admin') {
      if (!req.user.restaurant_id || user.restaurant_id?.toString() !== req.user.restaurant_id.toString()) {
        return res.status(403).json(FORBIDDEN_RESP);
      }
      if (user.role !== 'Staff' && user.id !== req.user.id) {
        return res.status(403).json(FORBIDDEN_RESP);
      }
    } else if (req.user.role === 'Restaurant Owner') {
      const RestaurantManager = require('../models/RestaurantManager');
      const owned = await RestaurantManager.findAll({
        where: { manager_id: req.user.id, relationship_type: 'ownership' },
        attributes: ['restaurant_id']
      });
      const ownedIds = owned.map(o => o.restaurant_id);
      if (!user.restaurant_id || !ownedIds.includes(user.restaurant_id)) {
        return res.status(403).json(FORBIDDEN_RESP);
      }
    } else {
      return res.status(403).json(FORBIDDEN_RESP);
    }

    // 강력한 임시 비밀번호 생성 (12자)
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
    let tempPassword = '';
    for (let i = 0; i < 12; i++) {
      tempPassword += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    const hashedPassword = await bcrypt.hash(tempPassword, 10);
    await user.update({ password: hashedPassword });

    res.json({
      success: true,
      message: 'Password has been reset successfully',
      tempPassword: tempPassword
    });
  } catch (error) {
    console.error('[Users] Error resetting password:', error.message);
    res.status(500).json({ success: false, message: 'Failed to reset password' });
  }
});

// ────────────────────────────────────────────────────────────────────────────
// 컨텍스트("모자") 부여 관리 — System Admin 전용.
// docs/MULTI_CONTEXT_LOGIN_DESIGN.md §7-P4.
//
// v1 은 (restaurant × Restaurant Admin) 조합만 부여할 수 있다. 정합 검사와 id 정규화(^\d+$)는
// services/userContexts 가 이미 강제하므로 **여기서 다시 구현하지 않는다** — 규칙이 두 곳으로
// 갈라지면 그게 곧 이 프로젝트가 반복해서 데인 "판정처 분열"이다.
//
// ⛔ 부여 권한을 브랜드 총괄 등에게 열지 않는다 — 자기 권한을 스스로 넓히는 경로가 되기 때문.
// ────────────────────────────────────────────────────────────────────────────
const userContexts = require('../services/userContexts');
const { sequelize: _seq } = require('../config/database');

// 특정 유저가 가진 컨텍스트 목록 (기본 정체 + 부여된 모자).
router.get('/:id/contexts', authenticateToken, requireRole('System Admin'), async (req, res) => {
  try {
    const target = await User.findByPk(req.params.id);
    if (!target) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const contexts = await userContexts.listContexts(target);

    // 소멸 매장 행 표시(§3.5) — 목록 쿼리는 JOIN 으로 걸러내므로, 관리 화면에서는
    // "대상 매장이 사라진 모자"를 따로 보여줘야 회수 누락을 사람이 알 수 있다.
    const [restOrphans] = await _seq.query(
      `SELECT uc.id, uc.entity_type, uc.entity_id, uc.role
         FROM user_contexts uc
         LEFT JOIN restaurants r ON r.id = uc.entity_id
        WHERE uc.user_id = :uid AND uc.entity_type = 'restaurant' AND r.id IS NULL`,
      { replacements: { uid: target.id } }
    );
    // 브랜드 모자(v1.2)의 고아 — 대상 브랜드가 사라진 행
    const [brandOrphans] = await _seq.query(
      `SELECT uc.id, uc.entity_type, uc.entity_id, uc.role
         FROM user_contexts uc
         LEFT JOIN brands b ON b.id = uc.entity_id
        WHERE uc.user_id = :uid AND uc.entity_type = 'brand' AND b.id IS NULL`,
      { replacements: { uid: target.id } }
    );
    const orphans = [...restOrphans, ...brandOrphans];

    const ownerships = await userContexts.listOwnedRestaurants(target.id);
    res.json({ success: true, data: { contexts, orphans, ownerships } });
  } catch (error) {
    console.error('[users] GET /:id/contexts error:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// 모자 부여.
router.post('/:id/contexts', authenticateToken, requireRole('System Admin'), async (req, res) => {
  try {
    const target = await User.findByPk(req.params.id);
    if (!target) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (target.is_active === false) {
      return res.status(400).json({ success: false, message: 'Cannot grant to a deactivated account' });
    }

    // 본문은 services/userContexts.grantContext 로 옮겼다(v1.3) — 자격 요청 승인과 **같은 함수**를 쓴다.
    // 응답 shape·메시지·상태코드는 옮기기 전과 바이트 동일(tests/user-contexts-switch.test.js · context-requests.test.js ⑨).
    // permissions = Staff 모자(1개 이상·허용 키만, v1.3)·브랜드 매니저 모자(메뉴 키 7개, 2026-10-26)만 쓰인다. 다른 조합은 무시된다.
    const { entity_type, entity_id, role, permissions } = req.body || {};
    const result = await userContexts.grantContext({ target, entity_type, entity_id, role, permissions, grantedBy: req.user.id });
    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }

    logActivity(req, {
      action_type: 'create',
      entity_type: 'user_context',
      entity_id: target.id,
      entity_name: target.full_name || target.username || target.email,
      description: result.logDescription,
      ...(result.restaurantId ? { restaurant_id: result.restaurantId } : {})
    });

    emitContextChanged({ kind: 'granted', userId: target.id, entityType: entity_type, entityId: userContexts.normalizeEntityId(entity_id), role, label: result.entityName || null });

    res.json({ success: true, data: result.data, message: result.message });
  } catch (error) {
    console.error('[users] POST /:id/contexts error:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// 모자 회수. 회수돼도 그 사용자의 세션은 살아남고 본래 정체로 폴백한다(설계 §4.3).
/**
 * 이 모자 행을 요청자가 관리(권한 수정·회수)할 수 있나 — PUT·DELETE 가 같이 쓰는 **유일한 판정**.
 * v1.4 D2(Irene 10-16 «권고대로»): RA 는 **자기 매장 × Staff** 모자만. RA·오너·BM 모자는 여전히 SA.
 * 만들기(POST /:id/contexts)는 RA 에게 열지 않는다 — 모자는 승인·수락을 거쳐서만 생긴다.
 */
function canManageContextRow(reqUser, row) {
  if (!reqUser || !row) return false;
  if (reqUser.role === 'System Admin') return true;
  if (reqUser.role === 'Restaurant Admin') {
    const rid = userContexts.normalizeEntityId(reqUser.restaurant_id);
    return !!rid && row.entity_type === 'restaurant' && row.role === 'Staff' && Number(row.entity_id) === rid;
  }
  return false;
}

/**
 * 권한 수정·회수 — canManageContextRow 에 더해, 브랜드 매니저 모자는 **그 브랜드 소유자(BG)** 도 고치고(2026-10-26)
 * 뗄 수 있다(2026-11-24 .claude/fable-design-20261124-brand-manager-invite.md D4). PUT·DELETE 가 같이 쓰는 판정 하나.
 * 만들기는 여전히 SA 바로 부여 · 주인은 초대(본인 수락)로만. 소유 판정은 brands.owner_id = 요청자 하나.
 */
async function canManageContextRowOrOwnBrandHat(reqUser, row) {
  if (canManageContextRow(reqUser, row)) return true;
  if (reqUser && reqUser.role === 'Brand General' && userContexts.isBrandManagerHat(row.entity_type, row.role)) {
    const [[b]] = await _seq.query('SELECT owner_id FROM brands WHERE id = :e', { replacements: { e: row.entity_id } });
    return !!b && Number(b.owner_id) === Number(reqUser.id);
  }
  return false;
}

/**
 * 연결 관리자(매장 × Restaurant Admin 모자) PIN 을 «새로 정할» 수 있나 — PUT /:id/contexts/:contextId/pin 만 쓴다.
 * 2026-12-11 Fable 설계 .claude/fable-design-20261211-admin-sets-hat-pin.md §2.3: 그 매장 Restaurant Admin(본래·연결) 또는 SA.
 * ⛔ canManageContextRow 를 넓히지 않는다(넓히면 매장 관리자가 다른 관리자 모자를 떼거나 권한을 고칠 수 있게 됨).
 */
function canSetContextPin(reqUser, row) {
  if (!reqUser || !row) return false;
  if (row.entity_type !== 'restaurant' || row.role !== 'Restaurant Admin') return false;
  if (reqUser.role === 'System Admin') return true;
  if (reqUser.role !== 'Restaurant Admin') return false;
  const rid = userContexts.normalizeEntityId(reqUser.restaurant_id);
  return !!rid && Number(row.entity_id) === rid;
}

// 연결 관리자 PIN «새로 정하기» — 값은 보이지 않고 바꾸기만 · 지우기는 본인 경로만 · 누가 바꿨는지 activity_logs(storePin.setHatPin).
router.put('/:id/contexts/:contextId/pin', authenticateToken, async (req, res) => {
  try {
    if (req.authMethod === 'pin') {
      return res.status(403).json({ success: false, code: 'PIN_SESSION', message: 'Sign in with email or username to set a PIN' });
    }
    const uid = userContexts.normalizeEntityId(req.params.id);
    const ctxId = userContexts.normalizeEntityId(req.params.contextId);
    if (!uid || !ctxId) {
      return res.status(400).json({ success: false, message: 'Invalid id' });
    }
    const [rows] = await _seq.query(
      'SELECT id, user_id, entity_type, entity_id, role FROM user_contexts WHERE id = :c AND user_id = :u',
      { replacements: { c: ctxId, u: uid } }
    );
    // 범위 밖이면 존재 여부도 흘리지 않는다(404).
    if (!rows.length || !canSetContextPin(req.user, rows[0])) {
      return res.status(404).json({ success: false, message: 'Context not found' });
    }
    const raw = req.body ? req.body.pin_code : undefined;
    const pin = raw == null ? '' : String(raw);
    if (!/^\d{4}$/.test(pin)) {
      return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: 'PIN must be 4 digits' });
    }
    const target = await User.findByPk(uid, { attributes: ['id', 'full_name', 'username', 'email', 'is_active'] });
    if (!target || target.is_active === false) {
      return res.status(400).json({ success: false, code: 'TARGET_INACTIVE', message: 'This account is not active' });
    }
    const result = await require('../utils/storePin').setHatPin({
      contextRow: rows[0], pin, actor: req.user, by: 'admin', req,
      targetName: target.full_name || target.username || target.email || null,
    });
    if (!result.ok && result.code === 'PIN_IN_USE') {
      return res.status(400).json({ success: false, code: 'PIN_IN_USE', message: 'PIN already used in this restaurant' });
    }
    if (!result.ok) return res.status(404).json({ success: false, message: 'Context not found' });
    res.json({ success: true, data: { has_pin: true }, message: 'PIN saved' });
  } catch (error) {
    console.error('[users] PUT /:id/contexts/:contextId/pin error:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// 연결 계정(Staff 모자·브랜드 매니저 모자)의 권한 수정 — 쓰기는 grantContext 하나(ON DUPLICATE 가 permissions 를 갱신).
router.put('/:id/contexts/:contextId', authenticateToken, async (req, res) => {
  try {
    const uid = userContexts.normalizeEntityId(req.params.id);
    const ctxId = userContexts.normalizeEntityId(req.params.contextId);
    if (!uid || !ctxId) {
      return res.status(400).json({ success: false, message: 'Invalid id' });
    }
    const [rows] = await _seq.query(
      'SELECT id, entity_type, entity_id, role FROM user_contexts WHERE id = :c AND user_id = :u',
      { replacements: { c: ctxId, u: uid } }
    );
    // 범위 밖이면 존재 여부도 흘리지 않는다(404).
    const normalize = rows.length ? userContexts.permissionNormalizerFor(rows[0].entity_type, rows[0].role) : null;
    if (!rows.length || !normalize || !(await canManageContextRowOrOwnBrandHat(req.user, rows[0]))) {
      return res.status(404).json({ success: false, message: 'Context not found' });
    }
    const norm = normalize((req.body || {}).permissions);
    if (norm.error) return res.status(400).json({ success: false, message: norm.error });

    const target = await User.findByPk(uid);
    if (!target) return res.status(404).json({ success: false, message: 'Context not found' });
    const result = await userContexts.grantContext({
      target,
      entity_type: rows[0].entity_type,
      entity_id: rows[0].entity_id,
      role: rows[0].role,
      permissions: norm.permissions,
      grantedBy: req.user.id
    });
    if (!result.ok) return res.status(result.status).json({ success: false, message: result.message });
    // 브랜드 매니저 모자 — 권한은 사람×회사에 하나: 같은 주인의 형제 행도 같은 값(2026-12-14 회사 매니저 §3.4)
    if (userContexts.isBrandManagerHat(rows[0].entity_type, rows[0].role)) {
      const [[b]] = await _seq.query('SELECT owner_id FROM brands WHERE id = :e', { replacements: { e: rows[0].entity_id } });
      if (b && b.owner_id != null) {
        await userContexts.syncCompanyHatPermissions({ userId: uid, ownerId: b.owner_id, permissions: norm.permissions });
      }
    }

    logActivity(req, {
      action_type: 'update',
      entity_type: 'user_context',
      entity_id: uid,
      entity_name: target.full_name || target.username || target.email,
      description: `Updated ${rows[0].role} context permissions for ${rows[0].entity_type} #${rows[0].entity_id} of user #${uid} [${norm.permissions.join(', ')}]`,
      ...(rows[0].entity_type === 'restaurant' ? { restaurant_id: rows[0].entity_id } : {})
    });
    // 당사자(권한 바뀜 → 다시 읽기)·그 매장 직원 목록 갱신.
    emitContextChanged({ kind: 'updated', userId: uid, entityType: rows[0].entity_type, entityId: rows[0].entity_id, role: rows[0].role, label: result.entityName || null });

    res.json({ success: true, data: { id: ctxId, permissions: norm.permissions }, message: 'Permissions updated' });
  } catch (error) {
    console.error('[users] PUT /:id/contexts/:contextId error:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

router.delete('/:id/contexts/:contextId', authenticateToken, async (req, res) => {
  try {
    const uid = userContexts.normalizeEntityId(req.params.id);
    const ctxId = userContexts.normalizeEntityId(req.params.contextId);
    if (!uid || !ctxId) {
      return res.status(400).json({ success: false, message: 'Invalid id' });
    }

    const [rows] = await _seq.query(
      'SELECT id, entity_type, entity_id, role, company_all_owner_id FROM user_contexts WHERE id = :c AND user_id = :u',
      { replacements: { c: ctxId, u: uid } }
    );
    // SA 는 종전 그대로(모든 행) · RA 는 자기 매장 Staff 모자만 · BG 는 자기 브랜드의 브랜드 매니저 모자만 — 범위 밖은 404(존재 여부 안 흘림).
    if (!rows.length || !(await canManageContextRowOrOwnBrandHat(req.user, rows[0]))) {
      return res.status(404).json({ success: false, message: 'Context not found' });
    }

    await _seq.query('DELETE FROM user_contexts WHERE id = :c AND user_id = :u',
      { replacements: { c: ctxId, u: uid } });

    // «회사 브랜드 전체» 매니저에게서 하나를 떼면 전체가 꺼진다 — 다음 브랜드 생성 때 조용히 되살아나지 않게(2026-12-22 A5)
    if (userContexts.isBrandManagerHat(rows[0].entity_type, rows[0].role) && rows[0].company_all_owner_id != null) {
      await userContexts.setCompanyAll({ userId: uid, ownerId: rows[0].company_all_owner_id, on: false });
    }

    logActivity(req, {
      action_type: 'delete',
      entity_type: 'user_context',
      entity_id: uid,
      description: `Revoked ${rows[0].role} context for ${rows[0].entity_type} #${rows[0].entity_id} from user #${uid}`,
      ...(rows[0].entity_type === 'restaurant' ? { restaurant_id: rows[0].entity_id } : {})
    });

    // 당사자 화면(헤더 스위처·선택 화면)과 그 매장 직원 목록을 즉시 갱신 — 데이터 없는 «다시 읽어라» 신호.
    emitContextChanged({ kind: 'revoked', userId: uid, entityType: rows[0].entity_type, entityId: rows[0].entity_id, role: rows[0].role });

    res.json({ success: true, message: 'Context revoked' });
  } catch (error) {
    console.error('[users] DELETE /:id/contexts/:contextId error:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

// 오너 모자 회수 = 소유행 삭제. 그 세션은 다음 요청에서 네이티브로 폴백한다(모자 회수와 같은 규칙, 401 아님).
router.delete('/:id/ownerships/:restaurantId', authenticateToken, requireRole('System Admin'), async (req, res) => {
  try {
    const uid = userContexts.normalizeEntityId(req.params.id);
    const rid = userContexts.normalizeEntityId(req.params.restaurantId);
    if (!uid || !rid) {
      return res.status(400).json({ success: false, message: 'Invalid id' });
    }
    const [rows] = await _seq.query(
      `SELECT id FROM restaurant_managers WHERE manager_id = :u AND restaurant_id = :r AND relationship_type = 'ownership' LIMIT 1`,
      { replacements: { u: uid, r: rid } }
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Ownership not found' });
    }
    await _seq.query('DELETE FROM restaurant_managers WHERE id = :id', { replacements: { id: rows[0].id } });

    logActivity(req, {
      action_type: 'delete',
      entity_type: 'user_context',
      entity_id: uid,
      description: `Revoked Restaurant Owner (ownership) of restaurant #${rid} from user #${uid}`,
      restaurant_id: rid
    });

    res.json({ success: true, message: 'Ownership revoked' });
  } catch (error) {
    console.error('[users] DELETE /:id/ownerships/:restaurantId error:', error.message);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
});

module.exports = router;
