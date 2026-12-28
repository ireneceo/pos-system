/**
 * e-Invoice 블로그 6편의 바로잡은 글 (2026-12-28 · migrate-einvoice-blog-fix-20261228.js 가 읽음)
 *
 * 근거(모두 HASiL 원문, 2026-12-28 에 받아 읽음):
 *   - 언론 발표 2026-08-30: 의무 기준 RM1M → RM3M, 2026-09-01 부터
 *   - e-Invoice Guideline v4.8 (2026-08-30) §1.6.1(e) · §1.6.10 (면제와 예외)
 *   - e-Invoice Specific Guideline v4.10 (2026-12-16) §3.6.2 · Table 3.6 #7 («RM10,000 을 넘는» 거래) ·
 *     §14.4~14.5 (플랫폼) · Table 16.1 · §16.2(a)(d) · §16.3 (완화 기간 2027-12-31 까지, RM10,000 규칙도 포함) · §17 (자진 신고)
 *   - General FAQs (2026-12-16) Q12~Q20 · Q41 · Q57 · Q113 · Q116
 *
 * old_sha256 = 고치기 전 운영 본문의 지문. 본문이 이것과 다르면(누가 관리자 화면에서 고쳤으면) 덮지 않는다.
 */
const SRC = {
  media: 'https://www.hasil.gov.my/wp-content/uploads/20260830-Kenyataan-Media-HASiL_AMBANG-PENGECUALIAN-E_INVOIS-DINAIKKAN.pdf',
  guide: 'https://www.hasil.gov.my/wp-content/uploads/IRBM-e-Invoice-Guideline.pdf',
  specific: 'https://www.hasil.gov.my/wp-content/uploads/IRBM-e-Invoice-Specific-Guideline.pdf',
  faq: 'https://www.hasil.gov.my/wp-content/uploads/lhdnm-e-invoice-general-faqs.pdf',
};
const CELL = 'border:1px solid #E5E7EB;padding:10px 8px;text-align:left;vertical-align:top';
const table = (head, rows) => `<div style="overflow-x:auto;margin:24px 0"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.5"><thead><tr>${head.map(h => `<th scope="col" style="${CELL};background:#F9FAFB">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td style="${CELL}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const a = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
const BLOG = 'https://purplehere.com/blog/';

