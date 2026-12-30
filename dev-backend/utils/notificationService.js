const User = require('../models/User');
const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');
const emailService = require('./emailService');

/**
 * Resolve SMTP settings for a recipient user.
 * Priority: receiver's entity SMTP → platform (System Admin) SMTP fallback
 *
 * @param {object} user - User model instance
 * @returns {{ entityType: string, entityId: number } | null} - SMTP source, or null if no SMTP available
 */
async function resolveReceiverSmtp(user) {
  let entityType = null;
  let entityId = null;

  switch (user.role) {
    case 'Restaurant Admin':
    case 'Staff':
      entityType = 'restaurant';
      entityId = user.restaurant_id;
      break;
    case 'Brand General':
    case 'Brand Manager':
      entityType = 'brand';
      entityId = user.brand_id;
      break;
    case 'Foodcourt General':
    case 'Foodcourt Manager':
      entityType = 'foodcourt';
      entityId = user.foodcourt_id;
      break;
    case 'Supplier Admin': {
      // Supplier Admin → 자기 supplier_company 의 entity SMTP 우선.
      // notification_settings.entity_type='supplier_company' 등록 시 동작. 없으면 platform fallback.
      try {
        const sup = await sequelize.query(
          `SELECT id FROM supplier_companies WHERE owner_id = :uid LIMIT 1`,
          { replacements: { uid: user.id }, type: QueryTypes.SELECT }
        );
        if (sup[0]?.id) {
          entityType = 'supplier_company';
          entityId = sup[0].id;
        } else {
          entityType = null;
        }
      } catch {
        entityType = null;
      }
      break;
    }
    case 'System Admin':
      entityType = 'admin';
      entityId = user.id;
      break;
    case 'Restaurant Owner':
      // Owner has no dedicated SMTP → always platform fallback
      entityType = null;
      break;
  }

  // Try receiver's entity SMTP
  if (entityType && entityId) {
    try {
      const settings = await emailService.getEmailSettings(entityType, entityId);
      if (settings) return { settings, source: 'entity' };
    } catch {
      // SMTP not configured for this entity - fall through to platform
    }
  }

  // Fallback: platform (System Admin) SMTP
  try {
    const settings = await emailService.getPlatformEmailSettings();
    if (settings) return { settings, source: 'platform' };
  } catch {
    // Platform SMTP not configured either
  }

  return null;
}

/**
 * Send a notification email to a specific user.
 * - Checks user preference for the category
 * - Resolves receiver-based SMTP (with platform fallback)
 * - Sends email (non-blocking, never throws)
 *
 * @param {number} recipientUserId - Target user ID
 * @param {string} category - Notification category key (e.g., 'invoice_created')
 * @param {object} mailOptions - { subject, html, text } (to is auto-set, from is auto-set)
 */
/**
 * 사용자의 entity 정보로부터 이메일 branding 을 결정.
 * - Restaurant Admin/Staff → restaurant branding
 * - Brand General/Manager → brand branding
 * - Foodcourt General/Manager → foodcourt branding
 * - Restaurant Owner → 첫 소유 restaurant branding (없으면 null → PurpleHere)
 * - System Admin → null (PurpleHere 기본)
 */
