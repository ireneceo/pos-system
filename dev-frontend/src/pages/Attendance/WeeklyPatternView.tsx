/**
 * 내 주간 기본 근무(읽기 전용) — 프로필 «Work Schedule» 탭(근무표 설계 §4-4).
 * 전에는 프론트가 만든 고정값(매일 09:00–18:00)을 보여 줬다 — 이제 서버 GET /me/schedule 의 진짜 값.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/UI/Button';
import { attendanceApi, ShiftTimes, WEEKDAY_KEYS, formatSegments } from './attendanceApi';
import { Muted, PersonGrid, PersonCard, PersonName } from './attendanceStyles';

const ORDER = [1, 2, 3, 4, 5, 6, 0];

const WeeklyPatternView: React.FC<{ restaurantId: string | number }> = ({ restaurantId }) => {
  const { t } = useTranslation('attendance');
  const navigate = useNavigate();
  const [data, setData] = useState<{ rest_days: number[]; shift_times: ShiftTimes } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    attendanceApi<{ rest_days: number[]; shift_times: ShiftTimes }>(restaurantId, '/me/schedule').then(r => {
      if (!alive) return;
      if (r.ok) setData({ rest_days: r.data.rest_days || [], shift_times: r.data.shift_times || {} }); else setFailed(true);
    });
    return () => { alive = false; };
  }, [restaurantId]);

  if (failed) return <Muted>{t('profile.notSetUp', 'Work schedule is not set up for this store.')}</Muted>;
  if (!data) return <Muted>{t('common.loading', 'Loading…')}</Muted>;
  return (
    <>
      <PersonGrid data-testid="profile-weekly">
        {ORDER.map(d => {
          const rest = data.rest_days.includes(d);
          const segs = data.shift_times[String(d)] || [];
          return (
            <PersonCard key={d} style={rest ? { background: '#F9FAFB' } : undefined}>
              <PersonName>{t(`weekdayLong.${WEEKDAY_KEYS[d]}`, WEEKDAY_KEYS[d])}</PersonName>
              <Muted style={{ color: rest ? '#6B7280' : '#111827' }}>
                {rest ? t('my.restDay', 'Rest day') : segs.length ? formatSegments(segs) : t('my.hoursNotSet', 'Working · hours not set')}
              </Muted>
            </PersonCard>
          );
        })}
      </PersonGrid>
      <Muted style={{ marginTop: 12 }}>{t('profile.managed', 'Managed by your store manager. Changes for single days are shown in My Attendance.')}</Muted>
      <div style={{ marginTop: 12 }}>
        <Button variant="secondary" onClick={() => navigate(`/restaurant/${restaurantId}/my-attendance`)}>{t('profile.openMy', 'Open My Attendance')}</Button>
      </div>
    </>
  );
};

export default WeeklyPatternView;
