/**
 * 새 블로그 3묶음 × 3언어 초안 (2026-12-28 · 작업방 349d1385)
 *   foodcourt — 푸드코트 관리 시스템 · price — POS 가격·무료 · qr — QR 주문
 *
 * 넣기·발행: node scripts/blog-drafts-20261228.js  (기본 = 초안으로 넣기 · --publish = 발행 상태로)
 *
 * 쓴 사실의 근거:
 *   - 요금·기능 범위: 운영 plan_templates (2026-12-28 조회)
 *   - 임대료 자동 청구는 «고정 임대료 + 관리비» 만(services/rentBilling.js) — 매출 비율 임대료는 자동이라고 쓰지 않는다
 *   - Loyverse·StoreHub 가격: 두 회사 공개 요금 화면을 2026-12-23 에 읽은 값(기존 비교 글 485·488 과 같은 값)
 *   - 계산 예시의 매장·금액은 설명용이고 글 안에서 «예시» 라고 밝힌다
 */
const CELL = 'border:1px solid #E5E7EB;padding:10px 8px;text-align:left;vertical-align:top';
const table = (head, rows) => `<div style="overflow-x:auto;margin:24px 0"><table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.5"><thead><tr>${head.map(h => `<th scope="col" style="${CELL};background:#F9FAFB">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td style="${CELL}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const S = 'https://purplehere.com';
const B = `${S}/blog/`;