async function resolveReceiverBranding(user, brandingEntity) {
  try {
    const { getEntityBranding } = require('./emailBranding');

    // 2026-09-15 (Irene 「이메일 위에 브랜드명 바꿔」): 메일을 **만드는 쪽**이 「이 메일의 주인공은
    // 이 브랜드다」를 알려주면 그것을 쓴다. 안 알려주면 아래 기존 규칙 그대로(무변경).
    //
    // 왜 필요한가 — 아래 규칙은 수신자의 `users.brand_id` **한 축**만 본다. 브랜드를 여러 개
    // 가진 사람은 거기 적힌 한 개로 고정되어, **그 거래와 상관없는 브랜드 이름**이 머리글에 붙는다.
    // 실측(운영 2026-09-14): 발주 PO-R8-20260914-001 은 사는 쪽·파는 쪽 모두 브랜드 2
    // 「K-DINE with MIN」인데, 받는 사람(user 23, 브랜드 1·2 소유)의 users.brand_id 가 1 이라
    // 머리글에 「with MIN」이 찍혔다. 같은 뿌리의 세 번째 사례
    // (수신자 해석 2026-08-30 · 배지 2026-09-15 · 머리글 = 여기).
    if (brandingEntity && brandingEntity.type && brandingEntity.id) {
      // getEntityBranding 이 아는 종류만 — supplier 등은 아래 기존 규칙으로 흘려보낸다.
      if (['restaurant', 'brand', 'foodcourt'].includes(brandingEntity.type)) {
        const b = await getEntityBranding(brandingEntity.type, brandingEntity.id);
        if (b) return b;
      }
    }

    switch (user.role) {
      case 'Restaurant Admin':
      case 'Staff':
        return user.restaurant_id ? await getEntityBranding('restaurant', user.restaurant_id) : null;
      case 'Brand General':
      case 'Brand Manager':
        return user.brand_id ? await getEntityBranding('brand', user.brand_id) : null;
      case 'Foodcourt General':
      case 'Foodcourt Manager':
        return user.foodcourt_id ? await getEntityBranding('foodcourt', user.foodcourt_id) : null;
      case 'Restaurant Owner': {
        const row = await sequelize.query(
          `SELECT restaurant_id FROM restaurant_managers WHERE manager_id = :uid AND relationship_type = 'ownership' LIMIT 1`,
          { replacements: { uid: user.id }, type: QueryTypes.SELECT }
        );
        return row[0]?.restaurant_id ? await getEntityBranding('restaurant', row[0].restaurant_id) : null;
      }
      case 'System Admin':
      default:
        return null;
    }
  } catch (e) {
    console.error('[Notification] resolveReceiverBranding error:', e.message);
    return null;
  }
}

// 2026-05-31 invalid-recipient gates — added after operations noticed Gmail
// "delivery failure" retry notifications flooding the admin inbox for 47h.
// Root causes were (a) System Admin email left at the placeholder
// `admin@pos-system.com`, (b) demo / test restaurants with synthetic emails
// receiving real production notifications, (c) unverified emails getting
// notifications they never opted into. We skip outbound mail entirely in
// these cases. See `project_thefire_settings_wipe` & memory notes.
const PLACEHOLDER_EMAIL_DOMAINS = new Set([
  'pos-system.com', 'example.com', 'example.org', 'example.net',
  'test.com', 'test.local', 'localhost', 'invalid', 'mailinator.com',
  'placeholder.com', 'demo.com', 'sample.com', 'noreply.com'
]);

function _emailLooksValid(email) {
  if (!email || typeof email !== 'string') return false;
  const m = email.trim().toLowerCase().match(/^[^\s@]+@([^\s@]+\.[^\s@]+)$/);
  if (!m) return false;
  const domain = m[1];
  if (PLACEHOLDER_EMAIL_DOMAINS.has(domain)) return false;
  // Common "fake" suffixes
  if (/\.(test|local|invalid|example)$/.test(domain)) return false;
  return true;
}

async function _restaurantIsDemoOrTest(restaurantId) {
  if (!restaurantId) return false;
  try {
    const row = await sequelize.query(
      'SELECT is_demo, is_test FROM restaurants WHERE id = :id LIMIT 1',
      { replacements: { id: restaurantId }, type: QueryTypes.SELECT }
    );
    const r = row[0];
    if (!r) return false;
    return r.is_demo === true || r.is_demo === 1 || r.is_test === true || r.is_test === 1;
  } catch { return false; }
}

/**
 * 단일 수신자 발송.
 *
 * `mailOptions` 는 **완성된 객체**이거나 **`(user) => mailOptions` 팩토리**다(2026-08-30 추가).
 * 팩토리는 수신자별 렌더가 필요할 때 쓴다 — 예: 발주 메일이 수신자 `preferred_language` 로 본문·제목을 만든다.
 * 기존 21개 호출부는 객체를 그대로 넘기므로 **바이트 단위로 기존 경로**를 탄다(추가형).
 */
