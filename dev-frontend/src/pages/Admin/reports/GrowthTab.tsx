// Report › Growth — 방문·가입 통계 (설계 .claude/fable-design-20261228-growth-analytics.md §8)
// 숫자의 뜻은 dev-backend/services/growthStats.js 머리말이 정본. 여기서는 다시 계산하지 않고 받은 대로 보여 준다.
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { useStore } from '../../../contexts/StoreContext';
import { getAuthToken } from '../../../utils/auth';
import { formatDateTime } from '../../../utils/dateFormat';
import { getCountryName } from '../../../utils/formatAddress';
import { calculatePeriodDateRange, PeriodType, DateRange } from '../../../components/Common/DatePeriodFilter';
import { StatsGrid, StatCard, StatValue, StatLabel, StatDescription } from '../../../components/UI/StatCard';
import { DataTableContainer, DataTableScroll, DataTable, DataTableHead, DataTableRow, DataTableCell, DataTableHeaderCell, DataTableEmpty } from '../../../components/UI/DataTable';
import { StandardSelect } from '../../../components/UI/SelectComponents';
import { Button } from '../../../components/UI/Button';
import { useLiveStats, useLatestRun } from '../../../hooks/useLiveStats';
import { fetchFor } from '../../../utils/liveStats';

interface Step { key: string; count: number; rate?: number | null }
interface ChannelRow { channel: string; group: string; visitors: number; entries: number; signups: number; leads: number; signup_rate: number | null }
interface Account {
  created_at: string; role: string; name: string | null; channel: string | null; landing_path: string | null; lang: string | null; country: string | null;
  deleted: boolean; email_verified: boolean; has_menu: boolean | null; has_order: boolean | null; orders_7d: number | null; trial_days_left: number | null; paid: boolean; real_customer: boolean | null;
}
interface GrowthData {
  from: string; to: string; tracking_since: string | null; visit_rates: boolean;
  totals: { views: number; entries: number; visitor_days: number; signup_viewers: number; signups: number; inquiries: number; quotes: number; paid: number; signup_rate: number | null };
  funnels: Record<string, Step[]>;
  daily: { date: string; views: number; entries: number; visitors: number; signups: number }[];
  channels: ChannelRow[];
  languages: { lang: string; visitors: number; views: number; signups: number; signup_rate: number | null }[];
  countries: { rows: { country: string; visitors: number; signups: number; signup_rate: number | null }[]; other: { countries: number; visitors: number }; unknown: { visitors: number; signups: number } };
  pages: { path: string; views: number; title: string | null; content_lang: string | null }[];
  recent_signups: Account[];
  untracked_accounts: Account[];
  untracked_total: number;
}

const ROLES = ['all', 'Restaurant Admin', 'Brand General', 'Foodcourt General', 'Restaurant Owner', 'Supplier Admin'];
const ROLE_KEY: Record<string, string> = {
  all: 'all', 'Restaurant Admin': 'store', 'Brand General': 'brand', 'Foodcourt General': 'foodcourt', 'Restaurant Owner': 'owner', 'Supplier Admin': 'supplier',
};
const LANG_NAMES: Record<string, string> = { en: 'English', ko: '한국어', zh: '中文', ms: 'Bahasa Melayu' }; /* i18n-ok: 언어의 자기 이름 — 번역하지 않는다 */
const TRANSLATED_CHANNELS = ['direct', 'unknown', 'before_tracking', 'internal', 'app', 'other'];
const VISITOR_COLOR = '#635BFF';
const ENTRY_COLOR = '#059669';

