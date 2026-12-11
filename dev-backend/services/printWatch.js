/**
 * printWatch — 인쇄 지킴이 판정 + 발견 기록 (2026-11-13 · 설계 .claude/fable-design-20261113-print-monitoring.md §3).
 *
 * Irene «다시 프린터 사용에 문제 생기는 것에 대해 로그 심어서 파악하고 우리가 알아서 체크할 수 없어?»
 *
 * - evaluate({ now, restaurantIds? })  : DB 를 읽어 매장별 발견 목록을 돌려준다(쓰기 없음 — report --dry-run 도 이것).
 * - runWatch({ now })                  : evaluate + print_watch_findings 열기·갱신·풀기 + 오래된 기록 정리.
 *   정기 작업(printWatchScheduler · 매시 7분 · 주인 프로세스만)과 health-check 가 now 를 넣어 부른다.
 *
 * 인쇄 동작 무접촉 — 🔒 보호 파일을 읽지도 부르지도 않는다. 기존 진단(S1~S8)·fleet 판정식도 그대로.
 */
const { Op, QueryTypes } = require('sequelize');
const { findPrinterSetupGaps } = require('../utils/printerSetupGaps');

// 결함 있는 옛 앱 기준판 — 새 앱을 낼 때 같이 올린다(docs/PRINT_SELF_DIAGNOSE_DESIGN.md «인쇄 지킴이» 절).
const MIN_APP_VERSION = { 'android-app': '0.4.1' };

const H = 3600 * 1000;
const RULE_CODES = ['setup_gap', 'print_failures', 'unprinted_orders', 'multi_auto_print', 'old_app', 'settings_blocked', 'no_success_signal'];
// 성공 신호 없음(2026-12-06 · .claude/fable-design-20261206-print-success-log.md §3-2) — 24시간 주문 이만큼 이상인데 «찍었다» 0
const NO_SUCCESS_MIN_ORDERS = 5;
// 집계 장치 고장 판정(§3-3) — 전 매장 주문 이만큼 이상인데 건수표 24시간 합 0
const COLLECTOR_DOWN_MIN_ORDERS = 20;
const SIGNAL_KINDS = ['confirmed', 'retry', 'backlog_skip', 'app_ok', 'app_fail'];

function emptySignals() {
  return { orders: 0, confirmed: 0, retry: 0, backlog_skip: 0, app_ok: 0, app_fail: 0, still_waiting: 0, last_ok_at: null };
}