async function sendNotification(recipientUserId, category, mailOptions) {
  try {
    // 1. Get recipient user
    const user = await User.findByPk(recipientUserId);
    if (!user || !user.email) {
      console.log(`[Notification] Skip: user ${recipientUserId} not found or no email`);
      return { sent: false, reason: 'no_user' };
    }

    // 1-a0. Reject deactivated accounts. 수신자 해석 함수 5개와 자체 배열을 만드는
    //       호출부(notices/qz-tray/supplier 등) 전부가 이 함수로 수렴하므로, 관문을
    //       여기 하나만 두면 21개 호출부가 모두 덮인다(쿼리에 심으면 자체 배열 경로가 샌다).
    //       ⚠ null/undefined 는 **활성으로 취급**한다 — is_active 는 2026-06-16 신설 컬럼이라
    //       null 을 비활성으로 읽으면 그 이전 계정들의 알림이 통째로 침묵한다.
    if (user.is_active === false || user.is_active === 0) {
      console.log(`[Notification] Skip: user ${recipientUserId} inactive (${user.email})`);
      return { sent: false, reason: 'inactive' };
    }

    // 1-a. Reject unverified emails. Marketing / system notifications shouldn't
    //      hit addresses the user never confirmed they own.
    if (user.email_verified === false || user.email_verified === 0) {
      console.log(`[Notification] Skip: user ${recipientUserId} email not verified (${user.email})`);
      return { sent: false, reason: 'email_unverified' };
    }

    // 1-a2. Reject test / demo seed accounts. Their synthetic @purplehere.com
    //       addresses have no real mailbox → Gmail bounces flood the sender.
    //       The 1-c restaurant gate below only catches restaurant-bound users;
    //       Owner / Brand General / Foodcourt General / Supplier Admin accounts
    //       have restaurant_id = NULL so it never fires for them. The is_test
    //       flag is the reliable signal. Mirrors emailService.screenRecipients.
    if (user.is_test === true || user.is_test === 1) {
      console.log(`[Notification] Skip: user ${recipientUserId} is_test account (${user.email})`);
      return { sent: false, reason: 'test_account' };
    }

    // 1-b. Reject syntactically bogus / placeholder-domain emails. Gmail will
    //      bounce these and we end up flooding the admin with retry warnings.
    if (!_emailLooksValid(user.email)) {
      console.log(`[Notification] Skip: user ${recipientUserId} email invalid/placeholder (${user.email})`);
      return { sent: false, reason: 'invalid_email' };
    }

    // 1-c. Reject demo / test restaurant recipients. These accounts exist for
    //      QA only and their addresses are typically synthetic.
    if (user.restaurant_id && await _restaurantIsDemoOrTest(user.restaurant_id)) {
      console.log(`[Notification] Skip: user ${recipientUserId} belongs to demo/test restaurant ${user.restaurant_id}`);
      return { sent: false, reason: 'demo_restaurant' };
    }

    // 2. Check preference
    const prefs = user.notification_preferences; // null = all enabled
    if (prefs && prefs[category] === false) {
      console.log(`[Notification] Skip: user ${recipientUserId} disabled '${category}'`);
      return { sent: false, reason: 'preference_off' };
    }

    // 2-b. 수신자별 렌더 (팩토리 전달 시).
    //   **관문을 다 통과한 뒤**에 부른다 — skip 될 수신자를 위해 렌더하지 않는다(비용·로그 오염 방지).
    //   팩토리가 던지면 **그 수신자만** 건너뛴다. 배치 전체를 죽이지 않는다(수신자별 격리).
    if (typeof mailOptions === 'function') {
      try {
        mailOptions = await mailOptions(user);
      } catch (e) {
        console.log(`[Notification] Skip: user ${recipientUserId} render failed (${e.message})`);
        return { sent: false, reason: 'render_failed' };
      }
      if (!mailOptions) {
        console.log(`[Notification] Skip: user ${recipientUserId} render returned empty`);
        return { sent: false, reason: 'render_empty' };
      }
    }

    // 3. Resolve SMTP
    const smtp = await resolveReceiverSmtp(user);
    if (!smtp) {
      console.log(`[Notification] Skip: no SMTP available for user ${recipientUserId}`);
      return { sent: false, reason: 'no_smtp' };
    }

    // 4. Resolve recipient branding & re-render if template metadata available
    // `_brandingEntity` 는 메일 본문이 아니라 「머리글을 누구 이름으로 낼지」다 — nodemailer 로는
    // 넘기지 않는다(아래 cleanOptions 에서 함께 걸러진다).
    const branding = await resolveReceiverBranding(user, mailOptions._brandingEntity);

    // 4-b. 수신 자격(2026-10-22 Fable 설계 notification-addressee) — «누구로서 받는지 · 무엇을 할지».
    //   `_addressee` 는 객체 또는 `(user) => 객체`(같은 배치 안에서 RA·오너처럼 자격이 갈릴 때).
    //   `_action`/`_preheader` 는 템플릿이 withRenderMeta 로 싣거나(비열거) 호출부가 직접 싣는다.
    //   제목 꼬리표는 **여기 한 곳**에서 붙인다 — 템플릿 수십 곳이 각자 붙이지 않게.
    let addressee = null;
    if (typeof mailOptions._addressee === 'function') {
      try { addressee = await mailOptions._addressee(user); } catch (_) { addressee = null; }
    } else if (mailOptions._addressee) {
      addressee = mailOptions._addressee;
    }
    const hasMeta = !!(addressee || mailOptions._action || mailOptions._preheader);
    const mailLang = mailOptions._lang || 'en';

    let renderedHtml = mailOptions.html;
    // 재렌더 조건 — 예전엔 브랜딩이 있을 때만. 자격 띠는 브랜딩 없는 수신자(오너·공급업체·SA)에게도
    // 필요하므로 «브랜딩 또는 자격 메타» 로 넓힌다(메타 없는 메일은 예전과 같다).
    if (mailOptions._title && mailOptions._body && (branding || hasMeta)) {
      const { wrapTemplate } = require('./notificationTemplates');
      const meta = hasMeta ? {
        addressee,
        action: mailOptions._action,
        preheader: mailOptions._preheader,
        recipientName: user.full_name || user.username || ''
      } : undefined;
      renderedHtml = wrapTemplate(mailOptions._title, mailOptions._body, mailOptions._lang, branding, meta);
    }

    // 5. Send email — exclude metadata fields from nodemailer payload
    const { _title, _body, _lang, _brandingEntity, _addressee, _action, _preheader, ...cleanOptions } = mailOptions;
    if (addressee) {
      const { tagSubject } = require('./notificationAddressee');
      cleanOptions.subject = tagSubject(cleanOptions.subject, addressee, mailLang);
    }
    const transporter = emailService.createTransporter(smtp.settings);

    // 첨부 정책 — 깨진 로고("?") 방지를 위해 "실제 렌더된 html 이 참조하는 cid" 기준으로 첨부:
    //  - 브랜드 로고: html 이 branding 으로 재렌더된 경우(=_title/_body 메타 보유)만 첨부.
    //    재렌더 안 된 메일에 브랜드 로고를 붙이면 cid 불일치(unreferenced)로 하단에 떠버린다.
    //  - PurpleHere 로고: 최종 html 이 cid:purplehere-logo 를 참조하면 branding 유무와 무관하게
    //    항상 첨부. (PO 알림처럼 render-meta 없이 만든 메일은 branding 수신자라도 재렌더가 안 돼
    //    cid:purplehere-logo 가 남는데, 옛 `!branding` 가드가 이때 첨부를 건너뛰어 로고가 깨졌음.)
    //  - 기존 cleanOptions.attachments 는 그대로 유지 (caller 가 명시적으로 넣은 것)
    let finalAttachments = [...(cleanOptions.attachments || [])];
    const reRenderedWithBranding = !!(branding && mailOptions._title && mailOptions._body);
    if (reRenderedWithBranding && branding?.logoAttachment) {
      finalAttachments.push(...branding.logoAttachment);
    }
    if (renderedHtml && renderedHtml.includes('cid:purplehere-logo')
        && !finalAttachments.some(a => a && a.cid === 'purplehere-logo')) {
      const { getLogoAttachment } = require('./emailTemplates');
      finalAttachments.push(...getLogoAttachment());
    }

    const finalOptions = {
      ...cleanOptions,
      html: renderedHtml,
      attachments: finalAttachments.length > 0 ? finalAttachments : undefined,
      to: user.email,
      from: smtp.settings.from_name
        ? `"${smtp.settings.from_name}" <${smtp.settings.from_email}>`
        : smtp.settings.from_email
    };

    if (smtp.settings.reply_to_email && !finalOptions.replyTo) {
      finalOptions.replyTo = smtp.settings.reply_to_email;
    }

    // 2026-11-17 (Irene «내부설정 했는데도 인보이스가 와» — 실제로는 개발서버 시험 청구서
    // INV-BR1261117003 알림이 진짜 매장 메일함으로 감): 개발서버는 emailService 의
    // sendPlatformEmail·sendIssuerEmail 과 같은 규칙으로 실제 발송하지 않는다.
    // 이 함수만 그 규칙 밖이라 [DEV] 표시도 없이 운영 메일처럼 나갔다. 운영(NODE_ENV=production) 무변경.
    if (process.env.NODE_ENV !== 'production' && process.env.DEV_SEND_PLATFORM_EMAILS !== 'true') {
      console.log(`[dev-email-blocked] Notification '${category}' skipped: subject="${finalOptions.subject || ''}" to="${user.email}". Set DEV_SEND_PLATFORM_EMAILS=true to enable.`);
      return { sent: false, reason: 'dev_blocked' };
    }
    if (process.env.NODE_ENV !== 'production' && finalOptions.subject) {
      finalOptions.subject = `[DEV] ${finalOptions.subject}`;
    }

    const info = await transporter.sendMail(finalOptions);
    console.log(`[Notification] Sent '${category}' to ${user.email} via ${smtp.source} SMTP, branding=${branding ? branding.name : 'PurpleHere'} (${info.messageId})`);
    return { sent: true };
  } catch (error) {
    console.error(`[Notification] Error sending '${category}' to user ${recipientUserId}:`, error.message);
    // Never throw - notifications should not break the main flow
    return { sent: false, reason: 'error' };
  }
}

