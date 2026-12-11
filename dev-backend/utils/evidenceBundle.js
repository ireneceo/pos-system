/**
 * 증빙 자료 모으기 — 순수 계산 (2026-12-06 · 설계 .claude/fable-design-20261206-evidence-export.md)
 *
 * Irene «영수증을 … 월마다나 기간마다 날짜별로 정리된 폴더 안에 … 파일명에 날짜랑 금액 … 인보이스도 …
 *        폴더마다 들어간 금액이 제대로 표시되고 … 그 총합을 한번에 회사통장에서 결제해»
 *
 * 줄(발주 + 파일 상태) → 날짜·금액·이름·폴더·합계·CSV. DB·디스크를 만지지 않는다(jest 로 검산).
 *
 * 약속(§4): 폴더 이름의 금액 = 그 폴더 안 파일 이름 금액의 합. 이름·폴더·합계·CSV 는 전부 여기서 정한다 —
 *   화면은 받은 대로 그리고, 받은 대로 묶기만 한다.
 * 금액은 새 공식을 만들지 않는다 — services/purchaseOrderPayment.payableFrom (발주 Pay 와 같은 금액).
 */
const { payableFrom } = require('../services/purchaseOrderPayment');
const { currencySymbol } = require('./currency');

const KINDS = ['receipt', 'invoice'];
const LANGS = ['en', 'ko', 'zh', 'ms'];
const MAX_DAYS = 92;
const MAX_FILES = 300;   // Fable 게이트 보완: 파일마다 1요청 — 매장 IP 공용 API 한도(15분 5,000)의 6% 이내
const MAX_BYTES = 300 * 1024 * 1024;
const MAX_PATH = 180;

