// 접속 나라 추정 — IP → ISO 두 글자. 데이터: DB-IP Country Lite(CC BY 4.0 · 화면에 «IP Geolocation by DB-IP» 표기).
// IP 는 이 함수 밖으로 나가지 않는다. 모르면 'ZZ'. 절대 throw 하지 않는다(나라 때문에 방문·가입 기록이 실패하면 안 됨).
const fs = require('fs');
const path = require('path');

const UNKNOWN = 'ZZ';
let reader = null;
let tried = false;

function load() {
  if (tried) return reader;
  tried = true;
  try {
    const { Reader } = require('maxmind');
    const dir = path.dirname(require.resolve('@ip-location-db/dbip-country-mmdb/package.json'));
    reader = new Reader(fs.readFileSync(path.join(dir, 'dbip-country.mmdb')));
  } catch (e) {
    console.warn('[geoCountry] 나라 자료를 못 읽음 — 모두 ZZ 로 기록:', e.message);
  }
  return reader;
}

function countryOf(ip) {
  try {
    const r = ip && load();
    const code = r && String(r.get(String(ip))?.country_code || '').toUpperCase();
    return code && /^[A-Z]{2}$/.test(code) ? code : UNKNOWN;
  } catch {
    return UNKNOWN;
  }
}

module.exports = { countryOf, UNKNOWN };