/**
 * Send notification to multiple users (batch).
 * Uses Promise.allSettled to ensure partial failures don't block others.
 *
 * @param {number[]} userIds - Array of user IDs
 * @param {string} category - Notification category key
 * @param {object|function} mailOptions - { subject, html, text } 또는 (user) => 그 객체.
 *   몸통이 map 이라 팩토리도 그대로 각 수신자에게 전달된다(수정 불필요).
 */
async function sendNotificationBatch(userIds, category, mailOptions) {
  if (!userIds || userIds.length === 0) return;

  await Promise.allSettled(
    userIds.map(userId => sendNotification(userId, category, mailOptions))
  );
}

/**
 * Find all System Admin user IDs.
 */
async function getSystemAdminIds() {
  const admins = await sequelize.query(
    "SELECT id FROM users WHERE role = 'System Admin' AND email IS NOT NULL",
    { type: QueryTypes.SELECT }
  );
  return admins.map(a => a.id);
}

/**
 * Find Brand General/Manager user IDs for a brand.
 */
async function getBrandManagerIds(brandId) {
  // 축이 둘이다:
  //   ① users.brand_id — 그 브랜드에 배정된 관리자
  //   ② brands.owner_id — 그 브랜드의 소유자
  // 예전엔 ①만 봐서, **브랜드를 여러 개 가진 소유자가 첫 브랜드에서만 잡혔다.**
  // 실측(2026-08-30 dev): user 6 이 brands 1·2·4 를 소유하는데 users.brand_id=1 이라
  // brand 2 는 소유자 누락, brand 4·17·33 은 **수신자 0명**이었다.
  // 소유자 레그에 role 조건을 걸지 않는 이유 — 소유가 곧 수신 자격이고, 실제로
  // brand 33 소유자는 users.brand_id 가 null 이었다.
  const users = await sequelize.query(
    `SELECT DISTINCT u.id FROM users u
     WHERE u.email IS NOT NULL AND (
       (u.brand_id = :brandId AND u.role IN ('Brand General', 'Brand Manager'))
       OR u.id IN (SELECT owner_id FROM brands WHERE id = :brandId AND owner_id IS NOT NULL)
     )`,
    { replacements: { brandId }, type: QueryTypes.SELECT }
  );
  return users.map(u => u.id);
}

