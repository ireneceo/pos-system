-- 상황판 «들어온 문의» 목록 조회 — 읽기 전용 (2026-12-15 · scripts/inquiry-board.js 가 읽는 입력)
-- 한 줄 = 한 문의 JSON. 고객 글은 제목/본문 앞 40자(head)만 — 요약이 원문 베끼기인지 가르는 데만 쓰고 상황판엔 안 올린다(--post 가 뺌).
-- 이름·메일·전화는 고르지 않는다. 대상은 inquiry-probe.js 와 같다(열린 시스템 문의 + 14일 안 고객 새 글 · 랜딩 미처리).
SELECT JSON_OBJECT('src','support','ref',t.ticketNumber,'status',t.status,'category',t.category,
 'at',DATE_FORMAT(t.createdAt,'%Y-%m-%dT%H:%i:%sZ'),
 'last',DATE_FORMAT(COALESCE((SELECT c.createdAt FROM comments c WHERE c.entity_type='support_ticket' AND BINARY c.entity_id=BINARY t.id AND (c.is_internal=0 OR c.is_internal IS NULL) ORDER BY c.createdAt DESC, c.id DESC LIMIT 1),t.createdAt),'%Y-%m-%dT%H:%i:%sZ'),
 'lastRole',COALESCE((SELECT c.author_role FROM comments c WHERE c.entity_type='support_ticket' AND BINARY c.entity_id=BINARY t.id AND (c.is_internal=0 OR c.is_internal IS NULL) ORDER BY c.createdAt DESC, c.id DESC LIMIT 1),''),
 'staffAt',DATE_FORMAT((SELECT MAX(c.createdAt) FROM comments c WHERE c.entity_type='support_ticket' AND BINARY c.entity_id=BINARY t.id AND (c.is_internal=0 OR c.is_internal IS NULL) AND c.author_role='System Admin'),'%Y-%m-%dT%H:%i:%sZ'),
 'role',COALESCE(t.customerRole,''),'store',LEFT(COALESCE(t.restaurantName,''),60),
 'auto',IF(TRIM(t.subject) LIKE '[auto]%' OR t.category='diagnostic',1,0),
 'head',LEFT(COALESCE(t.subject,''),40)) j
 FROM support_tickets t
 WHERE t.status IN ('open','in-progress')
  OR ((SELECT c.createdAt FROM comments c WHERE c.entity_type='support_ticket' AND BINARY c.entity_id=BINARY t.id AND (c.is_internal=0 OR c.is_internal IS NULL) ORDER BY c.createdAt DESC, c.id DESC LIMIT 1) > UTC_TIMESTAMP() - INTERVAL 14 DAY
      AND COALESCE((SELECT c.author_role FROM comments c WHERE c.entity_type='support_ticket' AND BINARY c.entity_id=BINARY t.id AND (c.is_internal=0 OR c.is_internal IS NULL) ORDER BY c.createdAt DESC, c.id DESC LIMIT 1),'System Admin')<>'System Admin')
UNION ALL
SELECT JSON_OBJECT('src','landing','ref',CONCAT('landing#',ci.id),'status',ci.status,'category',COALESCE(ci.inquiry_type,''),
 'at',DATE_FORMAT(ci.createdAt,'%Y-%m-%dT%H:%i:%sZ'),
 'last',DATE_FORMAT(COALESCE(ci.replied_at,ci.createdAt),'%Y-%m-%dT%H:%i:%sZ'),
 'lastRole',IF(ci.replied_at IS NULL,'','System Admin'),
 'staffAt',DATE_FORMAT(ci.replied_at,'%Y-%m-%dT%H:%i:%sZ'),
 'role','','store','','auto',0,
 'head',LEFT(COALESCE(ci.message,''),40)) j
 FROM contact_inquiries ci WHERE ci.status IN ('new','in_progress')
