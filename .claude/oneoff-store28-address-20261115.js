// 운영 매장 28 «K-DINE Noodles Pavilion» 주소·지도 위치 넣기 (2026-11-15 Irene «권고대로»(가) · 작업방 820e7473)
// 사용: node oneoff-store28-address-20261115.js KL|BJ|DH   — 주소가 빈칸일 때만 씀(이미 있으면 멈춤) · 쓴 뒤 다시 읽어 출력
require('/var/www/production-backend/node_modules/dotenv').config({ path: '/var/www/production-backend/.env' });
const { sequelize } = require('/var/www/production-backend/config/database');
const PICK = {
  IRENE: { address: '1, Jalan Damanlela, Bukit Damansara', line2: 'Lot 1.01.00, Level 2', city: 'Kuala Lumpur', state: 'Federal Territory of Kuala Lumpur', postal_code: '50490', lat: 3.1447771, lng: 101.6617841 },
  KL: { address: 'Pavilion Kuala Lumpur, 168 Jalan Bukit Bintang', city: 'Kuala Lumpur', state: 'Wilayah Persekutuan Kuala Lumpur', postal_code: '55100', lat: 3.149154, lng: 101.7129531 },
  BJ: { address: 'Pavilion Bukit Jalil, 2 Persiaran Jalil 8', city: 'Kuala Lumpur', state: 'Wilayah Persekutuan Kuala Lumpur', postal_code: '57000', lat: 3.051063, lng: 101.6705112 },
  DH: { address: 'Pavilion Damansara Heights, 3 Jalan Damanlela', city: 'Kuala Lumpur', state: 'Wilayah Persekutuan Kuala Lumpur', postal_code: '50490', lat: 3.1460036, lng: 101.6633326 }
};
(async () => {
  const p = PICK[process.argv[2]];
  if (!p) { console.log('고를 값: KL | BJ | DH'); process.exit(2); }
  const [[before]] = await sequelize.query('SELECT id,name,address,latitude FROM restaurants WHERE id=28');
  console.log('전', JSON.stringify(before));
  if (!before || before.name !== 'K-DINE Noodles Pavilion') { console.log('멈춤: 매장 28 이름이 다름'); process.exit(3); }
  if (String(before.address || '').trim()) { console.log('멈춤: 이미 주소가 있음 — 덮어쓰지 않음'); process.exit(4); }
  const [, meta] = await sequelize.query(
    "UPDATE restaurants SET address=?, address_line_2=?, city=?, state=?, postal_code=?, country='MY', latitude=?, longitude=?, updatedAt=NOW() WHERE id=28 AND (address IS NULL OR TRIM(address)='')",
    { replacements: [p.address, p.line2 || null, p.city, p.state, p.postal_code, p.lat, p.lng] });
  console.log('바뀐 줄', meta && meta.affectedRows);
  const [[after]] = await sequelize.query('SELECT id,address,address_line_2,city,state,postal_code,country,latitude,longitude,updatedAt FROM restaurants WHERE id=28');
  console.log('후', JSON.stringify(after));
  process.exit(0);
})().catch(e => { console.error('오류', e.message); process.exit(1); });
