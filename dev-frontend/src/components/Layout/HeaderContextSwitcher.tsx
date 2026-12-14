import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { useAuth } from '../../contexts/AuthContext';
import { Button } from '../UI';
import { getRoleDisplayName } from '../../utils/roleDisplay';

/**
 * 헤더 컨텍스트 스위처 — "지금 어느 매장/역할인가 + 바꾸기".
 * docs/MULTI_CONTEXT_LOGIN_DESIGN.md §6.2 (2단 진입점).
 *
 * **왜 헤더인가**: 대시보드 퀵액션 카드만으로는 **스크롤해야 보여서 사용자가 못 찾았다**
 * (2026-08-20 Irene 실사용 실측 — "다른 역할로 어떻게 다시 이동해?"). 어느 화면에 있든 항상
 * 보이는 자리는 헤더뿐이고, "지금 내가 어느 매장에 있는지"가 늘 보이는 것은 **모자를 쓴 채
 * 엉뚱한 매장을 조작하는 실수를 막는 안전장치**이기도 하다.
 *
 * ⚠ 이 파일은 MainLayout(🔒 인쇄 보호파일)에 **부품으로 끼워지기만** 한다. 보호파일에 들어가는
 *   변경은 import 1줄 + 배치 1줄뿐이며, 로직은 전부 여기에 둔다.
 *
 * 고를 것이 1개 이하면 **아무것도 렌더하지 않는다** — 부여받은 모자가 없는 사용자(현재 대다수)
 * 에게는 헤더가 지금과 완전히 동일하다.
 */

// 로컬 버튼 스타일 신규 금지(디자인 단일 기준) → 공용 Button 을 확장한다.
// ⚠ 공용 기본형은 보라 배경 + 흰 글자다. 크롬(헤더/사이드바)용으로 쓰려면 평상시뿐 아니라
//    hover/focus/active 에서도 배경·글자색을 **명시적으로** 고정해야 한다(안 하면 글자가 묻힌다 —
//    픽커에서 실제로 그 사고가 났다).
const chromeReset = `
  background: transparent;
  color: inherit;
  box-shadow: none;
  transform: none;
`;

const Chip = styled(Button)`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  min-height: 36px;
  max-width: 220px;
  padding: 0 12px;
  border: 1px solid var(--pos-border, #E3E8EE);
  border-radius: 8px;
  background: var(--pos-surface, #FFFFFF);
  color: var(--pos-text, #0A2540);
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease;

  &:hover:not(:disabled), &:active:not(:disabled) {
    background: var(--pos-surface, #FFFFFF);
    color: var(--pos-text, #0A2540);
    border-color: #635BFF;
    box-shadow: none;
    transform: none;
  }

  &:focus-visible {
    outline: 2px solid #635BFF;
    outline-offset: 2px;
  }

  @media (max-width: 768px) {
    max-width: 140px;
  }
  @media (min-width: 600px) and (max-width: 768px) {
    max-width: 220px;
  }

  /* 폰 폭(≤480): 머리줄 아랫줄 전체를 쓰는 «◐ 매장 이름 ▾» 한 줄 (2026-11-18 · Fable 설계 H1).
     11-04 에는 이름이 오른쪽 버튼을 화면 밖으로 밀어 아이콘만 남겼는데, 그러면 «지금 어느 매장인지» 가
     머리줄에서 사라지고 반쪽 원만 남아 무엇인지 알 수 없었다. 머리줄(position:fixed, 높이 80)을 기준으로
     아래쪽에 붙여 윗줄 버튼과 겹치지 않게 한다 — 윗줄은 MainLayout 이 ≤480 에서 위로 붙인다. */
  @media (max-width: 480px) {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 3px;
    width: auto;
    max-width: none;
    height: 28px;
    min-height: 28px;
    padding: 0 10px;
    gap: 6px;
    justify-content: flex-start;
    border-color: transparent;
    background: #F6F7FB;
    font-size: 13px;
    & > span:nth-child(2) { flex: 1 1 auto; min-width: 0; text-align: left; }
  }
`;

// 접힘 사이드바용 — 아이콘만, 정사각 44px(터치 타깃).
const RailButton = styled(Button)`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 8px;
  ${chromeReset}
  cursor: pointer;

  &:hover:not(:disabled), &:active:not(:disabled) {
    background: rgba(99, 91, 255, 0.08);
    color: inherit;
    box-shadow: none;
    transform: none;
  }
  &:focus-visible { outline: 2px solid #635BFF; outline-offset: 2px; }
`;