const foodcourt = {
  persona: 'foodcourt_operator',
  en: {
    slug: 'food-court-management-system-malaysia',
    title: 'Food court management system in Malaysia: what to check before you choose',
    seo_title: 'Food Court Management System Malaysia: What to Check',
    seo_description: 'What a food court system in Malaysia should handle: stall leases, rent bills, sales by stall and vacancies. With RM prices and what stays manual.',
    seo_keywords: 'food court management system, food court management software, pos system for food court, food court malaysia',
    ai_summary: 'A food court operator needs a system that tracks stall leases, issues monthly rent bills and shows sales by stall. PurpleHere food court plans cost RM399 to RM999 a month. Fixed rent and maintenance fees are billed automatically; rent based on a percentage of sales has to be worked out by the operator from the sales report.',
    content: `<p><strong>Short answer:</strong> A normal restaurant POS runs one stall. As the operator, you also need to know who rents each unit, who has paid this month, what each stall sold and which leases end soon. Choose a system that answers those four questions without a spreadsheet.</p>
<h2>What does the operator need that a stall doesn't?</h2>
${table(['Your question', 'What the system should show'], [
  ['Who is in unit 12, and until when?', 'Lease dates, rent and unit number, with leases that end soon listed first'],
  ['Who hasn\'t paid this month?', 'Rent billed, paid and overdue for every stall on one page'],
  ['Which stalls are doing well?', 'Sales by stall, by hour and by menu item'],
  ['Which units are empty?', 'A floor plan with occupied and vacant units'],
  ['Did everyone get the notice?', 'Notices sent to all stalls, with read status'],
])}
<h2>How do you charge rent?</h2>
<p>Settle this before you look at software, because it decides how much work is left for you.</p>
<ul><li><strong>Fixed rent:</strong> the same amount every month, often with a maintenance fee.</li><li><strong>Percentage of sales:</strong> the stall pays a share of what it sold.</li><li><strong>Whichever is higher:</strong> a minimum rent, or the percentage if that comes to more.</li></ul>
<p>Here is an example of the third type. A stall's contract says RM1,500 or 10% of sales, whichever is higher. It sells RM22,000 in a month. Ten percent is RM2,200, so it pays RM2,200. In a month with RM12,000 in sales, ten percent is RM1,200, so it pays the RM1,500 minimum.</p>
<p>For percentage rent, write down in the contract what counts as sales: before or after discounts, and with or without tax. Most arguments start there.</p>
<h2>What PurpleHere does today</h2>
<ul><li>Keeps each lease with its unit, dates, rent and fees, and shows the ones ending soon.</li><li>Issues a bill each month for fixed rent and maintenance fees, straight from the lease.</li><li>Shows billed, paid and overdue rent for every stall by month.</li><li>Shows sales by stall, by period and by menu item, on the Professional plan and up.</li><li>Draws your floor plan with occupied and vacant units, on the Professional plan and up.</li></ul>
<h2>What it doesn't do</h2>
<ul><li><strong>Percentage rent is not billed automatically.</strong> You take each stall's sales from the report, work out the amount and issue that bill yourself.</li><li><strong>Sales reports only include stalls that take orders on PurpleHere.</strong> A stall on another POS has to give you its figures.</li><li><strong>Deposits and yearly rent increases</strong> are not tracked for you. Keep a reminder.</li></ul>
<h2>What does it cost?</h2>
${table(['Food court plan', 'Monthly', 'Yearly', 'Stalls'], [
  ['Basic', 'RM399', 'RM3,990', 'Up to 20'],
  ['Professional', 'RM699', 'RM6,990', 'Up to 30'],
  ['Enterprise', 'RM999', 'RM9,990', 'Up to 50'],
])}
<p>These prices are for the operator. Before you budget, ask us how POS plans for your stalls would be billed.</p>
<h2>Five things to test in a trial</h2>
<ol><li>Enter three real leases, including one that ends within three months.</li><li>Issue one month of rent and mark one stall as paid. Can you see at a glance who still owes?</li><li>Compare one stall's sales report with its own closing figures for the same day.</li><li>Open the floor plan and find your vacant units.</li><li>Ask one stall owner to take ten orders on the POS. If they won't use it, your reports will be empty.</li></ol>
<p>You can <a href="${S}/demo">open the food court demo</a> without signing up, or <a href="${S}/signup">start a 14-day trial</a> with no credit card.</p>
<p><em>Prices as of 28 December 2026. Rent figures in the example are made up to show the calculation. PurpleHere publishes this article.</em></p>`,
  },
  ms: {
    slug: 'sistem-pengurusan-medan-selera-malaysia',
    title: 'Sistem pengurusan medan selera di Malaysia: apa perlu disemak sebelum memilih',
    seo_title: 'Sistem Pengurusan Medan Selera Malaysia: Apa Disemak',
    seo_description: 'Apa yang perlu diurus oleh sistem medan selera: sewa gerai, bil bulanan, jualan setiap gerai dan unit kosong. Dengan harga RM dan kerja yang masih manual.',
    seo_keywords: 'sistem pengurusan medan selera, sistem pos medan selera, sistem sewa gerai, food court malaysia',
    ai_summary: 'Pengendali medan selera memerlukan sistem yang merekod sewaan gerai, mengeluarkan bil sewa bulanan dan menunjukkan jualan setiap gerai. Pelan medan selera PurpleHere berharga RM399 hingga RM999 sebulan. Sewa tetap dan yuran penyelenggaraan dibilkan secara automatik; sewa berdasarkan peratusan jualan perlu dikira sendiri daripada laporan jualan.',
    content: `<p><strong>Jawapan ringkas:</strong> POS restoran biasa mengurus satu gerai. Sebagai pengendali, anda juga perlu tahu siapa menyewa setiap unit, siapa sudah membayar bulan ini, berapa jualan setiap gerai dan kontrak mana yang hampir tamat. Pilih sistem yang menjawab empat soalan itu tanpa hamparan Excel.</p>
<h2>Apa yang pengendali perlukan tetapi gerai tidak?</h2>
${table(['Soalan anda', 'Apa yang sistem patut tunjukkan'], [
  ['Siapa di unit 12, dan sampai bila?', 'Tarikh kontrak, sewa dan nombor unit, dengan kontrak yang hampir tamat di atas'],
  ['Siapa belum bayar bulan ini?', 'Sewa yang dibilkan, dibayar dan tertunggak bagi semua gerai dalam satu halaman'],
  ['Gerai mana yang laris?', 'Jualan mengikut gerai, waktu dan item menu'],
  ['Unit mana yang kosong?', 'Pelan lantai dengan unit berpenyewa dan unit kosong'],
  ['Semua sudah terima notis?', 'Notis kepada semua gerai, dengan status dibaca'],
])}
<h2>Bagaimana anda mengenakan sewa?</h2>
<p>Tetapkan hal ini sebelum melihat perisian, kerana ia menentukan berapa banyak kerja yang tinggal untuk anda.</p>
<ul><li><strong>Sewa tetap:</strong> jumlah yang sama setiap bulan, selalunya dengan yuran penyelenggaraan.</li><li><strong>Peratusan jualan:</strong> gerai membayar sebahagian daripada jualannya.</li><li><strong>Yang mana lebih tinggi:</strong> sewa minimum, atau peratusan jika jumlahnya lebih besar.</li></ul>
<p>Ini contoh bagi jenis ketiga. Kontrak sebuah gerai menetapkan RM1,500 atau 10% daripada jualan, yang mana lebih tinggi. Jualannya RM22,000 sebulan. Sepuluh peratus ialah RM2,200, jadi gerai itu membayar RM2,200. Pada bulan jualannya RM12,000, sepuluh peratus ialah RM1,200, jadi ia membayar sewa minimum RM1,500.</p>
<p>Bagi sewa peratusan, tulis dalam kontrak apa yang dikira sebagai jualan: sebelum atau selepas diskaun, dan termasuk cukai atau tidak. Kebanyakan pertikaian bermula di situ.</p>
<h2>Apa yang PurpleHere boleh buat sekarang</h2>
<ul><li>Menyimpan setiap kontrak dengan unit, tarikh, sewa dan yuran, serta menunjukkan yang hampir tamat.</li><li>Mengeluarkan bil setiap bulan bagi sewa tetap dan yuran penyelenggaraan, terus daripada kontrak.</li><li>Menunjukkan sewa yang dibilkan, dibayar dan tertunggak bagi setiap gerai mengikut bulan.</li><li>Menunjukkan jualan mengikut gerai, tempoh dan item menu, dari pelan Professional ke atas.</li><li>Memaparkan pelan lantai dengan unit berpenyewa dan kosong, dari pelan Professional ke atas.</li></ul>
<h2>Apa yang belum boleh</h2>
<ul><li><strong>Sewa peratusan tidak dibilkan secara automatik.</strong> Anda perlu mengambil jualan gerai daripada laporan, mengira jumlahnya dan mengeluarkan bil itu sendiri.</li><li><strong>Laporan jualan hanya merangkumi gerai yang mengambil pesanan di PurpleHere.</strong> Gerai yang memakai POS lain perlu memberikan angkanya kepada anda.</li><li><strong>Deposit dan kenaikan sewa tahunan</strong> tidak dijejak untuk anda. Buat peringatan sendiri.</li></ul>
<h2>Berapa harganya?</h2>
${table(['Pelan medan selera', 'Sebulan', 'Setahun', 'Bilangan gerai'], [
  ['Basic', 'RM399', 'RM3,990', 'Sehingga 20'],
  ['Professional', 'RM699', 'RM6,990', 'Sehingga 30'],
  ['Enterprise', 'RM999', 'RM9,990', 'Sehingga 50'],
])}
<p>Harga ini untuk pengendali. Sebelum membuat bajet, tanya kami bagaimana pelan POS untuk gerai anda akan dibilkan.</p>
<h2>Lima perkara untuk diuji semasa percubaan</h2>
<ol><li>Masukkan tiga kontrak sebenar, termasuk satu yang tamat dalam masa tiga bulan.</li><li>Keluarkan sewa sebulan dan tandakan satu gerai sebagai sudah bayar. Adakah jelas siapa yang masih berhutang?</li><li>Bandingkan laporan jualan satu gerai dengan angka tutup kaunter gerai itu pada hari yang sama.</li><li>Buka pelan lantai dan cari unit yang kosong.</li><li>Minta seorang pemilik gerai mengambil sepuluh pesanan di POS. Jika mereka tidak mahu menggunakannya, laporan anda akan kosong.</li></ol>
<p>Anda boleh <a href="${S}/demo">membuka demo medan selera</a> tanpa mendaftar, atau <a href="${S}/signup">memulakan percubaan 14 hari</a> tanpa kad kredit.</p>
<p><em>Harga setakat 28 Disember 2026. Angka sewa dalam contoh hanya untuk menunjukkan cara mengira. Artikel ini diterbitkan oleh PurpleHere.</em></p>`,
  },
  zh: {
    slug: 'food-court-management-system-malaysia-zh',
    title: '马来西亚美食中心管理系统：选择之前要看什么？',
    seo_title: '马来西亚美食中心管理系统：选择前要看什么',
    seo_description: '美食中心系统应该管好摊位租约、每月租金账单、各摊位营业额和空置单位。附 RM 价格，以及哪些工作仍要自己动手。',
    seo_keywords: '美食中心 管理系统, 美食广场 系统, 摊位租金管理, 马来西亚 food court 系统',
    ai_summary: '美食中心经营者需要的系统，要能记录摊位租约、每月开租金账单，并显示各摊位营业额。PurpleHere 的美食中心方案每月 RM399 至 RM999。固定租金和管理费会自动开账单；按营业额百分比计算的租金，要由经营者根据销售报表自己计算。',
    content: `<p><strong>简短回答：</strong>一般餐厅 POS 只管一个摊位。作为经营者，您还要知道每个单位租给谁、这个月谁付了租金、各摊位卖了多少、哪些租约快到期。请选一个不靠 Excel 就能回答这四个问题的系统。</p>
<h2>经营者需要、而摊主不需要的是什么？</h2>
${table(['您的问题', '系统应该显示'], [
  ['12 号单位是谁的？租到什么时候？', '租约日期、租金和单位编号，快到期的排在前面'],
  ['这个月谁还没付？', '在同一页看到所有摊位已开、已付和逾期的租金'],
  ['哪些摊位生意好？', '按摊位、时段和菜品查看营业额'],
  ['哪些单位空着？', '标出已出租和空置单位的平面图'],
  ['通知大家都收到了吗？', '发给所有摊位的通知和已读状态'],
])}
<h2>您怎样收租金？</h2>
<p>看软件之前先确定这一点，因为它决定您还要自己做多少工作。</p>
<ul><li><strong>固定租金：</strong>每个月一样，通常另加管理费。</li><li><strong>营业额百分比：</strong>摊位按营业额的一定比例付租。</li><li><strong>两者取高：</strong>设最低租金，如果百分比算出来更高，就付百分比。</li></ul>
<p>以第三种为例。某摊位的合约写明 RM1,500 或营业额的 10%，以较高者为准。这个月卖了 RM22,000，10% 是 RM2,200，所以付 RM2,200。如果某个月只卖 RM12,000，10% 是 RM1,200，就付最低租金 RM1,500。</p>
<p>按百分比收租的话，合约里要写清楚什么算营业额：折扣前还是折扣后，含税还是不含税。争议多半从这里开始。</p>
<h2>PurpleHere 现在能做什么</h2>
<ul><li>保存每份租约的单位、日期、租金和费用，并列出快到期的租约。</li><li>按租约每月自动开固定租金和管理费的账单。</li><li>按月份显示每个摊位已开、已付和逾期的租金。</li><li>按摊位、期间和菜品查看营业额（Professional 及以上方案）。</li><li>在平面图上看到已出租和空置的单位（Professional 及以上方案）。</li></ul>
<h2>目前还做不到的</h2>
<ul><li><strong>百分比租金不会自动开账单。</strong>您要从报表取得各摊位的营业额，算出金额，再自己开那张账单。</li><li><strong>销售报表只包括在 PurpleHere 接单的摊位。</strong>用其他 POS 的摊位，要自己把数字交给您。</li><li><strong>押金和每年加租</strong>系统不会替您跟进，请自己设提醒。</li></ul>
<h2>要多少钱？</h2>
${table(['美食中心方案', '每月', '每年', '摊位数'], [
  ['Basic', 'RM399', 'RM3,990', '最多 20'],
  ['Professional', 'RM699', 'RM6,990', '最多 30'],
  ['Enterprise', 'RM999', 'RM9,990', '最多 50'],
])}
<p>以上是经营者的价格。做预算之前，请先问我们摊位的 POS 方案会怎样收费。</p>
<h2>试用时要试的 5 件事</h2>
<ol><li>输入三份真实租约，其中一份在三个月内到期。</li><li>开一个月的租金，并把其中一个摊位标为已付。能不能一眼看出谁还欠？</li><li>拿一个摊位的销售报表，和它当天自己的结账数字对比。</li><li>打开平面图，找出空置单位。</li><li>请一位摊主用 POS 接十张单。如果摊主不愿意用，您的报表就会是空的。</li></ol>
<p>您可以不注册就<a href="${S}/demo">打开美食中心演示</a>，或<a href="${S}/signup">开始 14 天试用</a>，不需要信用卡。</p>
<p><em>价格以 2026 年 12 月 28 日为准。例子中的租金数字只用来说明算法。本文由 PurpleHere 发布。</em></p>`,
  },
};