/**
 * Find Foodcourt General/Manager user IDs for a foodcourt.
 */
async function getFoodcourtManagerIds(foodcourtId) {
  const users = await sequelize.query(
    "SELECT id FROM users WHERE foodcourt_id = :foodcourtId AND role IN ('Foodcourt General', 'Foodcourt Manager') AND email IS NOT NULL",
    { replacements: { foodcourtId }, type: QueryTypes.SELECT }
  );
  return users.map(u => u.id);
}

/**
 * Find Restaurant Owner user IDs for a restaurant.
 */
async function getRestaurantOwnerIds(restaurantId) {
  const owners = await sequelize.query(
    `SELECT u.id FROM users u
     JOIN restaurant_managers rm ON rm.manager_id = u.id
     WHERE rm.restaurant_id = :restaurantId AND rm.relationship_type = 'ownership'
     AND u.role = 'Restaurant Owner' AND u.email IS NOT NULL`,
    { replacements: { restaurantId }, type: QueryTypes.SELECT }
  );
  return owners.map(o => o.id);
}

/**
 * Find Restaurant Admin + Restaurant Owner user IDs for a restaurant.
 *
 * 매장으로 가는 알림의 표준 수신자 = "그 매장 관리자 전원 + 오너 전원".
 * 2026-08-31 신설 — 이 의미가 5곳에 **같은 raw SQL 로 복제**돼 있었고, 여섯 번째인
 * invoiceScheduler 만 `restaurants.admin_id` **단일 컬럼**을 읽어 혼자 다른 답을 냈다.
 * 실측(dev): 관리자가 2명인 매장 4곳 / admin_id 가 비었거나 그 매장 관리자가 아닌 매장 3곳 —
 *   rid 2 관리자 [326,327] · admin_id NULL / rid 3 관리자 [328,329] · admin_id NULL /
 *   rid 1 관리자 [163,164] · admin_id 23(매장 38 의 관리자).
 * 즉 invoice_created 는 그 3곳에서 관리자에게 안 가거나 남의 매장 사람에게 갔다.
 *
 * 의미는 기존 5곳 raw SQL 과 **동일**하다(검증된 동작을 그대로 승격). 폭을 넓히지 않았다 —
 * `restaurant_managers` 경유로만 붙은 사람은 실측 결과 전부 오너·브랜드 담당자였고
 * Restaurant Admin 은 0명이라, 그 축을 더할 근거가 없다(2026-08-31 dev 전수 조회).
 *
 * ⛔ 발주 오너승인(오너만)·발주 승인결과(신청자만)는 **설계상 의도된 수신자**라 이 함수를 쓰지 않는다.
 */
