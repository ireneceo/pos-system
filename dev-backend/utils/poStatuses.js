/**
 * 발주 상태 단일 소스 (P4-5, 2026-09-02).
 *
 * "수령 가능한 상태"가 라우트 파일 안에만 있어서, 화면이 그 목록을 알 방법이 없었다
 * (staging 은 `?status=draft` 하나만 물어볼 수 있었다). 화면과 서버가 **같은 목록**을 보게
 * 여기 한 곳에 둔다 — 프론트에 목록을 복사하면 상태가 늘 때 조용히 갈라진다.
 */

// 수령 처리를 열어 주는 상태. draft·pending_approval·cancelled·rejected·received·closed 는 제외.
//   (pending_approval 을 넣으면 오너 승인을 입고로 우회할 수 있다 — 2026-07-13 Fable)
const RECEIVABLE_STATUSES = ['submitted', 'confirmed', 'shipped', 'in_transit', 'delivered', 'partial_received'];

// 판매자(BG)가 받아서 아직 다 보내지 않은 주문 — «이미 약속한 양»(미출고 줄)을 세는 상태.
//   ⛔ RECEIVABLE_STATUSES 와 섞지 않는다 — 그건 구매자가 받을 수 있는 상태다.
//   shipped = 부분 출고의 남은 줄(shipped_at NULL)이 있을 수 있다.
//   (2026-11-03 Fable 설계 .claude/fable-design-20261103-stock-foresight-oneclick-po.md §3-2)
const OPEN_OUTBOUND_STATUSES = ['submitted', 'confirmed', 'shipped'];

// 구매자 «받을 배송» — 판매자가 보냈거나(shipped·in_transit) 도착했거나(delivered) 일부만 받은 발주.
//   RECEIVABLE_STATUSES 의 부분집합: submitted·confirmed 는 아직 판매자 차례라 구매자 할 일이 아니다.
//   (2026-12-14 «할 일» 메뉴에서 «받을 배송» 은 뺐다 — 오는 중은 기다림이지 할 일이 아님. 2026-12-14 기준 이 목록을 쓰는 곳은 없다 — 다시 쓸 때 정의를 확인할 것.)
const ARRIVING_STATUSES = ['shipped', 'in_transit', 'delivered', 'partial_received'];

// 판매자 «할 일» — 판매자가 아직 눌러야 할 것이 있는 주문 상태(2026-12-12 설계 .claude/fable-design-20261212-seller-delivery-one-step.md §5-1).
//   shipped 는 이 상태 이름만으로 할 일이 아니다 — 남은 물건 줄이 있는 일부 발송만 할 일(utils/sellerVisibility.sellerShipTodoConds · 2026-12-14).
//   다 보낸 옛 «배송 시작» 주문은 우리 일이 끝났다(Irene «배송을 했으면 완료»).
//   OPEN_OUTBOUND_STATUSES 와 **같은 값, 다른 질문**(그건 «약속한 재고» · 이건 «할 일») — 한쪽이 바뀌어도 다른 쪽을 따라 고치지 않는다.
const SELLER_TODO_STATUSES = ['submitted', 'confirmed', 'shipped'];

module.exports = { RECEIVABLE_STATUSES, OPEN_OUTBOUND_STATUSES, ARRIVING_STATUSES, SELLER_TODO_STATUSES };
