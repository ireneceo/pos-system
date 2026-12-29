const { DataTypes } = require('sequelize');
const { stockQtyColumn } = require('../utils/stockQty');
const { sequelize } = require('../config/database');

const BrandProduct = sequelize.define('BrandProduct', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  owner_user_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'Brand General user id (scope owner)'
  },
  category_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: {
      model: 'brand_product_categories',
      key: 'id'
    }
  },
  name: {
    type: DataTypes.STRING(255),
    allowNull: false
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  sku: {
    type: DataTypes.STRING(100),
    allowNull: true,
    comment: '제품 코드'
  },
  unit: {
    type: DataTypes.STRING(50),
    allowNull: true,
    comment: 'Base unit (kg, L, piece, etc.)'
  },
  base_quantity: {
    type: DataTypes.DECIMAL(10, 2),
    defaultValue: 1,
    comment: 'Base quantity per unit'
  },
  // 기준단위(포장) — BOX·PKT 등 발주 수량에 붙는 단위. 자유 문자열. docs/TRADE_STRUCTURE.md §2-2 · utils/poLineSpec.js
  package_unit: {
    type: DataTypes.STRING(50),
    allowNull: true,
    comment: '기준단위(포장) — 발주 수량에 붙는 단위'
  },
  // 'pack' = 개수로 주문(팩·박스) / 'measure' = 무게·부피로 주문(kg·g·L·ml, 소수 허용).
  // 기본이 'pack' 이라 기존 행·기존 호출은 동작이 바뀌지 않는다.
  order_mode: {
    type: DataTypes.ENUM('pack', 'measure'),
    allowNull: false,
    defaultValue: 'pack',
    comment: '주문 방식 (개수 / 무게·부피)'
  },
  unit_price: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false,
    defaultValue: 0,
    comment: '단가'
  },
  min_order_quantity: {
    type: DataTypes.INTEGER,
    defaultValue: 1,
    comment: '최소 주문 수량'
  },
  image_url: {
    type: DataTypes.TEXT('medium'),
    allowNull: true
  },
  is_active: {
    type: DataTypes.BOOLEAN,
    defaultValue: true
  },
  // ── 레시피 없는 프로덕트의 자체 재고 (2026-08-22) ─────────────────────────
  // 상품은 둘 중 하나다: 레시피 있으면 매입자재가 빠지고, 없으면 **이 상품이 재고 단위**다.
  // 매장 메뉴(`products`)와 완전히 같은 규칙 — 브랜드는 프로덕트를 매장에 판다.
  track_stock: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    // Q5(2026-09-01): **로직에서 읽지 않는 컬럼.** 호환용으로만 남긴다 — 게이트로 재사용 금지.
    // 예전에는 이 값이 꺼져 있으면 판매 차감·입고를 건너뛰었고, 그게 GIT 포장재가
    // 팔려도 재고가 안 빠진 직접 원인이었다(포장재 6개 전부 꺼짐). 스위치 자체를 없앴다.
    // 안 쓰는 품목은 `is_active=false` 로 끈다(원래 그 용도). 저재고 알림은 min_stock>0 만 뜬다.
    comment: '재고 추적 여부 (폐기된 게이트 — 항상 추적)'
  },
  // ── 상품 종류 (2026-09-13 · Irene 「주문제작 / 서비스·기타 이렇게 나눠져야」) ────
  //   stock          재고 셈 · 배송 함   (기본 = 종전 동작)
  //   made_to_order  재고 안 셈 · 배송 함 (주문 받으면 만드는 소스류)
  //   service        재고 안 셈 · 배송 없음 → 판매자가 «완료 처리» 하면 끝 (컨설팅 시간 등)
  // «재고를 세는가»와 «배송이 있는가»는 서로 다른 축이라 참/거짓 하나로는 담기지 않는다.
  // stock 이 아니면 출고에서 자체 재고를 깎지 않는다(`routes/seller-orders.js` 자체재고 분기).
  // ⛔ 위 `track_stock` 과 다른 개념이다 — 그 스위치는 폐기됐고 게이트로 되살리지 않는다.
  // 레시피·재고아이템이 걸린 상품은 이 값과 무관하게 종전대로 구성재료가 빠진다.
  product_kind: {
    type: DataTypes.ENUM('stock', 'made_to_order', 'service'),
    allowNull: false,
    defaultValue: 'stock',
    comment: '상품 종류 — stock 재고/배송 · made_to_order 재고없음/배송 · service 재고없음/배송없음'
  },
  current_stock: stockQtyColumn('current_stock', {
    defaultValue: 0,
    comment: '레시피 없는 상품의 자체 재고'
  }),
  min_stock: {
    type: DataTypes.DECIMAL(10, 2),
    defaultValue: 0,
    comment: '부족 알림 임계치(0 = 알림 없음)'
  },
  stock_unit: {
    type: DataTypes.STRING(20),
    allowNull: true,
    comment: '재고 단위(판매 단위와 다를 수 있다)'
  },
  distribution_mode: {
    type: DataTypes.ENUM('all', 'specific_brands', 'specific_restaurants', 'external_buyers'),
    allowNull: false,
    defaultValue: 'specific_brands',
    comment: 'all=BG 소유 모든 brand 가맹점 노출, specific_brands=brand_product_brands, specific_restaurants=brand_product_restaurants, external_buyers=가맹점 밖 구매자에게도 판매(무료 발주 등급 포함 · docs/BUYER_FREE_TIER_DESIGN.md §5-4)'
  },
  sync_to_ingredients: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
    comment: 'Whether to sync to ingredients table for recipes'
  },
  emoji: {
    type: DataTypes.STRING(10),
    allowNull: true,
    comment: 'Product emoji icon'
  },
  is_set_menu: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    comment: 'Whether this product is a set/combo'
  },
  set_items: {
    type: DataTypes.TEXT,
    allowNull: true,
    comment: 'JSON array of set items: [{productId, name, quantity}]',
    get() {
      const rawValue = this.getDataValue('set_items');
      if (!rawValue) return null;
      try {
        return JSON.parse(rawValue);
      } catch (e) {
        return null;
      }
    },
    set(value) {
      this.setDataValue('set_items', value ? JSON.stringify(value) : null);
    }
  },
  set_display_order: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
    comment: 'Display order for set menus within category'
  },
  sort_order: {
    type: DataTypes.INTEGER,
    defaultValue: 0
  },
  recipe_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: {
      model: 'recipes',
      key: 'id'
    },
    comment: 'Linked recipe for ingredient cost tracking (legacy)'
  },
  product_recipe_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: {
      model: 'product_recipes',
      key: 'id'
    },
    comment: 'Linked product recipe (new system)'
  },
  // 프로덕트 = 재고아이템 (2026-09-04 Irene 확정 · docs/TRADE_STRUCTURE.md §2-1).
  // 프로덕트가 재고아이템 **하나**를 그대로 가리킨다 — 1개 팔면 그 재고아이템 1개가 빠진다.
  // 수량·단위 환산 없음. `product_recipe_id` 와 **동시에 채울 수 없다**(라우트가 400 LINK_EXCLUSIVE).
  product_ingredient_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    references: {
      model: 'product_ingredients',
      key: 'id'
    },
    comment: '재고아이템 다이렉트 — 이 프로덕트가 그대로인 재고아이템. 레시피와 둘 중 하나만'
  }
}, {
  tableName: 'brand_products',
  timestamps: true,
  underscored: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at'
});

module.exports = BrandProduct;