function cmpVersion(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// 진단 S1(routes/print-diagnostics.js master_gate)과 같은 식
function kitchenAutoOn(ps) {
  const kp = (ps && ps.kitchenPrinter) || {};
  const ws = Array.isArray(ps && ps.workstations) ? ps.workstations : [];
  return !!((kp.enabled && kp.autoPrint) || ws.some((w) => w && w.kitchenPrinter && w.kitchenPrinter.enabled && w.kitchenPrinter.autoPrint));
}

/**
 * 순수 판정 — 한 매장의 재료를 받아 발견 목록. (테스트가 DB 없이 부른다)
 * input: { ps, activeStations, failures:[{reason_code,intended_printer,n}], unprinted:{count,orders[]},
 *          autoDevices:[{label,platform,app_version}], appDevices:[{label,platform,app_version}], blocked:n }
 */
function judge(input) {
  const out = [];
  const gaps = findPrinterSetupGaps(input.ps, input.ps && input.ps.printerMode, input.activeStations || null);
  if (gaps.length) {
    out.push({ code: 'setup_gap', severity: 'critical', evidence: {
      basis: 'store_settings',
      kitchens: gaps.map((g) => (g.kind === 'station' ? g.name : 'Kitchen printer')),
    } });
  }
  const fails = (input.failures || []).reduce((s, f) => s + Number(f.n || 0), 0);
  const sig = input.signals || null;
  if (fails > 0) {
    // 심각도 기준(1~4 warn · 5+ critical)은 그대로 — 성공 수는 옆에 붙이기만(§3-1)
    out.push({ code: 'print_failures', severity: fails >= 5 ? 'critical' : 'warn', evidence: {
      count: fails,
      top: (input.failures || []).slice(0, 5).map((f) => ({ reason: f.reason_code || '-', printer: f.intended_printer || '-', n: Number(f.n) })),
      ...(sig ? { signals: sig } : {}),
    } });
  }
  // 성공 신호 없음(§3-2): 자동 인쇄 켜짐 · 24시간 주문 5건+ · «찍었다»(confirmed+app_ok) 0.
  // 집계가 켜진 지 24시간 안 됐거나(countsMature=false) 집계 장치 자체가 0 이면(collectorDown) 건너뜀.
  if (sig && input.countsMature && !input.collectorDown && kitchenAutoOn(input.ps)
      && Number(sig.orders) >= NO_SUCCESS_MIN_ORDERS && Number(sig.confirmed) + Number(sig.app_ok) === 0) {
    out.push({ code: 'no_success_signal', severity: 'warn', evidence: { signals: sig } });
  }
  if (kitchenAutoOn(input.ps) && input.unprinted && input.unprinted.count > 0) {
    out.push({ code: 'unprinted_orders', severity: 'critical', evidence: {
      count: input.unprinted.count, orders: (input.unprinted.orders || []).slice(0, 5),
    } });
  }
  if ((input.autoDevices || []).length >= 2) {
    out.push({ code: 'multi_auto_print', severity: 'warn', evidence: {
      count: input.autoDevices.length,
      devices: input.autoDevices.slice(0, 8).map((d) => `${d.label || d.platform || '?'}${d.app_version ? ' ' + d.app_version : ''}`),
    } });
  }
  const old = (input.appDevices || []).filter((d) => MIN_APP_VERSION[d.platform] && d.app_version && cmpVersion(d.app_version, MIN_APP_VERSION[d.platform]) < 0);
  if (old.length) {
    out.push({ code: 'old_app', severity: 'warn', evidence: {
      devices: old.map((d) => `${d.label || d.platform} ${d.app_version}`), min: old.map((d) => MIN_APP_VERSION[d.platform])[0],
    } });
  }
  if (Number(input.blocked || 0) >= 3) {
    out.push({ code: 'settings_blocked', severity: 'info', evidence: { count: Number(input.blocked) } });
  }
  return out;
}

/**
 * 성공·실패 신호(§3 공통 재료) — 매장별 지난 24시간.
 * 돌려줌: { byRid: Map(rid → signals), mature: 건수표가 24시간 넘게 쌓였나, totals: { orders, counts } }
 * still_waiting 은 여기서 안 채운다(지킴이는 unprinted 로 따로 넣음).
 */
async function loadSignals(rids, now = new Date()) {
  const { sequelize } = require('../config/database');
  const q = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  const d24 = new Date(now.getTime() - 24 * H);
  const byRid = new Map();
  const totals = { orders: 0, counts: 0 };
  if (!rids || !rids.length) return { byRid, mature: false, totals };
  for (const rid of rids) byRid.set(Number(rid), emptySignals());
  const counts = await q(
    `SELECT restaurant_id, kind, SUM(n) n, MAX(last_at) last_at FROM print_hourly_counts
     WHERE restaurant_id IN (:rids) AND hour_start >= :h24 GROUP BY restaurant_id, kind`,
    { rids, h24: new Date(d24.getTime() - (d24.getTime() % H)) });
  const orders = await q(
    `SELECT restaurant_id, COUNT(*) n FROM orders WHERE restaurant_id IN (:rids)
     AND (is_deleted = 0 OR is_deleted IS NULL) AND COALESCE(print_needed_at, createdAt) >= :d24
     GROUP BY restaurant_id`, { rids, d24 });
  const oldest = await q('SELECT MIN(hour_start) h FROM print_hourly_counts');
  const mature = !!(oldest[0] && oldest[0].h && new Date(oldest[0].h).getTime() <= d24.getTime());
  for (const c of counts) {
    const s = byRid.get(Number(c.restaurant_id));
    if (!s || !SIGNAL_KINDS.includes(c.kind)) continue;
    s[c.kind] = Number(c.n) || 0;
    totals.counts += s[c.kind];
    if ((c.kind === 'confirmed' || c.kind === 'app_ok') && c.last_at && Number(c.n) > 0) {
      const t = new Date(c.last_at);
      if (!s.last_ok_at || t > new Date(s.last_ok_at)) s.last_ok_at = t.toISOString();
    }
  }
  for (const o of orders) {
    const s = byRid.get(Number(o.restaurant_id));
    if (s) { s.orders = Number(o.n) || 0; totals.orders += s.orders; }
  }
  return { byRid, mature, totals };
}

function isCollectorDown(totals) {
  return Number(totals.orders) >= COLLECTOR_DOWN_MIN_ORDERS && Number(totals.counts) === 0;
}

async function evaluate({ now = new Date(), restaurantIds = null, withMeta = false } = {}) {
  const { Restaurant } = require('../models');
  const { sequelize } = require('../config/database');
  const q = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
  const t = now.getTime();
  const d48 = new Date(t - 48 * H), d24 = new Date(t - 24 * H), d7 = new Date(t - 7 * 24 * H), m10 = new Date(t - 10 * 60 * 1000);

  let rids = restaurantIds;
  if (!rids) {
    const rows = await q(
      `SELECT DISTINCT restaurant_id AS rid FROM orders WHERE createdAt >= :d48 AND restaurant_id IS NOT NULL
       UNION SELECT DISTINCT restaurant_id FROM print_device_status WHERE last_report_at >= :d48`, { d48 });
    rids = rows.map((r) => r.rid).filter(Boolean);
  }
  const empty = { byRid: new Map(), mature: false, totals: { orders: 0, counts: 0 } };
  if (!rids.length) return withMeta ? { results: [], meta: { mature: false, totals: empty.totals, collectorDown: false } } : [];

  const restaurants = await Restaurant.findAll({ where: { id: { [Op.in]: rids } }, attributes: ['id', 'name', 'printer_settings', 'is_demo', 'is_test'] });
  const realRows = await q('SELECT id, is_real_customer FROM restaurants WHERE id IN (:rids)', { rids }).catch(() => []);
  const real = new Map(realRows.map((r) => [r.id, !!r.is_real_customer]));

  const stations = await q('SELECT id, restaurant_id, name FROM kitchen_stations WHERE restaurant_id IN (:rids) AND is_active = 1', { rids });
  const failures = await q(
    `SELECT restaurant_id, reason_code, intended_printer, COUNT(*) n FROM print_events
     WHERE restaurant_id IN (:rids) AND outcome IN ('failed','fallback') AND created_at >= :d24
     GROUP BY restaurant_id, reason_code, intended_printer ORDER BY n DESC`, { rids, d24 });
  const blocked = await q(
    `SELECT restaurant_id, COUNT(*) n FROM print_events WHERE restaurant_id IN (:rids)
     AND reason_code = 'settings_write_blocked' AND created_at >= :d24 GROUP BY restaurant_id`, { rids, d24 });
  const unprinted = await q(
    `SELECT restaurant_id, order_number FROM orders WHERE restaurant_id IN (:rids) AND needs_print = 1
     AND (is_deleted = 0 OR is_deleted IS NULL)
     AND COALESCE(print_needed_at, createdAt) BETWEEN :d24 AND :m10 ORDER BY createdAt DESC`, { rids, d24, m10 });
  const devices = await q(
    `SELECT restaurant_id, label, platform, app_version, is_auto_print, last_report_at FROM print_device_status
     WHERE restaurant_id IN (:rids) AND last_report_at >= :d7`, { rids, d7 });

  const by = (rows) => { const m = new Map(); for (const r of rows) { if (!m.has(r.restaurant_id)) m.set(r.restaurant_id, []); m.get(r.restaurant_id).push(r); } return m; };
  const st = by(stations), fl = by(failures), un = by(unprinted), dv = by(devices);
  const bl = new Map(blocked.map((r) => [r.restaurant_id, Number(r.n)]));
  // 새 집계 읽기가 실패해도 기존 규칙(setup_gap·print_failures·unprinted_orders…)은 그 회차에 그대로 돈다
  // — signals 없이 판정(새 규칙만 건너뜀) + meta.signalsError 로 보고서 맨 위 한 줄 (Fable gate 보완 3).
  let sigs, signalsError = null;
  try { sigs = await module.exports.loadSignals(rids, now); } // exports 경유 — 시험이 «읽기 실패» 를 넣을 수 있게
  catch (e) {
    signalsError = (e && e.message) || 'signals failed';
    console.warn('[printWatch] signals failed — new rule skipped this run:', signalsError);
    sigs = null;
  }
  const collectorDown = sigs ? isCollectorDown(sigs.totals) : false;

  const sigOf = (rid, waiting) => (sigs ? { ...(sigs.byRid.get(rid) || emptySignals()), still_waiting: waiting } : null);
  const results = restaurants.map((r) => {
    const devs = dv.get(r.id) || [];
    const ups = un.get(r.id) || [];
    const findings = judge({
      ps: r.printer_settings || {},
      activeStations: st.get(r.id) || [],
      failures: fl.get(r.id) || [],
      unprinted: { count: ups.length, orders: ups.map((o) => o.order_number) },
      autoDevices: devs.filter((d) => d.is_auto_print && new Date(d.last_report_at) >= d24),
      appDevices: devs.filter((d) => /-app$/.test(d.platform || '')),
      blocked: bl.get(r.id) || 0,
      signals: sigOf(r.id, ups.length),
      countsMature: !!(sigs && sigs.mature),
      collectorDown,
    });
    const demo = real.has(r.id) ? !real.get(r.id) : !!(r.is_demo || r.is_test);
    return { restaurant_id: r.id, name: r.name, demo, findings, signals: sigOf(r.id, ups.length) };
  });
  return withMeta ? { results, meta: { mature: !!(sigs && sigs.mature), totals: sigs ? sigs.totals : { orders: 0, counts: 0 }, collectorDown, signalsError } } : results;
}

async function runWatch({ now = new Date(), restaurantIds = null, cleanup = true } = {}) {
  const { PrintWatchFinding, PrintEvent } = require('../models');
  const results = await evaluate({ now, restaurantIds });
  const stats = { restaurants: results.length, opened: 0, updated: 0, resolved: 0, cleaned_events: 0, cleaned_findings: 0 };
  for (const r of results) {
    const open = await PrintWatchFinding.findAll({ where: { restaurant_id: r.restaurant_id, status: 'open' } });
    const openByCode = new Map(open.map((f) => [f.code, f]));
    for (const f of r.findings) {
      const evidence = { ...f.evidence, name: r.name, demo: r.demo };
      const ex = openByCode.get(f.code);
      if (ex) {
        await ex.update({ severity: f.severity, evidence, last_seen_at: now, seen_count: ex.seen_count + 1 });
        openByCode.delete(f.code);
        stats.updated++;
      } else {
        await PrintWatchFinding.create({ restaurant_id: r.restaurant_id, code: f.code, severity: f.severity, status: 'open', evidence, first_seen_at: now, last_seen_at: now, seen_count: 1 });
        stats.opened++;
      }
    }
    for (const left of openByCode.values()) {
      await left.update({ status: 'resolved', resolved_at: now });
      stats.resolved++;
    }
  }
  if (cleanup) {
    stats.cleaned_events = await PrintEvent.destroy({ where: { created_at: { [Op.lt]: new Date(now.getTime() - 60 * 24 * H) } }, limit: 5000 }).catch(() => 0);
    // 건수표 60일 보관(§2-1) — 기본키가 (매장, 시간, 종류)라 hour_start 범위 삭제
    const { PrintHourlyCount } = require('../models');
    stats.cleaned_counts = await PrintHourlyCount.destroy({ where: { hour_start: { [Op.lt]: new Date(now.getTime() - 60 * 24 * H) } }, limit: 5000 }).catch(() => 0);
    stats.cleaned_findings = await PrintWatchFinding.destroy({ where: { status: 'resolved', resolved_at: { [Op.lt]: new Date(now.getTime() - 90 * 24 * H) } }, limit: 5000 }).catch(() => 0);
  }
  return stats;
}

module.exports = { evaluate, runWatch, judge, cmpVersion, kitchenAutoOn, loadSignals, isCollectorDown, emptySignals, MIN_APP_VERSION, RULE_CODES, NO_SUCCESS_MIN_ORDERS, COLLECTOR_DOWN_MIN_ORDERS };