const Card = styled.section`
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 12px;
  padding: 24px;
  margin-bottom: 24px;
  @media (max-width: 768px) { padding: 16px; }
  /* 표가 카드로 바뀌는 폭: 전체 폭 칸이 맨 위 이름이라, 아래쪽 단추 칸용 구분선·위 여백을 뺀다 */
  @media (max-width: 1024px) {
    tbody td:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
  }
`;
const CardHead = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
`;
const CardTitle = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin: 0;
`;
const RolePick = styled.div`
  width: 200px;
`;
const Steps = styled.ol`
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
`;
const StepRow = styled.li`
  display: grid;
  grid-template-columns: 180px 1fr 60px 60px;
  gap: 12px;
  align-items: center;
  font-size: 14px;
  color: #0A2540;
  @media (max-width: 768px) {
    grid-template-columns: 1fr 48px 52px;
    font-size: 13px;
    > :nth-child(2) { grid-column: 1 / -1; grid-row: 2; }
  }
`;
const Track = styled.div`
  height: 12px;
  background: #F1F4F8;
  border-radius: 4px;
  overflow: hidden;
`;
const Fill = styled.div`
  height: 100%;
  background: #635BFF;
  border-radius: 0 4px 4px 0;
`;
const Num = styled.span<{ muted?: boolean }>`
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-weight: ${p => (p.muted ? 400 : 600)};
  color: ${p => (p.muted ? '#4B5563' : '#0A2540')};
`;
const Note = styled.p`
  font-size: 13px;
  line-height: 1.5;
  color: #4B5563;
  margin: 12px 0 0;
  a { color: #635BFF; }
`;
const Path = styled.span`
  overflow-wrap: anywhere;
`;
const Sub = styled.div`
  font-size: 12px;
  color: #4B5563;
`;
const NameCell = styled.div<{ indent?: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: ${p => (p.indent ? '20px' : '0')};
  font-weight: ${p => (p.indent ? 400 : 600)};
  overflow-wrap: anywhere;
`;

interface Props { period: PeriodType; custom: boolean; range: DateRange }

const GrowthTab: React.FC<Props> = ({ period, custom, range }) => {
  const { t, i18n } = useTranslation('admin');
  const { siteTimezone } = useStore();
  const [data, setData] = useState<GrowthData | null>(null);
  const [failed, setFailed] = useState(false);
  const [role, setRole] = useState('all');
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  // 직접 고른 날짜가 아니면 «오늘» 을 사이트 시간대로 다시 잡는다
  const { start, end } = custom ? range : calculatePeriodDateRange(period, siteTimezone);

  const beginLoad = useLatestRun();
  // 자동 갱신(quiet)은 «Loading» 을 띄우지 않고, 실패하면 화면의 숫자를 그대로 둔다 — hooks/useLiveStats
  const load = async (quiet = false) => {
    const isLatest = beginLoad();
    if (!quiet) setFailed(false);
    try {
      const token = getAuthToken();
      const res = await fetchFor(quiet)(`/api/landing-visits/admin/summary?from=${start}&to=${end}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const body = await res.json();
      if (!body.success) throw new Error(body.message);
      if (isLatest()) { setData(body.data); setFailed(false); }
    } catch (e) {
      console.error('Growth stats failed:', e);
      if (isLatest() && !quiet) { setData(null); setFailed(true); }
    }
  };
  useEffect(() => {
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, end]);
  useLiveStats(() => load(true), { until: end });

  if (failed) return <DataTableEmpty>{t('admin:reportsPage.growth.loadFailed')}</DataTableEmpty>;
  if (!data) return <DataTableEmpty>{t('admin:reportsPage.growth.loading')}</DataTableEmpty>;

  const n = (v: number) => new Intl.NumberFormat('en-MY').format(v);
  const pct = (v?: number | null) => (v === null || v === undefined ? '—' : `${v}%`);
  const langName = (l: string | null) => (!l ? '—' : l === 'unknown' ? t('admin:reportsPage.growth.channel.unknown') : LANG_NAMES[l] || l);
  const locale = (['en', 'ko', 'zh', 'ms'].includes(i18n.language) ? i18n.language : 'en') as Parameters<typeof getCountryName>[1];
  const countryName = (c: string | null) => (!c ? '—' : c === 'ZZ' ? t('admin:reportsPage.growth.unknownCountry') : getCountryName(c, locale));
  const channelName = (c: string | null) => {
    if (!c) return '—';
    if (TRANSLATED_CHANNELS.includes(c)) return t(`admin:reportsPage.growth.channel.${c}`);
    if (c.startsWith('paid:')) return `${c.slice(5)} (${t('admin:reportsPage.growth.group.paid')})`;
    return c.startsWith('utm:') ? c.slice(4) : c;
  };
  const roleName = (r: string) => t(`admin:reportsPage.growth.role.${ROLE_KEY[r] || 'all'}`);

  const steps = data.funnels[role] || [];
  const top = Math.max(1, ...steps.map(s => s.count));
  const hasVisits = data.totals.views > 0;

  const groups = Array.from(new Set(data.channels.map(c => c.group))).map(g => {
    const rows = data.channels.filter(c => c.group === g);
    const sum = (k: 'visitors' | 'entries' | 'signups' | 'leads') => rows.reduce((a, r) => a + r[k], 0);
    return { group: g, rows, visitors: sum('visitors'), entries: sum('entries'), signups: sum('signups'), leads: sum('leads') };
  }).sort((a, b) => b.visitors - a.visitors || b.signups - a.signups);
  // 한 이름뿐이고 이름이 묶음과 같으면(직접 방문 등) 펼칠 것이 없다
  const canOpen = (g: typeof groups[number]) => !(g.rows.length === 1 && g.rows[0].channel === g.group);

  const head = (cols: [string, ('left' | 'right')?][]) => (
    <DataTableHead><tr>{cols.map(([k, align]) => <DataTableHeaderCell key={k} align={align || 'right'}>{t(`admin:reportsPage.growth.${k}`)}</DataTableHeaderCell>)}</tr></DataTableHead>
  );
  const cell = (key: string, value: React.ReactNode) => <DataTableCell align="right" data-label={t(`admin:reportsPage.growth.${key}`)}>{value}</DataTableCell>;
  const table = (title: string, header: React.ReactNode, body: React.ReactNode, empty: boolean, emptyText: string, note?: React.ReactNode) => (
    <Card>
      <CardHead><CardTitle>{title}</CardTitle></CardHead>
      {empty ? <DataTableEmpty>{emptyText}</DataTableEmpty> : (
        <DataTableContainer><DataTableScroll><DataTable>{header}<tbody>{body}</tbody></DataTable></DataTableScroll></DataTableContainer>
      )}
      {note}
    </Card>
  );
  const noVisits = t('admin:reportsPage.growth.noVisits');

  const progress = (a: Account) => {
    if (a.deleted) return t('admin:reportsPage.growth.deleted');
    if (a.paid) return t('admin:reportsPage.growth.step.paid');
    if (a.orders_7d) return t('admin:reportsPage.growth.orders7d', { n: a.orders_7d });
    if (a.has_order) return t('admin:reportsPage.growth.step.has_order');
    if (a.has_menu) return t('admin:reportsPage.growth.step.has_menu');
    return t(a.email_verified ? 'admin:reportsPage.growth.step.email_verified' : 'admin:reportsPage.growth.notVerified');
  };
  const trial = (d: number | null) => (d === null ? '—' : d < 0 ? t('admin:reportsPage.growth.trialEnded') : t('admin:reportsPage.growth.trialDays', { n: d }));
  const accountRows = (rows: Account[], tracked: boolean) => rows.map((a, i) => (
    <DataTableRow key={`${a.created_at}-${i}`}>
      <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.account')}>{a.name || '—'}<Sub>{roleName(a.role)}</Sub></DataTableCell>
      <DataTableCell data-label={t('admin:reportsPage.growth.signedUp')}>{formatDateTime(a.created_at, siteTimezone)}</DataTableCell>
      {tracked && <DataTableCell data-label={t('admin:reportsPage.growth.source')}>{channelName(a.channel)}{a.landing_path && <Sub><Path>{a.landing_path}</Path></Sub>}</DataTableCell>}
      {tracked && <DataTableCell data-label={t('admin:reportsPage.growth.languageCountry')}>{langName(a.lang)}<Sub>{countryName(a.country)}</Sub></DataTableCell>}
      <DataTableCell data-label={t('admin:reportsPage.growth.progress')}>{progress(a)}</DataTableCell>
      <DataTableCell data-label={t('admin:reportsPage.growth.trial')}>{trial(a.trial_days_left)}</DataTableCell>
      <DataTableCell data-label={t('admin:reportsPage.growth.realCustomer')}>{a.real_customer === null ? '—' : t(a.real_customer ? 'admin:reportsPage.growth.marked' : 'admin:reportsPage.growth.notMarked')}</DataTableCell>
    </DataTableRow>
  ));

  return (
    <>
      <StatsGrid>
        <StatCard color="#635BFF">
          <StatValue>{n(data.totals.visitor_days)}</StatValue>
          <StatLabel>{t('admin:reportsPage.growth.visitors')}</StatLabel>
          <StatDescription>{t('admin:reportsPage.growth.visitorsHint', { views: n(data.totals.views), entries: n(data.totals.entries) })}</StatDescription>
        </StatCard>
        <StatCard color="#059669">
          <StatValue>{n(data.totals.signups)}</StatValue>
          <StatLabel>{t('admin:reportsPage.growth.signups')}</StatLabel>
          <StatDescription>{t('admin:reportsPage.growth.signupsHint', { rate: pct(data.totals.signup_rate) })}</StatDescription>
        </StatCard>
        <StatCard color="#2563EB">
          <StatValue>{n(data.totals.inquiries + data.totals.quotes)}</StatValue>
          <StatLabel>{t('admin:reportsPage.growth.leads')}</StatLabel>
          <StatDescription>{t('admin:reportsPage.growth.leadsHint', { inquiries: n(data.totals.inquiries), quotes: n(data.totals.quotes) })}</StatDescription>
        </StatCard>
        <StatCard color="#D97706">
          <StatValue>{n(data.totals.paid)}</StatValue>
          <StatLabel>{t('admin:reportsPage.growth.paid')}</StatLabel>
          <StatDescription>{t('admin:reportsPage.growth.paidHint')}</StatDescription>
        </StatCard>
      </StatsGrid>

      <Card>
        <CardHead>
          <CardTitle>{t('admin:reportsPage.growth.funnel')}</CardTitle>
          <RolePick>
            <StandardSelect aria-label={t('admin:reportsPage.growth.accountType')} value={role} onChange={e => setRole(e.target.value)}>
              {ROLES.map(r => <option key={r} value={r}>{roleName(r)}</option>)}
            </StandardSelect>
          </RolePick>
        </CardHead>
        <Steps>
          {steps.map(s => (
            <StepRow key={s.key}>
              <span>{t(`admin:reportsPage.growth.step.${s.key}`)}</span>
              <Track><Fill style={{ width: `${(s.count / top) * 100}%` }} /></Track>
              <Num>{n(s.count)}</Num>
              <Num muted>{s.key === 'visitors' ? '' : pct(s.rate)}</Num>
            </StepRow>
          ))}
        </Steps>
        <Note>{t('admin:reportsPage.growth.funnelNote')}</Note>
      </Card>

      <Card>
        <CardHead><CardTitle>{t('admin:reportsPage.growth.dailyVisits')}</CardTitle></CardHead>
        {hasVisits ? (
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={data.daily}>
              <CartesianGrid stroke="#E5E9EE" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#4B5563' }} minTickGap={32} />
              <YAxis allowDecimals={false} width={40} tick={{ fontSize: 12, fill: '#4B5563' }} />
              <Tooltip />
              <Legend />
              <Line type="linear" dataKey="visitors" stroke={VISITOR_COLOR} strokeWidth={2} dot={data.daily.length === 1} name={t('admin:reportsPage.growth.visitors')} />
              <Line type="linear" dataKey="entries" stroke={ENTRY_COLOR} strokeWidth={2} strokeDasharray="6 3" dot={data.daily.length === 1} name={t('admin:reportsPage.growth.entries')} />
            </LineChart>
          </ResponsiveContainer>
        ) : <DataTableEmpty>{noVisits}</DataTableEmpty>}
      </Card>

      <Card>
        <CardHead><CardTitle>{t('admin:reportsPage.growth.dailySignups')}</CardTitle></CardHead>
        {data.totals.signups > 0 ? (
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={data.daily}>
              <CartesianGrid stroke="#E5E9EE" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#4B5563' }} minTickGap={32} />
              <YAxis allowDecimals={false} width={40} tick={{ fontSize: 12, fill: '#4B5563' }} />
              <Tooltip />
              <Bar dataKey="signups" fill={VISITOR_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24} name={t('admin:reportsPage.growth.signups')} />
            </BarChart>
          </ResponsiveContainer>
        ) : <DataTableEmpty>{t('admin:reportsPage.growth.noSignups')}</DataTableEmpty>}
      </Card>

      {table(t('admin:reportsPage.growth.bySource'), head([['source', 'left'], ['visitors'], ['entries'], ['signups'], ['leads'], ['signupRate']]),
        groups.map(g => {
          const open = openGroup === g.group;
          const only = g.rows.length === 1 ? g.rows[0].signup_rate : undefined;
          const groupRate = only !== undefined ? only : data.visit_rates && g.visitors >= 10 ? Math.round((g.signups / g.visitors) * 1000) / 10 : null;
          return (
            <React.Fragment key={g.group}>
              <DataTableRow>
                <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.source')}>
                  <NameCell>
                    {t(`admin:reportsPage.growth.group.${g.group}`)}
                    {canOpen(g) && <Button variant="secondary" size="small" aria-expanded={open} onClick={() => setOpenGroup(open ? null : g.group)}>{t(open ? 'admin:reportsPage.growth.hide' : 'admin:reportsPage.growth.show')}</Button>}
                  </NameCell>
                </DataTableCell>
                {cell('visitors', n(g.visitors))}{cell('entries', n(g.entries))}{cell('signups', n(g.signups))}{cell('leads', n(g.leads))}{cell('signupRate', pct(groupRate))}
              </DataTableRow>
              {open && g.rows.map(r => (
                <DataTableRow key={r.channel}>
                  <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.source')}><NameCell indent>{channelName(r.channel)}</NameCell></DataTableCell>
                  {cell('visitors', n(r.visitors))}{cell('entries', n(r.entries))}{cell('signups', n(r.signups))}{cell('leads', n(r.leads))}{cell('signupRate', pct(r.signup_rate))}
                </DataTableRow>
              ))}
            </React.Fragment>
          );
        }), groups.length === 0, noVisits, <Note>{t('admin:reportsPage.growth.rateNote')}</Note>)}

      {table(t('admin:reportsPage.growth.byLanguage'), head([['language', 'left'], ['visitors'], ['views'], ['signups'], ['signupRate']]),
        data.languages.map(l => (
          <DataTableRow key={l.lang}>
            <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.language')}>{langName(l.lang)}</DataTableCell>
            {cell('visitors', n(l.visitors))}{cell('views', n(l.views))}{cell('signups', n(l.signups))}{cell('signupRate', pct(l.signup_rate))}
          </DataTableRow>
        )), data.languages.length === 0, noVisits)}

      {table(t('admin:reportsPage.growth.byCountry'), head([['country', 'left'], ['visitors'], ['signups'], ['signupRate']]),
        <>
          {data.countries.rows.map(c => (
            <DataTableRow key={c.country}>
              <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.country')}>{countryName(c.country)}</DataTableCell>
              {cell('visitors', n(c.visitors))}{cell('signups', n(c.signups))}{cell('signupRate', pct(c.signup_rate))}
            </DataTableRow>
          ))}
          {data.countries.other.countries > 0 && (
            <DataTableRow>
              <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.country')}>{t('admin:reportsPage.growth.otherCountries', { n: data.countries.other.countries })}</DataTableCell>
              {cell('visitors', n(data.countries.other.visitors))}{cell('signups', 0)}{cell('signupRate', '—')}
            </DataTableRow>
          )}
          {(data.countries.unknown.visitors > 0 || data.countries.unknown.signups > 0) && (
            <DataTableRow>
              <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.country')}>{t('admin:reportsPage.growth.unknownCountry')}</DataTableCell>
              {cell('visitors', n(data.countries.unknown.visitors))}{cell('signups', n(data.countries.unknown.signups))}{cell('signupRate', '—')}
            </DataTableRow>
          )}
        </>, data.countries.rows.length === 0 && !data.countries.unknown.visitors && !data.countries.unknown.signups, noVisits)}

      {table(t('admin:reportsPage.growth.byPage'), head([['page', 'left'], ['contentLanguage', 'left'], ['views']]),
        data.pages.map(p => (
          <DataTableRow key={p.path}>
            <DataTableCell mobileFullWidth data-label={t('admin:reportsPage.growth.page')}><Path>{p.title || p.path}</Path>{p.title && <Sub><Path>{p.path}</Path></Sub>}</DataTableCell>
            <DataTableCell data-label={t('admin:reportsPage.growth.contentLanguage')}>{langName(p.content_lang)}</DataTableCell>
            {cell('views', n(p.views))}
          </DataTableRow>
        )), data.pages.length === 0, noVisits)}

      {table(t('admin:reportsPage.growth.recentSignups'), head([['account', 'left'], ['signedUp', 'left'], ['source', 'left'], ['languageCountry', 'left'], ['progress', 'left'], ['trial', 'left'], ['realCustomer', 'left']]),
        accountRows(data.recent_signups, true), data.recent_signups.length === 0, t('admin:reportsPage.growth.noSignups'), <Note>{t('admin:reportsPage.growth.realCustomerNote')}</Note>)}

      {data.untracked_total > 0 && table(t('admin:reportsPage.growth.untracked', { n: data.untracked_total }), head([['account', 'left'], ['signedUp', 'left'], ['progress', 'left'], ['trial', 'left'], ['realCustomer', 'left']]),
        accountRows(data.untracked_accounts, false), false, '', <Note>{t('admin:reportsPage.growth.untrackedNote')}</Note>)}

      <Note>
        {data.tracking_since ? t('admin:reportsPage.growth.since', { date: data.tracking_since }) : t('admin:reportsPage.growth.notStarted')}
        {' '}{t('admin:reportsPage.growth.method')}{' '}
        <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a>
      </Note>
    </>
  );
};

export default GrowthTab;
