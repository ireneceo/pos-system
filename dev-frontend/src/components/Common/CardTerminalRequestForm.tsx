/**
 * GHL 카드단말기 신청 폼 — 공개 화면(/card-terminal)과 매장 설정(결제 › 카드) 창이 같이 쓰는 한 부품.
 * 설계: .claude/fable-design-20261227-ghl-apply-route.md §3 · 서버 = services/cardTerminalRequest.js
 * store 모드는 매장 이름·지역을 묻지 않는다(서버가 매장 번호로 채움).
 */
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormGroup, FormInput, FormLabel, FormRow, FormSelect, FormTextArea } from '../UI/Modal';
import { Button } from '../UI/Button';
import PhoneInput from './PhoneInput';
import { getAuthToken } from '../../utils/auth';
import { track } from '../../utils/tracking';
import { touchPayload } from '../../utils/firstTouch';

export interface CardTerminalRequest { id: number; status: string; open: boolean; createdAt: string; email: string }

interface FormValues {
  name: string; email: string; phone: string; outlet_name: string; city: string; counters: string; device: string;
  current_terminal: string; current_terminal_model: string; uses_purplehere: string; note: string;
}

interface Props {
  mode: 'public' | 'store';
  restaurantId?: number | string;
  initial?: Partial<Pick<FormValues, 'name' | 'email' | 'phone'>>;
  /** 보낸 뒤. store 모드에서 이미 열린 신청이 있으면(409) 그 신청으로 부른다. */
  onSent: (sent: { email: string; uses: string; request: CardTerminalRequest | null }) => void;
}

const EMPTY: FormValues = {
  name: '', email: '', phone: '', outlet_name: '', city: '', counters: '', device: '',
  current_terminal: '', current_terminal_model: '', uses_purplehere: '', note: '',
};
const LABELS: Partial<Record<keyof FormValues, string>> = {
  name: 'name', email: 'email', phone: 'phone', outlet_name: 'outlet', city: 'city', counters: 'counters', uses_purplehere: 'uses',
  device: 'device', current_terminal: 'currentTerminal', current_terminal_model: 'terminalModel', note: 'note',
};

const CardTerminalRequestForm: React.FC<Props> = ({ mode, restaurantId, initial, onSent }) => {
  const { t, i18n } = useTranslation('common');
  const tr = (key: string, params?: Record<string, string>) => t(`common:cardTerminalRequest.${key}`, params || {}) as string;
  const [v, setV] = useState<FormValues>({ ...EMPTY, ...(initial || {}) });
  const [website, setWebsite] = useState(''); // 사람 눈에 안 보이는 칸 — 채워지면 서버가 버린다
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const topRef = useRef<HTMLDivElement>(null);
  const isPublic = mode === 'public';
  const required: Array<keyof FormValues> = isPublic
    ? ['name', 'email', 'phone', 'outlet_name', 'city', 'counters', 'uses_purplehere']
    : ['name', 'email', 'phone', 'counters'];

  const set = (key: keyof FormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target.value;
    setV((prev) => ({ ...prev, [key]: value }));
  };
  const fail = (message: string) => {
    setError(message);
    window.requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: 'center' }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy.current) return;
    const missing = required.filter((k) => !v[k].trim());
    if (missing.length) { fail(tr('fillRequired', { fields: missing.map((k) => tr(LABELS[k] || k)).join(', ') })); return; }
    busy.current = true; setSending(true); setError('');
    try {
      const { outlet_name, city, uses_purplehere, ...rest } = v;
      const lang = (i18n.language || 'en').slice(0, 2);
      const r = await fetch(isPublic ? '/api/public/card-terminal-request' : `/api/restaurants/${restaurantId}/card-terminal-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(isPublic ? {} : { Authorization: `Bearer ${getAuthToken()}` }) },
        body: JSON.stringify(isPublic ? { ...rest, outlet_name, city, uses_purplehere, website, lang, src: touchPayload() } : { ...rest, lang }),
      });
      const j = await r.json().catch(() => null);
      if (r.ok || (r.status === 409 && j?.data)) {
        if (r.ok) track('generate_lead', { lead_type: 'card_terminal', source: isPublic ? 'public_page' : 'store_settings' });
        onSent({ email: j?.data?.email || v.email.trim(), uses: uses_purplehere, request: j?.data || null });
        return;
      }
      const field = j?.data?.field as keyof FormValues | undefined;
      if (r.status === 429) fail(tr('tooMany'));
      else if (r.status === 400 && field && LABELS[field]) fail(tr('invalid', { field: tr(LABELS[field] as string) }));
      else fail(tr('failed'));
    } catch {
      fail(tr('failed'));
    } finally {
      busy.current = false; setSending(false);
    }
  };

  const id = (key: string) => `card-terminal-${key}`;
  const input = (key: keyof FormValues, max: number, type = 'text', autoComplete?: string) => (
    <FormGroup>
      <FormLabel htmlFor={id(key)} required={required.includes(key)}>{tr(LABELS[key] || key)}</FormLabel>
      <FormInput id={id(key)} name={key} type={type} maxLength={max} value={v[key]} onChange={set(key)} autoComplete={autoComplete} />
    </FormGroup>
  );
  const select = (key: keyof FormValues, options: Array<[string, string]>) => (
    <FormGroup>
      <FormLabel htmlFor={id(key)} required={required.includes(key)}>{tr(LABELS[key] || key)}</FormLabel>
      <FormSelect id={id(key)} name={key} value={v[key]} onChange={set(key)}>
        <option value="">{tr('select')}</option>
        {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </FormSelect>
    </FormGroup>
  );

  return (
    <form onSubmit={submit} noValidate data-testid="card-terminal-request-form" style={{ textAlign: 'left' }}>
      <div ref={topRef}>
        {error && (
          <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '10px 12px', color: '#B91C1C', fontSize: '14px', marginBottom: '16px' }}>{error}</div>
        )}
      </div>
      <FormRow>
        {input('name', 100, 'text', 'name')}
        {input('email', 255, 'email', 'email')}
      </FormRow>
      <FormGroup>
        <FormLabel required>{tr('phone')}</FormLabel>
        <PhoneInput value={v.phone} onChange={(phone) => setV((prev) => ({ ...prev, phone }))} />
      </FormGroup>
      {isPublic && (
        <FormRow>
          {input('outlet_name', 255, 'text', 'organization')}
          {input('city', 120)}
        </FormRow>
      )}
      <FormRow>
        {select('counters', ['1', '2', '3', '4+'].map((n) => [n, n]))}
        {select('device', ['android', 'windows', 'not_yet'].map((k) => [k, tr(`device_${k}`)]))}
      </FormRow>
      <FormRow>
        {select('current_terminal', ['none', 'ghl', 'other'].map((k) => [k, tr(`terminal_${k}`)]))}
        {(v.current_terminal === 'ghl' || v.current_terminal === 'other') && input('current_terminal_model', 120)}
      </FormRow>
      {isPublic && select('uses_purplehere', ['yes', 'trial', 'no'].map((k) => [k, tr(`uses_${k}`)]))}
      <FormGroup>
        <FormLabel htmlFor={id('note')}>{tr('note')}</FormLabel>
        <FormTextArea id={id('note')} name="note" rows={3} maxLength={1000} value={v.note} onChange={set('note')} />
      </FormGroup>
      {isPublic && (
        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: '1px', height: '1px', overflow: 'hidden' }}>
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </div>
      )}
      <Button type="submit" variant="primary" disabled={sending}>{sending ? tr('sending') : tr('send')}</Button>
    </form>
  );
};

export default CardTerminalRequestForm;
