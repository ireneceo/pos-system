'use strict';
/**
 * IOI «Regular» 하루 일정표를 한 매장에 넣는다 (docs/STORE_TASKS_DESIGN.md §10 · 출처 = Irene «IOI Mall daily prep»).
 * 드라이런 기본 · --apply · 같은 이름의 장이 있으면 아무것도 안 한다.
 * Usage: node scripts/seed-day-plan.js --store=38 --from=2026-12-01 [--open=open --close=close] [--name=Regular] [--apply]
 * 운영 매장(29)에는 Irene 지시가 있을 때만.
 */
const { sequelize } = require('../config/database');
const { StoreDayPlan, StoreDayPlanRow } = require('../models');
const { loadStore } = require('../routes/attendance-shared');
const P = require('../services/storeTasks/plans');

const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const store = Number(arg('store')); const from = arg('from', '2027-01-01'); const name = arg('name', 'Regular');
const O = arg('open', 'open'); const C = arg('close', 'close');

const sec = (title) => ({ row_type: 'section', title });
const note = (start_time, title) => ({ row_type: 'note', who: 'note', start_time, title });
const team = (start_time, end_time, title, x = {}) => ({ who: 'team', start_time, end_time, title, ...x });
const at = (shift_id) => (start_time, end_time, title, x = {}) => ({ who: 'shift', shift_id, start_time, end_time, title, ...x });
const o = at(O); const c = at(C);
const CHECK = { needs_check: true };

const ROWS = [
  sec('Morning prep (done by 11:30)'),
  note('09:30', 'If both are in early, share the morning tasks. Morning prep must be finished by 11:30.'),
  o('09:30', '09:40', 'Cook rice · Make barley tea · Put jjamppong, chicken, sundubu and yukgaejang (K-leek) soups on the fire · Heat the fryer'),
  o('09:40', '10:00', 'Half-boiled egg · Make fried chicken (stir the soups while frying)'),
  note('10:00', 'Store opens. Keep prepping between customers.'),
  o('10:00', '10:30', 'Make fried dumpling, fried seaweed roll and fried fish cake · Make tteokbokki'),
  o('10:30', '11:00', 'Make doenjang base · Warm sundubu · Perilla powder · Ice'),
  c('10:30', '11:00', 'Make bulgogi · Make dakgalbi'),
  o('11:00', '11:15', 'Make japchae with vege'),
  c('11:00', '11:15', 'Make jjajang'),
  team('11:15', '11:30', 'Double check (together): bibimbap vege, noodle topping, rice setting / bar setting clear', CHECK),
  sec('Afternoon prep (14:00–17:00)'),
  o('14:00', '14:40', 'Chicken broth (base) on the fire · Make shredded chicken breast · Make shredded egg'),
  c('14:00', '14:40', 'Meal', { row_type: 'meal' }),
  o('14:40', '15:20', 'Meal', { row_type: 'meal' }),
  c('14:40', '15:20', 'Stir-fry vege (carrot, zucchini, onion, shiitake) · Prepare glass noodle for japchae'),
  o('15:20', '16:10', 'Make seokbakji · Finish chicken broth'),
  c('15:20', '16:10', 'Slice carrot, zucchini, cucumber, onion, K-leek and spring onion · Cut cabbage · Dice zucchini and onion · Soak shiitake mushrooms'),
  team('16:10', '16:40', 'Prep chicken, beef and seafood (together)'),
  o('16:40', '17:00', 'Stock check: ingredients, sauces, drinks and packaging · Place orders if needed', { ...CHECK, priority: 'important', pos_alert: true, link_kind: 'stock_take' }),
  c('16:40', '17:00', "Check tomorrow's prep items are ready (sliced vege, broth, meat)", CHECK),
  sec('Evening'),
  o('20:00', '20:30', "Send today's orders", { ...CHECK, link_kind: 'po_drafts' }),
  c('21:00', '21:30', 'Closing check', CHECK),
];

(async () => {
  try {
    const s = store ? await loadStore(store) : null;
    if (!s) throw new Error('--store=<매장 번호> 가 필요합니다');
    const plan = P.cleanPlan({ name, weekdays: [0, 1, 2, 3, 4, 5, 6], valid_from: from });
    const rows = P.cleanRows(ROWS, (s.settings.shift_presets || []).map(p => p.id));
    if (plan.error || rows.error) throw new Error(plan.error || rows.error);
    console.log(`매장 ${store} ${s.row.name} · «${name}» ${from}부터 · 줄 ${rows.value.length} · 확인 줄 ${rows.value.filter(r => r.needs_check).length}`);
    if (await StoreDayPlan.count({ where: { restaurant_id: store, name } })) console.log('같은 이름의 장이 이미 있음 — 넣지 않음');
    else if (!process.argv.includes('--apply')) console.log('드라이런 — 넣으려면 --apply');
    else {
      const p = await P.savePlan(store, null, plan.value, rows.value, null);
      console.log(`넣음 #${p.id} · 저장된 줄 ${await StoreDayPlanRow.count({ where: { plan_id: p.id } })}`);
    }
  } catch (e) { console.log('ERROR', e.message); process.exitCode = 1; }
  await sequelize.close();
})();