// 서버가 이름을 정하므로 폴더·CSV 글자도 서버가 4언어로 갖는다(화면 번역 키와 별개 — 파일 안에 남는 글자).
const L = {
  en: {
    receipt: 'Receipts', invoice: 'Invoices', excluded: 'Not counted', unit: 'files',
    reason: { refunded: 'Refunded', cancelled: 'Cancelled', other_currency: 'Other currency', missing_file: 'File missing' },
    basis: { paid: 'Paid date', invoice: 'Invoice date', received: 'Received date', uploaded: 'Uploaded date' },
    amountBasis: { purchase_order: 'Order amount', supplier_invoice: 'Supplier invoice amount' },
    method: { cash: 'Store cash', personal: 'Personal money', bank_transfer: 'Bank transfer', card: 'Card', internal: 'Internal', none: '-' },
    pay: { paid: 'Paid', unpaid: 'Unpaid', refunded: 'Refunded' },
    flag: { amount_check: 'Check amount', missing_file: 'File missing', refunded: 'Refunded', cancelled: 'Cancelled', other_currency: 'Other currency' },
    list: ['Date', 'Date basis', 'Amount', 'Currency', 'Amount basis', 'Supplier', 'PO number', 'Invoice number', 'Payment status', 'Payment method', 'Paid by', 'Reimbursed', 'Uploaded by', 'Uploaded at', 'Original file name', 'Path in ZIP', 'Check'],
    s: {
      title: 'Evidence summary', store: 'Store', period: 'Period', generated: 'Generated', kind: 'Type',
      total: 'Total', count: 'Count', byDate: 'By date', date: 'Date', byMethod: 'By payment method', method: 'Payment method',
      personalOpen: 'Personal money — not yet reimbursed', personalDone: 'Personal money — reimbursed',
      byPay: 'By payment status', unpaid: 'Not yet paid', paid: 'Paid',
      missingEvidence: 'Paid without receipt (cash / personal money)', excluded: 'Not counted in totals', reasonCol: 'Reason',
      amount: 'Amount', supplier: 'Supplier', po: 'PO number',
    },
  },
  ko: {
    receipt: '영수증', invoice: '인보이스', excluded: '합계에 넣지 않은 것', unit: '건',
    reason: { refunded: '환불됨', cancelled: '취소됨', other_currency: '다른 통화', missing_file: '파일 없음' },
    basis: { paid: '결제일', invoice: '인보이스 날짜', received: '받은 날', uploaded: '올린 날' },
    amountBasis: { purchase_order: '발주 금액', supplier_invoice: '공급업체 청구액' },
    method: { cash: '매장 현금', personal: '개인 돈', bank_transfer: '계좌이체', card: '카드', internal: '내부 정산', none: '-' },
    pay: { paid: '낸 것', unpaid: '안 낸 것', refunded: '환불됨' },
    flag: { amount_check: '금액 확인', missing_file: '파일 없음', refunded: '환불됨', cancelled: '취소됨', other_currency: '다른 통화' },
    list: ['날짜', '날짜 기준', '금액', '통화', '금액 기준', '공급업체', '발주번호', '인보이스번호', '결제 상태', '결제수단', '낸 사람', '개인 돈 갚음', '올린 사람', '올린 때', '원래 파일명', 'ZIP 안 경로', '확인'],
    s: {
      title: '증빙 자료 요약', store: '매장', period: '기간', generated: '만든 시각', kind: '종류',
      total: '합계', count: '건수', byDate: '날짜별', date: '날짜', byMethod: '결제수단별', method: '결제수단',
      personalOpen: '개인 돈 — 아직 안 갚음', personalDone: '개인 돈 — 갚음',
      byPay: '결제 상태별', unpaid: '아직 안 낸 것', paid: '낸 것',
      missingEvidence: '영수증 없는 결제 (현금·개인 돈)', excluded: '합계에 넣지 않은 것', reasonCol: '사유',
      amount: '금액', supplier: '공급업체', po: '발주번호',
    },
  },
  zh: {
    receipt: '收据', invoice: '发票', excluded: '未计入合计', unit: '件',
    reason: { refunded: '已退款', cancelled: '已取消', other_currency: '其他货币', missing_file: '文件缺失' },
    basis: { paid: '付款日', invoice: '发票日期', received: '收货日', uploaded: '上传日' },
    amountBasis: { purchase_order: '订单金额', supplier_invoice: '供应商发票金额' },
    method: { cash: '门店现金', personal: '个人垫付', bank_transfer: '银行转账', card: '刷卡', internal: '内部结算', none: '-' },
    pay: { paid: '已付', unpaid: '未付', refunded: '已退款' },
    flag: { amount_check: '核对金额', missing_file: '文件缺失', refunded: '已退款', cancelled: '已取消', other_currency: '其他货币' },
    list: ['日期', '日期依据', '金额', '货币', '金额依据', '供应商', '采购单号', '发票号', '付款状态', '付款方式', '付款人', '个人垫付已还', '上传人', '上传时间', '原文件名', 'ZIP 内路径', '核对'],
    s: {
      title: '凭证汇总', store: '门店', period: '期间', generated: '生成时间', kind: '类型',
      total: '合计', count: '件数', byDate: '按日期', date: '日期', byMethod: '按付款方式', method: '付款方式',
      personalOpen: '个人垫付 — 未还', personalDone: '个人垫付 — 已还',
      byPay: '按付款状态', unpaid: '未付', paid: '已付',
      missingEvidence: '已付款但无收据（现金 / 个人垫付）', excluded: '未计入合计', reasonCol: '原因',
      amount: '金额', supplier: '供应商', po: '采购单号',
    },
  },
  ms: {
    receipt: 'Resit', invoice: 'Invois', excluded: 'Tidak dikira', unit: 'fail',
    reason: { refunded: 'Dipulangkan', cancelled: 'Dibatalkan', other_currency: 'Mata wang lain', missing_file: 'Fail tiada' },
    basis: { paid: 'Tarikh bayar', invoice: 'Tarikh invois', received: 'Tarikh terima', uploaded: 'Tarikh muat naik' },
    amountBasis: { purchase_order: 'Jumlah pesanan', supplier_invoice: 'Jumlah invois pembekal' },
    method: { cash: 'Tunai kedai', personal: 'Wang peribadi', bank_transfer: 'Pindahan bank', card: 'Kad', internal: 'Dalaman', none: '-' },
    pay: { paid: 'Dibayar', unpaid: 'Belum dibayar', refunded: 'Dipulangkan' },
    flag: { amount_check: 'Semak jumlah', missing_file: 'Fail tiada', refunded: 'Dipulangkan', cancelled: 'Dibatalkan', other_currency: 'Mata wang lain' },
    list: ['Tarikh', 'Asas tarikh', 'Jumlah', 'Mata wang', 'Asas jumlah', 'Pembekal', 'No. PO', 'No. invois', 'Status bayaran', 'Kaedah bayaran', 'Dibayar oleh', 'Dibayar balik', 'Dimuat naik oleh', 'Masa muat naik', 'Nama fail asal', 'Laluan dalam ZIP', 'Semak'],
    s: {
      title: 'Ringkasan bukti', store: 'Kedai', period: 'Tempoh', generated: 'Dijana', kind: 'Jenis',
      total: 'Jumlah', count: 'Bilangan', byDate: 'Ikut tarikh', date: 'Tarikh', byMethod: 'Ikut kaedah bayaran', method: 'Kaedah bayaran',
      personalOpen: 'Wang peribadi — belum dibayar balik', personalDone: 'Wang peribadi — sudah dibayar balik',
      byPay: 'Ikut status bayaran', unpaid: 'Belum dibayar', paid: 'Dibayar',
      missingEvidence: 'Dibayar tanpa resit (tunai / wang peribadi)', excluded: 'Tidak dikira dalam jumlah', reasonCol: 'Sebab',
      amount: 'Jumlah', supplier: 'Pembekal', po: 'No. PO',
    },
  },
};