// 펼침 사이드바용 — 전체 너비 한 줄.
const SidebarButton = styled(Button)`
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  ${chromeReset}
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  text-align: left;
  cursor: pointer;

  &:hover:not(:disabled), &:active:not(:disabled) {
    background: rgba(99, 91, 255, 0.08);
    color: inherit;
    box-shadow: none;
    transform: none;
  }
  &:focus-visible { outline: 2px solid #635BFF; outline-offset: 2px; }
`;

const Glyph = styled.span`
  flex-shrink: 0;
  font-size: 14px;
  line-height: 1;
  color: #635BFF;
`;

const Label = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Caret = styled.span`
  flex-shrink: 0;
  font-size: 10px;
  color: var(--pos-text-muted, #425466);
`;

/**
 * variant — 이 레이아웃은 컨트롤이 화면 크기별로 다른 자리에 산다(실측):
 *   'mobile'   : MobileHeader (모바일에서만 표시)
 *   'rail'     : 사이드바 접힘 상태 (아이콘만) — 데스크탑
 *   'sidebar'  : 사이드바 펼침 상태 (이름까지) — 데스크탑
 * 기존 LanguageSelector 가 같은 방식으로 세 벌 대응하는 검증된 패턴을 그대로 따른다.
 */
type SwitcherVariant = 'mobile' | 'rail' | 'sidebar';

const HeaderContextSwitcher: React.FC<{ variant?: SwitcherVariant }> = ({ variant = 'mobile' }) => {
  const { t } = useTranslation('auth');
  const navigate = useNavigate();
  const { user, contexts } = useAuth();

  // v1.3(2026-10-05, Irene 확정 D4): SA 외 전 사용자에게 상시 표시 — 모자 0개인 사람도 선택 화면
  // (= 역할 추가 요청 입구)에 갈 길이 필요하다. SA 는 요청 대상이 아니라 그리지 않는다.
  if (!user || user.role === 'System Admin') return null;
  const list = contexts || [];

  // 지금 있는 곳: 오너 모자면 오너 카드, 매장 자격이면 그 매장, 아니면 본래 정체 카드.
  const rid = String(user?.restaurant_id ?? user?.restaurantId ?? '');
  const current =
    // 회사 매니저 카드(2026-12-14)는 브랜드 여러 개 — 지금 브랜드가 brand_ids 에 있으면 그 카드
    (user?.role === 'Brand Manager' && list.find((c) => c.kind === 'granted' && c.entity_type === 'brand'
      && ((c.brand_ids || []).map(String).includes(String(user?.brand_id ?? '')) || String(c.entity_id) === String(user?.brand_id ?? '')))) ||
    (user?.role === 'Restaurant Owner' && list.find((c) => c.kind === 'granted' && c.entity_type === 'owner')) ||
    list.find((c) => c.kind === 'granted' && c.entity_type === 'restaurant' && String(c.entity_id) === rid) ||
    list.find((c) => c.kind === 'default');

  // 목록이 아직 없으면(모자 0개 · 미조회) 프로필 이름으로 폴백한다.
  // 서버는 이름이 없는 자격에 역할 이름(«Supplier Staff»)을 그대로 넣는다 → 지금 언어의 역할 이름으로
  const rawLabel = current?.label || user?.name || t('context.select.title');
  const label = rawLabel === user?.role ? getRoleDisplayName(rawLabel, t) : rawLabel;
  const go = () => navigate('/pos/select-context');

  // 접힘 사이드바 — 아이콘만(이름은 tooltip). 44px 터치 타깃 확보.
  if (variant === 'rail') {
    return (
      <RailButton type="button" onClick={go} title={label} aria-label={t('context.switcher.tooltip')}>
        <Glyph aria-hidden="true">◐</Glyph>
      </RailButton>
    );
  }

  // 펼침 사이드바 — 전체 너비, 이름 표시.
  if (variant === 'sidebar') {
    return (
      <SidebarButton type="button" onClick={go} title={label} aria-label={t('context.switcher.tooltip')}>
        <Glyph aria-hidden="true">◐</Glyph>
        <Label>{label}</Label>
        <Caret aria-hidden="true">▾</Caret>
      </SidebarButton>
    );
  }

  return (
    <Chip type="button" data-ctx-switcher="mobile" onClick={go} title={label} aria-label={t('context.switcher.tooltip')}>
      <Glyph aria-hidden="true">◐</Glyph>
      <Label>{label}</Label>
      <Caret aria-hidden="true">▾</Caret>
    </Chip>
  );
};

export default HeaderContextSwitcher;
