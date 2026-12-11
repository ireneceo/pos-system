/**
 * 증빙 자료 모으기 — 영수증·인보이스 기간별 목록·합계·파일 (읽기 전용)
 * 2026-12-06 · 설계 .claude/fable-design-20261206-evidence-export.md §7·§8
 *
 *   GET /api/evidence-export/manifest?kind=receipt|invoice&start=YYYY-MM-DD&end=YYYY-MM-DD[&pay=all|paid|unpaid][&lang=..]
 *   GET /api/evidence-export/file?kind=receipt|invoice&po_id=N
 *   (오너 전환 ?entity_type=restaurant&entity_id=N — buyerScope OWNER_ACTING_ROUTES)
 *
 * - 어떤 표에도 쓰지 않는다. 파일을 지우거나 옮기지 않는다.
 * - 브라우저는 경로를 보내지 않는다 — po_id + kind 만. 서버가 DB 주소를 꺼내 realpath 로 업로드 폴더 안인지 확인.
 * - ZIP 은 브라우저가 묶는다(운영 서버에 긴 요청·zip 부품·일회용 표를 만들지 않음 — 설계 §6).
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { authenticateToken } = require('../middleware/auth');
const { requireBuyerRole } = require('../middleware/buyerScope');
const { resolveSellers, getSellerName, isExternalSeller } = require('../utils/sellerNames');
const { buildBundle, isYmd, daysBetween, KINDS, LANGS, MAX_DAYS } = require('../utils/evidenceBundle');

const router = express.Router();

// 회계 화면(기간 합계·결제수단이 다 보임) — 관리자 몫. Staff·매니저·공급업체는 403 (§8-2).
const EVIDENCE_ROLES = ['Restaurant Admin', 'Restaurant Owner', 'Brand General', 'Foodcourt General', 'System Admin'];
function requireEvidenceRole(req, res, next) {
  if (!req.user || !EVIDENCE_ROLES.includes(req.user.role)) {
    return res.status(403).json({ success: false, message: 'Store admin or owner only' });
  }
  if (!req.buyerEntity || !['restaurant', 'brand', 'foodcourt'].includes(req.buyerEntity.type)) {
    // System Admin 은 entity 를 줘야 한다 — «전 매장» 통째 문을 만들지 않는다. 다매장 오너도 매장을 골라 부른다.
    return res.status(400).json({ success: false, message: 'entity_type and entity_id are required' });
  }
  next();
}

// 경로를 꼭 붙인다 — 경로 없는 router.use 는 /api 전체로 샌다(reference_router_use_leaks_to_api_root).
router.use('/evidence-export', authenticateToken, requireBuyerRole, requireEvidenceRole);

// ── 파일 위치 (읽기용 안전 경로) ──
const UPLOAD_ROOT = '/var/www';
const SAFE_BASES = ['attachments', 'receipts'].map(d => path.join(UPLOAD_ROOT, 'uploads', d));
const OK_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'zip'];
const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip',
};
let realBases = null;
async function bases() {
  if (realBases) return realBases;
  const out = [];
  for (const b of SAFE_BASES) { try { out.push(await fs.promises.realpath(b)); } catch (_) { /* 폴더 없음 */ } }
  realBases = out;
  return out;
}

/**
 * DB 주소 → { ok, path, size, ext }. 업로드 폴더 밖·없음·이상한 주소 = ok:false.
 * data:·http(s): 주소는 서버가 받아 오지 않는다(SSRF 없음).
 */
async function resolveFile(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('/uploads/')) return { ok: false };
  const clean = url.split('?')[0].split('#')[0];
  let decoded;
  try { decoded = decodeURIComponent(clean); } catch (_) { decoded = clean; }
  const candidates = [...new Set([clean, decoded])];
  const allowed = await bases();
  for (const c of candidates) {
    const abs = path.resolve(UPLOAD_ROOT, '.' + c);
    try {
      const real = await fs.promises.realpath(abs);
      if (!allowed.some(b => real.startsWith(b + path.sep))) {
        console.warn('[evidence-export] path outside uploads refused');
        return { ok: false };
      }
      const st = await fs.promises.stat(real);
      if (!st.isFile()) return { ok: false };
      const ext = path.extname(real).slice(1).toLowerCase();
      if (!OK_EXT.includes(ext)) return { ok: false };
      return { ok: true, path: real, size: st.size, ext };
    } catch (_) { /* 다음 후보 */ }
  }
  return { ok: false };
}

function badRequest(res, message) { return res.status(400).json({ success: false, message }); }

