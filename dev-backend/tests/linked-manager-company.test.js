/**
 * linked-manager-company.test.js — 연결(기존 아이디) 매니저 = «회사 매니저» 한 장 (2026-12-14).
 * .claude/fable-design-20261214-linked-manager-company-scope.md §6 사례 1~11.
 *
 * 고정물: 실행 중인 dev 서버(localhost:3001). 임시 is_test 사용자·임시 브랜드만.
 *   bgA = 임시 Brand General(브랜드 A1·A2·A3 주인) · bgB = 다른 BG(브랜드 B1 주인)
 *   tgt = 대상(본래 Restaurant Admin of 27) · stranger = 모자 없는 계정.
 * afterAll: 요청 행 · user_contexts · 활동 기록 · 알림 · 임시 브랜드 · 임시 사용자.
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env'), quiet: true });
const jwt = require('jsonwebtoken');
const { sequelize } = require('../config/database');
const { http } = require('./_helpers');

const OWN_RID = 27;
const TAG = 'zzlmc' + Date.now().toString(36);
const q = async (s, r) => (await sequelize.query(s, r ? { replacements: r } : undefined))[0];
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const sign = (id, extra = {}) => jwt.sign({ userId: id, ...extra }, process.env.JWT_SECRET, { expiresIn: '10m' });
const api = (m, p) => http(m, `/api${p}`);
const hatToken = (uid, bid) => sign(uid, { role: 'Brand Manager', brand_id: bid, restaurant_id: null,
  ctx: { v: 1, t: 'brand', id: bid, r: 'Brand Manager' } });
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

let bgA, bgB, tgt, stranger;
let tA, tB, tTgt, tStranger;
let A1, A2, A3, B1;
const made = []; // 시험 중 API 로 만든 브랜드(끝에 지움)
const COMPANY = `${TAG} Co`;

async function mkUser(suffix, role, { rid = null } = {}) {
  const [id] = await sequelize.query(
    `INSERT INTO users (username, email, password, role, restaurant_id, full_name, is_active, email_verified, is_demo, is_test, createdAt, updatedAt)
     VALUES (?, ?, 'x', ?, ?, ?, 1, 1, 0, 1, NOW(), NOW())`,
    { replacements: [`${TAG}${suffix}`, `${TAG}${suffix}@example.com`, role, rid, `ZZ LMC ${suffix}`] }
  );
  return id;
}
async function mkBrand(name, ownerId, company = null) {
  const [id] = await sequelize.query(
    'INSERT INTO brands (name, owner_id, company_name, created_at, updated_at) VALUES (?, ?, ?, NOW(), NOW())',
    { replacements: [name, ownerId, company] }
  );
  return id;
}
const hats = async (uid) => (await q(
  `SELECT id, entity_id, permissions FROM user_contexts WHERE user_id = :u AND entity_type = 'brand' AND role = 'Brand Manager' ORDER BY entity_id`,
  { u: uid }));
const visibleBrands = async (token) => {
  const r = await api('get', '/brands').set(bearer(token));
  expect(r.status).toBe(200);
  return (Array.isArray(r.body) ? r.body : (r.body.data || [])).map((b) => Number(b.id)).sort((a, b) => a - b);
};
const myContexts = async (token) => (await api('get', '/auth/contexts').set(bearer(token))).body.data.contexts;
const brandCards = (ctxs) => ctxs.filter((c) => c.entity_type === 'brand' && c.kind === 'granted');

beforeAll(async () => {
  bgA = await mkUser('bga', 'Brand General');
  bgB = await mkUser('bgb', 'Brand General');
  tgt = await mkUser('tgt', 'Restaurant Admin', { rid: OWN_RID });
  stranger = await mkUser('str', 'Restaurant Admin', { rid: OWN_RID });
  A1 = await mkBrand(`${TAG} A1`, bgA, COMPANY);
  A2 = await mkBrand(`${TAG} A2`, bgA);
  A3 = await mkBrand(`${TAG} A3`, bgA);
  B1 = await mkBrand(`${TAG} B1`, bgB);
  await q('UPDATE users SET brand_id = :b WHERE id = :id', { b: A1, id: bgA });
  await q('UPDATE users SET brand_id = :b WHERE id = :id', { b: B1, id: bgB });
  tA = sign(bgA, { role: 'Brand General' });
  tB = sign(bgB, { role: 'Brand General' });
  tTgt = sign(tgt, { role: 'Restaurant Admin', restaurant_id: OWN_RID });
  tStranger = sign(stranger, { role: 'Restaurant Admin', restaurant_id: OWN_RID });
});

afterAll(async () => {
  const us = [bgA, bgB, tgt, stranger].filter(Boolean);
  const bs = [A1, A2, A3, B1, ...made].filter(Boolean);
  if (us.length) {
    await q('DELETE FROM user_context_requests WHERE user_id IN (:us) OR created_by IN (:us)', { us });
    await q('DELETE FROM user_contexts WHERE user_id IN (:us)', { us });
    await q('DELETE FROM activity_logs WHERE user_id IN (:us)', { us });
    await q('DELETE FROM activity_logs WHERE entity_type = :t AND entity_id IN (:us)', { t: 'user_context', us });
  }
  if (bs.length) {
    await q("DELETE FROM user_context_requests WHERE entity_type = 'brand' AND entity_id IN (:bs)", { bs });
    await q("DELETE FROM user_contexts WHERE entity_type = 'brand' AND entity_id IN (:bs)", { bs });
    await q('DELETE FROM brands WHERE id IN (:bs)', { bs });
  }
  await q('DELETE FROM users WHERE username LIKE :p', { p: `${TAG}%` });
  await sequelize.close();
});

const PERMS = ['products', 'operations', 'reports'];
let invIds = [];

describe('회사 매니저 — 초대 묶음·수락 한 번', () => {
  test('1. A 가 브랜드 2개로 초대 → 대상 /mine 초대 2행 · 같은 group · company_label', async () => {
    const r = await api('post', '/context-requests/invite/brand-manager').set(bearer(tA))
      .send({ identifier: `${TAG}tgt`, brand_ids: [A1, A2], permissions: PERMS });
    expect(r.status).toBe(201);
    const mine = await api('get', '/context-requests/mine').set(bearer(tTgt));
    const inv = mine.body.meta.invitations.filter((i) => [A1, A2].includes(Number(i.entity_id)));
    expect(inv).toHaveLength(2);
    expect(new Set(inv.map((i) => i.group)).size).toBe(1);
    expect(inv[0].group).toBeTruthy();
    expect(inv.every((i) => i.company_label === COMPANY)).toBe(true);
    invIds = inv.map((i) => i.id);
  });

  test('10. accept-group 에 남의 초대·다른 group·없는 id 를 섞으면 400 · 부여 0', async () => {
    // 다른 회사(B) 초대 1장을 만들어 섞는다
    const rb = await api('post', '/context-requests/invite/brand-manager').set(bearer(tB))
      .send({ identifier: `${TAG}tgt`, brand_ids: [B1], permissions: ['reports'] });
    expect(rb.status).toBe(201);
    const [bInv] = await q(`SELECT id FROM user_context_requests WHERE user_id = :u AND entity_id = :b AND status = 'pending'`, { u: tgt, b: B1 });
    const mixed = await api('post', '/context-requests/accept-group').set(bearer(tTgt)).send({ ids: [...invIds, bInv.id] });
    expect(mixed.status).toBe(400);
    const notMine = await api('post', '/context-requests/accept-group').set(bearer(tStranger)).send({ ids: invIds });
    expect(notMine.status).toBe(400);
    const missing = await api('post', '/context-requests/accept-group').set(bearer(tTgt)).send({ ids: [...invIds, 999999999] });
    expect(missing.status).toBe(400);
    expect(await hats(tgt)).toHaveLength(0);
  });

  test('2. accept-group → 모자 2행 · 선택 목록에 회사 카드 1장(brand_ids 2 · label=회사 이름)', async () => {
    const r = await api('post', '/context-requests/accept-group').set(bearer(tTgt)).send({ ids: invIds });
    expect(r.status).toBe(200);
    expect(r.body.data.accepted).toBe(2);
    expect((await hats(tgt)).map((h) => Number(h.entity_id))).toEqual([A1, A2]);
    const cards = brandCards(await myContexts(tTgt)).filter((c) => (c.brand_ids || []).includes(A1));
    expect(cards).toHaveLength(1);
    expect([...cards[0].brand_ids].sort((a, b) => a - b)).toEqual([A1, A2]);
    expect(cards[0].label).toBe(COMPANY);
  });

  test('3. 회사 카드 토큰: 두 브랜드가 같이 · A3(모자 없음)·B1 은 안 보임 · 어느 브랜드로 들어가도 같음', async () => {
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1, A2]);
    expect(await visibleBrands(hatToken(tgt, A2))).toEqual([A1, A2]);
    const a3 = await api('get', `/brands/${A3}/staff`).set(bearer(hatToken(tgt, A1)));
    expect(a3.status).toBe(403);
  });

  test('4. B 초대도 수락 → 카드 2장 · A 카드엔 B 브랜드 없음(반대도)', async () => {
    const [bInv] = await q(`SELECT id FROM user_context_requests WHERE user_id = :u AND entity_id = :b AND status = 'pending'`, { u: tgt, b: B1 });
    const r = await api('post', '/context-requests/accept-group').set(bearer(tTgt)).send({ ids: [bInv.id] });
    expect(r.status).toBe(200);
    const cards = brandCards(await myContexts(tTgt)).filter((c) => (c.brand_ids || []).some((b) => [A1, A2, A3, B1].includes(b)));
    expect(cards).toHaveLength(2);
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1, A2]);
    expect(await visibleBrands(hatToken(tgt, B1))).toEqual([B1]);
  });
});

describe('회사 매니저 — 맡은 브랜드 고치기 · 권한 하나', () => {
  test('5. A 가 바로 A3 추가 → 다시 수락 없이 3개 · 하나 빼면 2개 · 0개 400', async () => {
    const add = await api('put', `/brands/linked-managers/${tgt}/brands`).set(bearer(tA)).send({ brand_ids: [A1, A2, A3] });
    expect(add.status).toBe(200);
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1, A2, A3]);
    // 새 행은 묶음의 지금 권한을 그대로
    const hs = (await hats(tgt)).filter((h) => [A1, A2, A3].includes(Number(h.entity_id)));
    expect(new Set(hs.map((h) => JSON.stringify(parse(h.permissions)))).size).toBe(1);
    const rm = await api('put', `/brands/linked-managers/${tgt}/brands`).set(bearer(tA)).send({ brand_ids: [A1, A3] });
    expect(rm.status).toBe(200);
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1, A3]);
    const zero = await api('put', `/brands/linked-managers/${tgt}/brands`).set(bearer(tA)).send({ brand_ids: [] });
    expect(zero.status).toBe(400);
  });

  test('6. 모자 없는 계정 404 · B 가 A 의 매니저에게(B 브랜드로) — 자기 모자 있으니 B 묶음만 · A 브랜드 섞으면 전체 404', async () => {
    const none = await api('put', `/brands/linked-managers/${stranger}/brands`).set(bearer(tA)).send({ brand_ids: [A1] });
    expect(none.status).toBe(404);
    expect(await hats(stranger)).toHaveLength(0);
    const mix = await api('put', `/brands/linked-managers/${tgt}/brands`).set(bearer(tB)).send({ brand_ids: [B1, A2] });
    expect(mix.status).toBe(404);
    // B 가 모자 없는(=A 에만 모자 있는) 다른 사람에게: stranger 에게 A 모자만 주고 B 가 부르면 404
    await q(`INSERT INTO user_contexts (user_id, entity_type, entity_id, role, granted_by, created_at, updated_at)
             VALUES (:u, 'brand', :b, 'Brand Manager', :g, NOW(), NOW())`, { u: stranger, b: A1, g: bgA });
    const other = await api('put', `/brands/linked-managers/${stranger}/brands`).set(bearer(tB)).send({ brand_ids: [B1] });
    expect(other.status).toBe(404);
    expect((await hats(stranger)).map((h) => Number(h.entity_id))).toEqual([A1]);
    await q("DELETE FROM user_contexts WHERE user_id = :u AND entity_type = 'brand'", { u: stranger });
  });

  test('7. 한 행 권한을 고치면 형제 행도 같은 값 · 어느 브랜드로 전환해도 permissions 동일', async () => {
    const [h] = (await hats(tgt)).filter((x) => Number(x.entity_id) === A3);
    const r = await api('put', `/users/${tgt}/contexts/${h.id}`).set(bearer(tA)).send({ permissions: ['dashboard', 'products', 'operations'] });
    expect(r.status).toBe(200);
    const vals = (await hats(tgt)).filter((x) => [A1, A3].includes(Number(x.entity_id))).map((x) => JSON.stringify(parse(x.permissions)));
    expect(new Set(vals).size).toBe(1);
    // 다른 회사(B) 행은 그대로
    const [hb] = (await hats(tgt)).filter((x) => Number(x.entity_id) === B1);
    expect(parse(hb.permissions)).toEqual(['dashboard', 'reports']);
    const s1 = await api('post', '/auth/switch-context').set(bearer(tTgt)).send({ entity_type: 'brand', entity_id: A1, role: 'Brand Manager' });
    const s3 = await api('post', '/auth/switch-context').set(bearer(tTgt)).send({ entity_type: 'brand', entity_id: A3, role: 'Brand Manager' });
    expect(s1.status).toBe(200);
    expect(s1.body.data.user.permissions).toEqual(s3.body.data.user.permissions);
    expect(s1.body.data.context.label).toBe(COMPANY);
  });

  test('8. 묶음 안 한 행을 떼면 그 브랜드만 빠짐 · 남은 행 토큰은 그대로', async () => {
    const [h3] = (await hats(tgt)).filter((x) => Number(x.entity_id) === A3);
    const del = await api('delete', `/users/${tgt}/contexts/${h3.id}`).set(bearer(tA));
    expect(del.status).toBe(200);
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1]);
    const fb = await api('get', '/auth/me').set(bearer(hatToken(tgt, A3)));
    expect(fb.headers['x-context-fallback']).toBe('revoked');
  });

  test('9. 브랜드 주인이 바뀌면 옛 회사 카드에서 빠지고 새 주인 쪽으로', async () => {
    await api('put', `/brands/linked-managers/${tgt}/brands`).set(bearer(tA)).send({ brand_ids: [A1, A2] });
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1, A2]);
    await q('UPDATE brands SET owner_id = :o WHERE id = :b', { o: bgB, b: A2 });
    try {
      expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1]);
      expect(await visibleBrands(hatToken(tgt, B1))).toEqual([A2, B1].sort((a, b) => a - b));
      const cards = brandCards(await myContexts(tTgt)).filter((c) => (c.brand_ids || []).some((b) => [A1, A2, B1].includes(b)));
      expect(cards).toHaveLength(2);
    } finally {
      await q('UPDATE brands SET owner_id = :o WHERE id = :b', { o: bgA, b: A2 });
    }
  });

  test('11a. SA 관리 화면 목록(GET /users/:id/contexts)은 행마다 그대로', async () => {
    const [sa] = await q("SELECT id FROM users WHERE role='System Admin' AND is_active=1 ORDER BY id LIMIT 1");
    const r = await api('get', `/users/${tgt}/contexts`).set(bearer(sign(sa.id, { role: 'System Admin' })));
    expect(r.status).toBe(200);
    const list = (r.body.data.contexts || r.body.data || []).filter((c) => c.entity_type === 'brand');
    expect(list.length).toBe((await hats(tgt)).length);
    expect(list.every((c) => c.brand_ids === undefined)).toBe(true);
  });

  test('11b. 주인 매니저 목록 — 연결 줄에 맡은 브랜드 전부·context_ids', async () => {
    const r = await api('get', `/brands/${A1}/staff`).set(bearer(tA));
    const row = r.body.data.find((m) => m.linked && Number(m.id) === tgt);
    expect(row.managed_brand_ids.sort((a, b) => a - b)).toEqual([A1, A2]);
    expect(Object.keys(row.context_ids).map(Number).sort((a, b) => a - b)).toEqual([A1, A2]);
    expect(row.managed_brand_ids).not.toContain(B1);
  });
});

// 2026-12-22 — «회사 브랜드 전체(나중 브랜드 포함)» · .claude/fable-design-20261222-linked-manager-all-brands.md §5 (12~19)
describe('회사 매니저 — 회사 브랜드 전체(나중 브랜드 포함)', () => {
  const asc = (a) => [...a].map(Number).sort((x, y) => x - y);
  const allRows = async (uid, ids) => q(
    `SELECT id, entity_id, permissions, company_all_owner_id o FROM user_contexts
      WHERE user_id = :u AND entity_type = 'brand' AND entity_id IN (:ids) ORDER BY entity_id`, { u: uid, ids });
  const newBrand = async (token, name) => {
    const r = await api('post', '/brands').set(bearer(token)).send({ name: `${TAG} ${name}` });
    expect(r.status).toBe(201);
    made.push(Number(r.body.id));
    return Number(r.body.id);
  };
  const setScope = (token, uid, body) => api('put', `/brands/linked-managers/${uid}/brands`).set(bearer(token)).send(body);
  const linkedRow = async (token, brand, uid) => (await api('get', `/brands/${brand}/staff`).set(bearer(token)))
    .body.data.find((m) => m.linked && Number(m.id) === uid);
  let A4;

  test('12·18. 전체 → 다시 수락 없이 회사 브랜드 전부 · 표시 · 새 행도 같은 권한 · 목록에 전체', async () => {
    const [h] = await allRows(tgt, [A1]);
    const p = await api('put', `/users/${tgt}/contexts/${h.id}`).set(bearer(tA)).send({ permissions: ['dashboard', 'reports'] });
    expect(p.status).toBe(200);
    expect((await linkedRow(tA, A1, tgt)).brand_scope_all).toBe(false);
    const r = await setScope(tA, tgt, { brand_scope_all: true });
    expect(r.status).toBe(200);
    expect(r.body.data.brand_scope_all).toBe(true);
    const rows = await allRows(tgt, [A1, A2, A3]);
    expect(rows).toHaveLength(3);
    expect(rows.every((x) => Number(x.o) === bgA)).toBe(true);
    expect(rows.every((x) => JSON.stringify(parse(x.permissions)) === '["dashboard","reports"]')).toBe(true);
    const row = await linkedRow(tA, A3, tgt);
    expect(row.brand_scope_all).toBe(true);
    expect(asc(row.managed_brand_ids)).toEqual([A1, A2, A3]);
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual([A1, A2, A3]);
    const [b] = await allRows(tgt, [B1]);
    expect(b.o).toBeNull(); // 다른 회사 행엔 표시 없음
  });

  test('13. 새 브랜드 → 전체 매니저에게만 자동 · 고른 브랜드 매니저·다른 회사는 그대로', async () => {
    await q(`INSERT INTO user_contexts (user_id, entity_type, entity_id, role, granted_by, created_at, updated_at)
             VALUES (:u, 'brand', :b, 'Brand Manager', :g, NOW(), NOW())`, { u: stranger, b: A1, g: bgA });
    A4 = await newBrand(tA, 'A4');
    const [row] = await allRows(tgt, [A4]);
    expect(row).toBeTruthy();
    expect(Number(row.o)).toBe(bgA);
    expect(parse(row.permissions)).toEqual(['dashboard', 'reports']);
    expect(await visibleBrands(hatToken(tgt, A1))).toEqual(asc([A1, A2, A3, A4]));
    expect(await allRows(stranger, [A4])).toHaveLength(0);
    expect(await visibleBrands(hatToken(stranger, A1))).toEqual([A1]);
    const s = await api('post', '/auth/switch-context').set(bearer(tTgt)).send({ entity_type: 'brand', entity_id: A4, role: 'Brand Manager' });
    expect(s.status).toBe(200);
    expect(s.body.data.user.permissions).toEqual(['dashboard', 'reports']);
  });

  test('16. 브랜드 주인이 바뀌면 표시 무효 — 새 주인의 새 브랜드로 안 번짐', async () => {
    await q('UPDATE brands SET owner_id = :o WHERE id = :b', { o: bgB, b: A2 });
    try {
      expect((await linkedRow(tB, A2, tgt)).brand_scope_all).toBe(false);
      const b2 = await newBrand(tB, 'B2');
      expect(await allRows(tgt, [b2])).toHaveLength(0);
      expect(await visibleBrands(hatToken(tgt, A1))).toEqual(asc([A1, A3, A4]));
    } finally {
      await q('UPDATE brands SET owner_id = :o WHERE id = :b', { o: bgA, b: A2 });
    }
  });

  test('17. 남의 매니저·모자 없는 계정에 전체 → 404 · 행 0 · SA 는 owner_id 필수', async () => {
    const other = await setScope(tB, stranger, { brand_scope_all: true });
    expect(other.status).toBe(404);
    expect(await allRows(stranger, [B1])).toHaveLength(0);
    await q("DELETE FROM user_contexts WHERE user_id = :u AND entity_type = 'brand'", { u: stranger });
    const none = await setScope(tA, stranger, { brand_scope_all: true });
    expect(none.status).toBe(404);
    expect(await hats(stranger)).toHaveLength(0);
    const [sa] = await q("SELECT id FROM users WHERE role='System Admin' AND is_active=1 ORDER BY id LIMIT 1");
    const noOwner = await setScope(sign(sa.id, { role: 'System Admin' }), tgt, { brand_scope_all: true });
    expect(noOwner.status).toBe(400);
  });

  test('19. 전체인 사람에게 SA 가 바로 준 같은 회사 모자도 표시를 이어받는다', async () => {
    await q("DELETE FROM user_contexts WHERE user_id = :u AND entity_type = 'brand' AND entity_id = :b", { u: tgt, b: A3 });
    const [sa] = await q("SELECT id FROM users WHERE role='System Admin' AND is_active=1 ORDER BY id LIMIT 1");
    const r = await api('post', `/users/${tgt}/contexts`).set(bearer(sign(sa.id, { role: 'System Admin' })))
      .send({ entity_type: 'brand', entity_id: A3, role: 'Brand Manager' });
    expect([200, 201]).toContain(r.status);
    const [row] = await allRows(tgt, [A3]);
    expect(Number(row.o)).toBe(bgA);
  });

  test('15. 전체에서 하나를 떼면 전체가 꺼지고 새 브랜드에 안 붙음', async () => {
    const [h2] = await allRows(tgt, [A2]);
    const del = await api('delete', `/users/${tgt}/contexts/${h2.id}`).set(bearer(tA));
    expect(del.status).toBe(200);
    const left = await allRows(tgt, [A1, A2, A3, A4]);
    expect(left.map((x) => Number(x.entity_id))).toEqual(asc([A1, A3, A4]));
    expect(left.every((x) => x.o === null)).toBe(true);
    const a5 = await newBrand(tA, 'A5');
    expect(await allRows(tgt, [a5])).toHaveLength(0);
  });

  test('14. 전체 → 고른 브랜드로 바꾸면 그것만 · 옛 본문(brand_ids 만)도 표시가 꺼짐', async () => {
    expect((await setScope(tA, tgt, { brand_scope_all: true })).status).toBe(200);
    expect((await setScope(tA, tgt, { brand_scope_all: false, brand_ids: [A1] })).status).toBe(200);
    let rows = await allRows(tgt, [A1, A2, A3, A4]);
    expect(rows.map((x) => [Number(x.entity_id), x.o])).toEqual([[A1, null]]);
    const a6 = await newBrand(tA, 'A6');
    expect(await allRows(tgt, [a6])).toHaveLength(0);
    expect((await setScope(tA, tgt, { brand_scope_all: true })).status).toBe(200);
    expect((await setScope(tA, tgt, { brand_ids: [A1] })).status).toBe(200);
    rows = await allRows(tgt, [A1, A2, A3, A4]);
    expect(rows.map((x) => [Number(x.entity_id), x.o])).toEqual([[A1, null]]);
  });
});