const who = {
  en: {
    slug: 'e-invoice-mandatory-2026-rm1m-restaurant-preparation-guide-1777437173603',
    old_sha256: '1b47d954116ed226',
    title: 'E-Invoice for Malaysian restaurants: who must issue it after the RM3 million change',
    seo_title: 'E-Invoice for Restaurants in Malaysia: The RM3 Million Rule',
    seo_description: 'Since 1 September 2026, most restaurants with annual sales under RM3 million are exempt from e-Invoice. Check the exceptions and what to do above that line.',
    seo_keywords: 'e-invoice for restaurant malaysia, e-invoice RM3 million, e-invoice exemption, MyInvois restaurant, pos system malaysia e-invoice',
    excerpt: 'The e-Invoice threshold rose from RM1 million to RM3 million on 1 September 2026. See whether your restaurant is exempt, which groups are not, and what to do if you are above the line.',
    ai_summary: 'Since 1 September 2026, Malaysian businesses with annual turnover below RM3 million are exempt from e-Invoice, unless a corporate shareholder, holding company, related company or joint venture has turnover of at least RM3 million. Businesses with turnover up to RM5 million that must comply can issue monthly consolidated e-Invoices until 31 December 2027.',
    content: `<p><strong>Short answer:</strong> Since 1 September 2026, a restaurant with annual sales below RM3 million does not have to issue e-Invoices, unless it belongs to a larger group. If yours sells RM3 million or more, you must issue them. Up to RM5 million, you can send one consolidated e-Invoice a month until 31 December 2027.</p>
<p><em>Updated 28 December 2026. This page used to say that restaurants from RM1 million had to comply. The threshold has since changed.</em></p>
<h2>Which group is your restaurant in?</h2>
${table(['Annual turnover', 'What applies now'], [
  ['Below RM3 million, no large company behind you', 'Exempt, including from self-billed e-Invoices'],
  ['Below RM3 million, but part of a larger group', 'Not exempt. See the exceptions below'],
  ['RM3 million to RM5 million', 'Must issue. Monthly consolidated e-Invoices are allowed until 31 December 2027'],
  ['Above RM5 million', 'Must issue. The relaxation period for this size has ended'],
])}
<p><strong>Which year counts?</strong> The year that set your start date, which is 2022 for most restaurants, not this year. If your turnover was above RM5 million then, lower sales today don't move you into a smaller group.</p>
<h2>When does a small restaurant lose the exemption?</h2>
<p>The exemption does not apply if any of these has annual turnover of RM3 million or more:</p>
<ul><li>a shareholder that is a company, not a person</li><li>your holding company</li><li>a related company or a joint venture</li></ul>
<p>This catches some outlets set up as separate companies. If a parent company owns your outlet, ask your accountant before you stop.</p>
<h2>We already started. Can we stop?</h2>
<p>Yes, if you are exempt. HASiL's FAQ says you can stop straight away, with no application and no approval. It also says an exempt business will not be penalised for e-Invoices it did not issue earlier in 2026. You can also carry on voluntarily.</p>
<h2>When do we have to start if sales reach RM3 million?</h2>
<ul><li><strong>Reached it in 2022:</strong> your start date has already passed. For turnover up to RM5 million it was 1 January 2026.</li><li><strong>First reached it in 2023, 2024 or 2025:</strong> 1 July 2026.</li><li><strong>First reached it in 2026 or later:</strong> 1 January of the second year after. Reach it in 2026 and you start on 1 January 2028.</li></ul>
<p>The years here are years of assessment, so check yours if your accounts don't close in December.</p>
<h2>What do we do each month at RM3 million to RM5 million?</h2>
<p>Until 31 December 2027 you may put all your sales into one consolidated e-Invoice for the month, even if a customer asks for their own. Send it within seven days after the month ends. If you do this, HASiL says it will not prosecute for other e-Invoice gaps in that period. If you skip the monthly submission, that protection does not cover you.</p>
<p>The legal penalty is a fine of RM200 to RM20,000, up to six months in prison, or both, for each failure.</p>
<h2>What about GrabFood and other platforms?</h2>
<p>HASiL's guideline makes a local e-commerce platform responsible for the customer's e-Invoice or receipt, and for a self-billed e-Invoice to the merchant. Ask each platform how it treats your orders, and keep its statements with your records.</p>
<h2>Does PurpleHere send e-Invoices?</h2>
<p>No. PurpleHere does not connect to MyInvois today, so it does not submit e-Invoices for you. It records your orders, payments and daily sales, which you or your accountant can use when preparing a submission. HASiL has its own free tools: the MyInvois Portal, the MyInvois app and MyInvois e-POS.</p>
<p>If e-Invoice is on your list when you compare systems, ask every vendor what it submits today, not what it plans. Our <a href="${BLOG}how-to-choose-restaurant-pos-malaysia">nine checks before you pay for a POS</a> covers the rest.</p>
<h2>Do this week</h2>
<ol><li>Look up your annual turnover for each year from 2022.</li><li>List any company that owns shares in your business, and its turnover.</li><li>If you are exempt, tell your accountant and decide whether to stop.</li><li>If you are not, confirm who sends the monthly e-Invoice, and by which date.</li></ol>
<p>Single bills above RM10,000 have their own rule. Read <a href="${BLOG}rm10000-einvoice-rule-malaysian-restaurants-2026">when one bill needs its own e-Invoice</a>.</p>
<p><em>Sources: HASiL ${a(SRC.media, 'media statement, 30 August 2026')}, ${a(SRC.guide, 'e-Invoice Guideline 4.8')}, ${a(SRC.specific, 'Specific Guideline 4.10')} and ${a(SRC.faq, 'FAQ, 16 December 2026')}. Rules can change. This is general information, not tax advice, so confirm your case with HASiL or your accountant.</em></p>`,
  },
  ms: {
    slug: 'e-invois-wajib-2026-panduan-restoran-rm1m-1777437173608',
    old_sha256: '5577a89f80fc4831',
    title: 'e-Invois untuk restoran: siapa yang wajib selepas had dinaikkan ke RM3 juta',
    seo_title: 'e-Invois Restoran Malaysia: Peraturan Had RM3 Juta',
    seo_description: 'Mulai 1 September 2026, kebanyakan restoran dengan jualan tahunan bawah RM3 juta dikecualikan daripada e-Invois. Semak pengecualian dan langkah seterusnya.',
    seo_keywords: 'e-invois restoran, had e-invois RM3 juta, pengecualian e-invois, MyInvois restoran, e-invois kedai makan',
    excerpt: 'Had e-Invois dinaikkan daripada RM1 juta kepada RM3 juta mulai 1 September 2026. Semak sama ada restoran anda dikecualikan, siapa yang tidak, dan apa perlu dibuat jika melebihi had.',
    ai_summary: 'Mulai 1 September 2026, perniagaan di Malaysia dengan jualan tahunan kurang daripada RM3 juta dikecualikan daripada e-Invois, kecuali jika pemegang saham syarikat, syarikat induk, syarikat berkaitan atau usaha sama mempunyai jualan sekurang-kurangnya RM3 juta. Perniagaan yang wajib dengan jualan sehingga RM5 juta boleh mengeluarkan e-Invois disatukan setiap bulan sehingga 31 Disember 2027.',
    content: `<p><strong>Jawapan ringkas:</strong> Mulai 1 September 2026, restoran dengan jualan tahunan kurang daripada RM3 juta tidak wajib mengeluarkan e-Invois, kecuali jika ia sebahagian daripada kumpulan yang lebih besar. Jika jualan anda RM3 juta atau lebih, anda wajib. Bagi jualan sehingga RM5 juta, anda boleh menghantar satu e-Invois disatukan setiap bulan sehingga 31 Disember 2027.</p>
<p><em>Dikemas kini 28 Disember 2026. Halaman ini dahulu menyatakan restoran dengan jualan dari RM1 juta wajib mematuhinya. Had itu telah berubah.</em></p>
<h2>Restoran anda dalam kumpulan mana?</h2>
${table(['Jualan tahunan', 'Peraturan sekarang'], [
  ['Bawah RM3 juta, tiada syarikat besar di belakang anda', 'Dikecualikan, termasuk e-Invois bil sendiri'],
  ['Bawah RM3 juta, tetapi sebahagian daripada kumpulan besar', 'Tidak dikecualikan. Lihat senarai di bawah'],
  ['RM3 juta hingga RM5 juta', 'Wajib. e-Invois disatukan setiap bulan dibenarkan sehingga 31 Disember 2027'],
  ['Melebihi RM5 juta', 'Wajib. Tempoh kelonggaran bagi saiz ini telah tamat'],
])}
<p><strong>Tahun mana yang dikira?</strong> Tahun yang menentukan tarikh mula anda, iaitu 2022 bagi kebanyakan restoran, bukan tahun ini. Jika jualan anda melebihi RM5 juta pada tahun itu, jualan yang lebih rendah sekarang tidak memindahkan anda ke kumpulan yang lebih kecil.</p>
<h2>Bila restoran kecil hilang pengecualian?</h2>
<p>Pengecualian tidak terpakai jika mana-mana yang berikut mempunyai jualan tahunan RM3 juta atau lebih:</p>
<ul><li>pemegang saham anda yang berbentuk syarikat, bukan individu</li><li>syarikat induk anda</li><li>syarikat berkaitan atau usaha sama</li></ul>
<p>Ini boleh terkena cawangan yang didaftarkan sebagai syarikat berasingan. Jika cawangan anda dimiliki syarikat induk, tanya akauntan sebelum berhenti.</p>
<h2>Kami sudah mula. Boleh berhenti?</h2>
<p>Boleh, jika anda dikecualikan. Soalan lazim HASiL menyatakan anda boleh berhenti serta-merta tanpa permohonan atau kelulusan. Perniagaan yang dikecualikan juga tidak akan dikenakan penalti atas e-Invois yang tidak dikeluarkan sebelum ini pada tahun 2026. Anda juga boleh meneruskannya secara sukarela.</p>
<h2>Bila perlu mula jika jualan mencecah RM3 juta?</h2>
<ul><li><strong>Mencecahnya pada 2022:</strong> tarikh mula anda sudah lepas. Bagi jualan sehingga RM5 juta, tarikhnya 1 Januari 2026.</li><li><strong>Kali pertama mencecahnya pada 2023, 2024 atau 2025:</strong> 1 Julai 2026.</li><li><strong>Kali pertama mencecahnya pada 2026 atau selepasnya:</strong> 1 Januari pada tahun kedua selepas itu. Jika tercapai pada 2026, anda mula pada 1 Januari 2028.</li></ul>
<p>Tahun di sini ialah tahun taksiran, jadi semak tahun anda jika akaun tidak ditutup pada Disember.</p>
<h2>Apa perlu dibuat setiap bulan bagi jualan RM3 juta hingga RM5 juta?</h2>
<p>Sehingga 31 Disember 2027, anda boleh memasukkan semua jualan sebulan ke dalam satu e-Invois disatukan, walaupun pelanggan meminta e-Invois sendiri. Hantar dalam tempoh tujuh hari selepas akhir bulan. Jika anda berbuat demikian, HASiL menyatakan tiada tindakan pendakwaan atas kekurangan e-Invois lain dalam tempoh itu. Jika penghantaran bulanan tidak dibuat, perlindungan ini tidak meliputi anda.</p>
<p>Penalti di bawah undang-undang ialah denda RM200 hingga RM20,000, penjara sehingga enam bulan, atau kedua-duanya, bagi setiap ketidakpatuhan.</p>
<h2>Bagaimana dengan GrabFood dan platform lain?</h2>
<p>Garis panduan HASiL meletakkan tanggungjawab e-Invois atau resit pelanggan pada platform e-dagang tempatan, begitu juga e-Invois bil sendiri kepada peniaga. Tanya setiap platform cara pesanan anda dikendalikan, dan simpan penyatanya bersama rekod anda.</p>
<h2>Adakah PurpleHere menghantar e-Invois?</h2>
<p>Tidak. PurpleHere belum bersambung dengan MyInvois, jadi ia tidak menghantar e-Invois bagi pihak anda. Ia merekod pesanan, bayaran dan jualan harian, yang boleh digunakan oleh anda atau akauntan semasa menyediakan penghantaran. HASiL mempunyai alat percuma sendiri: Portal MyInvois, aplikasi MyInvois dan MyInvois e-POS.</p>
<p>Jika e-Invois penting bagi anda semasa membandingkan sistem, tanya setiap syarikat apa yang sudah boleh dihantar hari ini, bukan yang dirancang. Baca juga <a href="${BLOG}cara-pilih-pos-restoran-malaysia">sembilan semakan sebelum membayar POS</a>.</p>
<h2>Buat minggu ini</h2>
<ol><li>Semak jualan tahunan anda bagi setiap tahun dari 2022.</li><li>Senaraikan syarikat yang memegang saham perniagaan anda, dan jualan tahunannya.</li><li>Jika dikecualikan, maklumkan akauntan dan putuskan sama ada mahu berhenti.</li><li>Jika tidak, pastikan siapa yang menghantar e-Invois bulanan dan pada tarikh mana.</li></ol>
<p>Satu bil melebihi RM10,000 ada peraturannya sendiri. Baca <a href="${BLOG}peraturan-einvois-rm10000-restoran-malaysia-2026">bila satu bil memerlukan e-Invois sendiri</a>.</p>
<p><em>Sumber: HASiL — ${a(SRC.media, 'kenyataan media 30 Ogos 2026')}, ${a(SRC.guide, 'Garis Panduan e-Invois 4.8')}, ${a(SRC.specific, 'Garis Panduan Spesifik 4.10')} dan ${a(SRC.faq, 'soalan lazim 16 Disember 2026')}. Peraturan boleh berubah. Ini maklumat umum, bukan nasihat cukai, jadi sahkan keadaan anda dengan HASiL atau akauntan.</em></p>`,
  },
  zh: {
    slug: '2026-e-invoice-rm1m-restaurant-preparation-guide-zh-1777437173615',
    old_sha256: 'f218986c5e626ba7',
    title: '马来西亚餐厅电子发票：门槛提高到 RM300 万后，谁必须开？',
    seo_title: '马来西亚餐厅电子发票：RM300 万门槛说明',
    seo_description: '2026 年 9 月 1 日起，年营业额低于 RM300 万的餐厅大多豁免电子发票。查看哪些情况例外，以及超过门槛后该怎么做。',
    seo_keywords: '马来西亚电子发票, 餐厅电子发票, 电子发票 RM300万, 电子发票豁免, MyInvois 餐厅',
    excerpt: '电子发票门槛已从 RM100 万提高到 RM300 万，2026 年 9 月 1 日生效。看看您的餐厅是否豁免、哪些情况例外，以及超过门槛后要做什么。',
    ai_summary: '2026 年 9 月 1 日起，年营业额低于 RM300 万的马来西亚企业豁免电子发票；但如果公司股东、控股公司、关联公司或联营公司的年营业额达到 RM300 万，则不能豁免。必须执行且年营业额不超过 RM500 万的企业，在 2027 年 12 月 31 日前可以每月提交合并电子发票。',
    content: `<p><strong>简短回答：</strong>2026 年 9 月 1 日起，年营业额低于 RM300 万的餐厅不必开电子发票，除非它属于更大的集团。年营业额达到 RM300 万就必须开。营业额不超过 RM500 万的，在 2027 年 12 月 31 日之前可以每月提交一张合并电子发票。</p>
<p><em>2026 年 12 月 28 日更新。本页以前写的是 RM100 万以上的餐厅必须执行，这个门槛后来改了。</em></p>
<h2>您的餐厅属于哪一类？</h2>
${table(['年营业额', '目前的规定'], [
  ['低于 RM300 万，背后没有大公司', '豁免，自开电子发票也包括在内'],
  ['低于 RM300 万，但属于较大的集团', '不能豁免，请看下面的例外情况'],
  ['RM300 万至 RM500 万', '必须开。2027 年 12 月 31 日前可以每月合并提交'],
  ['超过 RM500 万', '必须开。这个规模的宽限期已经结束'],
])}
<p><strong>看哪一年的营业额？</strong>看决定您开始日期的那一年，多数餐厅是 2022 年，不是今年。如果当年超过 RM500 万，现在营业额下降也不会让您归入较小的一类。</p>
<h2>小餐厅什么时候不能豁免？</h2>
<p>以下任何一方的年营业额达到 RM300 万，豁免就不适用：</p>
<ul><li>您的股东是公司，而不是个人</li><li>您的控股公司</li><li>关联公司或联营公司</li></ul>
<p>有些分店是以独立公司注册的，可能会受影响。如果您的分店由母公司持有，停开之前请先问会计师。</p>
<h2>已经开始开了，可以停吗？</h2>
<p>如果您符合豁免条件，可以。HASiL 的常见问题写明，可以马上停止，不用申请，也不用批准。符合豁免的企业，2026 年较早时没有开的电子发票也不会被罚。您也可以自愿继续开。</p>
<h2>营业额达到 RM300 万，什么时候开始？</h2>
<ul><li><strong>2022 年已达到：</strong>开始日期已经过了。营业额不超过 RM500 万的，是 2026 年 1 月 1 日。</li><li><strong>2023、2024 或 2025 年首次达到：</strong>2026 年 7 月 1 日。</li><li><strong>2026 年或之后首次达到：</strong>达标后第二年的 1 月 1 日。例如 2026 年达到，就从 2028 年 1 月 1 日开始。</li></ul>
<p>这里的年份是指估税年。如果您的账目不是在 12 月结算，请先核对。</p>
<h2>营业额 RM300 万至 RM500 万，每个月要做什么？</h2>
<p>2027 年 12 月 31 日之前，您可以把整个月的销售放进一张合并电子发票，即使顾客要求单独开也可以这样做。请在月底后七天内提交。照做的话，HASiL 表示这段期间不会就其他电子发票的不足提出检控。如果没有每月提交，就不受这项保护。</p>
<p>法律规定的处罚是：每次违规罚款 RM200 至 RM20,000，或监禁最长六个月，或两者兼施。</p>
<h2>GrabFood 等平台的订单呢？</h2>
<p>按 HASiL 的指南，本地电商平台要负责给顾客的电子发票或收据，也要给商家开自开电子发票。请向每个平台确认它怎样处理您的订单，并把平台的结算单一起存档。</p>
<h2>PurpleHere 会帮我提交电子发票吗？</h2>
<p>不会。PurpleHere 目前没有连接 MyInvois，不会替您提交电子发票。它会记录订单、付款和每日销售，您或会计师准备提交时可以使用。HASiL 有自己的免费工具：MyInvois 门户、MyInvois 应用和 MyInvois e-POS。</p>
<p>如果您比较系统时在意电子发票，请问每一家公司“今天已经能提交什么”，而不是“计划做什么”。其他要点请看<a href="${BLOG}how-to-choose-restaurant-pos-malaysia-zh">付款前的 9 项检查</a>。</p>
<h2>这个星期可以做的事</h2>
<ol><li>查出 2022 年以来每一年的年营业额。</li><li>列出持有您公司股份的公司，以及它们的营业额。</li><li>如果豁免，告诉会计师，并决定要不要停开。</li><li>如果不豁免，确认由谁在哪一天前提交每月的电子发票。</li></ol>
<p>单笔超过 RM10,000 的账单另有规定，请看<a href="${BLOG}rm10000-dianzifapiao-canting-malaixiya-2026">什么时候一张账单要单独开电子发票</a>。</p>
<p><em>资料来源：HASiL ${a(SRC.media, '2026 年 8 月 30 日文告')}、${a(SRC.guide, '电子发票指南 4.8')}、${a(SRC.specific, '专项指南 4.10')}、${a(SRC.faq, '2026 年 12 月 16 日常见问题')}。规定可能会变。本文是一般资料，不是税务意见，请向 HASiL 或会计师确认您的情况。</em></p>`,
  },
};

