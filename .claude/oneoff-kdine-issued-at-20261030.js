// 일회성 · 운영 전용 — K-DINE IPC(매장 8) 브랜드 2 청구서 6장 발행일 → 배송 완료일
// (2026-10-30 Irene «인보이스 이슈드날짜가 왜 오늘이야? 배송완료일 기준으로 다 발행일 맞춰»)
// 값 = 각 발주 tracking_info 의 마지막 delivered 시각(UTC, 운영 읽기로 확인). 화면 «Date» 는 issued_at 을 보여 준다.
// 트랜잭션 · 행마다 영향 1 확인 · 하나라도 다르면 ROLLBACK · 전후 출력. 번호·금액·마감일·정산서 묶음은 그대로.
// 실행: scp 로 운영 /tmp 에 올린 뒤 production-backend 에서 node 로 (아래 상황판 명령).
const { sequelize } = require('/var/www/production-backend/config/database');
const FIX = [
  // [청구서 id, 발주 id, 배송 완료 UTC]
  [206, 107, '2026-10-08 15:14:02'], // TRD-BRD2-20261012-001 · PO-R8-20261005-007 → 10/08 (매장 23:14)
  [424, 120, '2026-10-15 17:58:34'], // TRD-BRD2-20261030-001 · PO-R8-20261012-003 → 10/16 (매장 01:58)
  [427, 126, '2026-10-15 17:57:44'], // TRD-BRD2-20261030-002 · PO-R8-20261015-003 → 10/16 (매장 01:57)
  [434, 144, '2026-10-23 03:42:37'], // TRD-BRD2-20261030-003 · PO-R8-20261019-007 → 10/23 (매장 11:42)
  [442, 151, '2026-10-30 15:20:20'], // TRD-BRD2-20261030-004 · PO-R8-20261021-001 → 10/30 (매장 23:20)
  [448, 169, '2026-10-29 18:44:49'], // TRD-BRD2-20261030-005 · PO-R8-20261026-003 → 10/30 (매장 02:44)
];
(async () => {
  const ids = FIX.map((f) => f[0]);
  const show = async (label) => {
    const [rows] = await sequelize.query(`SELECT id, invoice_number, issued_at, total_amount, status, parent_soa_invoice_id FROM invoices WHERE id IN (${ids.join(',')}) ORDER BY id`);
    console.log(label);
    rows.forEach((r) => console.log(' ', r.id, r.invoice_number, new Date(r.issued_at).toISOString(), r.total_amount, r.status, 'SOA', r.parent_soa_invoice_id));
  };
  await show('BEFORE');
  const t = await sequelize.transaction();
  try {
    for (const [invId, poId, at] of FIX) {
      const [r] = await sequelize.query(
        `UPDATE invoices i JOIN purchase_orders p ON p.trade_invoice_id = i.id AND p.id = ?
            SET i.issued_at = ?
          WHERE i.id = ? AND i.issuer_type = 'brand' AND i.issuer_id = 2 AND i.payer_type = 'restaurant' AND i.payer_id = 8`,
        { replacements: [poId, at, invId], transaction: t });
      if (r.affectedRows !== 1) throw new Error(`invoice ${invId}: affected ${r.affectedRows}`);
    }
    await t.commit();
    console.log('COMMIT');
  } catch (e) {
    await t.rollback();
    console.log('ROLLBACK', e.message);
  }
  await show('AFTER');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
