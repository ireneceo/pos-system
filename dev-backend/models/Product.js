const { DataTypes, Model } = require('sequelize');
const { stockQtyColumn } = require('../utils/stockQty');
const database = require('../config/database');

class Product extends Model {}

Product.init({
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  restaurant_id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 1
  },
  code: {
    type: DataTypes.STRING(20),
    allowNull: true
  },
  name: {
    type: DataTypes.STRING(100),
    allowNull: false
  },
  price: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false
  },
  category: {
    type: DataTypes.STRING(50),
    allowNull: false
  },
  description: {
    type: DataTypes.TEXT('medium')
  },
  // 목록 카드용 한 줄 소개 (2026-10-11 · docs/MENU_CATEGORY_TWO_LEVEL.md ②). description(긴 글·상세용)과 별개.
  tagline: {
    type: DataTypes.STRING(80),
    allowNull: true,
    defaultValue: null
  },
  optionGroups: {
    type: DataTypes.JSON,
    allowNull: true,
    defaultValue: []
  },
  image: {
    type: DataTypes.TEXT('medium'),
    allowNull: true,
    comment: '원본 이미지 URL (/uploads/products/xxx.jpg)'
  },
  image_thumbnail: {
    type: DataTypes.TEXT,
    allowNull: true,
    comment: '썸네일 이미지 URL (/uploads/products/thumbnails/xxx.jpg)'
  },
  emoji: {
    type: DataTypes.STRING(10),
    allowNull: true
  },
  soldOut: {
    type: DataTypes.BOOLEAN,
    defaultValue: false
  },
  is_active: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    comment: 'Whether the menu item is active (visible to customers)'
  },
  // Stock management fields
  track_stock: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    // Q5(2026-09-01): **로직에서 읽지 않는 컬럼.** 호환용으로만 남긴다 — 게이트로 재사용 금지.
    // 예전에는 이 값이 꺼져 있으면 판매 차감·입고를 건너뛰었고, 그게 GIT 포장재가
    // 팔려도 재고가 안 빠진 직접 원인이었다(포장재 6개 전부 꺼짐). 스위치 자체를 없앴다.
    // 안 쓰는 품목은 `is_active=false` 로 끈다(원래 그 용도). 저재고 알림은 min_stock>0 만 뜬다.
    comment: 'Whether to track stock for this product (deprecated gate — always tracked)'
  },
  current_stock: stockQtyColumn('current_stock', {
    defaultValue: 0,
    comment: 'Current stock quantity'
  }),
  min_stock: {
    type: DataTypes.DECIMAL(10, 2),
    defaultValue: 0,
    comment: 'Minimum stock level for alerts'
  },
  stock_unit: {
    type: DataTypes.STRING(20),
    defaultValue: 'piece',
    comment: 'Stock unit (piece, box, pack, etc)'
  },
  supplier_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'Supplier FK'
  },
  unit_cost: {
    type: DataTypes.DECIMAL(10, 4),
    defaultValue: 0,
    comment: 'Cost per unit for inventory valuation'
  },
  last_stock_take_at: {
    type: DataTypes.DATE,
    allowNull: true,
    comment: 'Last stock take date'
  },
  is_set_menu: {
    type: DataTypes.BOOLEAN,
    defaultValue: false
  },
  set_items: {
    type: DataTypes.JSON,
    allowNull: true,
    defaultValue: null
  },
  // 세트메뉴 v2 — OR(택1) 슬롯 + 구성품 live 참조 + 옵션 상속 (SET_MENU_REDESIGN.md §8).
  // shape: [{ id, label, type:'fixed'|'choice', min, max, items:[{product_id, qty, upcharge}] }]
  // set_items 는 레거시 폴백용으로 유지 (resolveSetGroups 가 런타임 변환).
  set_groups: {
    type: DataTypes.JSON,
    allowNull: true,
    defaultValue: null
  },
  set_display_order: {
    type: DataTypes.INTEGER,
    defaultValue: 0
  },
  recipe_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '연결된 레시피 ID'
  },
  product_recipe_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '연결된 제품 레시피 ID'
  },
  // 메뉴 = 재고아이템 (2026-09-04 Irene 확정 · docs/TRADE_STRUCTURE.md §2-1).
  // 메뉴가 재료(=재고아이템) **하나**를 그대로 가리킨다 — 1개 팔면 그 재료 1개가 빠진다.
  // 수량·단위 환산 없음. `recipe_id` 와 **동시에 채울 수 없다**(라우트가 400 LINK_EXCLUSIVE).
  ingredient_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '재고아이템 다이렉트 — 이 메뉴가 그대로인 재료. 레시피와 둘 중 하나만'
  },
  kitchen_station_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'Kitchen station assignment (menu item mode or override)'
  },
  is_featured: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    comment: 'Featured item for mobile order display'
  },
  after_meal: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    comment: 'Serve after the main meal (e.g. dessert). Registration flag only.'
  },
  set_only: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    comment: '2026-06-12 (Irene): 세트 구성 전용 단품 — 단품 판매 안 함. POS/모바일 주문 화면 숨김. 세트 구성 resolve·주방 스테이션 배정·메뉴 관리에는 정상 노출.'
  },
  display_order: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
    comment: 'Admin-set product order within its category (mobile menu + POS). 0 = unset → falls back to newest-first.'
  },
  // Brand Menu System (v3.32+) — linkage with a BG-owned BrandMenu template.
  brand_menu_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'FK → brand_menus.id. NULL means standalone (not linked).'
  },
  brand_menu_synced_version: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'BrandMenu.version at last sync.'
  },
  brand_menu_synced_at: {
    type: DataTypes.DATE,
    allowNull: true
  },
  brand_menu_locks_snapshot: {
    type: DataTypes.JSON,
    allowNull: true,
    comment: 'Snapshot of BrandMenu lock flags at sync time — {name,price,category,image,options}.'
  },
  brand_menu_link_status: {
    type: DataTypes.ENUM('in_sync', 'pending_update', 'unlinked'),
    allowNull: true,
    comment: 'Current sync state with the linked BrandMenu. NULL = never synced.'
  },
  // BG 적용범위(Scope) 가시성 — false = BG가 이 매장 범위에서 제외(숨김+보존). RA is_active 와 별개.
  // 노출 = brand_scope_active(BG) AND is_active(RA). (2026-06-15, §14)
  brand_scope_active: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
    comment: 'BG scope visibility — false=retracted by brand (hidden+preserved). Independent of RA is_active.'
  },
  takeaway_charge: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true,
    defaultValue: null,
    comment: 'Per-item packaging fee override for pricingType=per-item-individual. NULL = use defaultPerItemCharge; number (incl. 0) = explicit override.'
  },
  availability: {
    type: DataTypes.JSON,
    allowNull: true,
    defaultValue: null,
    comment: 'Per-item mobile availability schedule (events). NULL = always available. Shape: {start_time,end_time,days:[0-6],start_date,end_date,display:"hide"|"disable"}. Evaluated by utils/availabilitySchedule in restaurant timezone; combined (AND) with category schedule.'
  },
  price_rule: {
    type: DataTypes.JSON,
    allowNull: true,
    defaultValue: null,
    comment: 'Menu discount / event price rule — {mode:"percent"|"fixed",value,when:null|{start_time,end_time,days,start_date,end_date},apply_to:"mobile"|"pos"|"both"}. NULL = none. Evaluated ONLY by utils/menuPricing (2026-12-15).'
  }
}, {
  sequelize: database.sequelize,
  modelName: 'Product',
  tableName: 'products',
  timestamps: true
});

module.exports = Product;
