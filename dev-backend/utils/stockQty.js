/**
 * 재고 수량 자릿수 — 한 곳 (2026-12-29 Fable 판정 M7)
 *   레시피는 소수 4자리(0.0020 pack)인데 재고·장부 칸은 2자리라, 0.002 씩 다섯 번 팔아도 재고가 그대로였다.
 *   재고·장부·배치·실사 «수량» 은 4자리로 센다. **돈은 2자리, 발주 수량·최소재고는 그대로 2자리다.**
 *   DB 칸 넓히기 = scripts/migrate-stock-qty-precision.js (배포마다·멱등·넓히기만).
 * 모델이 require 하는 파일이다 — 여기서 모델·DB 를 require 하지 말 것(순환).
 */
const { DataTypes } = require('sequelize');

const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

/** DB 글자 "10.0000" → "10.00", "9.9980" → "9.998" — 화면·API 에 뒤쪽 0 이 새로 붙지 않게(예전 모양 유지) */
const trimQtyText = (v) => (typeof v === 'string' && /^-?\d+\.\d{3,}$/.test(v) ? v.replace(/(\.\d{2}\d*?)0+$/, '$1') : v);

/** 재고 수량 칸 정의 — 읽을 때 위 규칙을 입힌다 */
const stockQtyColumn = (name, options = {}) => ({
  type: DataTypes.DECIMAL(12, 4),
  ...options,
  get() { return trimQtyText(this.getDataValue(name)); }
});

module.exports = { round4, trimQtyText, stockQtyColumn };
