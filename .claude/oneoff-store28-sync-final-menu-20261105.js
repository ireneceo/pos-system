// 일회성 · 운영 — 매장 28 «K-DINE Noodles Pavilion» 메뉴를 브랜드 13 최종본으로 맞춤 (2026-11-05 Irene «매장도 맞춰줘 · 다른 매장들 절대 건드리지 마»)
// 순서: 브랜드 13 최종 메뉴 반영(oneoff-kdine-noodle-final-menu-20261105.js --apply) 뒤에 돌린다.
// 하는 일 (매장 28 하나만 · 한 트랜잭션):
//   ① 매장 카테고리 이름 4개를 브랜드 새 이름으로(같은 칸을 이름만 — 순서 유지)
//   ② 운영 코드 그대로 services/brandMenuSyncService.syncBrandMenuToRestaurant({restaurantId: 28}) 를 브랜드 13 메뉴마다(옵션·세트 구성·설명이 따라옴)
//   ③ 그 기능이 안 바꾸는 두 칸을 브랜드 값으로: 이름 · 카테고리 / 브랜드에서 꺼진 메뉴(391 Rice Combo · 368 Gochujang Bibimbap)는 매장에서도 끔
// 안전: 매장 28 · brand_id 13 이 아니면 바로 멈춤 · 쓰기 전 매장 28 메뉴 전체 스냅샷 · 기본 = 미리보기(같은 작업을 하고 ROLLBACK) · `--apply` 만 COMMIT
//       끝에 매장 28 밖의 products·option_groups 줄 수·최종 수정 시각이 전후 같은지 확인(다르면 ROLLBACK).
const fs = require('fs');
const ROOT = process.env.PH_ROOT || '/var/www/production-backend';
process.chdir(ROOT);
const { sequelize } = require(`${ROOT}/config/database`);
const sync = require(`${ROOT}/services/brandMenuSyncService`);
const APPLY = process.argv.includes('--apply');
const RID = Number(process.env.PH_RID || 28), BRAND = Number(process.env.PH_BRAND || 13);   // 개발 리허설만 덮어씀
const CAT_RENAMES = [['Combo Set', 'Combo SET'], ['Noodle Menu', 'Noodles'], ['Rice Menu', 'Rice'], ['Special Menu', 'Tteokbokki']];
const q = (sql, r = [], t) => sequelize.query(sql, { replacements: r, type: sequelize.QueryTypes.SELECT, transaction: t });