async function entityInfo(entity) {
  const table = { restaurant: 'restaurants', brand: 'brands', foodcourt: 'foodcourts' }[entity.type];
  const cols = entity.type === 'restaurant' ? 'id, name, currency, operation_settings' : 'id, name, currency';
  const [row] = await sequelize.query(`SELECT ${cols} FROM ${table} WHERE id = :id`, { replacements: { id: entity.id }, type: QueryTypes.SELECT });
  let settings = row && row.operation_settings;
  if (typeof settings === 'string') { try { settings = JSON.parse(settings); } catch (_) { settings = null; } }
  let tz = settings && settings.timeZone;
  if (!tz) {
    const { getSiteTimezone } = require('../utils/dateTimeHelper');
    tz = await getSiteTimezone();
  }
  return { type: entity.type, id: entity.id, name: (row && row.name) || '', currency: String((row && row.currency) || 'MYR').toUpperCase(), time_zone: tz };
}

function shiftYmd(ymd, days) {
  const d = new Date(Date.parse(ymd + 'T00:00:00Z') + days * 86400000);
  return d.toISOString().slice(0, 10);
}

const PO_COLS = `po.id AS po_id, po.po_number, po.seller_type, po.seller_entity_id, po.status, po.payment_status, po.payment_method,
  po.paid_at, po.received_at, po.invoice_date, po.receipt_uploaded_at, po.external_invoice_uploaded_at,
  po.total_amount, po.invoice_total, po.returned_amount, po.invoice_reconciled_at, po.currency, po.invoice_number,
  po.reimbursed_at, po.receipt_url, po.receipt_filename, po.external_invoice_url, po.external_invoice_filename,
  pb.full_name AS paid_by_name, pb.username AS paid_by_username,
  cm.amount AS cash_movement_amount`;

async function loadRows(kind, entity, start, end) {
  // 시간대는 SQL 에서 계산하지 않는다 — 앞뒤 하루씩 넓혀 가져와 JS 에서 매장 날짜로 거른다(§7).
  const from = shiftYmd(start, -1) + ' 00:00:00';
  const to = shiftYmd(end, 2) + ' 00:00:00';
  const rep = { t: entity.type, id: entity.id, from, to, s: start, e: end };
  if (kind === 'receipt') {
    return sequelize.query(
      `SELECT ${PO_COLS}, up.full_name AS uploaded_by_name, up.username AS uploaded_by_username
         FROM purchase_orders po
         LEFT JOIN users pb ON pb.id = po.paid_by_user_id
         LEFT JOIN users up ON up.id = po.receipt_uploaded_by_user_id
         LEFT JOIN cash_movements cm ON cm.id = po.cash_movement_id
        WHERE po.entity_type = :t AND po.entity_id = :id AND po.deleted_at IS NULL
          AND po.receipt_url IS NOT NULL AND po.receipt_url <> ''
          AND po.payment_status IN ('paid','refunded')
          AND COALESCE(po.paid_at, po.receipt_uploaded_at) >= :from AND COALESCE(po.paid_at, po.receipt_uploaded_at) < :to
        ORDER BY po.id`,
      { replacements: rep, type: QueryTypes.SELECT });
  }
  return sequelize.query(
    `SELECT ${PO_COLS}, up.full_name AS uploaded_by_name, up.username AS uploaded_by_username
       FROM purchase_orders po
       LEFT JOIN users pb ON pb.id = po.paid_by_user_id
       LEFT JOIN users up ON up.id = po.external_invoice_uploaded_by_user_id
       LEFT JOIN cash_movements cm ON cm.id = po.cash_movement_id
      WHERE po.entity_type = :t AND po.entity_id = :id AND po.deleted_at IS NULL
        AND po.external_invoice_url IS NOT NULL AND po.external_invoice_url <> ''
        AND ( (po.invoice_date BETWEEN :s AND :e)
           OR (po.invoice_date IS NULL AND COALESCE(po.received_at, po.external_invoice_uploaded_at) >= :from
               AND COALESCE(po.received_at, po.external_invoice_uploaded_at) < :to) )
      ORDER BY po.id`,
    { replacements: rep, type: QueryTypes.SELECT });
}

async function loadMissingEvidence(entity, start, end) {
  const rep = { t: entity.type, id: entity.id, from: shiftYmd(start, -1) + ' 00:00:00', to: shiftYmd(end, 2) + ' 00:00:00' };
  return sequelize.query(
    `SELECT po.id AS po_id, po.po_number, po.seller_type, po.seller_entity_id, po.payment_method, po.paid_at, po.reimbursed_at,
            po.total_amount, po.invoice_total, po.returned_amount, po.invoice_reconciled_at
       FROM purchase_orders po
      WHERE po.entity_type = :t AND po.entity_id = :id AND po.deleted_at IS NULL
        AND po.payment_status = 'paid' AND po.payment_method IN ('cash','personal')
        AND (po.receipt_url IS NULL OR po.receipt_url = '')
        AND po.paid_at >= :from AND po.paid_at < :to
      ORDER BY po.id`,
    { replacements: rep, type: QueryTypes.SELECT });
}

