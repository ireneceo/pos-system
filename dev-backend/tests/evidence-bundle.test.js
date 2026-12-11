/**
 * 증빙 자료 묶음 계산 검산 — utils/evidenceBundle (설계 .claude/fable-design-20261206-evidence-export.md §10-4)
 */
// 계산만 검산 — DB 연결 없이(금액 공식 payableFrom 은 진짜 함수를 쓴다)
jest.mock('../models', () => ({}));
jest.mock('../utils/sellerNames', () => ({ resolveSellers: async () => new Map(), isExternalSeller: () => true }));

const { buildBundle, checkFolderInvariant, cleanName, localDate, amountInFileName } = require('../utils/evidenceBundle');

const TZ = 'Asia/Kuala_Lumpur';
const base = (over) => ({
  po_id: 1, po_number: 'PO-1', seller_name: 'Guan Kee', is_external: true, status: 'received',
  payment_status: 'paid', payment_method: 'cash', paid_at: '2026-11-03T04:00:00Z', received_at: null,
  invoice_date: null, receipt_uploaded_at: '2026-11-04T04:00:00Z', external_invoice_uploaded_at: null,
  total_amount: '100.00', invoice_total: null, returned_amount: '0', invoice_reconciled_at: null, currency: 'MYR',
  url: '/uploads/attachments/a.jpg', original_filename: 'a.jpg', invoice_number: null,
  paid_by_name: 'Aina', uploaded_by_name: 'Aina', reimbursed_at: null, cash_movement_amount: null,
  file: { ok: true, size: 1000, ext: 'jpg' },
  ...over,
});
const entity = { type: 'restaurant', id: 38, name: 'Demo Store', currency: 'MYR' };
const run = (rows, extra = {}) => buildBundle({ kind: 'receipt', start: '2026-11-01', end: '2026-11-30', timeZone: TZ, lang: 'ko', entity, rows, ...extra });

