/**
 * 새 블로그 3묶음(푸드코트·POS 가격·QR 주문 × 영·말·중) 넣기 (2026-12-28 · 작업방 349d1385) — 개발 DB 전용
 *
 *   node scripts/blog-drafts-20261228.js            초안(draft)으로 넣기/다시 넣기 — 이미 발행된 글은 건드리지 않음
 *   node scripts/blog-drafts-20261228.js --publish  Irene 승인 뒤: 발행 상태로 바꿈 → 다음 배포 때
 *                                                   sync-contents-to-prod.js(--since=90d) 가 운영에 올린다
 * 초안은 공개 화면·운영 동기화에 나가지 않는다.
 */
require('dotenv/config');
if (process.env.NODE_ENV === 'production') { console.error('개발 DB 전용입니다.'); process.exit(1); }
const Content = require('../models/Content');
const { sequelize } = require('../config/database');
const GROUPS = require('./data/blog-drafts-20261228');
const PUBLISH = process.argv.includes('--publish');
const CATEGORY_GUIDES = 6;

(async () => {
  await sequelize.transaction(async (transaction) => {
    let nextGroup = (await Content.max('translation_group_id', { transaction })) || 0;
    const now = new Date();
    for (const g of GROUPS) {
      const existing = await Content.findAll({ where: { type: 'blog', slug: g.posts.map(p => p.slug) }, transaction });
      const groupId = existing[0]?.translation_group_id || ++nextGroup;
      for (const p of g.posts) {
        const row = existing.find(r => r.slug === p.slug && r.language === p.language);
        if (row?.status === 'published') { console.log(`이미 발행됨 — 그대로 둠: ${p.slug}`); continue; }
        const values = {
          ...p, type: 'blog', category_id: CATEGORY_GUIDES, translation_group_id: groupId, author_name: 'PurpleHere Team',
          target_persona: g.persona, funnel_stage: 'MOFU', content_tier: 'evergreen', problem_category: 'operations',
          status: PUBLISH ? 'published' : 'draft', published_at: PUBLISH ? now : null,
        };
        const saved = row ? await row.update(values, { transaction }) : await Content.create(values, { transaction });
        console.log(`${saved.status} #${saved.id} 묶음 ${groupId} ${p.language} ${p.slug}`);
      }
    }
  });
  process.exit(0);
})().catch(e => { console.error('실패:', e.message); process.exit(1); });
