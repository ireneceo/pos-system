/**
 * PO realtime helpers — Sprint 5 (2026-04-27).
 *
 * Centralizes:
 *  - Socket.IO emit to seller + buyer rooms in /orders namespace
 *  - tracking_info.events auto-append on status transitions
 *  - tracking_url generation from Carrier catalog
 */

const { Carrier } = require('../models');

const STATUS_NOTE = {
  submitted: 'Order placed by buyer',
  confirmed: 'Order confirmed by seller',
  shipped: 'Order out for delivery',
  partial_received: 'Order partially received',
  received: 'Order received',
  cancelled: 'Order cancelled'
};

/**
 * Append a status event to po.tracking_info.events.
 * Returns the new tracking_info object (caller must persist).
 *
 * @param extra        tracking_info **최상위**에 얹을 값 (carrier_code 등 주문 전체 속성)
 * @param eventFields  방금 추가하는 **이벤트 한 건 안**에 들어갈 값 (2026-09-24)
 *   왜 둘이 다른가: 배송 정보는 "이 주문의 현재 상태"라 최상위가 맞지만, 수정 내역(changes·reason)은
 *   "그때 무슨 일이 있었나"라서 그 이벤트에 붙어야 한다. 두 번 수정하면 두 건이 각자의 내역을 갖는다.
 *   최상위에 뒀다면 뒤 수정이 앞 수정을 덮어써 이력이 사라진다.
 */
function appendTrackingEvent(po, status, note, extra, eventFields) {
  const base = (po.tracking_info && typeof po.tracking_info === 'object' && !Array.isArray(po.tracking_info))
    ? { ...po.tracking_info }
    : {};
  const events = Array.isArray(base.events) ? base.events.slice() : [];
  events.push({
    at: new Date().toISOString(),
    status,
    note: note || STATUS_NOTE[status] || '',
    ...(eventFields && typeof eventFields === 'object' ? eventFields : {})
  });
  return { ...base, ...(extra || {}), events };
}

/**
 * 기록 한 건에 «누가 했는지» (2026-12-15 Irene «발주할 때도 스탭들 이름 표시되게 … 히스토리 단계변경 취소 등»)
 *   사람이 누른 동작만 넘긴다 — 자동 수령·운송사 웹훅·정기 발주·자동 메일은 사람이 없으니 넘기지 않는다(이름 없음이 맞음).
 *   이름은 그때의 이름을 그대로 적어 둔다(나중에 직원 이름이 바뀌거나 지워져도 기록은 그대로).
 *   모양은 2026-06 «재고에서 추가» 기록(purchase-orders-crud)이 먼저 쓰던 by_user_id·by_name 과 같다.
 */
function actorFields(user) {
  if (!user || !user.id) return {};
  // 이메일은 쓰지 않는다 — 기록은 거래 상대(판매자·구매자)도 보므로 이름·아이디만
  return { by_user_id: user.id, by_name: user.full_name || user.name || user.username || null };
}

/**
 * Resolve carrier_name + tracking_url from carrier_code (if catalog hit).
 * Falls back to user-provided carrier_name.
 */
async function decorateCarrier(trackingInfo) {
  if (!trackingInfo || typeof trackingInfo !== 'object') return trackingInfo;
  const out = { ...trackingInfo };
  const code = trackingInfo.carrier_code;
  const trackingNumber = trackingInfo.tracking_number;

  if (code) {
    try {
      const carrier = await Carrier.findOne({ where: { code: String(code).toLowerCase(), is_active: true } });
      if (carrier) {
        // Sprint 6: when carrier_code is provided, always overwrite carrier_name from catalog
        // (so carrier swap via tracking edit replaces the previous name).
        out.carrier_name = carrier.name;
        if (carrier.tracking_url_template && trackingNumber) {
          out.tracking_url = carrier.tracking_url_template.replace('{tracking_number}', encodeURIComponent(trackingNumber));
        } else if (!trackingNumber) {
          delete out.tracking_url;
        }
      } else {
        // Unknown code → don't auto-derive tracking_url; preserve user-provided carrier_name
        delete out.tracking_url;
      }
    } catch (e) {
      console.error('[poRealtime] decorateCarrier error:', e.message);
    }
  }
  return out;
}

/**
 * Emit PO event to BOTH seller_${type}_${id} room and buyer_${type}_${id} room.
 * Non-blocking — caller doesn't need to await.
 */
function emitPoEvent(req, po, eventName, opts) {
  try {
    const io = req?.app?.get('io');
    if (!io) return;

    const payload = {
      id: po.id,
      po_number: po.po_number,
      status: po.status,
      seller_type: po.seller_type,
      seller_entity_id: po.seller_entity_id,
      buyer_type: po.entity_type,
      buyer_id: po.entity_id,
      total_amount: po.total_amount,
      currency: po.currency,
      tracking_info: po.tracking_info || null,
      updated_at: new Date().toISOString()
    };

    // Buyer room: every PO has a concrete buyer entity, so this is always
    // unambiguous.
    const buyerRoom = `buyer_${po.entity_type}_${po.entity_id}`;
    io.of('/orders').to(buyerRoom).emit(eventName, payload);

    // 발신 전(draft)·오너 승인 대기(pending_approval) 는 **판매자에게 존재하지 않는 주문**이다.
    // 여기서 막지 않으면 판매자 화면이 소켓 refresh 로 승인 전 주문을 띄운다(Fable 2026-07-13).
    // 단일 지점 차단 — 새 발주 경로가 생겨도 판매자 유출은 여기서 걸린다. buyer 룸은 그대로.
    // 2026-11-17: 판정은 utils/sellerVisibility 한 곳 — 이미 받은 주문의 승인 대기(hold)는 판매자에게 «오너 승인 대기» 로 간다.
    //   판매자 시야에서 나가는 순간(hold → 오너 반려 → draft)은 opts.sellerSawBefore 로 알려 받아 id 만 보낸다(초안 내용 미포함).
    const { isVisibleToSeller } = require('../utils/sellerVisibility');
    let sellerPayload = payload;
    if (!isVisibleToSeller(po)) {
      if (!(opts && opts.sellerSawBefore)) return;
      sellerPayload = { id: po.id, po_number: po.po_number, removed: true, updated_at: payload.updated_at };
    }

    // Seller room: only emit when we have a concrete seller_entity_id.
    // 'system_admin' as seller has no entity_id (POS catalog itself is the
    // seller — no humans to notify on the seller side). Previously this
    // collapsed all such POs into a single `seller_system_admin_0` room,
    // mixing tenants. Skip the seller emit for these cases instead.
    if (po.seller_type !== 'system_admin' && po.seller_entity_id) {
      const sellerRoom = `seller_${po.seller_type}_${po.seller_entity_id}`;
      io.of('/orders').to(sellerRoom).emit(eventName, sellerPayload);
    } else if (po.seller_type !== 'system_admin' && !po.seller_entity_id) {
      // Data anomaly: non-system-admin seller without an entity id should not
      // happen — the `buyer-sellers.js` resolver requires it. Surface in logs
      // so we catch any future regression early.
      console.error(`[poRealtime] PO ${po.po_number} seller_type=${po.seller_type} but seller_entity_id is null — emit skipped`);
    }
  } catch (e) {
    console.error('[poRealtime] emitPoEvent error:', e.message);
  }
}

module.exports = { appendTrackingEvent, actorFields, decorateCarrier, emitPoEvent, STATUS_NOTE };