async function getRestaurantAdminAndOwnerIds(restaurantId) {
  const admins = await sequelize.query(
    `SELECT id FROM users WHERE restaurant_id = :restaurantId AND role = 'Restaurant Admin' AND email IS NOT NULL`,
    { replacements: { restaurantId }, type: QueryTypes.SELECT }
  );
  const ids = new Set(admins.map(a => a.id));
  const owners = await getRestaurantOwnerIds(restaurantId);
  owners.forEach(id => ids.add(id));
  return [...ids];
}

/**
 * Find **active** Restaurant Admin user IDs of a restaurant — 오너 제외.
 * 역할 추가 요청(v1.3)의 Staff 요청 승인자 = 그 매장 RA 라서, 오너를 포함하는
 * getRestaurantAdminAndOwnerIds 는 수신자로 맞지 않는다(오너는 승인 권한이 없다).
 */
async function getRestaurantAdminIds(restaurantId) {
  const admins = await sequelize.query(
    `SELECT id FROM users WHERE restaurant_id = :restaurantId AND role = 'Restaurant Admin' AND is_active = 1 AND email IS NOT NULL`,
    { replacements: { restaurantId }, type: QueryTypes.SELECT }
  );
  return admins.map(a => a.id);
}

/**
 * Find Supplier Admin + Staff user IDs for a supplier company.
 * Includes:
 *   - SupplierCompany.owner_id (Supplier Admin)
 *   - users.supplier_company_id matches AND role IN (Supplier Admin, Supplier Staff)
 *     (Advanced module supplier_admin_staff)
 */
async function getSupplierAdminIds(supplierCompanyId) {
  const users = await sequelize.query(
    `SELECT DISTINCT u.id FROM users u
     LEFT JOIN supplier_companies sc ON sc.id = :scId
     WHERE u.email IS NOT NULL
       AND u.role IN ('Supplier Admin', 'Supplier Staff')
       AND (u.id = sc.owner_id OR u.supplier_company_id = :scId)`,
    { replacements: { scId: supplierCompanyId }, type: QueryTypes.SELECT }
  );
  return users.map(u => u.id);
}