const price = {
  persona: 'restaurant_owner',
  en: {
    slug: 'restaurant-pos-price-malaysia-free-vs-paid',
    title: 'Restaurant POS price in Malaysia: what free covers and what you pay for',
    seo_title: 'Restaurant POS Price in Malaysia: Free vs Paid',
    seo_description: 'What a restaurant POS costs in Malaysia, in RM: published monthly prices, what a free POS covers, and the extra costs to add up before you sign.',
    seo_keywords: 'pos system malaysia price, best free pos system malaysia, restaurant pos price, cheap pos system malaysia',
    ai_summary: 'Published restaurant POS prices in Malaysia, checked in December 2026, start from RM49 a month at PurpleHere and RM122 a month at StoreHub. Loyverse offers a free POS with paid add-ons. Total cost also includes hardware, payment fees and extra registers or staff.',
    content: `<p><strong>Short answer:</strong> A paid restaurant POS in Malaysia can start from RM49 a month, and a free one can be enough for a small counter. The monthly fee is only part of the cost. Add equipment, payment fees and anything charged per register or per employee before you compare.</p>
<h2>What do published prices look like?</h2>
${table(['System', 'Starting price', 'What to know'], [
  ['Loyverse', 'Free', 'POS and kitchen display are free. Employee management is €5 a month per employee, and advanced inventory is €25 a month per store'],
  ['PurpleHere', 'RM49/month', 'One restaurant, 5 staff, 1,000 orders a month and 50 menu items. Kitchen display included'],
  ['StoreHub', 'From RM122/month', 'One store and one register. Extra registers are add-ons'],
])}
<p>Many other vendors don't publish a price. Ask them for a written total for your number of outlets, registers and staff.</p>
<h2>When is a free POS enough?</h2>
<ul><li>You have one counter, and customers always order there.</li><li>You need to record sales and print receipts, and not much else.</li><li>You can live with the free plan's limits. On Loyverse, for example, sales history beyond 31 days is a paid add-on.</li></ul>
<p>PurpleHere has a free plan too, but it is <strong>not a free POS</strong>. It is for ordering from suppliers, bookings and staff attendance. To take customer orders you need a paid plan.</p>
<h2>What does PurpleHere cost for a year?</h2>
${table(['Plan', 'Monthly', 'Yearly', 'Orders per month', 'Choose it when'], [
  ['Basic', 'RM49', 'RM490', '1,000', 'You take orders at the counter and want a kitchen display'],
  ['Professional', 'RM99', 'RM990', '5,000', 'You want QR ordering, a floor plan or recipe costing'],
  ['Enterprise', 'RM179', 'RM1,790', 'Unlimited', 'You need ingredient stock or have more than 10 staff'],
])}
<p>Paying yearly costs the same as ten months. To pick a plan, start with your orders: 1,000 a month is about 33 a day.</p>
<h2>Which costs do people forget?</h2>
<ul><li><strong>Equipment:</strong> tablet or PC, receipt printer, kitchen printer, cash drawer. Ask whether you can keep what you have.</li><li><strong>Payment fees:</strong> your bank or payment company sets these for cards, e-wallets and online payments. The POS price doesn't include them.</li><li><strong>Extra registers, staff or outlets:</strong> check which one your vendor charges for.</li><li><strong>Setup and training:</strong> ask if it is included, and how many hours.</li><li><strong>Leaving early:</strong> ask about the contract length and how you export your data.</li></ul>
<h2>Work out your own total</h2>
<p>Use this for every quote: <strong>(monthly fee + monthly add-ons) × 12 + equipment + setup = first-year cost</strong>. Then divide by 12.</p>
<p>For example, a RM99 plan with RM1,800 of equipment and no setup fee costs RM2,988 in the first year, or RM249 a month. The equipment figure here is only an example, so use your own quote.</p>
<p>You can <a href="${S}/packages">ask us for an equipment quote</a>, see <a href="${S}/pricing">every plan</a>, or <a href="${S}/signup">try any paid plan for 14 days</a> without a credit card. For what to test during the trial, read our <a href="${B}how-to-choose-restaurant-pos-malaysia">nine checks before you pay</a>.</p>
<p><em>Loyverse and StoreHub prices were read from their public pricing pages on 23 December 2026, and PurpleHere's on 28 December 2026. Loyverse lists its prices in euros, before tax. PurpleHere publishes this article.</em></p>`,
  },
  ms: {
    slug: 'harga-sistem-pos-restoran-malaysia',
    title: 'Harga sistem POS restoran di Malaysia: yang percuma, yang murah dan kos lain',
    seo_title: 'Harga Sistem POS Restoran Malaysia: Percuma atau Bayar',
    seo_description: 'Harga sistem POS restoran di Malaysia dalam RM: harga bulanan yang diterbitkan, apa yang POS percuma boleh buat, dan kos lain yang perlu dikira.',
    seo_keywords: 'harga sistem pos, sistem pos murah, sistem pos percuma, sistem pos kedai makan, sistem pos restoran',
    ai_summary: 'Harga POS restoran yang diterbitkan di Malaysia, disemak pada Disember 2026, bermula dari RM49 sebulan di PurpleHere dan RM122 sebulan di StoreHub. Loyverse menawarkan POS percuma dengan tambahan berbayar. Kos penuh juga termasuk peralatan, caj bayaran, dan kaunter atau staf tambahan.',
    content: `<p><strong>Jawapan ringkas:</strong> Sistem POS restoran berbayar di Malaysia boleh bermula dari RM49 sebulan, dan yang percuma mungkin sudah cukup untuk kaunter kecil. Yuran bulanan hanya sebahagian daripada kos. Tambah peralatan, caj bayaran dan apa-apa yang dikira setiap kaunter atau setiap pekerja sebelum membandingkan.</p>
<h2>Berapa harga yang diterbitkan?</h2>
${table(['Sistem', 'Harga permulaan', 'Perlu tahu'], [
  ['Loyverse', 'Percuma', 'POS dan paparan dapur percuma. Pengurusan pekerja €5 sebulan setiap pekerja, inventori lanjutan €25 sebulan setiap kedai'],
  ['PurpleHere', 'RM49 sebulan', 'Satu restoran, 5 staf, 1,000 pesanan sebulan dan 50 item menu. Termasuk paparan dapur'],
  ['StoreHub', 'Dari RM122 sebulan', 'Satu kedai dan satu kaunter. Kaunter tambahan dikenakan caj'],
])}
<p>Banyak syarikat lain tidak menerbitkan harga. Minta jumlah penuh secara bertulis untuk bilangan cawangan, kaunter dan staf anda.</p>
<h2>Bila POS percuma sudah cukup?</h2>
<ul><li>Anda ada satu kaunter, dan pelanggan sentiasa memesan di situ.</li><li>Anda hanya perlu merekod jualan dan mencetak resit.</li><li>Had pelan percuma tidak mengganggu anda. Di Loyverse contohnya, sejarah jualan melebihi 31 hari ialah tambahan berbayar.</li></ul>
<p>PurpleHere juga ada pelan percuma, tetapi ia <strong>bukan POS percuma</strong>. Pelan itu untuk memesan barang daripada pembekal, tempahan meja dan kehadiran staf. Untuk mengambil pesanan pelanggan, anda perlu pelan berbayar.</p>
<h2>Berapa kos PurpleHere setahun?</h2>
${table(['Pelan', 'Sebulan', 'Setahun', 'Pesanan sebulan', 'Pilih jika'], [
  ['Basic', 'RM49', 'RM490', '1,000', 'Anda mengambil pesanan di kaunter dan mahu paparan dapur'],
  ['Professional', 'RM99', 'RM990', '5,000', 'Anda mahu pesanan QR, pelan lantai atau kos resipi'],
  ['Enterprise', 'RM179', 'RM1,790', 'Tanpa had', 'Anda perlu stok bahan atau ada lebih 10 staf'],
])}
<p>Bayaran tahunan sama dengan harga sepuluh bulan. Untuk memilih pelan, mula dengan bilangan pesanan: 1,000 sebulan bersamaan kira-kira 33 sehari.</p>
<h2>Kos apa yang selalu terlupa?</h2>
<ul><li><strong>Peralatan:</strong> tablet atau PC, pencetak resit, pencetak dapur, laci tunai. Tanya sama ada peralatan sekarang masih boleh digunakan.</li><li><strong>Caj bayaran:</strong> bank atau syarikat pembayaran anda menetapkannya untuk kad, e-dompet dan bayaran dalam talian. Harga POS tidak termasuk caj ini.</li><li><strong>Kaunter, staf atau cawangan tambahan:</strong> semak yang mana dikenakan caj.</li><li><strong>Pemasangan dan latihan:</strong> tanya sama ada sudah termasuk, dan berapa jam.</li><li><strong>Berhenti awal:</strong> tanya tempoh kontrak dan cara mengeksport data anda.</li></ul>
<h2>Kira jumlah anda sendiri</h2>
<p>Guna kiraan ini untuk setiap sebut harga: <strong>(yuran bulanan + tambahan bulanan) × 12 + peralatan + pemasangan = kos tahun pertama</strong>. Kemudian bahagikan dengan 12.</p>
<p>Contohnya, pelan RM99 dengan peralatan RM1,800 tanpa yuran pemasangan menjadi RM2,988 pada tahun pertama, atau RM249 sebulan. Harga peralatan ini hanya contoh, jadi guna sebut harga anda sendiri.</p>
<p>Anda boleh <a href="${S}/packages">meminta sebut harga peralatan</a>, melihat <a href="${S}/pricing">semua pelan</a>, atau <a href="${S}/signup">mencuba mana-mana pelan berbayar selama 14 hari</a> tanpa kad kredit. Untuk perkara yang perlu diuji, baca <a href="${B}cara-pilih-pos-restoran-malaysia">sembilan semakan sebelum membayar</a>.</p>
<p><em>Harga Loyverse dan StoreHub dibaca daripada halaman harga awam mereka pada 23 Disember 2026, dan harga PurpleHere pada 28 Disember 2026. Harga Loyverse dalam euro, belum termasuk cukai. Artikel ini diterbitkan oleh PurpleHere.</em></p>`,
  },
  zh: {
    slug: 'restaurant-pos-price-malaysia-free-vs-paid-zh',
    title: '马来西亚餐厅 POS 系统价格：免费的够用吗？付费要多少？',
    seo_title: '马来西亚餐厅 POS 系统价格：免费与付费对比',
    seo_description: '马来西亚餐厅 POS 系统要多少钱？列出公开的每月价格（RM）、免费收银系统能做什么，以及签约前要加上的其他费用。',
    seo_keywords: '餐厅 pos 系统 价格, 收银系统 免费, 马来西亚 pos机, 餐饮收银系统 马来西亚',
    ai_summary: '2026 年 12 月查看的公开价格中，马来西亚餐厅 POS 系统的付费方案，PurpleHere 每月 RM49 起，StoreHub 每月 RM122 起。Loyverse 提供免费 POS，附加功能另外收费。总成本还包括设备、支付手续费，以及额外的收银台或员工费用。',
    content: `<p><strong>简短回答：</strong>马来西亚的付费餐厅 POS 系统，每月 RM49 起就有；如果只有一个小柜台，免费的也可能够用。月费只是成本的一部分。比较之前，请把设备、支付手续费，以及按收银台或按员工收的费用都加进去。</p>
<h2>公开的价格是多少？</h2>
${table(['系统', '起价', '要知道的事'], [
  ['Loyverse', '免费', 'POS 和厨房显示免费。员工管理每人每月 €5，进阶库存每家店每月 €25'],
  ['PurpleHere', '每月 RM49', '一家餐厅、5 名员工、每月 1,000 张订单、50 个菜品，已包括厨房显示'],
  ['StoreHub', '每月 RM122 起', '一家店和一个收银台，增加收银台要另外付费'],
])}
<p>很多公司没有公开价格。请按您的分店、收银台和员工数量，要一份书面的总价。</p>
<h2>什么时候免费 POS 就够了？</h2>
<ul><li>只有一个柜台，顾客都在柜台点餐。</li><li>只需要记录销售和打印收据。</li><li>免费方案的限制不影响您。以 Loyverse 为例，超过 31 天的销售记录要另外付费。</li></ul>
<p>PurpleHere 也有免费方案，但它<strong>不是免费 POS</strong>。它用来向供应商订货、管理订位和员工考勤。要接顾客的订单，需要付费方案。</p>
<h2>PurpleHere 一年要多少？</h2>
${table(['方案', '每月', '每年', '每月订单', '适合'], [
  ['Basic', 'RM49', 'RM490', '1,000', '在柜台点餐，并需要厨房显示'],
  ['Professional', 'RM99', 'RM990', '5,000', '需要扫码点餐、餐桌平面图或食谱成本'],
  ['Enterprise', 'RM179', 'RM1,790', '不限', '需要管理食材库存，或员工超过 10 人'],
])}
<p>年付等于付十个月的钱。选方案时先看订单数量：每月 1,000 张，大约每天 33 张。</p>
<h2>哪些费用常被忘记？</h2>
<ul><li><strong>设备：</strong>平板或电脑、收据打印机、厨房打印机、钱箱。先问现有的设备能不能继续用。</li><li><strong>支付手续费：</strong>刷卡、电子钱包和网上付款的费用，由银行或支付公司决定，不包括在 POS 价格里。</li><li><strong>增加收银台、员工或分店：</strong>看清楚对方按哪一项收费。</li><li><strong>安装和培训：</strong>问清楚是否包括在内，有几个小时。</li><li><strong>提前终止：</strong>问合约多长，以及怎样导出您的资料。</li></ul>
<h2>算出您自己的总数</h2>
<p>每份报价都用同一个算法：<strong>（月费 + 每月附加费）× 12 + 设备 + 安装 = 第一年成本</strong>，再除以 12。</p>
<p>例如 RM99 的方案，加上 RM1,800 的设备，没有安装费，第一年是 RM2,988，平均每月 RM249。这里的设备价格只是例子，请换成您自己的报价。</p>
<p>您可以<a href="${S}/packages">索取设备报价</a>、查看<a href="${S}/pricing">所有方案</a>，或<a href="${S}/signup">免费试用任何付费方案 14 天</a>，不需要信用卡。试用时要试什么，请看<a href="${B}how-to-choose-restaurant-pos-malaysia-zh">付款前的 9 项检查</a>。</p>
<p><em>Loyverse 和 StoreHub 的价格于 2026 年 12 月 23 日取自它们的公开价格页面，PurpleHere 的价格为 2026 年 12 月 28 日。Loyverse 以欧元标价，未含税。本文由 PurpleHere 发布。</em></p>`,
  },
};

