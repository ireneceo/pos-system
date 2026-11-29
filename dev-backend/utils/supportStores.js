/**
 * 출퇴근 «근무지원» — 매장↔매장이 «한 집» 인가 (판정 한 곳).
 *
 * 설계: .claude/fable-design-20261129-attendance-support.md §3-1 (Fable 설계 2026-11-29).
 *
 * ⚠ 이것은 «사람이 매장에 접근할 수 있는가» 판정이 아니다(매장 접근 판정 4곳과 무관 · 5번째 판정처 아님).
 *   출퇴근 근무지원 전용 — 집 매장 관리자가 직원을 보낼 수 있는 매장 목록. 다른 용도로 가져다 쓰지 말 것.
 *
 * 조건: (같은 브랜드 · brand_id 가 NULL 아님) OR (restaurant_managers 'ownership' 의 같은 사람을 하나라도 공유)
 *       AND 같은 시간대(getRestaurantTimezone) AND is_demo·is_test 같음 AND 상대 매장이 영업 상태.
 * 영업 상태 = active · trial · overdue(유예 중에도 영업은 함). inactive·suspended·expired·cancelled 는 빠진다.
 *
 * 목록(listSupportStores)과 단건(isSupportStore)은 같은 함수 — 단건은 목록의 투영(메모리 «검사·수정은 같은 SQL»).
 */
const { sequelize } = require('../config/database');
const { getRestaurantTimezone } = require('./dateTimeHelper');

const OPERATING = Object.freeze(['active', 'trial', 'overdue']);

/** 집 매장에서 직원을 보낼 수 있는 매장 [{id,name}] (집 매장 제외 · 이름순) */
async function listSupportStores(homeId, { transaction } = {}) {
  const hid = Number(homeId);
  if (!Number.isInteger(hid) || hid <= 0) return [];
  const [homeRows] = await sequelize.query(
    'SELECT id, brand_id, is_demo, is_test, operation_settings FROM restaurants WHERE id = :hid',
    { replacements: { hid }, transaction },
  );
  const home = homeRows[0];
  if (!home) return [];
  const [rows] = await sequelize.query(
    `SELECT r.id, r.name, r.is_demo, r.is_test, r.operation_settings
       FROM restaurants r
      WHERE r.id <> :hid
        AND r.status IN (:operating)
        AND (
          (:brandId IS NOT NULL AND r.brand_id = :brandId)
          OR r.id IN (
            SELECT o.restaurant_id FROM restaurant_managers o
              JOIN restaurant_managers h ON h.manager_id = o.manager_id
                AND h.restaurant_id = :hid AND h.relationship_type = 'ownership'
             WHERE o.relationship_type = 'ownership'
          )
        )
      ORDER BY r.name, r.id`,
    { replacements: { hid, brandId: home.brand_id == null ? null : Number(home.brand_id), operating: [...OPERATING] }, transaction },
  );
  const tz = getRestaurantTimezone(home);
  const flag = (v) => !!Number(v);
  return rows
    .filter(r => flag(r.is_demo) === flag(home.is_demo) && flag(r.is_test) === flag(home.is_test))
    .filter(r => getRestaurantTimezone(r) === tz)
    .map(r => ({ id: Number(r.id), name: r.name }));
}

/** otherId 가 homeId 의 지원 매장인가 — listSupportStores 의 투영 */
async function isSupportStore(homeId, otherId, opts = {}) {
  const oid = Number(otherId);
  if (!Number.isInteger(oid) || oid <= 0 || oid === Number(homeId)) return false;
  const list = await listSupportStores(homeId, opts);
  return list.some(s => s.id === oid);
}

module.exports = { listSupportStores, isSupportStore, OPERATING };
