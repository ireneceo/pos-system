/**
 * Migration: 방문·가입 출처 집계 표 3개 — 추가만 (설계 .claude/fable-design-20261228-growth-analytics.md §3)
 *   landing_visits · landing_visitors · acquisition_sources
 * 안전: CREATE TABLE IF NOT EXISTS · 기존 표·값 변경 0 · 백필 없음 · 멱등. 롤백 = 코드만 되돌림(빈 표는 남아도 무해).
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

const TAIL = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
const DDL = [
  `CREATE TABLE IF NOT EXISTS landing_visits (
    id BIGINT NOT NULL AUTO_INCREMENT,
    visit_date DATE NOT NULL,
    path VARCHAR(200) NOT NULL,
    source VARCHAR(80) NOT NULL,
    device VARCHAR(10) NOT NULL,
    country CHAR(2) NOT NULL DEFAULT 'ZZ',
    lang CHAR(2) NOT NULL DEFAULT 'en',
    views INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_landing_visit (visit_date, path, source, device, country, lang)
  ) ${TAIL}`,
  `CREATE TABLE IF NOT EXISTS landing_visitors (
    id BIGINT NOT NULL AUTO_INCREMENT,
    visit_date DATE NOT NULL,
    visitor_hash CHAR(32) NOT NULL,
    country CHAR(2) NOT NULL DEFAULT 'ZZ',
    source VARCHAR(80) NOT NULL DEFAULT 'direct',
    lang CHAR(2) NOT NULL DEFAULT 'en',
    device VARCHAR(10) NOT NULL,
    saw_signup TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_landing_visitor (visit_date, visitor_hash)
  ) ${TAIL}`,
  `CREATE TABLE IF NOT EXISTS acquisition_sources (
    id BIGINT NOT NULL AUTO_INCREMENT,
    subject_type VARCHAR(30) NOT NULL,
    subject_id INT NOT NULL,
    role VARCHAR(40) NULL,
    channel VARCHAR(80) NOT NULL DEFAULT 'unknown',
    referrer_host VARCHAR(120) NULL,
    utm_source VARCHAR(60) NULL,
    utm_medium VARCHAR(60) NULL,
    utm_campaign VARCHAR(60) NULL,
    utm_content VARCHAR(60) NULL,
    utm_term VARCHAR(60) NULL,
    click_kind VARCHAR(10) NULL,
    landing_path VARCHAR(200) NULL,
    first_touch_at DATETIME NULL,
    lang CHAR(2) NULL,
    country CHAR(2) NOT NULL DEFAULT 'ZZ',
    device VARCHAR(10) NULL,
    created_at DATETIME NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_acquisition_subject (subject_type, subject_id),
    KEY idx_acquisition_created (created_at)
  ) ${TAIL}`,
];

(async () => {
  for (const ddl of DDL) await sequelize.query(ddl);
})()
  .then(() => { console.log('migrate-landing-visits-20261228: done'); process.exit(0); })
  .catch((e) => { console.error('migrate-landing-visits-20261228: FAILED', e.message); process.exit(1); });
