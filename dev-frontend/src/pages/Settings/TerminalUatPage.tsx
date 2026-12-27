/**
 * GHL 카드 단말기 인증 시험 — /restaurant/:restaurantId/terminal-uat (Fable 설계 .claude/fable-design-20261227-ghl-uat.md §3-8).
 *
 * GHL 시험표(1.1~9.1)를 순서대로 단말기에 보내고 케이스 번호와 함께 남긴다. 계산대 결제 화면과 별개이고
 * 데모 매장에서만 열린다(판정은 서버 /api/terminal/uat). 같은 케이스를 다시 하면 마지막 것이 결과다(엑셀도 같은 규칙).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Container, Header, Title, Content } from '../../components/UI/PageComponents';
import { Button } from '../../components/UI/Button';
import {
  DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell, DataTableHeaderCell, DataTableActions, DataTableStatus, DataTableEmpty,
} from '../../components/UI/DataTable';
import ConfirmModal from '../../components/ConfirmModal';
import { useStore } from '../../contexts/StoreContext';
import { getAuthToken } from '../../utils/auth';
import { formatDateTime } from '../../utils/dateFormat';
import { getEcrBridge } from '../../utils/nativeEcr';
import { api, roundTrip, runTerminalSale, Job, TerminalTxn } from '../../utils/terminalSale';

interface UatRow extends TerminalTxn { test_case: string; command: string; parent_id: number | null; txn_ref?: string | null; created_at?: string; createdAt?: string }
type Action = 'sale' | 'saving' | 'current' | 'duitnow' | 'duitnowOnce' | 'saleCut' | 'void' | 'query' | 'inquiry' | 'reprint' | 'preauth' | 'completion' | 'completionCode' | 'settlement';
/** undo = 거절·취소가 나와야 하는 줄에서 실수로 승인됐을 때만 보이는 취소 단추(그 줄의 결과로는 세지 않는다) */
interface Step { no: string; actions: Action[]; from?: string[]; optional?: boolean; undo?: boolean }

// 매장 순서표와 같은 순서 — 취소(8.3)는 1.2 바로 뒤, 정산은 맨 끝
const STEPS: Step[] = [
  { no: '1.1', actions: ['sale'] }, { no: '1.2', actions: ['void'], from: ['1.1'] }, { no: '8.3', actions: ['void'], from: ['1.1'] },
  { no: '2.1', actions: ['sale'] }, { no: '2.2', actions: ['void'], from: ['2.1'] },
  { no: '3.1', actions: ['sale', 'saving', 'current'] }, { no: '3.2', actions: ['void'], from: ['3.1'] },
  { no: '4.1', actions: ['sale'] }, { no: '4.2', actions: ['void'], from: ['4.1'] },
  { no: '5.1', actions: ['duitnow'] }, { no: '5.2', actions: ['query', 'inquiry'], from: ['5.1'] },
  { no: '5.3', actions: ['duitnowOnce'] }, { no: '5.4', actions: ['query', 'inquiry'], from: ['5.3'] }, { no: '5.5', actions: ['void'], from: ['5.1', '5.3'] },
  { no: '6.1', actions: ['sale'], undo: true }, { no: '7.1', actions: ['preauth'] }, { no: '7.2', actions: ['completion', 'completionCode'], from: ['7.1'] },
  { no: '8.1', actions: ['sale'], undo: true }, { no: '8.2', actions: ['sale'], undo: true }, { no: '8.4', actions: ['duitnow'] },
  { no: '8.5', actions: ['saleCut', 'reprint'], from: ['8.5'], optional: true, undo: true }, { no: '9.1', actions: ['settlement'], optional: true },
];
const AMOUNT = 1;
const CUT_MS = 8000;           // 8.5 — 응답을 일부러 안 기다리고 끊는 시간
const BUSY_WAIT_MS = 60000;    // 단말기가 앞 결제 영수증 화면에 머무는 동안(결제창과 같은 규칙)
const isBusy = (r: { status_code?: string | null } | null) => !!r && /^H4\d\d$/.test(r.status_code || '');
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
const MAIN: Record<string, string[]> = { sale: ['sale'], saving: ['sale'], current: ['sale'], duitnow: ['sale'], duitnowOnce: ['sale'], saleCut: ['sale'], void: ['void'], query: ['check_status', 'inquiry'], inquiry: ['inquiry'], reprint: ['reprint'], preauth: ['preauth'], completion: ['completion'], completionCode: ['completion'], settlement: ['settlement'] };
/** 누를 때 부모로 쓸 거래 — 그 케이스의 마지막 거래 중 이 동작이 가능한 상태 */
const ASKABLE = ['approved', 'pending', 'declined', 'cancelled'];
const PARENT_STATUS: Record<string, string[]> = { query: ASKABLE, inquiry: ASKABLE, completionCode: ['approved'], reprint: ['timeout', 'comm_error', 'recovering'], completion: ['approved'] };