describe('evidenceBundle', () => {
  test('folder amounts = sum of file name amounts (약속)', () => {
    const b = run([
      base({ po_id: 1, total_amount: '120.50' }),
      base({ po_id: 2, total_amount: '99.50', url: '/uploads/attachments/b.pdf', file: { ok: true, size: 5, ext: 'pdf' } }),
      base({ po_id: 3, total_amount: '88.00', paid_at: '2026-11-04T02:00:00Z', url: '/uploads/attachments/c.jpg' }),
    ]);
    expect(b.totals.amount).toBe('308.00');
    expect(b.totals.count).toBe(3);
    expect(checkFolderInvariant(b)).toEqual([]);
    expect(b.rows[0].zip_path).toMatch(/영수증 \(RM308\.00 · 3건\)\/2026-11 \(RM308\.00 · 3건\)\/2026-11-03 \(RM220\.00 · 2건\)\/2026-11-03_RM120\.50_Guan-Kee_PO-1\.jpg$/);
  });

  test('broken invariant is detected (검사가 실제로 실패하는지)', () => {
    const b = run([base({}), base({ po_id: 2, url: '/x2' })]);
    b.folders[0].path = b.folders[0].path.replace('RM200.00', 'RM201.00');
    expect(checkFolderInvariant(b).length).toBeGreaterThan(0);
  });

  test('month boundary uses store time zone (23:30 MYT = previous UTC day ok, 00:10 MYT 1 Dec goes out)', () => {
    const b = run([
      base({ po_id: 1, paid_at: '2026-11-30T15:30:00Z' }),            // 30 Nov 23:30 MYT
      base({ po_id: 2, paid_at: '2026-11-30T16:10:00Z', url: '/x2' }), // 1 Dec 00:10 MYT → 기간 밖
      base({ po_id: 3, paid_at: '2026-10-31T16:10:00Z', url: '/x3' }), // 1 Nov 00:10 MYT → 기간 안
    ]);
    expect(b.rows.map(r => [r.po_id, r.date])).toEqual([[3, '2026-11-01'], [1, '2026-11-30']]);
    expect(localDate('2026-11-30T16:10:00Z', TZ)).toBe('2026-12-01');
  });

  test('amount = payableFrom (reconciled external invoice minus returns)', () => {
    const b = buildBundle({
      kind: 'invoice', start: '2026-11-01', end: '2026-11-30', timeZone: TZ, lang: 'en', entity,
      rows: [base({ total_amount: '436.60', invoice_total: '355.00', returned_amount: '20.00', invoice_reconciled_at: '2026-11-14T00:00:00Z', invoice_date: '2026-11-13', payment_status: 'unpaid', payment_method: null })],
    });
    expect(b.rows[0].amount).toBe('335.00');
    expect(b.rows[0].amount_basis).toBe('supplier_invoice');
    expect(b.rows[0].date_basis).toBe('invoice');
    expect(b.totals.unpaid).toEqual({ amount: '335.00', count: 1 });
  });

  test('invoice without invoice_date falls back to received date', () => {
    const b = buildBundle({
      kind: 'invoice', start: '2026-11-01', end: '2026-11-30', timeZone: TZ, lang: 'en', entity,
      rows: [base({ invoice_date: null, received_at: '2026-11-09T17:00:00Z' })],
    });
    expect(b.rows[0].date).toBe('2026-11-10');
    expect(b.rows[0].date_basis).toBe('received');
  });

  test('refunded receipt → not counted, own folder; missing file → not in folders', () => {
    const b = run([
      base({ po_id: 1 }),
      base({ po_id: 2, payment_status: 'refunded', url: '/x2' }),
      base({ po_id: 3, url: '/x3', file: { ok: false, size: 0, ext: null } }),
    ]);
    expect(b.totals.amount).toBe('100.00');
    expect(b.excluded).toHaveLength(1);
    expect(b.excluded[0].zip_path).toMatch(/합계에 넣지 않은 것\/환불됨_2026-11-03_RM100\.00_/);
    expect(b.missing_file).toHaveLength(1);
    expect(b.missing_file[0].zip_path).toBeNull();
    expect(checkFolderInvariant(b)).toEqual([]);
  });

  test('shared file counted once with summed amount and +n', () => {
    const b = run([base({ po_id: 1, po_number: 'PO-A' }), base({ po_id: 2, po_number: 'PO-B', total_amount: '50.00' })]);
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0].amount).toBe('150.00');
    expect(b.rows[0].po_numbers).toEqual(['PO-A', 'PO-B']);
    expect(b.rows[0].zip_path).toMatch(/_PO-A\+1\.jpg$/);
  });

  test('same day same supplier same amount → _2; amount 0 kept', () => {
    const b = run([
      base({ po_id: 1, po_number: 'P' }),
      base({ po_id: 2, po_number: 'P', url: '/x2' }),
      base({ po_id: 3, total_amount: '0', url: '/x3' }),
    ]);
    const names = b.rows.map(r => r.zip_path.split('/').pop());
    expect(names).toContain('2026-11-03_RM100.00_Guan-Kee_P.jpg');
    expect(names).toContain('2026-11-03_RM100.00_Guan-Kee_P_2.jpg');
    expect(names.some(n => n.startsWith('2026-11-03_RM0.00_'))).toBe(true);
    expect(checkFolderInvariant(b)).toEqual([]);
  });

  test('dirty supplier name is cleaned; path ≤ 180', () => {
    const nasty = '../A/B:*?"<>|  한글 업체 ' + 'x'.repeat(200);
    const b = run([base({ seller_name: nasty })]);
    const name = b.rows[0].zip_path.split('/').pop();
    expect(name).not.toMatch(/[\\/:*?"<>|]/);
    expect(name.includes('..')).toBe(false);
    expect(b.rows[0].zip_path.length).toBeLessThanOrEqual(180);
    expect(cleanName('  ..  ')).toBe('Supplier');
    expect(cleanName('Tai Yang (M) Sdn. Bhd.')).toBe('Tai-Yang-(M)-Sdn.-Bhd');
  });

  test('receipt by_method splits personal open / reimbursed; missing evidence listed separately', () => {
    const b = run([
      base({ po_id: 1, payment_method: 'personal' }),
      base({ po_id: 2, payment_method: 'personal', reimbursed_at: '2026-11-20T00:00:00Z', url: '/x2' }),
      base({ po_id: 3, url: '/x3' }),
    ], { missingEvidenceRows: [{ po_id: 9, po_number: 'PO-9', seller_name: 'S', is_external: true, payment_method: 'cash', paid_at: '2026-11-05T04:00:00Z', total_amount: '42.00', returned_amount: 0 }] });
    expect(b.totals.by_method).toEqual({
      personal_open: { amount: '100.00', count: 1 },
      personal_reimbursed: { amount: '100.00', count: 1 },
      cash: { amount: '100.00', count: 1 },
    });
    expect(b.missing_evidence).toEqual([expect.objectContaining({ po_id: 9, amount: '42.00', date: '2026-11-05' })]);
    expect(b.totals.amount).toBe('300.00');
  });

  test('CSV has BOM and quotes commas/newlines', () => {
    const b = run([base({ seller_name: 'A, "B"\nC' })]);
    expect(b.csv.list.content.startsWith('﻿')).toBe(true);
    expect(b.csv.list.content).toContain('"A, ""B""\nC"');
    expect(b.csv.summary.path).toMatch(/요약\.csv$/);
    expect(amountInFileName('2026-11-03_RM12.50_X_P.jpg')).toBe(1250);
  });

  test('cash movement differing from payable is flagged', () => {
    const b = run([base({ cash_movement_amount: '90.00' })]);
    expect(b.rows[0].flags).toContain('amount_check');
    expect(b.totals.amount).toBe('100.00');
  });

  test('empty period → empty rows, totals 0, invariant ok', () => {
    const b = run([]);
    expect(b.rows).toEqual([]);
    expect(b.totals.amount).toBe('0.00');
    expect(checkFolderInvariant(b)).toEqual([]);
  });
});
