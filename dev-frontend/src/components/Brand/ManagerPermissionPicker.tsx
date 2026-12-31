/**
 * 브랜드 매니저 메뉴 권한 고르기 — 세 곳이 같이 쓴다(2026-12-15 · fable-design-20261214-brand-manager-read-write §4-1):
 *   BrandStaffPage(새 매니저·수정) · InviteExistingManagerModal · SA UserContextsSection(브랜드 매니저 모자).
 *
 *   줄마다 체크칸(켬/끔) + 켰을 때만 «View only | Can edit» 2칸 고르기. Dashboard 는 체크만(고정).
 *   새로 켜면 기본 View only(적게 주는 쪽). 옛 값(평범한 키)은 실제 상태대로 Can edit 로 보인다.
 *   저장 값 = 같은 배열: 'products' = 수정까지 · 'products:view' = 보기만 (utils/brandManagerPermissions).
 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { BRAND_MANAGER_PERMISSION_GROUPS, managerLevel, setManagerLevel } from '../../utils/brandManagerPermissions';

interface Props {
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  title?: string;
}

const Box = styled.div`
  margin-top: 16px;
  padding: 16px;
  background: #F1F4F8;
  border-radius: 8px;
  border: 1px solid #C7CED6;
`;

const Title = styled.div`
  font-size: 14px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 4px;
`;

const HintText = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-bottom: 12px;
`;

const Lines = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const Line = styled.div<{ $on: boolean; $fixed?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 6px;
  background: ${p => (p.$fixed ? '#F0FDF4' : 'white')};
  border: 1px solid ${p => (p.$fixed ? '#BBF7D0' : p.$on ? '#635BFF' : '#C7CED6')};
`;

const Check = styled.label<{ $fixed?: boolean }>`
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: 1 1 220px;
  min-width: 0;
  cursor: ${p => (p.$fixed ? 'default' : 'pointer')};
  font-size: 13px;
  color: ${p => (p.$fixed ? '#166534' : '#1F2937')};
  input { margin-top: 2px; accent-color: #635BFF; }
`;

const Sub = styled.span`
  display: block;
  font-size: 11px;
  color: #6B7280;
  margin-top: 2px;
`;

const Levels = styled.div`
  display: inline-flex;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  overflow: hidden;
  flex-shrink: 0;
`;

const LevelOpt = styled.label<{ $active: boolean }>`
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  background: ${p => (p.$active ? '#635BFF' : 'white')};
  color: ${p => (p.$active ? 'white' : '#374151')};
  & + & { border-left: 1px solid #C7CED6; }
  input { position: absolute; opacity: 0; width: 0; height: 0; }
  &:focus-within { outline: 2px solid #A5B4FC; outline-offset: -2px; }
`;

const FixedNote = styled.span`
  font-size: 11px;
  color: #16A34A;
`;

const ManagerPermissionPicker: React.FC<Props> = ({ value, onChange, disabled, title }) => {
  const { t } = useTranslation('common');
  const uid = React.useId();
  const list = Array.isArray(value) ? value : [];
  return (
    <Box>
      <Title>{title || t('common:brandStaffPage.menuAccess', 'Menu Access')}</Title>
      <HintText>
        {t('common:brandStaffPage.levelHint', 'View only: can open and read. Can edit: can also add, change and delete.')}
      </HintText>
      <Lines>
        {BRAND_MANAGER_PERMISSION_GROUPS.map(g => {
          const level = g.alwaysOn ? 'view' : managerLevel(list, g.key);
          const on = g.alwaysOn || level !== 'none';
          const name = t(`common:ui.brandManagerPerm.${g.key}`, { defaultValue: g.label.split(' (')[0] });
          const detail = g.label.includes(' (') ? g.label.slice(g.label.indexOf(' (') + 2, -1) : '';
          return (
            <Line key={g.key} $on={on} $fixed={g.alwaysOn}>
              <Check $fixed={g.alwaysOn}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={g.alwaysOn || disabled}
                  onChange={e => {
                    if (g.alwaysOn) return;
                    onChange(setManagerLevel(list, g.key, e.target.checked ? 'view' : 'none'));
                  }}
                />
                <span>
                  {name}
                  {detail && <Sub>{detail}</Sub>}
                </span>
              </Check>
              {g.alwaysOn ? (
                <FixedNote>{t('common:brandStaffPage.alwaysOn', '(Always ON)')}</FixedNote>
              ) : on && g.levels ? (
                <Levels role="radiogroup" aria-label={name}>
                  {(['view', 'edit'] as const).map(lv => (
                    <LevelOpt key={lv} $active={level === lv}>
                      <input
                        type="radio"
                        name={`mgr-level-${uid}-${g.key}`}
                        checked={level === lv}
                        disabled={disabled}
                        onChange={() => onChange(setManagerLevel(list, g.key, lv))}
                      />
                      {lv === 'view'
                        ? t('common:brandStaffPage.viewOnly', 'View only')
                        : t('common:brandStaffPage.canEdit', 'Can edit')}
                    </LevelOpt>
                  ))}
                </Levels>
              ) : null}
            </Line>
          );
        })}
      </Lines>
    </Box>
  );
};

/** 목록 태그 글자 — 'products:view' → «Products · View» */
export function managerPermissionTagLabel(p: string, t: (k: string, o?: any) => string): string {
  const base = p.endsWith(':view') ? p.slice(0, -5) : p;
  const g = BRAND_MANAGER_PERMISSION_GROUPS.find(x => x.key === base);
  const name = t(`common:ui.brandManagerPerm.${base}`, { defaultValue: g ? g.label.split(' (')[0] : base });
  return p.endsWith(':view') ? `${name} · ${t('common:brandStaffPage.viewTag', 'View')}` : name;
}

export default ManagerPermissionPicker;