const qr = {
  persona: 'restaurant_owner',
  en: {
    slug: 'qr-ordering-system-malaysia-restaurant',
    title: 'QR ordering system for restaurants in Malaysia: cost, setup and when to skip it',
    seo_title: 'QR Ordering System Malaysia: Cost and Setup',
    seo_description: 'How QR table ordering works in a Malaysian restaurant, what it costs in RM, how guests pay, how to stop fake orders, and when you don\'t need it.',
    seo_keywords: 'qr ordering system malaysia, qr code ordering restaurant, table qr order, qr menu ordering system',
    ai_summary: 'With QR ordering, guests scan a table code, choose dishes on their phone and the order goes to the POS and kitchen. PurpleHere includes it from the Professional plan at RM99 a month. Guests can pay at the counter, by the store\'s e-wallet QR, or online if the restaurant sets it up. It needs an internet connection.',
    content: `<p><strong>Short answer:</strong> QR ordering lets guests scan a code at the table, choose from your menu and send the order to your kitchen, with no app to install. It helps most when staff spend the rush writing orders. With PurpleHere it is included from RM99 a month.</p>
<h2>How does one order move?</h2>
<ol><li>The guest scans the QR code on the table.</li><li>Your menu opens in the phone's browser, with photos and options such as "less spicy".</li><li>The guest sends the order.</li><li>It appears on your POS and kitchen display with the table number, and prints in the kitchen if you use a printer.</li><li>The guest pays, or adds more dishes first.</li></ol>
<h2>What does it cost?</h2>
<p>PurpleHere's Professional plan is RM99 a month or RM990 a year. It includes QR ordering, the POS, the kitchen display and up to 5,000 orders a month. The RM49 Basic plan does not include QR ordering.</p>
<p>When you compare systems, ask three things: is QR ordering in the plan or an add-on, is there a fee per order, and who charges the payment fee?</p>
<h2>How do guests pay?</h2>
${table(['Way to pay', 'What you need', 'Good for'], [
  ['At the counter', 'Nothing extra', 'Restaurants where guests pay after eating'],
  ['Your e-wallet QR', 'Your own QR from Touch \'n Go, GrabPay, Boost or others', 'Small bills. Staff check that the money arrived'],
  ['Online on the phone', 'Your own Stripe or PayPal account', 'Paying before the food is made. The payment company charges a fee'],
])}
<h2>Can someone order from home?</h2>
<p>With a printed code that never changes, yes: a guest can keep the link. There are two ways to handle it.</p>
<ul><li><strong>Fixed code:</strong> one printed code for each table. It is simple, and suits a small shop where staff can see every table.</li><li><strong>Code for each visit:</strong> staff create a code when guests sit down, and it stops working after the number of hours you set. It suits busy places and higher bills.</li></ul>
<h2>When should you skip it?</h2>
<ul><li>Most of your guests are regulars who like ordering in person.</li><li>The internet or phone signal at your tables is poor. Guests can't send QR orders without a connection.</li><li>Your menu changes several times a day and nobody has time to update it.</li></ul>
<p>You don't have to choose one or the other. Keep a printed menu, and let staff enter orders on the POS for anyone who prefers that.</p>
<h2>Start with five tables</h2>
<ol><li>Add your 20 best-selling dishes, with clear names and prices.</li><li>Print codes for five tables near the counter.</li><li>Order from your own phone and time how long it takes to reach the kitchen.</li><li>Use it for one quiet shift, and note every question guests ask.</li><li>Fix the menu, then add the other tables.</li></ol>
<p><a href="${S}/demo">Open the live demo</a> to see the POS side, or <a href="${S}/signup">start a 14-day trial</a> and send a test order from your own phone. If you run a cafe, our <a href="${B}cafe-pos-setup-guide-malaysia">setup guide</a> covers drink sizes and milk options.</p>
<p><em>Prices as of 28 December 2026. PurpleHere publishes this article.</em></p>`,
  },
  ms: {
    slug: 'sistem-order-qr-kedai-makan-malaysia',
    title: 'Sistem order QR untuk kedai makan: kos, cara mula dan bila tidak perlu',
    seo_title: 'Sistem Order QR Kedai Makan Malaysia: Kos dan Cara',
    seo_description: 'Cara sistem order QR berfungsi di kedai makan, kosnya dalam RM, cara pelanggan membayar dan cara mengelak pesanan palsu. Juga bila anda tidak memerlukannya.',
    seo_keywords: 'sistem order qr, sistem order kedai makan, qr menu restoran, sistem pesanan qr malaysia',
    ai_summary: 'Dengan order QR, pelanggan mengimbas kod di meja, memilih makanan di telefon dan pesanan terus ke POS serta dapur. PurpleHere menyertakannya dari pelan Professional, RM99 sebulan. Pelanggan boleh membayar di kaunter, melalui QR e-dompet kedai, atau dalam talian jika restoran menyediakannya. Ia memerlukan internet.',
    content: `<p><strong>Jawapan ringkas:</strong> Dengan sistem order QR, pelanggan mengimbas kod di meja, memilih daripada menu dan menghantar pesanan terus ke dapur, tanpa memasang aplikasi. Ia paling membantu jika staf anda sibuk menulis pesanan pada waktu puncak. Di PurpleHere, ia termasuk dari RM99 sebulan.</p>
<h2>Bagaimana satu pesanan bergerak?</h2>
<ol><li>Pelanggan mengimbas kod QR di meja.</li><li>Menu anda dibuka dalam pelayar telefon, dengan gambar dan pilihan seperti "kurang pedas".</li><li>Pelanggan menghantar pesanan.</li><li>Pesanan muncul di POS dan paparan dapur bersama nombor meja, dan dicetak di dapur jika anda menggunakan pencetak.</li><li>Pelanggan membayar, atau menambah makanan dahulu.</li></ol>
<h2>Berapa kosnya?</h2>
<p>Pelan Professional PurpleHere berharga RM99 sebulan atau RM990 setahun. Ia termasuk order QR, POS, paparan dapur dan sehingga 5,000 pesanan sebulan. Pelan Basic RM49 tidak termasuk order QR.</p>
<p>Semasa membandingkan sistem, tanya tiga perkara: adakah order QR termasuk dalam pelan atau tambahan berbayar, adakah caj bagi setiap pesanan, dan siapa yang mengenakan caj bayaran?</p>
<h2>Bagaimana pelanggan membayar?</h2>
${table(['Cara bayar', 'Apa yang diperlukan', 'Sesuai untuk'], [
  ['Di kaunter', 'Tiada tambahan', 'Kedai yang pelanggannya membayar selepas makan'],
  ['QR e-dompet kedai', 'QR anda sendiri dari Touch \'n Go, GrabPay, Boost atau lain-lain', 'Bil kecil. Staf menyemak wang sudah masuk'],
  ['Dalam talian di telefon', 'Akaun Stripe atau PayPal anda sendiri', 'Bayaran sebelum makanan dimasak. Syarikat pembayaran mengenakan caj'],
])}
<h2>Bolehkah orang membuat pesanan dari rumah?</h2>
<p>Dengan kod bercetak yang tidak berubah, boleh, kerana pelanggan boleh menyimpan pautannya. Ada dua cara untuk menanganinya.</p>
<ul><li><strong>Kod tetap:</strong> satu kod bercetak bagi setiap meja. Mudah, dan sesuai untuk kedai kecil yang stafnya nampak semua meja.</li><li><strong>Kod bagi setiap kunjungan:</strong> staf menjana kod apabila pelanggan duduk, dan kod itu tamat selepas bilangan jam yang anda tetapkan. Sesuai untuk kedai yang sibuk atau bil yang lebih besar.</li></ul>
<h2>Bila anda tidak memerlukannya?</h2>
<ul><li>Kebanyakan pelanggan ialah pelanggan tetap yang suka memesan terus dengan staf.</li><li>Internet atau isyarat telefon di meja lemah. Pesanan QR tidak boleh dihantar tanpa sambungan.</li><li>Menu anda berubah beberapa kali sehari dan tiada siapa sempat mengemas kininya.</li></ul>
<p>Anda tidak perlu memilih satu sahaja. Simpan menu bercetak, dan biarkan staf memasukkan pesanan di POS untuk pelanggan yang lebih selesa begitu.</p>
<h2>Mula dengan lima meja</h2>
<ol><li>Masukkan 20 makanan paling laris, dengan nama dan harga yang jelas.</li><li>Cetak kod untuk lima meja berhampiran kaunter.</li><li>Buat pesanan dari telefon anda sendiri dan kira masa sehingga ia sampai ke dapur.</li><li>Guna untuk satu syif yang lengang, dan catat setiap soalan pelanggan.</li><li>Betulkan menu, kemudian tambah meja yang lain.</li></ol>
<p><a href="${S}/demo">Buka demo langsung</a> untuk melihat bahagian POS, atau <a href="${S}/signup">mulakan percubaan 14 hari</a> dan hantar pesanan ujian dari telefon anda. Belum pasti tentang harga? Baca <a href="${B}harga-sistem-pos-restoran-malaysia">harga sistem POS restoran di Malaysia</a>.</p>
<p><em>Harga setakat 28 Disember 2026. Artikel ini diterbitkan oleh PurpleHere.</em></p>`,
  },
  zh: {
    slug: 'qr-ordering-system-malaysia-restaurant-zh',
    title: '马来西亚餐厅扫码点餐系统：价格、设置方法，以及什么时候不需要',
    seo_title: '马来西亚扫码点餐系统：价格与设置方法',
    seo_description: '餐厅扫码点餐怎样运作、每月多少 RM、顾客怎样付款、怎样避免乱下单，以及哪些餐厅其实不需要。',
    seo_keywords: '扫码点餐系统, 扫码点餐系统 价格, 扫码点餐系统 推荐, 马来西亚 扫码点餐, QR 点餐',
    ai_summary: '使用扫码点餐，顾客扫描桌上的二维码，在手机上选菜，订单直接送到 POS 和厨房。PurpleHere 从每月 RM99 的 Professional 方案开始包括这项功能。顾客可以在柜台付款、扫餐厅的电子钱包二维码，或在餐厅设置后网上付款。需要网络连接。',
    content: `<p><strong>简短回答：</strong>扫码点餐让顾客扫描桌上的二维码、在手机上看菜单，并把订单直接送到厨房，不用安装应用。如果高峰时段员工都忙着抄单，它的帮助最大。PurpleHere 每月 RM99 起的方案已包括这项功能。</p>
<h2>一张订单怎样走？</h2>
<ol><li>顾客扫描桌上的二维码。</li><li>菜单在手机浏览器打开，有图片，也有“少辣”之类的选项。</li><li>顾客送出订单。</li><li>订单连同桌号出现在 POS 和厨房显示屏上；如果有厨房打印机，也会打印出来。</li><li>顾客付款，或先继续加菜。</li></ol>
<h2>要多少钱？</h2>
<p>PurpleHere 的 Professional 方案每月 RM99，或每年 RM990，包括扫码点餐、POS、厨房显示，以及每月最多 5,000 张订单。RM49 的 Basic 方案不包括扫码点餐。</p>
<p>比较不同系统时，请问三件事：扫码点餐是包括在方案里，还是另外付费？每张订单要不要收费？支付手续费由谁收取？</p>
<h2>顾客怎样付款？</h2>
${table(['付款方式', '您需要准备', '适合'], [
  ['在柜台付款', '不需要额外准备', '吃完才付款的餐厅'],
  ['扫餐厅的电子钱包二维码', '您自己的 Touch \'n Go、GrabPay、Boost 等二维码', '金额较小的账单，由员工确认已到账'],
  ['在手机上网上付款', '您自己的 Stripe 或 PayPal 账户', '先付款后出餐。支付公司会收手续费'],
])}
<h2>会不会有人在家里乱下单？</h2>
<p>如果印好的二维码一直不变，确实有可能，因为顾客可以保存链接。有两种做法：</p>
<ul><li><strong>固定二维码：</strong>每张桌子印一个，做法简单，适合员工看得到每张桌子的小店。</li><li><strong>每次用餐一个二维码：</strong>顾客入座时由员工生成，过了您设定的时数就失效，适合人多或账单金额较高的餐厅。</li></ul>
<h2>什么时候不需要？</h2>
<ul><li>大部分是熟客，喜欢直接跟员工点菜。</li><li>座位的网络或手机信号不好。没有网络，顾客无法送出扫码订单。</li><li>菜单一天改几次，又没有人有空更新。</li></ul>
<p>不必二选一。保留纸本菜单，不想扫码的顾客，由员工在 POS 上帮忙下单就可以。</p>
<h2>先从五张桌子开始</h2>
<ol><li>先输入 20 道最好卖的菜，名称和价格要清楚。</li><li>给柜台附近的五张桌子印二维码。</li><li>用自己的手机下单，看看多久会到厨房。</li><li>在较空闲的一个班次试用，记下顾客问的每个问题。</li><li>改好菜单，再增加其他桌子。</li></ol>
<p>您可以<a href="${S}/demo">打开在线演示</a>看 POS 的画面，或<a href="${S}/signup">开始 14 天试用</a>，用自己的手机送一张测试订单。还在比较价格？请看<a href="${B}restaurant-pos-price-malaysia-free-vs-paid-zh">马来西亚餐厅 POS 系统价格</a>。</p>
<p><em>价格以 2026 年 12 月 28 日为准。本文由 PurpleHere 发布。</em></p>`,
  },
};

module.exports = [foodcourt, price, qr].map(({ persona, ...langs }) => ({
  persona,
  posts: Object.entries(langs).map(([language, p]) => ({ language, excerpt: p.seo_description, ...p })),
}));
