/**
 * «어떻게 찍었나» 배지 한 곳 — Today · Records 가 같이 쓴다(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §3-1).
 * 찍은 방법: Tablet PIN · Own phone 파랑 / Manager 회색.
 * 매장 와이파이 검사: 켠 매장만 «Store Wi-Fi» 초록 · «Manager PIN» 주황. 검사를 꺼 둔 매장(off·null)은 그리지 않는다 —
 * 직원이 뭘 안 한 게 아니라 매장 설정이라(Irene 2026-12-14 «뭘 안 한 것 같아»).
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from './attendanceStyles';
import type { AttendanceRecord } from './attendanceApi';

const methodTone = (m: string | null | undefined) => (m === 'admin' ? 'gray' : 'blue');
const networkTone = (n: string | null | undefined) => (n === 'ok' ? 'green' : 'amber');

export const HowBadges: React.FC<{ r: Pick<AttendanceRecord, 'clock_in_method' | 'clock_in_network'> }> = ({ r }) => {
  const { t } = useTranslation('attendance');
  const net = r.clock_in_network;
  return (
    <>
      <Badge tone={methodTone(r.clock_in_method)}>{t(`method.${r.clock_in_method}`, r.clock_in_method)}</Badge>
      {(net === 'ok' || net === 'override') && <Badge tone={networkTone(net)}>{t(`network.${net}`, net)}</Badge>}
    </>
  );
};

export default HowBadges;