const TerminalUatPage: React.FC = () => {
  const { restaurantId = '' } = useParams<{ restaurantId: string }>();
  const rid = Number(restaurantId);
  const { t, ready } = useTranslation('terminalUat');
  const { t: tPos } = useTranslation('pos');
  const { operationSettings } = useStore();
  const [rows, setRows] = useState<UatRow[]>([]);
  const [access, setAccess] = useState<'loading' | 'ok' | 'denied'>('loading');
  const [duitnowOn, setDuitnowOn] = useState(true);
  const [bridge, setBridge] = useState<boolean>(() => !!getEcrBridge());
  const [running, setRunning] = useState<string | null>(null);
  const runningRef = useRef(false);
  const [note, setNote] = useState<{ no: string; text: string } | null>(null);
  const [confirmSettle, setConfirmSettle] = useState(false);

  const get = useCallback(async (path: string) => {
    const r = await fetch(`/api/terminal${path}`, { headers: { Authorization: `Bearer ${getAuthToken()}` } });
    return r.json().catch(() => null);
  }, []);
  const load = useCallback(async () => {
    try {
      const j = await get(`/uat/transactions?restaurant_id=${rid}`);
      if (j?.success) setRows(j.data);
    } catch { /* 다음 동작 뒤 다시 읽는다 */ }
  }, [get, rid]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const j = await get(`/config?restaurant_id=${rid}`).catch(() => null);
      if (!alive) return;
      const ok = j?.data?.uat === true;
      setDuitnowOn(j?.data?.duitnow === true);
      setAccess(ok ? 'ok' : 'denied');
      if (ok) load();
    })();
    return () => { alive = false; };
  }, [get, load, rid]);

  // 계산대 앱은 단말기 연결부를 페이지가 열린 뒤 끼워 넣는다 — 처음 10초는 다시 본다(CardTerminalSettings 와 같은 까닭)
  useEffect(() => {
    if (bridge) return undefined;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (getEcrBridge()) { setBridge(true); window.clearInterval(timer); } else if (tries >= 20) window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [bridge]);

  const reasonText = (m: string) => {
    if (m.startsWith('reason:code:')) return tPos('cardTerminal.reason.code', { code: m.slice(12) });
    return m.startsWith('reason:') ? tPos(`cardTerminal.reason.${m.slice(7)}`, { defaultValue: m.slice(7) }) : m;
  };

  const parentOf = (step: Step, action: Action, from: string): UatRow | null => {
    const cand = rows.filter((r) => r.test_case === from && ['sale', 'preauth'].includes(r.command));
    const want = action === 'void' ? (step.no === '8.3' ? ['voided'] : ['approved', 'pending', 'timeout', 'comm_error', 'not_found']) : PARENT_STATUS[action];
    return [...cand].reverse().find((r) => want.includes(r.status)) || null;
  };

  /** 만들고 → 단말기 왕복 1회. 단말기가 바빠 안 받았으면 3초마다 다시(최대 60초). 돌려주는 글 = 막힌 까닭 */
  const once = async (path: string, body: Record<string, unknown>, cutMs?: number): Promise<string | null> => {
    const until = Date.now() + BUSY_WAIT_MS;
    for (;;) {
      const made = await api(path, body);
      if (!made.ok) return made.json?.message || t('failed');
      const job: Job = made.json.data;
      const r = await roundTrip(cutMs ? { ...job, timeout_ms: cutMs } : job, rid);
      if (r.choose) return tPos('cardTerminal.reason.chooseTerminal');
      if (r.error === 'NOT_CONNECTED') return tPos('cardTerminal.reason.terminalNotFound');
      if (r.error) return r.error;
      if (!isBusy(r.row)) return null;
      if (Date.now() >= until) return tPos('cardTerminal.reason.terminalBusy');
      await sleep(3000);
    }
  };

  const run = async (step: Step, action: Action, parent: UatRow | null) => {
    if (runningRef.current) return;
    runningRef.current = true; setRunning(step.no); setNote(null);
    const base = { restaurant_id: rid, case: step.no, amount: AMOUNT.toFixed(2) };
    try {
      let msg: string | null = null;
      if (['sale', 'saving', 'current', 'duitnow'].includes(action)) {
        const out = await runTerminalSale({
          restaurantId: rid, amount: AMOUNT, product: action === 'duitnow' ? 'duitnow' : null,
          uat: { case: step.no, accountType: action === 'saving' || action === 'current' ? action : undefined },
        });
        msg = out.kind === 'approved' ? null : reasonText(out.message);
      } else if (action === 'duitnowOnce') msg = await once('/uat/sale', { ...base, product: 'duitnow' });
      else if (action === 'saleCut') msg = await once('/uat/sale', base, CUT_MS);
      else if (action === 'preauth') msg = await once('/uat/preauth', base);
      else if (action === 'settlement') msg = await once('/uat/settlement', base);
      else if (parent && action === 'inquiry') msg = await once(`/uat/transactions/${parent.id}/query`, { case: step.no, kind: 'inquiry' });
      else if (parent && action === 'completionCode') msg = await once(`/uat/transactions/${parent.id}/completion`, { case: step.no, by: 'approval_code' });
      else if (parent) msg = await once(`/uat/transactions/${parent.id}/${action}`, { case: step.no });
      if (msg) setNote({ no: step.no, text: msg });
    } catch {
      setNote({ no: step.no, text: t('failed') });
    } finally {
      await load();
      runningRef.current = false; setRunning(null);
    }
  };

  const variantOf = (s: string): 'success' | 'warning' | 'error' => (['approved', 'voided'].includes(s) ? 'success' : ['pending', 'sent', 'created', 'recovering'].includes(s) ? 'warning' : 'error');

  const renderResult = (step: Step) => {
    const main = step.actions.flatMap((a) => MAIN[a]);
    const mine = rows.filter((r) => r.test_case === step.no && main.includes(r.command) && !isBusy(r));
    if (!mine.length) return <span style={{ color: '#6B7280' }}>{t('notDone')}</span>;
    const r = mine[mine.length - 1];
    const parent = rows.find((x) => x.id === r.parent_id) || null;
    const v = (k: 'terminal_invoice_no' | 'ecr_invoice_no' | 'txn_ref') => r[k] || parent?.[k] || '-';
    return (
      <div style={{ fontSize: '12px', color: '#4B5563', lineHeight: 1.6 }}>
        <div>
          <DataTableStatus variant={variantOf(r.status)}>{[r.status_code, t(`status.${r.status}`, { defaultValue: r.status })].filter(Boolean).join(' · ')}</DataTableStatus>
          {' '}{(parent || r).card_brand || ''}
        </div>
        <div>{t('invoices', { terminal: v('terminal_invoice_no'), ecr: v('ecr_invoice_no'), ref: v('txn_ref') })}</div>
        <div>{formatDateTime(r.created_at || r.createdAt, operationSettings?.timeZone)}{mine.length > 1 ? ` · ${t('tries', { count: mine.length })}` : ''}</div>
      </div>
    );
  };

  const renderUndo = (step: Step) => {
    const approved = step.undo ? rows.filter((r) => r.test_case === step.no && r.command === 'sale' && r.status === 'approved').pop() : undefined;
    return approved ? (
      <Button key="undo" size="small" variant="secondary" disabled={!!running} onClick={() => run(step, 'void', approved)}>{t('action.undo')}</Button>
    ) : null;
  };

  const renderActions = (step: Step) => step.actions.flatMap((a) => {
    const needsParent = ['void', 'query', 'inquiry', 'completion', 'completionCode', 'reprint'].includes(a);
    return (needsParent ? step.from! : ['']).map((from) => {
      const parent = needsParent ? parentOf(step, a, from) : null;
      // 계좌 종류(D007) 단추는 카드만 대는 3.1 이 거절된 뒤에만 보인다 — 먼저 «없이 되는가» 를 확인한다
      if ((a === 'saving' || a === 'current') && !rows.some((r) => r.test_case === step.no && r.command === 'sale' && r.status === 'declined' && !isBusy(r))) return null;
      const label = step.from && step.from.length > 1 ? `${t(`action.${a}`)} (${from})` : t(`action.${a}`);
      return (
        <Button key={`${a}${from}`} size="small" variant={a === step.actions[0] ? 'primary' : 'secondary'}
          disabled={!!running || (needsParent && !parent)}
          onClick={() => { if (a === 'settlement') setConfirmSettle(true); else run(step, a, parent); }}>
          {running === step.no ? t('running') : label}
        </Button>
      );
    });
  });

  // 번역이 오기 전엔 글자 키가 그대로 보인다 — 잠깐 비워 둔다
  if (!ready) return <Container />;

  return (
    <Container>
      <Header><Title>{t('title')}</Title></Header>
      <Content>
        {access === 'denied' && <DataTableEmpty>{t('denied')}</DataTableEmpty>}
        {access === 'ok' && !bridge && <DataTableEmpty>{t('needsApp')}</DataTableEmpty>}
        {access === 'ok' && bridge && (
          <>
            <p style={{ margin: '0 0 16px', fontSize: '14px', color: '#4B5563', lineHeight: 1.6 }}>{t('intro')}</p>
            {!duitnowOn && <p style={{ margin: '0 0 16px', fontSize: '14px', fontWeight: 600, color: '#B45309' }}>{t('duitnowOff')}</p>}
            <DataTableContainer>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell width="64px">{t('col.no')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('col.todo')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('col.action')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('col.result')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {STEPS.map((step) => (
                    <DataTableRow key={step.no} data-testid={`uat-${step.no}`}>
                      <DataTableCell data-label={t('col.no')} align="center"><strong>{step.no}</strong></DataTableCell>
                      <DataTableCell data-label={t('col.todo')} mobileFullWidth>
                        <div style={{ fontWeight: 600 }}>{t(`case.${step.no.replace('.', '_')}.name`)}{step.optional ? ` (${t('optional')})` : ''}</div>
                        <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '2px' }}>{t(`case.${step.no.replace('.', '_')}.how`)}</div>
                      </DataTableCell>
                      <DataTableCell data-label={t('col.action')} mobileFullWidth>
                        <DataTableActions>{renderActions(step)}{renderUndo(step)}</DataTableActions>
                        {note?.no === step.no && <div role="status" style={{ marginTop: '6px', fontSize: '13px', fontWeight: 600, color: '#B45309' }}>{note.text}</div>}
                      </DataTableCell>
                      <DataTableCell data-label={t('col.result')} mobileFullWidth>{renderResult(step)}</DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            </DataTableContainer>
          </>
        )}
      </Content>
      <ConfirmModal
        isOpen={confirmSettle}
        title={t('settle.title')}
        message={t('settle.message')}
        confirmText={t('settle.confirm')}
        cancelText={t('settle.cancel')}
        onConfirm={() => { setConfirmSettle(false); run(STEPS[STEPS.length - 1], 'settlement', null); }}
        onCancel={() => setConfirmSettle(false)}
      />
    </Container>
  );
};

export default TerminalUatPage;