const tenK = {
  en: {
    slug: 'rm10000-einvoice-rule-malaysian-restaurants-2026',
    old_sha256: 'ead1fdcbdc8fd9a6',
    title: 'RM10,000 e-Invoice rule for restaurants: when one bill needs its own e-Invoice',
    seo_title: 'RM10,000 e-Invoice Rule for Malaysian Restaurants',
    seo_description: 'A single bill above RM10,000 needs its own e-Invoice, but exempt restaurants and those in the relaxation period to 31 December 2027 are treated differently.',
    seo_keywords: 'RM10000 e-invoice rule, consolidated e-invoice limit, e-invoice for restaurant malaysia, catering e-invoice, MyInvois restaurant',
    excerpt: 'Since 1 January 2026 a single bill above RM10,000 cannot go into a consolidated e-Invoice. See which restaurants this affects now, and which have until the end of 2027.',
    ai_summary: 'In Malaysia, a single transaction exceeding RM10,000 needs its own e-Invoice and cannot be consolidated, effective 1 January 2026. It does not apply to businesses exempt from e-Invoice (annual turnover below RM3 million, with group exceptions). Businesses with turnover up to RM5 million may still consolidate all transactions during the relaxation period, which runs until 31 December 2027.',
    content: `<p><strong>Short answer:</strong> A single bill above RM10,000 needs its own e-Invoice and cannot go into your monthly consolidated one. In practice this affects restaurants with annual sales above RM5 million today. Exempt restaurants are not covered, and restaurants up to RM5 million may keep consolidating until 31 December 2027.</p>
<p><em>Corrected 28 December 2026. An earlier version said the rule applied even during the relaxation period. HASiL's Specific Guideline says the opposite, so we rewrote this page.</em></p>
<h2>Does the rule apply to you today?</h2>
${table(['Annual turnover', 'A single bill above RM10,000'], [
  ['Below RM3 million and exempt', 'No e-Invoice needed'],
  ['Up to RM5 million and not exempt', 'May go into the monthly consolidated e-Invoice until 31 December 2027'],
  ['Above RM5 million', 'Needs its own e-Invoice, with the buyer\'s details'],
])}
<p><strong>Which year counts?</strong> The year that set your start date, which is 2022 for most restaurants, not this year. If your turnover was above RM5 million then, lower sales today don't move you into a smaller group.</p>
<p>Not sure if you are exempt? Some small outlets are not, because a larger company owns them. Check <a href="${BLOG}e-invoice-mandatory-2026-rm1m-restaurant-preparation-guide-1777437173603">who must issue e-Invoices after the RM3 million change</a> first.</p>
<h2>What the rule says</h2>
<p>HASiL lists activities where a consolidated e-Invoice is not allowed. Since 1 January 2026 the list includes "any single transaction with a value exceeding RM10,000", for all industries. The word is <em>exceeding</em>, so a bill of exactly RM10,000 is not caught.</p>
<p>During the relaxation period, businesses may consolidate every transaction, including the ones on that list. They still have to send the consolidated e-Invoice every month, within seven days after the month ends.</p>
<h2>Which restaurant bills go above RM10,000?</h2>
<ul><li><strong>Company catering:</strong> 200 lunch boxes at RM55 is RM11,000.</li><li><strong>Annual dinners:</strong> 50 guests at RM250 is RM12,500.</li><li><strong>Private dining:</strong> 30 guests at RM350 is RM10,500.</li><li><strong>Wedding packages:</strong> 100 guests at RM120 is RM12,000.</li><li><strong>Central kitchen supply:</strong> one delivery billed at RM12,000 to another company.</li></ul>
<h2>What about deposits?</h2>
<p>HASiL's FAQ separates two cases. A refundable deposit does not need an e-Invoice. A non-refundable deposit does. Write which one it is on your booking form, because the wording decides how you treat it.</p>
<h2>Which details should you collect?</h2>
<p>For a bill that needs its own e-Invoice, ask for these when the booking is confirmed, not on the night:</p>
<ul><li>registered name</li><li>Tax Identification Number (TIN)</li><li>business registration, MyKad or passport number</li><li>address and contact number</li><li>SST registration number, if the buyer has one</li></ul>
<h2>If you are in the relaxation period</h2>
<p>Use 2027 to get ready. List the bookings that went above RM10,000 this year, add the five details to your catering form, and decide who will issue the e-Invoice. From 1 January 2028 the normal rules are due to apply to you.</p>
<h2>What PurpleHere does and doesn't do</h2>
<p>PurpleHere does not connect to MyInvois today, and it does not flag bills above RM10,000 for you. It keeps your orders, payments and daily sales in one place, so you can find a large bill and its items. The e-Invoice itself has to be issued in MyInvois or through your accountant or e-Invoice provider.</p>
<p><em>Sources: HASiL ${a(SRC.specific, 'e-Invoice Specific Guideline 4.10, sections 3.7 and 16')}, ${a(SRC.guide, 'e-Invoice Guideline 4.8')} and ${a(SRC.faq, 'FAQ, 16 December 2026')}. Rules can change. This is general information, not tax advice, so confirm your case with HASiL or your accountant.</em></p>`,
  },
  ms: {
    slug: 'peraturan-einvois-rm10000-restoran-malaysia-2026',
    old_sha256: 'a9501f0c5699229b',
    title: 'Peraturan e-Invois RM10,000 untuk restoran: bila satu bil perlu e-Invois sendiri',
    seo_title: 'Peraturan e-Invois RM10,000 untuk Restoran Malaysia',
    seo_description: 'Satu bil melebihi RM10,000 perlu e-Invois sendiri, tetapi restoran yang dikecualikan atau dalam tempoh kelonggaran hingga 31 Disember 2027 berbeza.',
    seo_keywords: 'peraturan e-invois RM10000, e-invois disatukan, e-invois restoran, e-invois katering, MyInvois restoran',
    excerpt: 'Mulai 1 Januari 2026, satu bil melebihi RM10,000 tidak boleh dimasukkan ke dalam e-Invois disatukan. Lihat restoran mana yang terkesan sekarang dan yang mana ada masa hingga akhir 2027.',
    ai_summary: 'Di Malaysia, satu transaksi melebihi RM10,000 memerlukan e-Invois sendiri dan tidak boleh disatukan, berkuat kuasa 1 Januari 2026. Ia tidak terpakai kepada perniagaan yang dikecualikan (jualan tahunan bawah RM3 juta, tertakluk kepada syarat kumpulan). Perniagaan dengan jualan sehingga RM5 juta masih boleh menyatukan semua transaksi dalam tempoh kelonggaran sehingga 31 Disember 2027.',
    content: `<p><strong>Jawapan ringkas:</strong> Satu bil yang melebihi RM10,000 memerlukan e-Invois sendiri dan tidak boleh dimasukkan ke dalam e-Invois disatukan bulanan. Buat masa ini, yang terkesan ialah restoran dengan jualan tahunan melebihi RM5 juta. Restoran yang dikecualikan tidak terlibat, dan restoran dengan jualan sehingga RM5 juta boleh terus menyatukannya sehingga 31 Disember 2027.</p>
<p><em>Dibetulkan 28 Disember 2026. Versi terdahulu menyatakan peraturan ini terpakai walaupun dalam tempoh kelonggaran. Garis Panduan Spesifik HASiL menyatakan sebaliknya, jadi halaman ini ditulis semula.</em></p>
<h2>Adakah peraturan ini terpakai kepada anda sekarang?</h2>
${table(['Jualan tahunan', 'Satu bil melebihi RM10,000'], [
  ['Bawah RM3 juta dan dikecualikan', 'Tidak perlu e-Invois'],
  ['Sehingga RM5 juta dan tidak dikecualikan', 'Boleh dimasukkan ke dalam e-Invois disatukan bulanan sehingga 31 Disember 2027'],
  ['Melebihi RM5 juta', 'Perlu e-Invois sendiri dengan maklumat pembeli'],
])}
<p><strong>Tahun mana yang dikira?</strong> Tahun yang menentukan tarikh mula anda, iaitu 2022 bagi kebanyakan restoran, bukan tahun ini. Jika jualan anda melebihi RM5 juta pada tahun itu, jualan yang lebih rendah sekarang tidak memindahkan anda ke kumpulan yang lebih kecil.</p>
<p>Tidak pasti sama ada anda dikecualikan? Sesetengah cawangan kecil tidak dikecualikan kerana dimiliki syarikat yang lebih besar. Semak dahulu <a href="${BLOG}e-invois-wajib-2026-panduan-restoran-rm1m-1777437173608">siapa yang wajib selepas had dinaikkan ke RM3 juta</a>.</p>
<h2>Apa kata peraturan ini</h2>
<p>HASiL menyenaraikan aktiviti yang tidak dibenarkan menggunakan e-Invois disatukan. Mulai 1 Januari 2026, senarai itu termasuk satu transaksi yang nilainya melebihi RM10,000, bagi semua industri. Perkataannya ialah <em>melebihi</em>, jadi bil tepat RM10,000 tidak terlibat.</p>
<p>Dalam tempoh kelonggaran, perniagaan boleh menyatukan semua transaksi, termasuk yang ada dalam senarai itu. e-Invois disatukan tetap perlu dihantar setiap bulan, dalam tempoh tujuh hari selepas akhir bulan.</p>
<h2>Bil restoran mana yang melebihi RM10,000?</h2>
<ul><li><strong>Katering syarikat:</strong> 200 kotak makan tengah hari × RM55 = RM11,000.</li><li><strong>Iftar korporat:</strong> 60 tetamu × RM180 = RM10,800.</li><li><strong>Majlis kahwin:</strong> 100 tetamu × RM120 = RM12,000.</li><li><strong>Makan malam tahunan:</strong> 50 tetamu × RM250 = RM12,500.</li><li><strong>Bekalan dapur pusat:</strong> satu penghantaran berjumlah RM12,000 kepada syarikat lain.</li></ul>
<h2>Bagaimana dengan deposit?</h2>
<p>Soalan lazim HASiL membezakan dua keadaan. Deposit yang boleh dikembalikan tidak memerlukan e-Invois. Deposit yang tidak boleh dikembalikan memerlukannya. Nyatakan jenis deposit pada borang tempahan, kerana ia menentukan cara anda mengendalikannya.</p>
<h2>Maklumat apa yang perlu dikumpul?</h2>
<p>Bagi bil yang memerlukan e-Invois sendiri, minta maklumat ini semasa tempahan disahkan, bukan pada malam majlis:</p>
<ul><li>nama berdaftar</li><li>Nombor Pengenalan Cukai (TIN)</li><li>nombor pendaftaran perniagaan, MyKad atau pasport</li><li>alamat dan nombor telefon</li><li>nombor pendaftaran SST, jika ada</li></ul>
<h2>Jika anda dalam tempoh kelonggaran</h2>
<p>Gunakan tahun 2027 untuk bersedia. Senaraikan tempahan yang melebihi RM10,000 tahun ini, tambah lima maklumat tadi pada borang katering, dan tetapkan siapa yang akan mengeluarkan e-Invois. Mulai 1 Januari 2028, peraturan biasa dijangka terpakai kepada anda.</p>
<h2>Apa yang PurpleHere buat dan tidak buat</h2>
<p>PurpleHere belum bersambung dengan MyInvois, dan ia tidak menandakan bil melebihi RM10,000 untuk anda. Ia menyimpan pesanan, bayaran dan jualan harian di satu tempat, jadi anda boleh mencari bil besar berserta itemnya. e-Invois itu sendiri perlu dikeluarkan di MyInvois, atau melalui akauntan atau penyedia e-Invois anda.</p>
<p><em>Sumber: HASiL — ${a(SRC.specific, 'Garis Panduan Spesifik e-Invois 4.10, seksyen 3.7 dan 16')}, ${a(SRC.guide, 'Garis Panduan e-Invois 4.8')} dan ${a(SRC.faq, 'soalan lazim 16 Disember 2026')}. Peraturan boleh berubah. Ini maklumat umum, bukan nasihat cukai, jadi sahkan keadaan anda dengan HASiL atau akauntan.</em></p>`,
  },
  zh: {
    slug: 'rm10000-dianzifapiao-canting-malaixiya-2026',
    old_sha256: '76f9ea40a66c8a73',
    title: '餐厅 RM10,000 电子发票规定：什么时候一张账单要单独开？',
    seo_title: '马来西亚餐厅 RM10,000 电子发票规定说明',
    seo_description: '单笔超过 RM10,000 的账单要单独开电子发票，但已豁免的餐厅，以及 2027 年 12 月 31 日前仍在宽限期的餐厅，处理方式不同。',
    seo_keywords: 'RM10000 电子发票, 合并电子发票, 餐厅电子发票, 餐饮外烩 电子发票, MyInvois 餐厅',
    excerpt: '2026 年 1 月 1 日起，单笔超过 RM10,000 的账单不能放进合并电子发票。看看哪些餐厅现在就受影响，哪些可以到 2027 年底。',
    ai_summary: '在马来西亚，单笔超过 RM10,000 的交易要单独开电子发票，不能合并，2026 年 1 月 1 日生效。豁免电子发票的企业（年营业额低于 RM300 万，集团另有例外）不受影响。年营业额不超过 RM500 万的企业在宽限期内（至 2027 年 12 月 31 日）仍可合并所有交易。',
    content: `<p><strong>简短回答：</strong>单笔超过 RM10,000 的账单要单独开电子发票，不能放进每月的合并电子发票。目前真正受影响的，是年营业额超过 RM500 万的餐厅。已豁免的餐厅不受影响；年营业额不超过 RM500 万的餐厅，在 2027 年 12 月 31 日前仍可合并。</p>
<p><em>2026 年 12 月 28 日更正。旧版写这项规定在宽限期内也适用，但 HASiL 的专项指南写的正好相反，所以我们重写了本页。</em></p>
<h2>这项规定现在适用于您吗？</h2>
${table(['年营业额', '单笔超过 RM10,000 的账单'], [
  ['低于 RM300 万，而且已豁免', '不需要电子发票'],
  ['不超过 RM500 万，但没有豁免', '2027 年 12 月 31 日前可放进每月合并电子发票'],
  ['超过 RM500 万', '要单独开，并填写买方资料'],
])}
<p><strong>看哪一年的营业额？</strong>看决定您开始日期的那一年，多数餐厅是 2022 年，不是今年。如果当年超过 RM500 万，现在营业额下降也不会让您归入较小的一类。</p>
<p>不确定是否豁免？有些小分店由较大的公司持有，所以不能豁免。请先看<a href="${BLOG}2026-e-invoice-rm1m-restaurant-preparation-guide-zh-1777437173615">门槛提高到 RM300 万后，谁必须开</a>。</p>
<h2>规定是怎么写的</h2>
<p>HASiL 列出了不能使用合并电子发票的活动。2026 年 1 月 1 日起，所有行业“单笔金额超过 RM10,000 的交易”也在其中。用词是<em>超过</em>，所以刚好 RM10,000 的账单不算。</p>
<p>在宽限期内，企业可以合并所有交易，包括这份清单上的交易。不过合并电子发票仍要每个月提交，期限是月底后七天内。</p>
<h2>哪些餐厅账单会超过 RM10,000？</h2>
<ul><li><strong>公司团餐：</strong>200 份午餐 × RM55 = RM11,000。</li><li><strong>公司年会晚宴：</strong>50 人 × RM250 = RM12,500。</li><li><strong>包厢宴席：</strong>30 人 × RM350 = RM10,500。</li><li><strong>婚宴配套：</strong>100 人 × RM120 = RM12,000。</li><li><strong>中央厨房供货：</strong>一次送货开给另一家公司 RM12,000。</li></ul>
<h2>定金怎么处理？</h2>
<p>HASiL 的常见问题分两种情况：可退还的定金不需要电子发票，不可退还的定金需要。请在预订表格上写清楚是哪一种，因为处理方式由此决定。</p>
<h2>要收集哪些资料？</h2>
<p>需要单独开的账单，请在确认预订时就收集，不要等到宴会当晚：</p>
<ul><li>注册名称</li><li>税务识别号（TIN）</li><li>商业注册号、身份证或护照号码</li><li>地址和联络电话</li><li>SST 注册号（如有）</li></ul>
<h2>如果您还在宽限期</h2>
<p>请用 2027 年做好准备。列出今年超过 RM10,000 的预订，把上面五项资料加进团餐表格，并决定由谁开电子发票。按目前的规定，2028 年 1 月 1 日起您就要按一般规则执行。</p>
<h2>PurpleHere 能做什么，不能做什么</h2>
<p>PurpleHere 目前没有连接 MyInvois，也不会自动标出超过 RM10,000 的账单。它把订单、付款和每日销售保存在同一个地方，方便您找到大额账单和其中的菜品。电子发票本身要在 MyInvois 开，或通过会计师、电子发票服务商开。</p>
<p><em>资料来源：HASiL ${a(SRC.specific, '电子发票专项指南 4.10，第 3.7 节和第 16 节')}、${a(SRC.guide, '电子发票指南 4.8')}、${a(SRC.faq, '2026 年 12 月 16 日常见问题')}。规定可能会变。本文是一般资料，不是税务意见，请向 HASiL 或会计师确认您的情况。</em></p>`,
  },
};

module.exports = [who, tenK].flatMap(g => Object.entries(g).map(([language, v]) => ({ language, ...v })));
