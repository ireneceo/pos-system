import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../../components/UI/DataTable';
import { Button } from '../../../components/UI/Button';
import DateRangeField from '../../../components/Common/DateRangeField';
import { formatTime } from '../../../utils/dateFormat';
import { attendanceApi, AttendanceRecord, CorrectionRequestRow, StaffProfile, StoreRef, formatMinutes, todayIn, fixReasonText } from '../attendanceApi';
import { Card, CardTitle, Muted, Row, Spacer, Badge, ErrorBox, InfoBox, Select, Field, Toggle } from '../attendanceStyles';
import CorrectRecordModal from '../CorrectRecordModal';
import { DiffBadge, LateBadge, LateDecisionButton } from '../LateReasonPicker';
import HowBadges from '../HowBadges';

interface Props { restaurantId: string; timeZone: string; onChanged?: () => void; }

interface SummaryRow { user_id: number; user_name: string; minutes: number; days: number; records: number; open: number; overdue: number; late_count?: number; late_minutes?: number; diff_count?: number; support_minutes?: number; }



const shiftDate = (d: string, days: number) => {
  const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + days); return x.toISOString().slice(0, 10);
};

const RecordsTab: React.FC<Props> = ({ restaurantId, timeZone, onChanged }) => {
  const { t } = useTranslation('attendance');
  const today = todayIn(timeZone);
  const [from, setFrom] = useState(today.slice(0, 8) + '01');
  const [to, setTo] = useState(today);
  const [userId, setUserId] = useState('');
  const [lateOnly, setLateOnly] = useState(false);
  const [diffOnly, setDiffOnly] = useState(false); // «근무표와 다름» 만(2026-12-26)
  const [finalizedNote, setFinalizedNote] = useState(false);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [staff, setStaff] = useState<StaffProfile[]>([]);
  const [summary, setSummary] = useState<SummaryRow[]>([]);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<AttendanceRecord | null>(null);
  const [adding, setAdding] = useState(false);
  // 직원 «고치기 요청»(2026-12-14) — 대기 목록(기간과 무관하게 매장 전체) · 검토 중인 요청
  const [pending, setPending] = useState<CorrectionRequestRow[]>([]);
  const [reviewing, setReviewing] = useState<CorrectionRequestRow | null>(null);
  const [attentionOnly, setAttentionOnly] = useState(false);
  // 근무지원(2026-11-29): 'home' = 이 매장 직원 기록 · 'support_in' = 다른 매장에서 지원 와서 여기서 일한 기록(읽기만)
  const [scope, setScope] = useState<'home' | 'support_in'>('home');
  const [linked, setLinked] = useState(false);
  const foreign = scope === 'support_in';

  const load = useCallback(async () => {
    const q = new URLSearchParams({ from, to });
    if (foreign) q.set('scope', 'support_in');
    else if (userId) q.set('user_id', userId);
    if (lateOnly) q.set('late', '1');
    if (diffOnly) q.set('diff', '1');
    const [r, s, p] = await Promise.all([
      attendanceApi<{ records: AttendanceRecord[] }>(restaurantId, `/records?${q}`),
      attendanceApi<{ staff: SummaryRow[] }>(restaurantId, `/summary?month=${month}`),
      attendanceApi<CorrectionRequestRow[]>(restaurantId, '/correction-requests?status=pending'),
    ]);
    if (!r.ok) { setError(r.message || t('errors.load', 'Could not load')); return; }
    setError('');
    setPending(p.ok ? (p.data || []) : []);
    setRecords(r.data.records || []);
    setSummary(s.ok ? (s.data.staff || []) : []);
  }, [restaurantId, from, to, userId, lateOnly, diffOnly, month, foreign, t]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    attendanceApi<StaffProfile[]>(restaurantId, '/profiles').then(r => { if (r.ok) setStaff(r.data || []); });
    attendanceApi<{ stores: StoreRef[] }>(restaurantId, '/support/stores').then(r => setLinked(!!(r.ok && r.data?.stores?.length)));
  }, [restaurantId]);
  const anySupport = summary.some(s => (s.support_minutes || 0) > 0);

  const total = useMemo(() => records.reduce((s, r) => s + (r.is_open ? 0 : r.minutes), 0), [records]);
  // «Needs attention» = 퇴근 없음(놓아 준 것) · 긴 기록 · 고치기 요청 대기 — 화면에서만 거름
  const shown = useMemo(() => (attentionOnly ? records.filter(r => r.needs_clock_out || r.long || r.pending_request) : records), [records, attentionOnly]);
  const span = (a: string | null, b: string | null) => `${a ? formatTime(a, timeZone) : '—'} – ${b ? formatTime(b, timeZone) : '—'}`;
  const openReview = (id: number) => { const q = pending.find(x => x.id === id); if (q) setReviewing(q); };

  const exportCsv = () => {
    const head = ['Date', 'Staff', 'Clock in', 'Clock out', 'Minutes', 'Method', 'Network', 'Corrected', 'Reason', 'Scheduled start', 'Late minutes', 'Late reason', 'Work location', 'Home store', 'Roster difference', 'Late decision'];
    const lines = records.map(r => [
      r.work_date, r.user_name || '', formatTime(r.clock_in_at, timeZone), r.clock_out_at ? formatTime(r.clock_out_at, timeZone) : '',
      r.is_open ? '' : String(r.minutes), r.clock_in_method, r.clock_in_network || '', r.corrected ? 'yes' : '', r.correction_reason || '',
      r.scheduled_start_at ? formatTime(r.scheduled_start_at, timeZone) : '', r.late_minutes == null ? '' : String(r.late_minutes),
      [r.late_reason_code || '', r.late_reason_text || ''].filter(Boolean).join(' — '),
      r.work_restaurant_name || '', r.home_store?.name || '',
      r.plan_diff && r.plan_diff !== 'flex' ? r.plan_diff : '', r.late_decided || '',
    ]);
    const csv = [head, ...lines].map(l => l.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `attendance-${from}-${to}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      {!foreign && pending.length > 0 && (
        <Card style={{ background: '#F5F3FF', borderColor: '#DDD6FE' }} data-testid="records-pending-fixes">
          <CardTitle>{t('fix.pendingTitle', 'Fix requests ({{n}})', { n: pending.length })}</CardTitle>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {pending.map(q => (
              <Row key={q.id} gap={10}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <strong>{q.user_name || `#${q.user_id}`}</strong> · {q.work_date}
                  <Muted>
                    {q.record_id
                      ? `${q.current_clock_in_at !== undefined ? span(q.current_clock_in_at ?? null, q.current_clock_out_at ?? null) : span(q.record_clock_in_at, q.record_clock_out_at)} → ${span(q.requested_clock_in_at, q.requested_clock_out_at)}`
                      : t('fix.newRecordLine', 'New record: {{in}} – {{out}}', { in: formatTime(q.requested_clock_in_at, timeZone), out: q.requested_clock_out_at ? formatTime(q.requested_clock_out_at, timeZone) : '—' })}
                  </Muted>
                  <Muted>“{fixReasonText(t, q)}”{q.source === 'tablet' ? ` · ${t('fix.fromClock', 'Sent from the Time Clock')}` : ''}{q.work_restaurant_name ? ` · ${t('fix.workedAt', 'Worked at {{name}}', { name: q.work_restaurant_name })}` : ''}</Muted>
                </div>
                <Button size="small" variant="primary" onClick={() => setReviewing(q)} data-testid="fix-review">{t('fix.review', 'Review')}</Button>
              </Row>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <Row>
          <CardTitle style={{ margin: 0 }}>{t('records.monthSummary', 'Monthly hours')}</CardTitle>
          <Spacer />
          <Button size="small" variant="secondary" onClick={() => setMonth(m => shiftDate(`${m}-01`, -1).slice(0, 7))}>‹</Button>
          <strong style={{ minWidth: 80, textAlign: 'center' }}>{month}</strong>
          <Button size="small" variant="secondary" onClick={() => setMonth(m => shiftDate(`${m}-01`, 32).slice(0, 7))}>›</Button>
        </Row>
        <div style={{ marginTop: 12 }}>
          {summary.length === 0 ? <Muted>{t('records.noSummary', 'No records this month.')}</Muted> : (
            <DataTableContainer>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('fields.staff', 'Staff')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="right">{t('records.days', 'Days')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="right">{t('records.hours', 'Hours')}</DataTableHeaderCell>
                    {anySupport && <DataTableHeaderCell align="right">{t('support.supportHours', 'At other stores')}</DataTableHeaderCell>}
                    <DataTableHeaderCell align="right">{t('records.lateCol', 'Late')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="right">{t('records.openCount', 'Not clocked out')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {summary.map(s => (
                    <DataTableRow key={s.user_id}>
                      <DataTableCell>{s.user_name}</DataTableCell>
                      <DataTableCell align="right">{s.days}</DataTableCell>
                      <DataTableCell align="right">{formatMinutes(s.minutes)}</DataTableCell>
                      {anySupport && <DataTableCell align="right">{s.support_minutes ? formatMinutes(s.support_minutes) : '—'}</DataTableCell>}
                      <DataTableCell align="right">{s.late_count ? t('records.lateSummary', '{{count}}× · {{minutes}}', { count: s.late_count, minutes: formatMinutes(s.late_minutes || 0) }) : '—'}{s.diff_count ? <Muted>{t('records.diffSummary', 'Differs {{count}}×', { count: s.diff_count })}</Muted> : null}</DataTableCell>
                      <DataTableCell align="right">{s.overdue ? <Badge tone="amber">{s.overdue}</Badge> : (s.open || '—')}</DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            </DataTableContainer>
          )}
        </div>
      </Card>

      <Card>
        <Row>
          <Field style={{ minWidth: 260 }}>
            {t('records.period', 'Period')}
            <DateRangeField startDate={from} endDate={to} onChange={(s, e) => { setFrom(s); setTo(e || s); }} />
          </Field>
          {linked && (
            <Field>
              {t('support.view', 'Show')}
              <Select value={scope} onChange={e => setScope(e.target.value as 'home' | 'support_in')} data-testid="records-scope">
                <option value="home">{t('support.viewHome', 'Our staff')}</option>
                <option value="support_in">{t('support.viewReceived', 'Support received')}</option>
              </Select>
            </Field>
          )}
          {!foreign && (
            <Field>
              {t('fields.staff', 'Staff')}
              <Select value={userId} onChange={e => setUserId(e.target.value)}>
                <option value="">{t('records.allStaff', 'All staff')}</option>
                {staff.map(s => <option key={s.user_id} value={s.user_id}>{s.name}</option>)}
              </Select>
            </Field>
          )}
          <Toggle style={{ alignSelf: 'flex-end' }}>
            <input type="checkbox" checked={lateOnly} onChange={e => setLateOnly(e.target.checked)} data-testid="records-late-only" />
            {t('records.lateOnly', 'Late only')}
          </Toggle>
          <Toggle style={{ alignSelf: 'flex-end' }}>
            <input type="checkbox" checked={diffOnly} onChange={e => setDiffOnly(e.target.checked)} data-testid="records-diff-only" />
            {t('diff.badge', 'Differs from roster')}
          </Toggle>
          <Toggle style={{ alignSelf: 'flex-end' }}>
            <input type="checkbox" checked={attentionOnly} onChange={e => setAttentionOnly(e.target.checked)} data-testid="records-attention" />
            {t('records.needsAttention', 'Needs attention')}
          </Toggle>
          <Spacer />
          <Button variant="secondary" onClick={exportCsv} disabled={!records.length}>{t('records.exportCsv', 'Export CSV')}</Button>
          {!foreign && <Button variant="primary" onClick={() => setAdding(true)} data-testid="records-add">{t('records.add', 'Add record')}</Button>}
        </Row>
        {foreign && <Muted style={{ marginTop: 10 }}>{t('support.receivedHelp', 'Staff from linked stores who worked here. Only their home store can correct these records.')}</Muted>}
        <Muted style={{ marginTop: 10 }}>
          {t('records.totalLine', '{{count}} records · {{hours}} worked (open records not counted)', { count: records.length, hours: formatMinutes(total) })}
        </Muted>
      </Card>

      {error && <ErrorBox>{error}</ErrorBox>}
      {finalizedNote && <InfoBox>{t('correct.payrollFinalized', 'Saved. Payroll for this month is already finalized, so pay did not change. To change pay, reopen the month in Payroll.')}</InfoBox>}

      <DataTableContainer>
        {shown.length === 0 ? (
          <DataTableEmpty>{t('records.empty', 'No clock-in records for this period.')}</DataTableEmpty>
        ) : (
          <DataTable>
            <DataTableHead>
              <tr>
                <DataTableHeaderCell align="left">{t('records.date', 'Date')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{t('fields.staff', 'Staff')}</DataTableHeaderCell>
                {foreign && <DataTableHeaderCell align="left">{t('support.homeStore', 'Home store')}</DataTableHeaderCell>}
                <DataTableHeaderCell align="center">{t('fields.clockIn', 'Clock in')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{t('fields.clockOut', 'Clock out')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right">{t('records.hours', 'Hours')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{t('records.how', 'How')}</DataTableHeaderCell>
                {!foreign && <DataTableHeaderCell align="right">{t('records.actions', 'Actions')}</DataTableHeaderCell>}
              </tr>
            </DataTableHead>
            <tbody>
              {shown.map(r => (
                <DataTableRow key={r.id}>
                  <DataTableCell>{r.work_date} <LateBadge r={r} /> <DiffBadge r={r} timeZone={timeZone} /></DataTableCell>
                  <DataTableCell>
                    {r.user_name}
                    {!foreign && r.work_restaurant_id && <div style={{ fontSize: 12, color: '#635BFF', fontWeight: 600 }}>@ {r.work_restaurant_name || `#${r.work_restaurant_id}`}</div>}
                  </DataTableCell>
                  {foreign && <DataTableCell>{r.home_store?.name || '—'}</DataTableCell>}
                  <DataTableCell align="center">{formatTime(r.clock_in_at, timeZone)}</DataTableCell>
                  <DataTableCell align="center">
                    {r.clock_out_at ? formatTime(r.clock_out_at, timeZone)
                      : r.needs_clock_out ? <Badge tone="red">{t('records.noClockOut', 'No clock-out')}</Badge>
                        : <Badge tone="blue">{t('records.working', 'Working')}</Badge>}
                  </DataTableCell>
                  <DataTableCell align="right">
                    {r.is_open ? '—' : formatMinutes(r.minutes)}
                    {r.long && <> <Badge tone="amber" title={t('records.checkHoursTip', 'Unusually long — check the clock-out time')}>{t('records.checkHours', 'Check hours')}</Badge></>}
                    {(r.left_early_minutes || 0) > 0 && <> <Badge title={t('today.leftEarly', 'Left {{time}} early', { time: formatMinutes(r.left_early_minutes || 0) })}>{t('records.leftEarly', 'Left early')}</Badge></>}
                    {(r.stayed_late_minutes || 0) > 0 && <> <Badge title={t('today.stayedLate', 'Stayed {{time}} past roster end', { time: formatMinutes(r.stayed_late_minutes || 0) })}>{t('records.stayedLate', 'Stayed late')}</Badge></>}
                  </DataTableCell>
                  <DataTableCell align="center">
                    <Row gap={4} style={{ justifyContent: 'center' }}>
                      <HowBadges r={r} />
                      {r.pending_request && <Badge tone="amber">{t('fix.requested', 'Fix requested')}</Badge>}
                      {r.corrected && <Badge tone="purple" title={r.correction_reason || ''}>{t('records.corrected', 'Corrected')}</Badge>}
                    </Row>
                  </DataTableCell>
                  {!foreign && (
                    <DataTableCell align="right">
                      <Row gap={6} style={{ justifyContent: 'flex-end' }}>
                      <LateDecisionButton restaurantId={restaurantId} r={r} onError={setError} onDone={(fin) => { setFinalizedNote(fin); load(); }} />
                      {r.pending_request
                        ? <Button size="small" variant="primary" onClick={() => openReview(r.pending_request!.id)}>{t('fix.review', 'Review')}</Button>
                        : <Button size="small" variant="secondary" onClick={() => setEditing(r)}>{t('records.correct', 'Correct')}</Button>}
                      </Row>
                    </DataTableCell>
                  )}
                </DataTableRow>
              ))}
            </tbody>
          </DataTable>
        )}
      </DataTableContainer>

      {(editing || adding) && (
        <CorrectRecordModal
          restaurantId={restaurantId}
          timeZone={timeZone}
          record={editing}
          staff={staff}
          onClose={() => { setEditing(null); setAdding(false); }}
          onSaved={() => { setEditing(null); setAdding(false); load(); }}
        />
      )}
      {reviewing && (
        <CorrectRecordModal
          restaurantId={restaurantId}
          timeZone={timeZone}
          request={reviewing}
          onClose={() => setReviewing(null)}
          onSaved={() => { setReviewing(null); load(); onChanged?.(); }}
        />
      )}
    </>
  );
};

export default RecordsTab;