// ── 작은 도구 ──
const cents = (v) => Math.round(Number(v || 0) * 100);
const fmt = (c) => (c / 100).toFixed(2);           // 천 단위 쉼표 없음(파일 이름에서 정렬·합산 쉬움)
const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

/** 매장 시간대의 날짜(YYYY-MM-DD). SQL 시간대 계산 금지 — 여기 한 곳(설계 §7). */
function localDate(value, timeZone) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  // en-CA 는 YYYY-MM-DD 로 찍힌다.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function localDateTime(value, timeZone) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const g = (t) => (p.find(x => x.type === t) || {}).value || '';
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}`;
}

/** DATEONLY 칸 → YYYY-MM-DD (Date 로 오면 UTC 날짜 그대로 — 날짜 칸은 시간대가 없다). */
function dateOnly(v) {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return null;
}

function daysBetween(start, end) {
  return Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000) + 1;
}

/**
 * 파일·폴더 이름에 들어가는 글자 씻기 (§4 · §8-8).
 * 경로 구분자·윈도 금지 글자·제어문자 제거 → 공백은 '-' → 앞뒤 점/공백/대시 제거 → max 자에서 자름.
 */
function cleanName(s, max = 30, fallback = 'Supplier') {
  let t = String(s == null ? '' : s)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.\-\s]+|[.\-\s]+$/g, '');
  t = Array.from(t).slice(0, max).join('').replace(/[.\-\s]+$/g, '');
  return t || fallback;
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csvLine = (arr) => arr.map(csvCell).join(',');

/**
 * 줄 하나의 날짜·기준 (§3 표).
 * 영수증 = 낸 날(paid_at, 매장 시간대) · 인보이스 = invoice_date → 받은 날 → 올린 날.
 */
function evidenceDate(kind, row, timeZone) {
  if (kind === 'receipt') {
    const d = localDate(row.paid_at, timeZone);
    if (d) return { date: d, basis: 'paid' };
    return { date: localDate(row.receipt_uploaded_at, timeZone), basis: 'uploaded' };
  }
  const inv = dateOnly(row.invoice_date);
  if (inv) return { date: inv, basis: 'invoice' };
  const rec = localDate(row.received_at, timeZone);
  if (rec) return { date: rec, basis: 'received' };
  return { date: localDate(row.external_invoice_uploaded_at, timeZone), basis: 'uploaded' };
}

/**
 * @param {object} p
 *  kind 'receipt'|'invoice' · start/end 'YYYY-MM-DD' · timeZone · lang · pay 'all'|'paid'|'unpaid'
 *  entity {type,id,name,currency}
 *  rows [{ po_id, po_number, seller_name, is_external, status, payment_status, payment_method,
 *          paid_at, received_at, invoice_date, receipt_uploaded_at, external_invoice_uploaded_at,
 *          total_amount, invoice_total, returned_amount, invoice_reconciled_at, currency,
 *          url, original_filename, invoice_number, paid_by_name, uploaded_by_name, reimbursed_at,
 *          cash_movement_amount, file:{ok,size,ext} }]
 *  missingEvidenceRows (영수증만) [{ po_id, po_number, seller_name, is_external, payment_method, paid_at, … 금액 칸 }]
 *  generatedAt Date
 */
function buildBundle(p) {
  const kind = p.kind;
  const lang = LANGS.includes(p.lang) ? p.lang : 'en';
  const T = L[lang];
  const tz = p.timeZone;
  const pay = p.pay || 'all';
  const baseCurrency = String((p.entity && p.entity.currency) || 'MYR').toUpperCase();
  const sym = currencySymbol(baseCurrency) || baseCurrency;
  const money = (c) => `${sym}${fmt(c)}`;

  // 1) 날짜·금액·분류
  const all = [];
  for (const r of p.rows || []) {
    const { date, basis } = evidenceDate(kind, r, tz);
    if (!date || date < p.start || date > p.end) continue;
    if (kind === 'invoice' && pay !== 'all') {
      const isPaid = r.payment_status === 'paid';
      if (pay === 'paid' && !isPaid) continue;
      if (pay === 'unpaid' && isPaid) continue;
    }
    const payable = payableFrom(r, !!r.is_external);
    const amountC = cents(payable.amount);
    const cur = String(r.currency || baseCurrency).toUpperCase();
    const flags = [];
    let reason = null;
    if (kind === 'receipt' && r.payment_status === 'refunded') reason = 'refunded';
    else if (kind === 'invoice' && r.status === 'cancelled') reason = 'cancelled';
    else if (cur !== baseCurrency) reason = 'other_currency';
    if (!r.file || !r.file.ok) flags.push('missing_file');
    if (reason) flags.push(reason);
    // 현금 결제 뒤 반품 등으로 금고 이동 금액과 다르면 표시만(합계는 payableFrom 그대로)
    if (kind === 'receipt' && r.payment_method === 'cash' && r.cash_movement_amount != null
        && cents(r.cash_movement_amount) !== amountC) flags.push('amount_check');
    all.push({ r, date, basis, amountC, amountBasis: payable.basis, currency: cur, reason, flags });
  }
  all.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.r.po_id - b.r.po_id));

  // 2) 같은 파일을 여러 발주가 쓰면 한 줄로 (금액 합 · 발주번호 전부). 같은 무리(포함/제외)끼리만 합친다.
  const merged = [];
  const byUrl = new Map();
  for (const e of all) {
    const group = e.reason ? `x:${e.reason}` : (e.flags.includes('missing_file') ? 'm' : 'in');
    const key = `${group}|${e.r.url}`;
    const hit = byUrl.get(key);
    if (hit) {
      hit.amountC += e.amountC;
      hit.pos.push(e.r);
      for (const f of e.flags) if (!hit.flags.includes(f)) hit.flags.push(f);
      continue;
    }
    const item = { ...e, group, pos: [e.r], flags: [...e.flags] };
    byUrl.set(key, item);
    merged.push(item);
  }

  const included = merged.filter(m => m.group === 'in');
  const missing = merged.filter(m => m.group === 'm');
  const excluded = merged.filter(m => m.group.startsWith('x:'));

  // 3) 폴더 합계 (센트 정수로)
  const sumC = (arr) => arr.reduce((s, x) => s + x.amountC, 0);
  const label = (name, arr) => `${name} (${money(sumC(arr))} · ${arr.length}${lang === 'en' || lang === 'ms' ? ' ' : ''}${T.unit})`;

  const root = `Evidence_${cleanName(p.entity && p.entity.name, 40, 'Store')}_${p.start}_${p.end}`;
  const kindFolder = label(T[kind], included);
  const months = new Map();
  for (const it of included) {
    const m = it.date.slice(0, 7);
    if (!months.has(m)) months.set(m, new Map());
    const days = months.get(m);
    if (!days.has(it.date)) days.set(it.date, []);
    days.get(it.date).push(it);
  }

  const folders = [{ level: 'kind', path: `${root}/${kindFolder}`, total: fmt(sumC(included)), count: included.length }];
  const used = new Set();
  const fileName = (it, ext) => {
    const first = it.pos[0];
    const more = it.pos.length > 1 ? `+${it.pos.length - 1}` : '';
    const invNo = kind === 'invoice' && first.invoice_number ? `_${cleanName(first.invoice_number, 20, '')}` : '';
    let supplier = cleanName(first.seller_name, 30);
    const tail = `${cleanName(first.po_number || `PO-${first.po_id}`, 40, `PO-${first.po_id}`)}${more}${invNo}`;
    const e = ext ? `.${ext}` : '';
    return { head: `${it.date}_${sym}${fmt(it.amountC)}_`, supplier, tail, e };
  };
  const place = (dir, it) => {
    const parts = fileName(it, it.pos[0].file && it.pos[0].file.ext);
    let base = `${parts.head}${parts.supplier}_${parts.tail}`;
    // 경로 180자 이하 — 넘으면 업체 이름을 줄인다
    const over = (dir.length + 1 + base.length + parts.e.length + 3) - MAX_PATH;
    if (over > 0) {
      const sup = Array.from(parts.supplier);
      const keep = Math.max(3, sup.length - over);
      base = `${parts.head}${sup.slice(0, keep).join('')}_${parts.tail}`;
    }
    let name = `${base}${parts.e}`;
    let n = 2;
    while (used.has(`${dir}/${name}`.toLowerCase())) { name = `${base}_${n}${parts.e}`; n += 1; }
    used.add(`${dir}/${name}`.toLowerCase());
    return `${dir}/${name}`;
  };

  for (const [m, days] of months) {
    const monthItems = [...days.values()].flat();
    const mDir = `${root}/${kindFolder}/${label(m, monthItems)}`;
    folders.push({ level: 'month', path: mDir, total: fmt(sumC(monthItems)), count: monthItems.length });
    for (const [d, items] of days) {
      const dDir = `${mDir}/${label(d, items)}`;
      folders.push({ level: 'day', path: dDir, total: fmt(sumC(items)), count: items.length });
      for (const it of items) it.zip_path = place(dDir, it);
    }
  }
  if (excluded.length) {
    const xDir = `${root}/${T.excluded}`;
    for (const it of excluded) {
      const parts = fileName(it, it.pos[0].file && it.pos[0].file.ext);
      // 제외 폴더는 이름 앞에 사유 — 합계 폴더와 헷갈리지 않게
      const prefix = `${cleanName(T.reason[it.reason], 20, it.reason)}_`;
      let name = `${prefix}${parts.head}${parts.supplier}_${parts.tail}${parts.e}`;
      let n = 2;
      while (used.has(`${xDir}/${name}`.toLowerCase())) { name = `${prefix}${parts.head}${parts.supplier}_${parts.tail}_${n}${parts.e}`; n += 1; }
      used.add(`${xDir}/${name}`.toLowerCase());
      it.zip_path = (it.pos[0].file && it.pos[0].file.ok) ? `${xDir}/${name}` : null;
    }
  }
  for (const it of missing) it.zip_path = null;

  // 4) 합계
  const totals = { amount: fmt(sumC(included)), count: included.length, currency: baseCurrency, symbol: sym };
  if (kind === 'receipt') {
    const by = {};
    for (const it of included) {
      const r0 = it.pos[0];
      let k = r0.payment_method || 'none';
      if (k === 'personal') k = r0.reimbursed_at ? 'personal_reimbursed' : 'personal_open';
      by[k] = by[k] || { amountC: 0, count: 0 };
      by[k].amountC += it.amountC; by[k].count += 1;
    }
    totals.by_method = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, { amount: fmt(v.amountC), count: v.count }]));
  } else {
    const paid = included.filter(it => it.pos[0].payment_status === 'paid');
    const unpaid = included.filter(it => it.pos[0].payment_status !== 'paid');
    totals.paid = { amount: fmt(sumC(paid)), count: paid.length };
    totals.unpaid = { amount: fmt(sumC(unpaid)), count: unpaid.length };
  }

  // 5) 영수증 없는 결제 (영수증만 · 합계에 안 섞음)
  const missingEvidence = [];
  if (kind === 'receipt') {
    for (const r of p.missingEvidenceRows || []) {
      const d = localDate(r.paid_at, tz);
      if (!d || d < p.start || d > p.end) continue;
      missingEvidence.push({
        po_id: r.po_id, po_number: r.po_number, seller_name: r.seller_name || '', date: d,
        amount: fmt(cents(payableFrom(r, !!r.is_external).amount)), payment_method: r.payment_method,
        reimbursed_at: r.reimbursed_at || null,
      });
    }
    missingEvidence.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.po_id - b.po_id));
  }

  // 6) 화면·CSV 줄
  const outRow = (it) => {
    const r0 = it.pos[0];
    const size = it.pos[0].file && it.pos[0].file.ok ? it.pos[0].file.size : 0;
    return {
      key: `${it.group}:${r0.po_id}`,
      po_id: r0.po_id,
      po_ids: it.pos.map(x => x.po_id),
      po_numbers: it.pos.map(x => x.po_number || `PO-${x.po_id}`),
      seller_name: r0.seller_name || '',
      date: it.date, date_basis: it.basis,
      amount: fmt(it.amountC), amount_basis: it.amountBasis, currency: it.currency,
      payment_status: r0.payment_status, payment_method: r0.payment_method || null,
      paid_by: r0.paid_by_name || null, reimbursed_at: r0.reimbursed_at || null,
      invoice_number: r0.invoice_number || null,
      uploaded_by: r0.uploaded_by_name || null,
      uploaded_at: kind === 'receipt' ? (r0.receipt_uploaded_at || null) : (r0.external_invoice_uploaded_at || null),
      original_filename: r0.original_filename || null,
      file: { ok: !!(r0.file && r0.file.ok), size, ext: (r0.file && r0.file.ext) || null },
      zip_path: it.zip_path || null,
      reason: it.reason || (it.group === 'm' ? 'missing_file' : null),
      flags: it.flags,
    };
  };
  const rows = included.map(outRow);
  const excludedRows = excluded.map(outRow);
  const missingRows = missing.map(outRow);

  const methodLabel = (m) => T.method[m || 'none'] || m || '-';
  const listCsvLines = [csvLine(T.list)];
  for (const r of [...rows, ...missingRows, ...excludedRows]) {
    listCsvLines.push(csvLine([
      r.date, T.basis[r.date_basis] || r.date_basis, r.amount, r.currency, T.amountBasis[r.amount_basis] || r.amount_basis,
      r.seller_name, r.po_numbers.join(' / '), r.invoice_number || '',
      T.pay[r.payment_status] || r.payment_status || '', methodLabel(r.payment_method), r.paid_by || '',
      r.payment_method === 'personal' ? (r.reimbursed_at ? localDate(r.reimbursed_at, tz) : '-') : '',
      r.uploaded_by || '', localDateTime(r.uploaded_at, tz), r.original_filename || '', r.zip_path || '',
      r.flags.map(f => T.flag[f] || f).join(' / '),
    ]));
  }
  const listCsv = '﻿' + listCsvLines.join('\r\n') + '\r\n';

  const S = T.s;
  const sl = [];
  sl.push(csvLine([S.title]));
  sl.push(csvLine([S.store, (p.entity && p.entity.name) || '']));
  sl.push(csvLine([S.period, `${p.start} ~ ${p.end}`]));
  sl.push(csvLine([S.generated, localDateTime(p.generatedAt || new Date(), tz)]));
  sl.push(csvLine([S.kind, T[kind]]));
  sl.push(csvLine([S.total, totals.amount, baseCurrency]));
  sl.push(csvLine([S.count, totals.count]));
  sl.push('');
  sl.push(csvLine([S.byDate]));
  sl.push(csvLine([S.date, S.amount, S.count]));
  for (const f of folders.filter(x => x.level === 'day')) {
    sl.push(csvLine([f.path.split('/').pop().slice(0, 10), f.total, f.count]));
  }
  sl.push('');
  if (kind === 'receipt') {
    sl.push(csvLine([S.byMethod]));
    sl.push(csvLine([S.method, S.amount, S.count]));
    for (const [k, v] of Object.entries(totals.by_method)) {
      const name = k === 'personal_open' ? S.personalOpen : k === 'personal_reimbursed' ? S.personalDone : methodLabel(k);
      sl.push(csvLine([name, v.amount, v.count]));
    }
    sl.push('');
    sl.push(csvLine([S.missingEvidence]));
    sl.push(csvLine([S.date, S.amount, S.supplier, S.po, S.method]));
    for (const m of missingEvidence) sl.push(csvLine([m.date, m.amount, m.seller_name, m.po_number || `PO-${m.po_id}`, methodLabel(m.payment_method)]));
  } else {
    sl.push(csvLine([S.byPay]));
    sl.push(csvLine([S.unpaid, totals.unpaid.amount, totals.unpaid.count]));
    sl.push(csvLine([S.paid, totals.paid.amount, totals.paid.count]));
  }
  sl.push('');
  sl.push(csvLine([S.excluded]));
  sl.push(csvLine([S.date, S.amount, S.supplier, S.po, S.reasonCol]));
  for (const r of [...missingRows, ...excludedRows]) {
    sl.push(csvLine([r.date, r.amount, r.seller_name, r.po_numbers.join(' / '), T.reason[r.reason] || r.reason]));
  }
  const summaryCsv = '﻿' + sl.join('\r\n') + '\r\n';

  // 7) 한도
  const files = rows.length + excludedRows.filter(r => r.zip_path).length;
  const bytes = [...rows, ...excludedRows].reduce((s, r) => s + (r.zip_path ? r.file.size : 0), 0);

  return {
    root,
    kind_folder: kindFolder,
    rows,
    excluded: excludedRows,
    missing_file: missingRows,
    missing_evidence: missingEvidence,
    folders,
    totals,
    csv: {
      summary: { path: `${root}/${lang === 'ko' ? '요약' : lang === 'zh' ? '汇总' : lang === 'ms' ? 'Ringkasan' : 'Summary'}.csv`, content: summaryCsv },
      list: { path: `${root}/${kindFolder}/${lang === 'ko' ? '목록' : lang === 'zh' ? '清单' : lang === 'ms' ? 'Senarai' : 'List'}.csv`, content: listCsv },
    },
    limits: { files, bytes, max_files: MAX_FILES, max_bytes: MAX_BYTES, over: files > MAX_FILES || bytes > MAX_BYTES },
  };
}

/** 이름에서 금액 읽기 — 폴더 «(RM12.50 · 3건)» · 파일 «YYYY-MM-DD_RM12.50_…» (검사용, 약속 대조) */
function amountInFolderName(name) {
  const m = /\((?:[^\d\s(]*?)(\d+\.\d{2}) · (\d+)/.exec(name);
  return m ? { cents: cents(m[1]), count: Number(m[2]) } : null;
}
function amountInFileName(name) {
  const m = /^\d{4}-\d{2}-\d{2}_[^\d_]*?(\d+\.\d{2})_/.exec(name);
  return m ? cents(m[1]) : null;
}

/**
 * 약속 검사: 모든 폴더 이름 금액 = 그 폴더 아래 파일 이름 금액 합, 그리고 = totals.amount.
 * @returns {string[]} 어긋난 곳(빈 배열 = 통과)
 */
function checkFolderInvariant(bundle) {
  const errs = [];
  const files = bundle.rows.map(r => r.zip_path).filter(Boolean);
  for (const f of bundle.folders) {
    const own = amountInFolderName(f.path.split('/').pop());
    if (!own) { errs.push(`no amount in folder name: ${f.path}`); continue; }
    const under = files.filter(p => p.startsWith(f.path + '/'));
    const sum = under.reduce((s, p) => s + (amountInFileName(p.split('/').pop()) || 0), 0);
    if (own.cents !== sum) errs.push(`folder ${f.path}: name ${own.cents} != files ${sum}`);
    if (own.count !== under.length) errs.push(`folder ${f.path}: count ${own.count} != files ${under.length}`);
    if (cents(f.total) !== own.cents) errs.push(`folder ${f.path}: total ${f.total} != name`);
  }
  const rowSum = bundle.rows.reduce((s, r) => s + cents(r.amount), 0);
  if (rowSum !== cents(bundle.totals.amount)) errs.push(`rows ${rowSum} != totals ${bundle.totals.amount}`);
  return errs;
}

module.exports = {
  buildBundle, checkFolderInvariant, cleanName, localDate, evidenceDate, daysBetween, isYmd,
  amountInFolderName, amountInFileName,
  KINDS, LANGS, MAX_DAYS, MAX_FILES, MAX_BYTES,
};
