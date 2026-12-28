/**
 * e-Invoice 블로그 6편 사실 바로잡기 (2026-12-28 · 작업방 349d1385)
 *
 * 왜: 영·말·중 «의무 대상» 글은 옛 기준(RM1M)이고, «RM10,000» 글은 완화 기간에도 적용된다고 써서 HASiL 지침과 반대였다.
 *     두 묶음 모두 우리 제품이 MyInvois 를 처리하거나 곧 처리하는 것처럼 읽혔다(그런 기능은 없다).
 * 무엇: scripts/data/einvoice-blog-fix-20261228.js 의 내용으로 제목·본문·요약·검색용 글을 바꾼다. 주소(slug)·발행일은 그대로.
 *      옛 사실로 만든 홍보 문구(video_prompt·social_post 등)는 다시 쓰이지 않게 비운다.
 *
 * 성질: 멱등. 본문 지문이 «고치기 전 운영 본문» 과 같을 때만 바꾼다 — 이미 바뀐 줄은 건너뛰고,
 *       관리자가 직접 고친 줄은 덮지 않고 알려 준다. 스키마 변경 없음.
 * 되돌리기: 배포 전 DB 덤프(db_predeploy_*) 의 contents 표.
 */
require('dotenv/config');
const crypto = require('crypto');
const path = require('path');
const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');

const TAG = '[einvoice-blog-fix-20261228]';
const ROWS = require(path.join(__dirname, 'data', 'einvoice-blog-fix-20261228.js'));
const sha = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

async function main() {
  const t = await sequelize.transaction();
  try {
    let changed = 0, already = 0;
    for (const r of ROWS) {
      const [cur] = await sequelize.query(
        "SELECT id, content FROM contents WHERE type = 'blog' AND slug = :slug AND language = :language FOR UPDATE",
        { replacements: r, type: QueryTypes.SELECT, transaction: t });
      if (!cur) { console.log(`${TAG} 글 없음 — ${r.language}/${r.slug}`); continue; }
      const now = sha(cur.content);
      if (now === sha(r.content)) { already++; continue; }
      if (now !== r.old_sha256) { console.log(`${TAG} ⚠ 누가 고친 글이라 덮지 않음 — ${r.language}/${r.slug} (지문 ${now})`); continue; }
      await sequelize.query(
        `UPDATE contents SET title = :title, content = :content, excerpt = :excerpt, seo_title = :seo_title,
                seo_description = :seo_description, seo_keywords = :seo_keywords, ai_summary = :ai_summary,
                video_script = NULL, thumbnail_copy = NULL, social_captions = NULL, video_prompt = NULL, social_post = NULL,
                updated_at = NOW()
          WHERE id = :id`,
        { replacements: { ...r, id: cur.id }, type: QueryTypes.UPDATE, transaction: t });
      changed++;
    }
    await t.commit();
    console.log(`${TAG} 바꿈 ${changed} · 이미 됨 ${already} · 전체 ${ROWS.length}`);
  } catch (err) {
    await t.rollback();
    throw err;
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => { console.error(`${TAG} 실패:`, e.message); process.exit(1); });
