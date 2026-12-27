/**
 * health-check 묶음 — GHL 카드단말기 신청 길 (설계 .claude/fable-design-20261227-ghl-apply-route.md §6-2)
 * 데모 매장 38. 만든 줄은 이름 «[check] card terminal …» 로 지우고 끝낸다. IP 는 X-Real-IP 로 시험마다 다르게(1시간 5건 한도).
 */
module.exports = function register({ test, request }) {
  const jwt = require('jsonwebtoken');
  const crypto = require('crypto');
  const { Op } = require('sequelize');
  const TAG = '[check] card terminal';
  const models = () => ({ ...require('../models'), ContactInquiry: require('../models/ContactInquiry') });
  const ip = () => ({ 'X-Real-IP': `10.${crypto.randomInt(1, 250)}.${crypto.randomInt(1, 250)}.${crypto.randomInt(1, 250)}` });
  const bearer = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '10m' })}` });
  const form = (extra) => ({ name: `${TAG} ${crypto.randomUUID().slice(0, 8)}`, email: 'card-terminal-check@example.com', phone: '+60123456789',
    outlet_name: 'Check Cafe', city: 'Kuala Lumpur', counters: '2', device: 'android', current_terminal: 'other', current_terminal_model: 'X1', uses_purplehere: 'no', note: 'n', lang: 'ko', ...extra });
  const PUB = '/public/card-terminal-request';
  const STORE = '/restaurants/38/card-terminal-request';
  const clean = () => models().ContactInquiry.destroy({ where: { inquiry_type: 'card_terminal', name: { [Op.like]: `${TAG}%` } } });
  const said = (bad) => { if (bad.length) console.log('      ' + bad.join(' · ')); return bad.length === 0; };

  test('security', '카드단말기 신청 — 매장 길: 익명 401 · 직원 403 · 다른 매장 403 (읽기·쓰기 모두)', async () => {
    const { User } = models();
    const ra = await User.findOne({ where: { role: 'Restaurant Admin', restaurant_id: 38, is_active: true } });
    const staff = await User.findOne({ where: { role: 'Staff', restaurant_id: 38, is_active: true } });
    if (!ra || !staff) return said(['데모 매장 38 관리자·직원 계정 없음']);
    const bad = [];
    for (const m of ['GET', 'POST']) {
      const body = m === 'POST' ? form() : null;
      const cases = [['익명', STORE, {}, 401], ['직원', STORE, bearer(staff), 403], ['다른 매장', '/restaurants/39/card-terminal-request', bearer(ra), 403]];
      for (const [who, path, headers, want] of cases) {
        const r = await request(m, path, body, headers);
        if (r.status !== want) bad.push(`${m} ${who} ${r.status}(기대 ${want})`);
      }
    }
    await clean();
    return said(bad);
  });

  test('security', '카드단말기 신청 — 공개 길: 빠진 칸·잘못된 고르기 400 · 안 보이는 칸 채우면 저장 0 · 같은 IP 6번째 429', async () => {
    const { ContactInquiry } = models();
    const bad = [];
    try {
      for (const [why, extra] of [['이름 없음', { name: '' }], ['매장 이름 없음', { outlet_name: ' ' }], ['계산대 수 없음', { counters: '' }], ['없는 계산대 수', { counters: '99' }],
        ['없는 기기', { device: 'ios' }], ['이메일 형식', { email: 'x' }], ['글자 아님', { name: { a: 1 } }], ['남길 말 길이', { note: 'x'.repeat(1001) }]]) {
        const r = await request('POST', PUB, form(extra), ip());
        if (r.status !== 400) bad.push(`${why} ${r.status}`);
      }
      const trap = form({ website: 'http://spam' });
      const t = await request('POST', PUB, trap, ip());
      if (t.status !== 201 || await ContactInquiry.count({ where: { name: trap.name } })) bad.push('안 보이는 칸이 저장됨');
      const same = ip(); const got = [];
      for (let i = 0; i < 6; i += 1) got.push((await request('POST', PUB, form(), same)).status);
      if (got.join() !== '201,201,201,201,201,429') bad.push(`한도 ${got}`);
    } finally { await clean(); }
    return said(bad);
  });

  test('pos', '카드단말기 신청 — 저장 값 = 보낸 값 · 매장 번호·이름은 서버가 채움 · 두 번째 신청 409 · 처리되면 다시 가능', async () => {
    const { ContactInquiry, User, Restaurant } = models();
    const bad = [];
    const obj = (v) => (typeof v === 'string' ? JSON.parse(v) : v || {});
    const others = await ContactInquiry.count({ where: { restaurant_id: 38, inquiry_type: 'card_terminal', status: { [Op.in]: ['new', 'in_progress'] }, name: { [Op.notLike]: `${TAG}%` } } });
    if (others) return said([`매장 38 에 열린 신청 ${others}건이 남아 있어 검사 못 함 — 문의함에서 닫기`]);
    try {
      const pub = form();
      const p = await request('POST', PUB, pub, ip());
      const row = await ContactInquiry.findOne({ where: { name: pub.name } });
      const d = obj(row && row.details);
      if (p.status !== 201 || !row || row.inquiry_type !== 'card_terminal' || row.restaurant_id !== null || row.email !== pub.email || row.company_name !== pub.outlet_name
        || d.source !== 'public_page' || d.counters !== '2' || d.device !== 'android' || d.current_terminal_model !== 'X1' || d.uses_purplehere !== 'no' || !row.message.includes('Counters: 2')) bad.push(`공개 저장 ${p.status} ${JSON.stringify(d)}`);
      const ra = bearer(await User.findOne({ where: { role: 'Restaurant Admin', restaurant_id: 38, is_active: true } }));
      const rest = await Restaurant.findByPk(38, { attributes: ['name'] });
      const mine = form({ outlet_name: 'Someone Else', restaurant_id: 39 });
      const s = await request('POST', STORE, mine, ra);
      const sr = await ContactInquiry.findOne({ where: { name: mine.name } });
      if (s.status !== 201 || !sr || sr.restaurant_id !== 38 || sr.company_name !== rest.name || obj(sr.details).source !== 'store_settings') bad.push(`매장 저장 ${s.status} ${sr && sr.company_name}`);
      const g = await request('GET', STORE, null, ra);
      if (g.status !== 200 || !g.body.data || g.body.data.id !== (sr && sr.id) || g.body.data.open !== true || g.body.data.email !== mine.email) bad.push(`읽기 ${JSON.stringify(g.body)}`);
      const twice = await request('POST', STORE, form(), ra);
      if (twice.status !== 409 || twice.body.data.id !== sr.id) bad.push(`두 번째 ${twice.status}`);
      await sr.update({ status: 'resolved' });
      if ((await request('GET', STORE, null, ra)).body.data.open !== false) bad.push('처리 뒤에도 열림');
      if ((await request('POST', STORE, form(), ra)).status !== 201) bad.push('처리 뒤 다시 신청 안 됨');
    } finally { await clean(); }
    return said(bad);
  });

  test('security', '카드단말기 신청 메일 — 사람이 넣은 값은 이스케이프 · 4언어 문구 빠짐 없음', async () => {
    const { buildEmails } = require('../services/cardTerminalRequest');
    const bad = [];
    const evil = '<b>x</b>"&';
    for (const lang of ['en', 'ko', 'zh', 'ms']) {
      const m = buildEmails(form({ name: evil, outlet_name: evil, city: evil, note: evil, current_terminal_model: evil, phone: evil, email: evil, lang }), { restaurantId: 38 });
      for (const [who, x] of Object.entries(m)) {
        if (x.body.includes('<b>') || !x.body.includes('&lt;b&gt;')) bad.push(`${lang} ${who} 이스케이프 안 됨`);
        if (/cardTerminalRequest\.|\{\{/.test(x.subject + x.body)) bad.push(`${lang} ${who} 문구 빠짐`);
      }
    }
    return said(bad);
  });
};
