/**
 * Migration: products.price_rule (JSON NULL) — menu discount / event price.
 * 2026-12-15 Fable design .claude/fable-design-20261215-menu-discount.md §3-4.
 *
 * Adds the column only when missing. No backfill (NULL = no discount = today's behaviour).
 * Idempotent — safe on every deploy.
 */
const db = require('../config/database');

(async () => {
  try {
    const [col] = await db.sequelize.query("SHOW COLUMNS FROM products LIKE 'price_rule'");
    if (col[0]) {
      console.log('✓ products.price_rule already exists — skip');
    } else {
      await db.sequelize.query(
        "ALTER TABLE products ADD COLUMN price_rule JSON NULL DEFAULT NULL COMMENT 'Menu discount / event price rule — see utils/menuPricing.js. NULL = none.'"
      );
      console.log('✓ ALTER TABLE products ADD COLUMN price_rule JSON NULL — done');
    }
    await db.sequelize.close();
    process.exit(0);
  } catch (e) {
    console.error('ERR:', e.message);
    process.exit(1);
  }
})();