// ─────────────────────────────────────────────────────────────────────────────
// 자격 포함 리졸버 (2026-10-22 Fable 설계 notification-addressee §7 U2)
//   기존 id 리졸버를 그대로 부르고 «받는 자격» 만 붙인다 — **수신자 집합은 동일**.
//   반환 [{ id, addressee }] → utils/notificationAddressee.addresseeFor(list) 로 배치 팩토리.
// ─────────────────────────────────────────────────────────────────────────────

async function entityNameOf(entityType, entityId) {
  if (!entityId) return '';
  const table = { restaurant: 'restaurants', brand: 'brands', foodcourt: 'foodcourts', supplier: 'supplier_companies' }[entityType];
  if (!table) return '';
  try {
    const cols = entityType === 'supplier' ? 'name, company_name, trade_name' : 'name';
    const rows = await sequelize.query(`SELECT ${cols} FROM ${table} WHERE id = :id LIMIT 1`,
      { replacements: { id: entityId }, type: QueryTypes.SELECT });
    const r = rows[0];
    if (!r) return '';
    return ((entityType === 'supplier' ? (r.trade_name || r.company_name || r.name) : r.name) || '').toString().trim();
  } catch { return ''; }
}

async function rolesOf(ids) {
  if (!ids.length) return new Map();
  const rows = await sequelize.query('SELECT id, role FROM users WHERE id IN (:ids)',
    { replacements: { ids }, type: QueryTypes.SELECT });
  return new Map(rows.map(r => [Number(r.id), r.role]));
}

/** 매장 앞 알림 — 관리자(store) + 오너(owner). 집합 = getRestaurantAdminAndOwnerIds. */
async function getRestaurantAddressees(restaurantId) {
  const name = await entityNameOf('restaurant', restaurantId);
  const ids = await getRestaurantAdminAndOwnerIds(restaurantId);
  const owners = new Set((await getRestaurantOwnerIds(restaurantId)).map(Number));
  return ids.map(id => ({
    id,
    addressee: { kind: owners.has(Number(id)) ? 'owner' : 'store', entity_type: 'restaurant', entity_id: Number(restaurantId), entity_name: name }
  }));
}

/** 브랜드·푸드코트·공급업체 «자리» 앞 알림. 집합 = 각 id 리졸버. 매니저 역할은 *_manager 자격. */
async function getEntityAddressees(entityType, entityId) {
  let ids = [];
  if (entityType === 'brand') ids = await getBrandManagerIds(entityId);
  else if (entityType === 'foodcourt') ids = await getFoodcourtManagerIds(entityId);
  else if (entityType === 'supplier') ids = await getSupplierAdminIds(entityId);
  else if (entityType === 'restaurant') return getRestaurantAddressees(entityId);
  if (!ids.length) return [];
  const name = await entityNameOf(entityType, entityId);
  const roles = await rolesOf(ids);
  return ids.map(id => {
    const role = roles.get(Number(id));
    let kind = entityType;
    if (entityType === 'brand' && role === 'Brand Manager') kind = 'brand_manager';
    if (entityType === 'foodcourt' && role === 'Foodcourt Manager') kind = 'foodcourt_manager';
    return { id, addressee: { kind, entity_type: entityType, entity_id: Number(entityId), entity_name: name } };
  });
}

/** 한 사람(작성자 등) 앞 알림의 자격 — 그 건의 자리(entity)와 그 사람의 역할로 정한다. */
async function getUserAddressee(userId, entityType, entityId) {
  const name = await entityNameOf(entityType, entityId);
  const role = (await rolesOf([userId])).get(Number(userId));
  let kind = entityType === 'restaurant' ? 'store' : entityType;
  if (entityType === 'restaurant') {
    if (role === 'Restaurant Owner') kind = 'owner';
    else if (role === 'Staff') kind = 'store_staff';
  }
  if (entityType === 'brand' && role === 'Brand Manager') kind = 'brand_manager';
  if (entityType === 'foodcourt' && role === 'Foodcourt Manager') kind = 'foodcourt_manager';
  return { kind, entity_type: entityType, entity_id: Number(entityId) || null, entity_name: name };
}