async function attachSellers(rows) {
  if (!rows.length) return;
  const map = await resolveSellers(rows.map(r => ({ seller_type: r.seller_type, seller_entity_id: r.seller_entity_id })));
  for (const r of rows) {
    r.seller_name = getSellerName(map, r.seller_type, r.seller_entity_id) || '';
    r.is_external = isExternalSeller(map, r.seller_type, r.seller_entity_id);
  }
}

function parseCommon(req) {
  const kind = String(req.query.kind || '');
  if (!KINDS.includes(kind)) return { error: 'kind must be receipt or invoice' };
  return { kind };
}

// GET /api/evidence-export/manifest
router.get('/evidence-export/manifest', async (req, res) => {
  try {
    const c = parseCommon(req);
    if (c.error) return badRequest(res, c.error);
    const { start, end } = req.query;
    if (!isYmd(start) || !isYmd(end)) return badRequest(res, 'start and end must be YYYY-MM-DD');
    if (start > end) return badRequest(res, 'start must be on or before end');
    if (daysBetween(start, end) > MAX_DAYS) return res.status(400).json({ success: false, code: 'PERIOD_TOO_LONG', message: `Period must be ${MAX_DAYS} days or less` });
    const pay = req.query.pay == null || req.query.pay === '' ? 'all' : String(req.query.pay);
    if (!['all', 'paid', 'unpaid'].includes(pay)) return badRequest(res, 'pay must be all, paid or unpaid');
    const lang = req.query.lang == null || req.query.lang === '' ? 'en' : String(req.query.lang);
    if (!LANGS.includes(lang)) return badRequest(res, 'lang must be en, ko, zh or ms');

    const entity = await entityInfo(req.buyerEntity);
    const raw = await loadRows(c.kind, req.buyerEntity, start, end);
    await attachSellers(raw);
    for (const r of raw) {
      r.url = c.kind === 'receipt' ? r.receipt_url : r.external_invoice_url;
      r.original_filename = c.kind === 'receipt' ? r.receipt_filename : r.external_invoice_filename;
      r.paid_by_name = r.paid_by_name || r.paid_by_username || null;
      r.uploaded_by_name = r.uploaded_by_name || r.uploaded_by_username || null;
    }
    // 파일 상태 — 같은 주소는 한 번만 본다
    const fileCache = new Map();
    for (const r of raw) {
      if (!fileCache.has(r.url)) {
        const f = await resolveFile(r.url);
        fileCache.set(r.url, f.ok ? { ok: true, size: f.size, ext: f.ext } : { ok: false, size: 0, ext: null });
      }
      r.file = fileCache.get(r.url);
    }
    let missingEvidenceRows = [];
    if (c.kind === 'receipt') {
      missingEvidenceRows = await loadMissingEvidence(req.buyerEntity, start, end);
      await attachSellers(missingEvidenceRows);
    }

    const bundle = buildBundle({
      kind: c.kind, start, end, timeZone: entity.time_zone, lang, pay, entity,
      rows: raw, missingEvidenceRows, generatedAt: new Date(),
    });
    return res.json({
      success: true,
      data: { entity, period: { start, end }, kind: c.kind, pay, lang, generated_at: new Date().toISOString(), ...bundle },
    });
  } catch (err) {
    console.error('evidence-export manifest error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to build evidence list' });
  }
});

// GET /api/evidence-export/file — 내 발주의 파일 하나
router.get('/evidence-export/file', async (req, res) => {
  try {
    const c = parseCommon(req);
    if (c.error) return badRequest(res, c.error);
    const poId = parseInt(req.query.po_id, 10);
    if (!Number.isFinite(poId) || poId <= 0 || String(poId) !== String(req.query.po_id)) return badRequest(res, 'po_id required');
    const col = c.kind === 'receipt' ? 'receipt_url' : 'external_invoice_url';
    const [po] = await sequelize.query(
      `SELECT ${col} AS url FROM purchase_orders
        WHERE id = :id AND entity_type = :t AND entity_id = :eid AND deleted_at IS NULL`,
      { replacements: { id: poId, t: req.buyerEntity.type, eid: req.buyerEntity.id }, type: QueryTypes.SELECT });
    // 남의 발주·없는 발주·파일 없음 = 모두 404 (있는지도 알리지 않음)
    if (!po || !po.url) return res.status(404).json({ success: false, message: 'Not found' });
    const f = await resolveFile(po.url);
    if (!f.ok) return res.status(404).json({ success: false, message: 'Not found' });
    res.setHeader('Content-Type', MIME[f.ext] || 'application/octet-stream');
    res.setHeader('Content-Length', String(f.size));
    res.setHeader('Content-Disposition', `attachment; filename="po-${poId}-${c.kind}.${f.ext}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    const stream = fs.createReadStream(f.path);
    stream.on('error', () => { if (!res.headersSent) res.status(404).end(); else res.destroy(); });
    return stream.pipe(res);
  } catch (err) {
    console.error('evidence-export file error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to read file' });
  }
});

module.exports = router;
module.exports._test = { resolveFile };