(async () => {
  const t = await sequelize.transaction();
  try {
    const [r] = await q('SELECT id, name, brand_id FROM restaurants WHERE id = ? FOR UPDATE', [RID], t);
    if (!r || r.id !== RID || r.brand_id !== BRAND) throw new Error(`매장 ${RID} 확인 실패: ${JSON.stringify(r)}`);
    const bm = await q('SELECT id, name, is_active, category_id FROM brand_menus WHERE brand_id = ? ORDER BY id', [BRAND], t);
    if (!process.env.PH_REHEARSAL && !bm.some((m) => m.name === 'Combo SET')) throw new Error('브랜드 13 최종 메뉴가 아직 반영되지 않음(Combo SET 없음) — 브랜드 반영 먼저');

    // 이름이 바뀌는 옵션은 sync 가 옛 줄을 지우고 새로 만든다 → 옵션 재료 차감 연결(option_ingredients, CASCADE)이 있으면 같이 사라진다. 있으면 멈춤(Fable gate 메모).
    const [oi] = await q('SELECT COUNT(*) n FROM option_ingredients oi JOIN options o ON o.id = oi.option_id JOIN option_groups g ON g.id = o.option_group_id WHERE g.restaurant_id = ?', [RID], t);
    console.log(`매장 ${RID} 옵션 재료 연결: ${oi.n}`);
    if (Number(oi.n) > 0) throw new Error(`옵션 재료 연결 ${oi.n}개 — 이름 바뀌는 옵션과 함께 지워질 수 있어 멈춤`);

    const outside = async () => (await q(`SELECT
      (SELECT COUNT(*) FROM products WHERE restaurant_id <> ?) p, (SELECT MAX(updatedAt) FROM products WHERE restaurant_id <> ?) pu,
      (SELECT COUNT(*) FROM option_groups WHERE restaurant_id <> ?) g, (SELECT MAX(updated_at) FROM option_groups WHERE restaurant_id <> ?) gu,
      (SELECT COUNT(*) FROM options o JOIN option_groups g ON g.id = o.option_group_id WHERE g.restaurant_id <> ?) o`, [RID, RID, RID, RID, RID], t))[0];
    const before0 = await outside();

    const snapOf = async () => ({
      products: await q('SELECT id, name, price, category, is_active, description, optionGroups, is_set_menu, set_items, set_groups, brand_menu_id, brand_menu_synced_version, brand_menu_link_status FROM products WHERE restaurant_id = ? ORDER BY id', [RID], t),
      groups: await q('SELECT * FROM option_groups WHERE restaurant_id = ? ORDER BY id', [RID], t),
      options: await q('SELECT o.* FROM options o JOIN option_groups g ON g.id = o.option_group_id WHERE g.restaurant_id = ? ORDER BY o.id', [RID], t),
      categories: await q('SELECT * FROM categories WHERE restaurant_id = ? ORDER BY id', [RID], t),
    });
    const before = await snapOf();
    if (APPLY) {
      const f = `/var/www/backups/kdine-noodle-store28-${Date.now()}.json`;
      fs.writeFileSync(f, JSON.stringify({ at: new Date().toISOString(), restaurant: RID, ...before }));
      console.log('SNAPSHOT', f);
    }

    // ① 카테고리 이름
    for (const [was, now] of CAT_RENAMES) {
      const has = before.categories.find((c) => c.name === was);
      const dup = before.categories.find((c) => c.name === now);
      if (has && !dup) await sequelize.query('UPDATE categories SET name = ? WHERE id = ? AND restaurant_id = ?', { replacements: [now, has.id, RID], transaction: t });
      await sequelize.query('UPDATE products SET category = ? WHERE restaurant_id = ? AND category = ?', { replacements: [now, RID, was], transaction: t });
    }

    // ② 운영 내려보내기 기능 그대로 — 매장 28 에 이미 있는 브랜드 메뉴만(새 메뉴는 만들지 않음)
    const linked = new Set(before.products.filter((p) => p.brand_menu_id).map((p) => p.brand_menu_id));
    for (const m of bm) {
      if (!linked.has(m.id)) continue;
      const { product, categorySkipped } = await sync.syncBrandMenuToRestaurant({ brandMenuId: m.id, restaurantId: RID, transaction: t });
      if (product.restaurant_id !== RID) throw new Error(`엉뚱한 매장 상품 ${product.id}`);
      if (categorySkipped) throw new Error(`카테고리 «${categorySkipped}» 묶음 칸이라 못 넣음`);
      // ③ 이름 · 꺼짐을 브랜드 값으로(카테고리는 ② 가 Uncategorized 만 채우므로 여기서 맞춤)
      const [cat] = await q('SELECT c.name FROM brand_menu_categories c WHERE c.id = ?', [m.category_id], t);
      const patch = { name: m.name };
      if (cat) patch.category = cat.name;
      if (!m.is_active) patch.is_active = false;
      await product.update(patch, { transaction: t });
    }

    const after = await snapOf();
    const after0 = await outside();
    if (JSON.stringify(before0) !== JSON.stringify(after0)) throw new Error(`매장 28 밖이 바뀜: ${JSON.stringify(before0)} → ${JSON.stringify(after0)}`);

    // 바뀐 것 출력
    console.log(`매장 28 밖 그대로: ${JSON.stringify(after0)}`);
    const gname = (snap, id) => { const g = snap.groups.find((x) => String(x.id) === String(id)); return g ? g.name : `#${id}`; };
    for (const a of after.products) {
      const b = before.products.find((x) => x.id === a.id);
      const d = [];
      for (const k of ['name', 'price', 'category', 'is_active', 'description']) if (String(b[k]) !== String(a[k])) d.push(`${k}: ${JSON.stringify(b[k])} → ${JSON.stringify(a[k])}`);
      const og = (s, p) => (Array.isArray(p.optionGroups) ? p.optionGroups : JSON.parse(p.optionGroups || '[]')).map((id) => gname(s, id)).join(', ');
      if (og(before, b) !== og(after, a)) d.push(`옵션: [${og(before, b)}] → [${og(after, a)}]`);
      if (JSON.stringify(b.set_groups) !== JSON.stringify(a.set_groups)) {
        const cnt = (s) => { const g = typeof s === 'string' ? JSON.parse(s) : s; return (g || []).map((x) => `${x.label}:${(x.items || []).length}`).join(' / '); };
        d.push(`세트: ${cnt(b.set_groups)} → ${cnt(a.set_groups)}`);
      }
      if (d.length) console.log(`  P${a.id} «${b.name}» ${d.join(' · ')}`);
    }
    console.log('\n매장 옵션그룹(후)');
    for (const g of after.groups) console.log(`  OG${g.id} «${g.name}» req${g.required} multi${g.multiple}: ` + after.options.filter((o) => o.option_group_id === g.id).sort((x, y) => x.displayOrder - y.displayOrder).map((o) => `${o.name}${Number(o.price) ? ' +' + o.price : ''}`).join(' | '));
    console.log('\n매장 카테고리(후)', after.categories.map((c) => c.name).join(' · '));

    if (APPLY) { await t.commit(); console.log('\nCOMMIT'); } else { await t.rollback(); console.log('\nDRY-RUN (아무것도 안 씀 — 위는 미리 해 본 결과)'); }
  } catch (e) {
    await t.rollback();
    console.log('ROLLBACK (아무것도 안 바뀜):', e.message);
  }
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