/**
 * 그 사람의 «본래 자리» 자격 — 건의 자리가 따로 없는 알림(공지·댓글·문의)용.
 * 역할 → 자리: 매장 관리자/직원 = 자기 매장 · 브랜드/푸드코트 = 자기 브랜드/푸드코트 · 공급업체 = 자기 회사 ·
 * 오너 = 첫 소유 매장 · SA = 플랫폼. 모르는 역할은 자격 없음(꼬리표 없이 예전 모양).
 */
async function getNativeAddressee(userId) {
  try {
    const rows = await sequelize.query(
      'SELECT id, role, restaurant_id, brand_id, foodcourt_id, supplier_company_id FROM users WHERE id = :id LIMIT 1',
      { replacements: { id: userId }, type: QueryTypes.SELECT });
    const u = rows[0];
    if (!u) return null;
    switch (u.role) {
      case 'Restaurant Admin': case 'Staff':
        return u.restaurant_id ? getUserAddressee(u.id, 'restaurant', u.restaurant_id) : null;
      case 'Restaurant Owner': {
        const own = await sequelize.query(
          "SELECT restaurant_id FROM restaurant_managers WHERE manager_id = :uid AND relationship_type = 'ownership' ORDER BY restaurant_id LIMIT 1",
          { replacements: { uid: u.id }, type: QueryTypes.SELECT });
        const rid = own[0] && own[0].restaurant_id;
        return { kind: 'owner', entity_type: 'restaurant', entity_id: rid || null, entity_name: rid ? await entityNameOf('restaurant', rid) : '' };
      }
      case 'Brand General': case 'Brand Manager': {
        let bid = u.brand_id;
        if (!bid) {
          const b = await sequelize.query('SELECT id FROM brands WHERE owner_id = :uid ORDER BY id LIMIT 1', { replacements: { uid: u.id }, type: QueryTypes.SELECT });
          bid = b[0] && b[0].id;
        }
        return getUserAddressee(u.id, 'brand', bid || null);
      }
      case 'Foodcourt General': case 'Foodcourt Manager':
        return getUserAddressee(u.id, 'foodcourt', u.foodcourt_id || null);
      case 'Supplier Admin': case 'Supplier Staff': {
        let sid = u.supplier_company_id;
        if (!sid) {
          const sc = await sequelize.query('SELECT id FROM supplier_companies WHERE owner_id = :uid LIMIT 1', { replacements: { uid: u.id }, type: QueryTypes.SELECT });
          sid = sc[0] && sc[0].id;
        }
        return { kind: 'supplier', entity_type: 'supplier', entity_id: sid || null, entity_name: sid ? await entityNameOf('supplier', sid) : '' };
      }
      case 'System Admin':
        return { kind: 'admin', entity_type: 'system', entity_id: null, entity_name: 'PurpleHere' };
      default:
        return null;
    }
  } catch (_) { return null; }
}

/**
 * 본래 자리 자격으로 보내기 — 건의 자리가 없는 알림(댓글·문의·티켓) 공용.
 *   build(link) → mail. link = 그 자격 대시보드(/go 경유). 자격을 못 정하면 link=null(템플릿 기본 주소).
 */
async function sendWithNativeAddressee(userId, category, build) {
  const { goLink } = require('./notificationLinks');
  const addressee = await getNativeAddressee(userId);
  const mail = build(addressee ? goLink(addressee, 'dashboard') : null);
  return sendNotification(userId, category, addressee ? Object.assign(mail, { _addressee: addressee }) : mail);
}

module.exports = {
  sendWithNativeAddressee,
  getNativeAddressee,
  entityNameOf,
  getRestaurantAddressees,
  getEntityAddressees,
  getUserAddressee,
  sendNotification,
  sendNotificationBatch,
  resolveReceiverSmtp,
  resolveReceiverBranding,
  getSystemAdminIds,
  getBrandManagerIds,
  getFoodcourtManagerIds,
  getRestaurantOwnerIds,
  getRestaurantAdminAndOwnerIds,
  getRestaurantAdminIds,
  getSupplierAdminIds
};
