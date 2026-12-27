#!/usr/bin/env node
/**
 * GHL 인증 시험 길 검사 — 개발서버 + 목 단말기로 22케이스를 돌리고 엑셀까지 대조한다 (설계 .claude/fable-design-20261227-ghl-uat.md §7).
 *   node scripts/check-terminal-uat.js [--template <양식.xlsx> --out <결과.xlsx>]
 * 데모 매장 38 설정·시험 행은 끝나면 원복한다. 운영에서는 실행되지 않는다.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
if (process.env.NODE_ENV === 'production') { console.error('개발 전용'); process.exit(2); }
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { Restaurant, User, Order, TerminalTransaction, KioskDevice } = require('../models');
const crypto = require('crypto');
const KIOSK_TOKEN = crypto.randomBytes(32).toString('base64url');
const { respond, responseFrame } = require('./mock-ghl-terminal');
const ecr = require('../utils/ghlEcr');
const { buildReport, MAIN } = require('../utils/ghlUatReport');
const BASE = `http://localhost:${process.env.PORT || 3001}/api/terminal`;
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

let bad = 0;
const check = (name, ok, got = '') => { if (!ok) bad += 1; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${typeof got === 'string' ? got : JSON.stringify(got).slice(0, 200)}`}`); };
const call = async (method, p, body, headers = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { s: r.status, b: await r.json().catch(() => null) };
};
const sign = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '10m' })}` });

(async () => {
  const rest = await Restaurant.findOne({ where: { id: 38, is_demo: true } });
  const ra = await User.findOne({ where: { role: 'Restaurant Admin', restaurant_id: 38, is_active: true } });
  const sa = await User.findOne({ where: { role: 'System Admin', is_active: true } });
  const real = await Restaurant.findOne({ where: { is_demo: false, is_test: false } });
  if (!rest || !ra || !sa || !real) throw new Error('데모 매장·계정 준비 안 됨');
  const maxBefore = (await TerminalTransaction.max('id')) || 0;
  const keep = {}; let order = null; let plainId = null; let kiosk = null;
  const setTerminal = async (r, on) => {
    if (!(r.id in keep)) {
      keep[r.id] = r.getDataValue('payment_settings');
      fs.writeFileSync(path.join(process.env.CLAUDE_JOB_DIR ? `${process.env.CLAUDE_JOB_DIR}/tmp` : require('os').tmpdir(), `check-terminal-uat-ps-${r.id}.json`), String(keep[r.id]));
    }
    const ps = JSON.parse(typeof keep[r.id] === 'string' ? keep[r.id] || '{}' : JSON.stringify(keep[r.id] || {}));
    ps.card = { ...(ps.card || {}), terminal: { enabled: on, provider: 'ghl_ecr', host: '127.0.0.1', port: 33898, transport: 'http-hex', duitnow: true } };
    await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = :id', { replacements: { v: JSON.stringify(ps), id: r.id } });
  };
  const A = sign(ra);
  const answer = async (job, scenario = 'approve') => {
    const hex = respond(job.request_hex, scenario);
    return call('POST', `/transactions/${job.id}/response`, hex ? { response_hex: hex } : { error: 'TIMEOUT' }, A);
  };
  const go = async (p, body, scenario) => {
    const c = await call('POST', p, body, A);
    if (c.s !== 201) return { s: c.s, code: c.b?.code, d: null };
    const r = await answer(c.b.data, scenario);
    return { s: c.s, id: c.b.data.id, req: c.b.data.request_hex, d: r.b?.data, rs: r.s };
  };
  const sale = (tc, scenario, extra = {}) => go('/uat/sale', { restaurant_id: 38, case: tc, amount: '1.00', ...extra }, scenario);
  const act = (id, what, tc, extra = {}, scenario) => go(`/uat/transactions/${id}/${what}`, { case: tc, ...extra }, scenario);
  const row = async (id) => (await TerminalTransaction.findByPk(id)).get({ plain: true });

  try {
    console.log('문(권한)');
    await setTerminal(rest, false);
    check('단말기 꺼진 데모 매장 403', (await call('POST', '/uat/sale', { restaurant_id: 38, case: '1.1', amount: '1.00' }, A)).s === 403);
    await setTerminal(rest, true); await setTerminal(real, true);
    check('익명 401', (await call('POST', '/uat/sale', { restaurant_id: 38, case: '1.1', amount: '1.00' })).s === 401);
    let r = await call('POST', '/uat/sale', { restaurant_id: real.id, case: '1.1', amount: '1.00' }, sign(sa));
    check('실매장(단말기 켜짐) System Admin 도 403', r.s === 403 && r.b?.code === 'UAT_FORBIDDEN', r);
    check('실매장 정산 403', (await call('POST', '/uat/settlement', { restaurant_id: real.id, case: '9.1' }, sign(sa))).s === 403);
    check('다른 매장 관리자 403', (await call('POST', '/uat/sale', { restaurant_id: real.id, case: '1.1', amount: '1.00' }, A)).s === 403);
    r = await call('GET', `/config?restaurant_id=${real.id}`, null, sign(sa)); check('실매장 config.uat=false', r.b?.data?.uat === false, r);
    r = await call('GET', '/config?restaurant_id=38', null, A); check('데모 config.uat=true', r.b?.data?.uat === true, r);
    check('없는 케이스 400', (await sale('9.9')).s === 400);
    check('RM10 초과 400', (await sale('1.1', 'approve', { amount: '10.01' })).code === 'AMOUNT_LIMIT');

    console.log('22케이스');
    const s11 = await sale('1.1'); check('1.1 승인', s11.d?.status === 'approved', s11);
    const v12 = await act(s11.id, 'void', '1.2'); check('1.2 Void → 부모 voided', v12.d?.parent?.status === 'voided', v12);
    const before = await row(s11.id);
    const v83 = await act(s11.id, 'void', '8.3'); check('8.3 다시 Void → 단말기 C5 · 부모 그대로', v83.d?.status_code === 'C5' && JSON.stringify(await row(s11.id)) === JSON.stringify(before), v83);
    r = await call('POST', `/transactions/${s11.id}/void`, {}, A); check('제품 Void 는 여전히 409 ALREADY_VOIDED', r.s === 409 && r.b?.code === 'ALREADY_VOIDED', r);
    const s21 = await sale('2.1'); await act(s21.id, 'void', '2.2');
    const d5 = await sale('3.1', 'debit-needs-account'); check('3.1 D007 없이 → D5', d5.d?.status_code === 'D5', d5);
    const s31 = await sale('3.1', 'debit-needs-account', { account_type: 'saving' }); check('3.1 Saving → MyDebit 승인', s31.d?.card_type === 'debit', s31);
    await act(s31.id, 'void', '3.2');
    const s41 = await sale('4.1', 'approve-tng'); check('4.1 지갑', s41.d?.tender_method === 'ewallet', s41); await act(s41.id, 'void', '4.2');
    const s51 = await sale('5.1', 'approve', { product: 'duitnow' }); check('5.1 보류(EA)', s51.d?.status === 'pending', s51);
    const cs = await go(`/transactions/${s51.id}/check-status`, {}); check('5.1 자동 조회 → 승인 · 번호 물려받음', cs.d?.parent?.status === 'approved' && (await row(cs.id)).device_label.startsWith('uat#5.1 '), cs);
    const b51 = await row(s51.id);
    const q52 = await act(s51.id, 'query', '5.2'); check('5.2 승인된 것 조회 00 · 부모 칸 그대로', q52.d?.status === 'approved' && JSON.stringify(await row(s51.id)) === JSON.stringify(b51), q52);
    const a5 = await act(s51.id, 'query', '5.2', { kind: 'inquiry' }); check('예비 A5 조회 · 부모 그대로', a5.d?.command === 'inquiry' && a5.d?.status === 'approved' && JSON.stringify(await row(s51.id)) === JSON.stringify(b51), a5);
    // 승인된 거래를 조회했는데 단말기가 «원래 거절(51)» 이라고 답해도 승인 기록은 덮이지 않는다(칸이 빈 응답)
    const odd = await call('POST', `/uat/transactions/${s51.id}/query`, { case: '5.2' }, A);
    await call('POST', `/transactions/${odd.b.data.id}/response`, { response_hex: ecr.bufToHex(responseFrame(ecr.CMD.checkStatus, '00', [[ecr.TAG.originalResponseCode, '51']])) }, A);
    check('승인된 것의 조회가 거절로 와도 부모 그대로', JSON.stringify(await row(s51.id)) === JSON.stringify(b51), (await row(s51.id)).status);
    await act(s51.id, 'query', '5.2');
    const s53 = await sale('5.3', 'approve', { product: 'duitnow' });
    const q54 = await act(s53.id, 'query', '5.4'); check('5.3 보류 → 5.4 조회로 승인', s53.d?.status === 'pending' && q54.d?.parent?.status === 'approved', q54);
    const v55a = await act(s51.id, 'void', '5.5'); const v55b = await act(s53.id, 'void', '5.5');
    check('5.5 두 건 Void', v55a.d?.parent?.status === 'voided' && v55b.d?.parent?.status === 'voided', [v55a, v55b]);
    check('6.1 단말기 취소', (await sale('6.1', 'cancel')).d?.status === 'cancelled');
    const p71 = await go('/uat/preauth', { restaurant_id: 38, case: '7.1', amount: '1.00' }); check('7.1 선승인', p71.d?.status === 'approved' && !!p71.d?.txn_ref, p71);
    const c72 = await act(p71.id, 'completion', '7.2'); check('7.2 매입(D017 만)', c72.d?.status === 'approved' && c72.req.slice(12, 14) === 'E5', c72);
    check('7.2 두 번째 매입 409', (await act(p71.id, 'completion', '7.2')).code === 'ALREADY_COMPLETED');
    check('선승인은 판매 Void 길로 못 감 409', (await act(p71.id, 'void', '1.2')).s === 409);
    check('8.1 카드 미지원', (await sale('8.1', 'unsupported')).d?.status_code === 'C1');
    check('8.2', (await sale('8.2', 'cancel')).d?.status_code === 'C7');
    const s84 = await sale('8.4', 'approve', { product: 'duitnow' }); for (let i = 0; i < 3; i += 1) await go(`/transactions/${s84.id}/check-status`, {});
    const s85 = await sale('8.5', 'timeout'); const e6 = await act(s85.id, 'reprint', '8.5'); check('8.5 끊긴 판매 → Reprint 로 복구', s85.d?.status === 'timeout' && e6.d?.parent?.status === 'approved', e6);
    const st = await go('/uat/settlement', { restaurant_id: 38, case: '9.1' }); check('9.1 정산', st.d?.status === 'approved' && st.req === '02000C010B01A30000006A0E03', st);
    const st2 = await go('/uat/settlement', { restaurant_id: 38, case: '9.1' }, 'settle-empty'); check('정산할 것 없음 CB → 승인 아님', st2.d?.status === 'declined', st2);

    console.log('시험 원본·문 추가(Fable 검증 조건)');
    // 서버가 못 받아들이는 응답(금액 없는 승인) → 422 → 화면이 원본을 붙여 다시 올린다 → 원본이 남아야 엑셀에 실린다
    const odd7 = await call('POST', '/uat/preauth', { restaurant_id: 38, case: '7.1', amount: '1.00' }, A);
    const noAmt = ecr.bufToHex(responseFrame(ecr.CMD.preauth, '00', [[ecr.TAG.approvalCode, '123456']]));
    const r422 = await call('POST', `/transactions/${odd7.b.data.id}/response`, { response_hex: noAmt }, A);
    await call('POST', `/transactions/${odd7.b.data.id}/response`, { error: 'BAD_RESPONSE', raw_hex: noAmt }, A);
    check('거절된 응답(422)의 원본이 남는다', r422.s === 422 && (await row(odd7.b.data.id)).response_hex === noAmt, r422);
    await TerminalTransaction.destroy({ where: { id: odd7.b.data.id } });
    // 정산 응답에 금액 칸이 와도 받아들인다(정산은 다시 할 수 없다)
    const stJob = await call('POST', '/uat/settlement', { restaurant_id: 38, case: '9.1' }, A);
    const withAmt = ecr.bufToHex(responseFrame(ecr.CMD.settlement, '00', [[ecr.TAG.amount, ecr.encodeAmount('5.00')]]));
    const stR = await call('POST', `/transactions/${stJob.b.data.id}/response`, { response_hex: withAmt }, A);
    check('정산 응답에 금액이 와도 422 아님', stR.s === 200, stR);
    await TerminalTransaction.destroy({ where: { id: stJob.b.data.id } });
    kiosk = await KioskDevice.create({ restaurant_id: 38, name: '__CHK_UAT_KIOSK__', status: 'active', token_hash: crypto.createHash('sha256').update(KIOSK_TOKEN).digest('hex') });
    for (const [m, p, b] of [['POST', '/uat/sale', { restaurant_id: 38, case: '1.1', amount: '1.00' }], ['GET', '/uat/transactions?restaurant_id=38', null], ['POST', '/uat/settlement', { restaurant_id: 38, case: '9.1' }]]) {
      const k = await call(m, p, b, { 'X-Kiosk-Token': KIOSK_TOKEN }); check(`키오스크 ${m} ${p.split('?')[0]} 403`, k.s === 403, k);
    }
    const staff = await User.findOne({ where: { role: 'Staff', restaurant_id: 38, is_active: true } });
    const sf = await call('POST', '/uat/sale', { restaurant_id: 38, case: '1.1', amount: '1.00' }, sign(staff)); check('데모 매장 직원 403', sf.s === 403, sf);

    console.log('안 바뀐 것');
    const plain = await call('POST', '/transactions', { restaurant_id: 38, amount: '1.00', account_type: 'saving' }, A);
    plainId = plain.b?.data?.id;
    check('일반 판매는 account_type 무시', plain.s === 201 && !plain.b.data.request_hex.includes('D007'), plain);
    check('일반 판매 행은 시험 길에서 404', (await act(plain.b.data.id, 'void', '1.2')).s === 404);
    order = await Order.create({ restaurant_id: 38, customer_name: '__CHK_UAT__', order_type: 'dine_in', status: 'pending', total_amount: 1, order_items: [{ id: 'u1', name: 'UAT', quantity: 1, price: 1 }] });
    const so = await sale('1.1'); await TerminalTransaction.update({ order_id: order.id }, { where: { id: so.id } });
    check('주문에 붙은 결제는 409 HAS_ORDER', (await act(so.id, 'void', '1.2')).code === 'HAS_ORDER');
    await TerminalTransaction.destroy({ where: { id: so.id } });

    console.log('보고서');
    const list = await call('GET', '/uat/transactions?restaurant_id=38', null, A);
    check('목록에 케이스 번호 · 원문 hex 없음', list.b?.data?.length > 25 && list.b.data.every((x) => x.test_case && !x.request_hex), list.s);
    const rows = (await TerminalTransaction.findAll({ where: { id: { [Op.gt]: maxBefore }, device_label: { [Op.like]: 'uat#%' } } })).map((x) => x.get({ plain: true }));
    const rep = buildReport(rows);
    check('22케이스 다 참', Object.keys(rep.cases).length === Object.keys(MAIN).length && !rep.missing.length, rep.missing);
    check('기대와 다름 = 6.1 뿐', rep.different.length === 1 && rep.different[0].startsWith('6.1'), rep.different);
    if (arg('--template')) {
      const out = arg('--out');
      console.log(execFileSync('node', [path.join(__dirname, 'ghl-uat-export.js'), '--dev', '--restaurant', '38', '--template', arg('--template'), '--out', out]).toString().split('\n').filter((l) => /파일|케이스/.test(l)).join('\n'));
      fs.writeFileSync(`${out}.expected.json`, JSON.stringify(rep));
    }
  } catch (e) { bad += 1; console.error('예외:', e); } finally {
    await TerminalTransaction.destroy({ where: { id: { [Op.gt]: maxBefore }, restaurant_id: [38, real.id], device_label: { [Op.like]: 'uat#%' } } });
    if (plainId) await TerminalTransaction.destroy({ where: { id: plainId } });
    if (kiosk) await KioskDevice.destroy({ where: { id: kiosk.id } });
    if (order) await Order.destroy({ where: { id: order.id }, force: true });
    for (const [id, v] of Object.entries(keep)) await sequelize.query('UPDATE restaurants SET payment_settings = :v WHERE id = :id', { replacements: { v, id } });
  }
  console.log(bad ? `실패 ${bad}` : '전부 통과');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
