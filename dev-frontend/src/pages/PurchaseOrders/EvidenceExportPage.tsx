/**
 * 증빙 자료 — 영수증·인보이스를 기간별로 모아 보고 ZIP 으로 내려받기 (읽기 전용)
 * 2026-12-06 · 설계 .claude/fable-design-20261206-evidence-export.md §5·§6
 *
 * Irene «영수증을 스탭이 현금결제하면 올리고 있어 … 날짜별로 정리된 폴더 … 파일명에 날짜랑 금액 … 인보이스도 …
 *        폴더마다 들어간 금액이 제대로 표시 … 그 총합을 한번에 회사통장에서 결제»
 *
 * 이름·폴더·합계·CSV 는 전부 서버(manifest)가 정한다. 이 화면은 받은 대로 그리고, 받은 대로 묶기만 한다.
 * ZIP 은 브라우저에서 묶는다(운영 서버에 긴 요청을 만들지 않음) — 압축 없이(level 0) 모으기만.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import {
  Container, Header, Title, Content,
  DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell,
  DataTableHeaderCell, DataTableEmpty, DataTableStatus, IconButton,
  StatsGrid, StatCard, StatValue, StatLabel, Tabs, StandardSelect,
} from '../../components/UI';
import { Button } from '../../components/UI/Button';
import DateRangeField from '../../components/Common/DateRangeField';
import AlertDialog from '../../components/Common/AlertDialog';
import { getAuthToken } from '../../utils/auth';
import { formatCurrency } from '../../utils/currency';
import { useAuth } from '../../contexts/AuthContext';
import { useStore } from '../../contexts/StoreContext';
import { isOwnerRole, getOwnerPoRestaurantId, setOwnerPoRestaurantId } from '../../utils/ownerPoScope';

type Kind = 'receipt' | 'invoice';
type Pay = 'all' | 'unpaid' | 'paid';

interface EvRow {
  key: string; po_id: number; po_ids: number[]; po_numbers: string[]; seller_name: string;
  date: string; date_basis: string; amount: string; amount_basis: string; currency: string;
  payment_status: string; payment_method: string | null; paid_by: string | null; reimbursed_at: string | null;
  invoice_number: string | null; file: { ok: boolean; size: number; ext: string | null };
  zip_path: string | null; reason: string | null; flags: string[];
}
interface Folder { level: 'kind' | 'month' | 'day'; path: string; total: string; count: number }
interface Manifest {
  entity: { type: string; id: number; name: string; currency: string; time_zone: string };
  root: string; kind_folder: string;
  rows: EvRow[]; excluded: EvRow[]; missing_file: EvRow[];
  missing_evidence: Array<{ po_id: number; po_number: string; seller_name: string; date: string; amount: string; payment_method: string; reimbursed_at: string | null }>;
  folders: Folder[];
  totals: {
    amount: string; count: number; currency: string; symbol: string;
    by_method?: Record<string, { amount: string; count: number }>;
    paid?: { amount: string; count: number }; unpaid?: { amount: string; count: number };
  };
  csv: { summary: { path: string; content: string }; list: { path: string; content: string } };
  limits: { files: number; bytes: number; max_files: number; max_bytes: number; over: boolean };
}

const ALLOWED = ['Restaurant Admin', 'Restaurant Owner', 'Brand General', 'Foodcourt General'];
const LANGS = ['en', 'ko', 'zh', 'ms'];

const ymdIn = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
function monthRange(timeZone: string, offset: number): { start: string; end: string } {
  const today = ymdIn(new Date(), timeZone);
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7)) + offset;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { start: `${y}-${mm}-01`, end: offset === 0 ? today : `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

const Toolbar = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 16px;
  @media (max-width: 768px) { align-items: stretch; flex-direction: column; }
`;
const Hint = styled.p`
  margin: 0 0 14px; color: #6B7280; font-size: 13px; line-height: 1.5;
`;
const Warn = styled.div`
  margin: 0 0 14px; padding: 10px 14px; border-radius: 8px; border: 1px solid #F59E0B;
  background: #FFFBEB; color: #92400E; font-size: 13px; line-height: 1.5;
`;
const SectionTitle = styled.h2`
  margin: 24px 0 10px; font-size: 15px; font-weight: 600; color: #111827;
`;
const DayHead = styled.div`
  display: flex; justify-content: space-between; gap: 12px; font-weight: 600; color: #111827;
`;
const Muted = styled.span`
  color: #6B7280; font-size: 12px;
`;
const ActionsRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0 0 16px;
`;

const EvidenceExportPage: React.FC = () => {
  const { t, i18n } = useTranslation('purchaseOrders');
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = user?.role;
  const isOwner = isOwnerRole(role);
  const { operationSettings } = useStore();
  const storeTz = operationSettings?.timeZone || 'Asia/Kuala_Lumpur';
  const lang = LANGS.includes((i18n.language || 'en').slice(0, 2)) ? (i18n.language || 'en').slice(0, 2) : 'en';

  const [kind, setKind] = useState<Kind>('receipt');
  const [pay, setPay] = useState<Pay>('all');
  const [range, setRange] = useState(() => monthRange(storeTz, -1));
  const [ownerStores, setOwnerStores] = useState<Array<{ id: number; name: string }>>([]);
  const [ownerRid, setOwnerRid] = useState<number | null>(() => (isOwner ? getOwnerPoRestaurantId() : null));
  const [data, setData] = useState<Manifest | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef(false);
  const [alert, setAlert] = useState<{ title: string; message: string } | null>(null);

  const scope = useCallback((url: string) => {
    if (!isOwner || !ownerRid) return url;
    return `${url}${url.includes('?') ? '&' : '?'}entity_type=restaurant&entity_id=${ownerRid}`;
  }, [isOwner, ownerRid]);

  // 오너 — 소유 매장 목록. 고른 매장이 없거나 목록에 없으면 첫 매장.
  useEffect(() => {
    if (!isOwner) return;
    let alive = true;
    fetch('/api/owner/restaurants', { headers: { Authorization: `Bearer ${getAuthToken()}` } })
      .then(r => r.json())
      .then(j => {
        if (!alive) return;
        const list = (Array.isArray(j?.data) ? j.data : []).map((r: any) => ({ id: Number(r.id), name: String(r.name || '') }));
        setOwnerStores(list);
        setOwnerRid(prev => (prev && list.some((r: { id: number }) => r.id === prev) ? prev : (list[0]?.id ?? null)));
      })
      .catch(() => { if (alive) setOwnerStores([]); });
    return () => { alive = false; };
  }, [isOwner]);

  const load = useCallback(async (): Promise<Manifest | null> => {
    if (isOwner && !ownerRid) return null;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ kind, start: range.start, end: range.end, lang });
      if (kind === 'invoice') q.set('pay', pay);
      const res = await fetch(scope(`/api/evidence-export/manifest?${q.toString()}`), { headers: { Authorization: `Bearer ${getAuthToken()}` } });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) {
        setData(null);
        setError(j?.code === 'PERIOD_TOO_LONG' ? (t('evidence.err.tooLong') as string) : (j?.message || (t('evidence.err.load') as string)));
        return null;
      }
      setData(j.data);
      return j.data as Manifest;
    } catch {
      setData(null);
      setError(t('evidence.err.load') as string);
      return null;
    } finally {
      setLoading(false);
    }
  }, [kind, pay, range.start, range.end, lang, scope, isOwner, ownerRid, t]);

  useEffect(() => { load(); }, [load]);

  const money = useCallback((v: string | number) => formatCurrency(Number(v), data?.totals.currency || 'MYR'), [data]);
  const methodLabel = (m: string | null) => t(`evidence.method.${m || 'none'}`, m || '-') as string;

  // 날짜 묶음 — 서버가 준 날 폴더 순서·소계 그대로
  const dayGroups = useMemo(() => {
    if (!data) return [];
    return data.folders.filter(f => f.level === 'day').map(f => {
      const date = f.path.split('/').pop()!.slice(0, 10);
      return { date, total: f.total, count: f.count, rows: data.rows.filter(r => r.date === date) };
    });
  }, [data]);

  const notCounted = useMemo(() => (data ? [...data.missing_file, ...data.excluded] : []), [data]);
  const amountChecks = useMemo(() => (data ? data.rows.filter(r => r.flags.includes('amount_check')).length : 0), [data]);

  const fetchFile = useCallback(async (poId: number): Promise<Uint8Array> => {
    const res = await fetch(scope(`/api/evidence-export/file?kind=${kind}&po_id=${poId}`), { headers: { Authorization: `Bearer ${getAuthToken()}` } });
    if (!res.ok) throw new Error(String(res.status));
    return new Uint8Array(await res.arrayBuffer());
  }, [kind, scope]);

  const viewFile = async (r: EvRow) => {
    try {
      const bytes = await fetchFile(r.po_id);
      const type = r.file.ext === 'pdf' ? 'application/pdf' : (r.file.ext && /jpe?g|png|gif|webp/.test(r.file.ext) ? `image/${r.file.ext === 'jpg' ? 'jpeg' : r.file.ext}` : 'application/octet-stream');
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setAlert({ title: t('evidence.err.title') as string, message: t('evidence.err.file') as string });
    }
  };

  const saveBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  const downloadCsv = () => {
    if (!data) return;
    saveBlob(new Blob([data.csv.list.content], { type: 'text/csv;charset=utf-8' }), `${data.root}_${data.csv.list.path.split('/').pop()}`);
  };

  const downloadZip = async () => {
    if (!data || progress) return;
    const m = data;
    const items = [...m.rows, ...m.excluded].filter(r => r.zip_path);
    cancelRef.current = false;
    setProgress({ done: 0, total: items.length });
    try {
      const { zip, strToU8 } = await import('fflate');
      const files: Record<string, Uint8Array> = {};
      files[m.csv.summary.path] = strToU8(m.csv.summary.content);
      files[m.csv.list.path] = strToU8(m.csv.list.content);
      let done = 0;
      let failed = false;
      const queue = [...items];
      const worker = async () => {
        while (queue.length && !failed && !cancelRef.current) {
          const r = queue.shift()!;
          try {
            files[r.zip_path as string] = await fetchFile(r.po_id);
          } catch {
            failed = true;
            return;
          }
          done += 1;
          setProgress({ done, total: items.length });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (cancelRef.current) return;
      if (failed) {
        // 합계가 어긋난 ZIP 을 만들지 않는다 — 목록을 새로 받고 다시 누르게(설계 §6)
        await load();
        setAlert({ title: t('evidence.err.title') as string, message: t('evidence.err.zipFile') as string });
        return;
      }
      const out: Uint8Array = await new Promise((resolve, reject) => {
        zip(files, { level: 0 }, (err, res) => (err ? reject(err) : resolve(res)));
      });
      saveBlob(new Blob([out], { type: 'application/zip' }), `${m.root}.zip`);
    } catch {
      setAlert({ title: t('evidence.err.title') as string, message: t('evidence.err.zip') as string });
    } finally {
      setProgress(null);
    }
  };

  const openPo = (poId: number) => {
    if (isOwner && ownerRid) setOwnerPoRestaurantId(ownerRid);
    navigate(`/pos/purchase-orders/${poId}`);
  };

  if (!role || !ALLOWED.includes(role)) {
    return (
      <Container><Content><DataTableEmpty>{t('evidence.noAccess')}</DataTableEmpty></Content></Container>
    );
  }

  const totals = data?.totals;
  const kindLabel = t(`evidence.kind.${kind}`) as string;
  const byMethod = totals?.by_method || {};
  const otherMethods = Object.entries(byMethod).filter(([k]) => k !== 'cash' && k !== 'personal_open');
  const otherSum = otherMethods.reduce((s, [, v]) => s + Number(v.amount), 0);
  const otherCount = otherMethods.reduce((s, [, v]) => s + v.count, 0);
  const missEvSum = (data?.missing_evidence || []).reduce((s, x) => s + Number(x.amount), 0);

  return (
    <Container>
      <Header>
        <Title>{t('evidence.title')}</Title>
        <Button size="small" variant="secondary" onClick={() => navigate('/pos/purchase-orders/history')}>
          {t('evidence.back')}
        </Button>
      </Header>
      <Content>
        <Hint>{t('evidence.hint')}</Hint>

        <Tabs
          tabs={[
            { key: 'receipt', label: t('evidence.kind.receipt') as string, active: kind === 'receipt', onClick: () => setKind('receipt') },
            { key: 'invoice', label: t('evidence.kind.invoice') as string, active: kind === 'invoice', onClick: () => setKind('invoice') },
          ]}
        />

        <Toolbar>
          {isOwner && (
            <StandardSelect
              value={ownerRid ?? ''}
              onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v)) { setOwnerRid(v); setOwnerPoRestaurantId(v); } }}
              aria-label={t('evidence.store') as string}
            >
              {ownerStores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </StandardSelect>
          )}
          <Button size="small" variant="secondary" onClick={() => setRange(monthRange(storeTz, -1))}>{t('evidence.lastMonth')}</Button>
          <Button size="small" variant="secondary" onClick={() => setRange(monthRange(storeTz, 0))}>{t('evidence.thisMonth')}</Button>
          <DateRangeField
            startDate={range.start}
            endDate={range.end}
            onChange={(s, e) => { if (s && e) setRange({ start: s, end: e }); }}
          />
          {kind === 'invoice' && (
            <StandardSelect value={pay} onChange={(e) => setPay(e.target.value as Pay)} aria-label={t('evidence.payFilter') as string}>
              <option value="all">{t('evidence.pay.all')}</option>
              <option value="unpaid">{t('evidence.pay.unpaid')}</option>
              <option value="paid">{t('evidence.pay.paid')}</option>
            </StandardSelect>
          )}
        </Toolbar>

        {error && <Warn role="alert">{error}</Warn>}

        {data && totals && (
          <>
            <StatsGrid>
              <StatCard color="#635BFF">
                <StatValue>{money(totals.amount)}</StatValue>
                <StatLabel>{t('evidence.stat.total', { kind: kindLabel, n: totals.count })}</StatLabel>
              </StatCard>
              {kind === 'receipt' ? (
                <>
                  <StatCard color="#10B981">
                    <StatValue>{money(byMethod.cash?.amount || 0)}</StatValue>
                    <StatLabel>{t('evidence.stat.cash', { n: byMethod.cash?.count || 0 })}</StatLabel>
                  </StatCard>
                  <StatCard color="#F59E0B">
                    <StatValue>{money(byMethod.personal_open?.amount || 0)}</StatValue>
                    <StatLabel>{t('evidence.stat.personalOpen', { n: byMethod.personal_open?.count || 0 })}</StatLabel>
                  </StatCard>
                  <StatCard color="#4B5563">
                    <StatValue>{money(otherSum)}</StatValue>
                    <StatLabel>{t('evidence.stat.other', { n: otherCount })}</StatLabel>
                  </StatCard>
                </>
              ) : (
                <>
                  <StatCard color="#F59E0B">
                    <StatValue>{money(totals.unpaid?.amount || 0)}</StatValue>
                    <StatLabel>{t('evidence.stat.unpaid', { n: totals.unpaid?.count || 0 })}</StatLabel>
                  </StatCard>
                  <StatCard color="#10B981">
                    <StatValue>{money(totals.paid?.amount || 0)}</StatValue>
                    <StatLabel>{t('evidence.stat.paid', { n: totals.paid?.count || 0 })}</StatLabel>
                  </StatCard>
                </>
              )}
            </StatsGrid>

            {kind === 'receipt' && data.missing_evidence.length > 0 && (
              <Warn>{t('evidence.warn.missingEvidence', { n: data.missing_evidence.length, amount: money(missEvSum) })}</Warn>
            )}
            {data.missing_file.length > 0 && <Warn>{t('evidence.warn.missingFile', { n: data.missing_file.length })}</Warn>}
            {amountChecks > 0 && <Warn>{t('evidence.warn.amountCheck', { n: amountChecks })}</Warn>}

            <ActionsRow>
              <Button variant="primary" onClick={downloadZip} disabled={!!progress || data.limits.over || data.rows.length + data.excluded.length === 0}>
                {progress ? t('evidence.zipping', { done: progress.done, total: progress.total }) : t('evidence.downloadZip')}
              </Button>
              {progress && (
                <Button variant="secondary" onClick={() => { cancelRef.current = true; }}>{t('evidence.cancel')}</Button>
              )}
              <Button variant="secondary" onClick={downloadCsv} disabled={!!progress}>{t('evidence.downloadCsv')}</Button>
              <Muted>{t('evidence.zipNote')}</Muted>
            </ActionsRow>
            {data.limits.over && <Warn>{t('evidence.warn.tooBig')}</Warn>}
          </>
        )}

        <DataTableContainer>
          <DataTable>
            <DataTableHead>
              <tr>
                <DataTableHeaderCell align="left">{t('evidence.col.supplier')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{t('evidence.col.po')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{kind === 'receipt' ? t('evidence.col.method') : t('evidence.col.payStatus')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right">{t('evidence.col.amount')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{t('evidence.col.file')}</DataTableHeaderCell>
              </tr>
            </DataTableHead>
            <tbody>
              {loading && !data && (
                <tr><DataTableCell colSpan={5}><DataTableEmpty>{t('evidence.loading')}</DataTableEmpty></DataTableCell></tr>
              )}
              {!loading && data && dayGroups.length === 0 && (
                <tr><DataTableCell colSpan={5}><DataTableEmpty>{t(`evidence.empty.${kind}`)}</DataTableEmpty></DataTableCell></tr>
              )}
              {dayGroups.map(g => (
                <React.Fragment key={g.date}>
                  <DataTableRow>
                    <DataTableCell colSpan={5}>
                      <DayHead>
                        <span>{g.date} <Muted>· {t('evidence.count', { n: g.count })}</Muted></span>
                        <span>{money(g.total)}</span>
                      </DayHead>
                    </DataTableCell>
                  </DataTableRow>
                  {g.rows.map(r => (
                    <DataTableRow key={r.key}>
                      <DataTableCell data-label={t('evidence.col.supplier') as string}>
                        {r.seller_name || '-'}
                        {r.invoice_number && <div><Muted>{t('evidence.invoiceNo', { no: r.invoice_number })}</Muted></div>}
                        {r.date_basis !== 'paid' && r.date_basis !== 'invoice' && <div><Muted>{t(`evidence.basis.${r.date_basis}`)}</Muted></div>}
                      </DataTableCell>
                      <DataTableCell data-label={t('evidence.col.po') as string}>
                        {r.po_ids.map((id, i) => (
                          <div key={id}>
                            <Button size="small" variant="outline" onClick={() => openPo(id)}>{r.po_numbers[i]}</Button>
                          </div>
                        ))}
                      </DataTableCell>
                      <DataTableCell data-label={(kind === 'receipt' ? t('evidence.col.method') : t('evidence.col.payStatus')) as string}>
                        {kind === 'receipt'
                          ? <>
                              {methodLabel(r.payment_method)}
                              {r.payment_method === 'personal' && (
                                <div><Muted>{r.reimbursed_at ? t('evidence.reimbursed') : t('evidence.notReimbursed')}</Muted></div>
                              )}
                            </>
                          : <DataTableStatus variant={r.payment_status === 'paid' ? 'success' : 'warning'}>{t(`evidence.pay.${r.payment_status === 'paid' ? 'paid' : 'unpaid'}`)}</DataTableStatus>}
                      </DataTableCell>
                      <DataTableCell data-label={t('evidence.col.amount') as string} align="right">
                        {money(r.amount)}
                        {r.amount_basis === 'supplier_invoice' && <div><Muted>{t('evidence.supplierAmount')}</Muted></div>}
                        {r.flags.includes('amount_check') && <div><Muted>{t('evidence.flag.amountCheck')}</Muted></div>}
                      </DataTableCell>
                      <DataTableCell data-label={t('evidence.col.file') as string} align="center">
                        <IconButton type="button" onClick={() => viewFile(r)} title={t('evidence.viewFile') as string} aria-label={t('evidence.viewFile') as string}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" stroke="currentColor" strokeWidth="2" />
                            <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
                          </svg>
                        </IconButton>
                      </DataTableCell>
                    </DataTableRow>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </DataTable>
        </DataTableContainer>

        {kind === 'receipt' && data && data.missing_evidence.length > 0 && (
          <>
            <SectionTitle>{t('evidence.missingEvidenceTitle')}</SectionTitle>
            <Hint>{t('evidence.missingEvidenceHint')}</Hint>
            <DataTableContainer>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('evidence.col.date')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('evidence.col.supplier')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('evidence.col.po')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('evidence.col.method')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="right">{t('evidence.col.amount')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {data.missing_evidence.map(m => (
                    <DataTableRow key={m.po_id}>
                      <DataTableCell data-label={t('evidence.col.date') as string}>{m.date}</DataTableCell>
                      <DataTableCell data-label={t('evidence.col.supplier') as string}>{m.seller_name || '-'}</DataTableCell>
                      <DataTableCell data-label={t('evidence.col.po') as string}>
                        <Button size="small" variant="outline" onClick={() => openPo(m.po_id)}>{m.po_number || `PO-${m.po_id}`}</Button>
                      </DataTableCell>
                      <DataTableCell data-label={t('evidence.col.method') as string}>{methodLabel(m.payment_method)}</DataTableCell>
                      <DataTableCell data-label={t('evidence.col.amount') as string} align="right">{money(m.amount)}</DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            </DataTableContainer>
          </>
        )}

        {data && notCounted.length > 0 && (
          <>
            <SectionTitle>{t('evidence.notCountedTitle')}</SectionTitle>
            <DataTableContainer>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('evidence.col.date')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('evidence.col.supplier')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('evidence.col.po')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('evidence.col.reason')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="right">{t('evidence.col.amount')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {notCounted.map(r => (
                    <DataTableRow key={r.key}>
                      <DataTableCell data-label={t('evidence.col.date') as string}>{r.date}</DataTableCell>
                      <DataTableCell data-label={t('evidence.col.supplier') as string}>{r.seller_name || '-'}</DataTableCell>
                      <DataTableCell data-label={t('evidence.col.po') as string}>
                        <Button size="small" variant="outline" onClick={() => openPo(r.po_id)}>{r.po_numbers[0]}</Button>
                      </DataTableCell>
                      <DataTableCell data-label={t('evidence.col.reason') as string}>{t(`evidence.reason.${r.reason || 'missing_file'}`)}</DataTableCell>
                      <DataTableCell data-label={t('evidence.col.amount') as string} align="right">{money(r.amount)}</DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            </DataTableContainer>
          </>
        )}
      </Content>

      {alert && (
        <AlertDialog isOpen title={alert.title} message={alert.message} onClose={() => setAlert(null)} />
      )}
    </Container>
  );
};

export default EvidenceExportPage;
