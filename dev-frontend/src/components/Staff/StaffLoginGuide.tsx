/**
 * 직원 로그인 안내 (2026-12-06 Irene «레스토랑 스탭들이 로그인할 계정 … 안내해줘 … 로그인 페이지에 넣어줘 …
 * 스탭 추가하고 핀번호 만드는 것도 … 도움말이랑 쉽게 알게 해줘»).
 *
 * 한 부품 · 두 자리:
 *  - variant="login" : 로그인 화면 — 직원이 어떻게 들어오는지 + 관리자가 계정을 어디서 만드는지 (auth 번역)
 *  - variant="admin" : 매장 관리자 직원 화면 — 직원 추가·PIN·로그인 아이디 전달·잊었을 때 (staff 번역)
 * 접었다 펴는 안내만 — 로그인·저장 동작은 건드리지 않는다.
 * 사실 근거: routes/users.js(직원 아이디 = r{매장번호}:{직원 ID} · 같은 매장 PIN 중복 금지 · 비밀번호 자동 생성)
 *           routes/staff.js verify-pin(기기에 매장이 기억돼 있으면 PIN 만으로) · authService(아이디 대소문자 무관).
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  variant: 'login' | 'admin';
  /** admin: 로그인 아이디 예시에 넣을 매장 번호 */
  restaurantId?: string | number | null;
  /** 처음부터 펼쳐 둘지 (직원이 아무도 없을 때 등) */
  defaultOpen?: boolean;
}

const BOX: React.CSSProperties = {
  border: '1px solid #E3E8EE',
  borderRadius: 10,
  background: '#F8FAFC',
  marginTop: 12,
  textAlign: 'left'
};

const TOGGLE: React.CSSProperties = {
  width: '100%',
  minHeight: 44,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  padding: '10px 14px',
  border: 'none',
  background: 'transparent',
  color: '#0A2540',
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
  textAlign: 'left'
};

const H: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: '#0A2540', margin: '14px 0 6px' };
const OL: React.CSSProperties = { margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.6, color: '#425466' };
const LI: React.CSSProperties = { marginBottom: 4 };
const CODE: React.CSSProperties = { fontFamily: 'monospace', background: '#EEF2F7', padding: '1px 5px', borderRadius: 4, color: '#0A2540', fontWeight: 600 };

/** 문장 안 `…` 부분을 아이디 글씨로 보여 준다(번역 문장에 HTML 을 넣지 않으려고). */
const withCode = (s: string) =>
  s.split(/(`[^`]+`)/g).map((part, i) =>
    part.startsWith('`') && part.endsWith('`') ? <span key={i} style={CODE}>{part.slice(1, -1)}</span> : <React.Fragment key={i}>{part}</React.Fragment>
  );

const StaffLoginGuide: React.FC<Props> = ({ variant, restaurantId, defaultOpen = false }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);

  // 번역 키 묶음 — login 은 auth, admin 은 staff
  const ns = variant === 'login' ? 'auth' : 'staff';
  const rid = restaurantId != null && String(restaurantId) !== '' ? String(restaurantId) : '12';
  const exampleId = `r${rid}:sam`;
  const L = (key: string, def: string) => String(t(`${ns}:staffGuide.${key}`, { defaultValue: def, loginId: exampleId, id: rid }));

  const sections: { title: string; items: string[] }[] = variant === 'login'
    ? [
        {
          title: L('storeDeviceTitle', 'On the store POS or tablet'),
          items: [
            L('storeDevice1', 'Your manager signs in on this device once. The device then remembers the store.'),
            L('storeDevice2', 'After that, tap "Staff sign-in with PIN" and enter your 4-digit PIN. That is all.')
          ]
        },
        {
          title: L('otherDeviceTitle', 'On another device or your own phone'),
          items: [
            L('otherDevice1', 'Type your login ID in "Email or Username" exactly as your manager gave it, for example `{{loginId}}` (including the r-number and colon).'),
            L('otherDevice2', 'Password: the temporary password from your manager. If your email is registered, you can also sign in with your email.')
          ]
        },
        {
          title: L('forgotTitle', 'Forgot your password or PIN?'),
          items: [
            L('forgot1', 'Ask your store manager. They can reset your password or set a new PIN on the Staff screen.')
          ]
        },
        {
          title: L('managerTitle', 'Managers: how to create a staff account'),
          items: [
            L('manager1', 'Sign in as the restaurant admin, then open Team & Marketing > Staff in the left menu.'),
            L('manager2', 'Tap "Add Staff", enter a Staff ID (e.g. sam), full name and a 4-digit PIN, then save.'),
            L('manager3', 'The login ID and a temporary password appear once. Copy them and give them to the staff member.')
          ]
        }
      ]
    : [
        {
          title: L('addTitle', '1. Add a staff member'),
          items: [
            L('add1', 'Tap "Add Staff" at the top right.'),
            L('add2', 'Staff ID: a short name with letters or numbers, e.g. sam. It only has to be unique within this store.'),
            L('add3', 'Enter the full name and a 4-digit PIN. Each staff member in this store needs a different PIN.'),
            L('add4', 'Role "Staff", then tick the work screens they may use. Leave "Settings" off if they should not change store settings.')
          ]
        },
        {
          title: L('shareTitle', '2. Give the login details to the staff member'),
          items: [
            L('share1', 'After saving, a window shows the login ID (e.g. `{{loginId}}`) and a temporary password.'),
            L('share2', 'The password is shown only once. Copy it and pass it on together with the login ID and PIN.')
          ]
        },
        {
          title: L('signInTitle', '3. How staff sign in'),
          items: [
            L('signIn1', 'Store POS or tablet: sign in here once yourself as admin. After you sign out, staff tap "Staff sign-in with PIN" and enter only their PIN.'),
            L('signIn2', 'Other devices or their own phone: login ID exactly as shown (`{{loginId}}`) + password.'),
            L('signIn3', 'The PIN is also used to switch cashier on the POS and to clock in and out on the Time Clock tablet.')
          ]
        },
        {
          title: L('forgotTitle', '4. When they forget'),
          items: [
            L('forgot1', 'Password: tap "Reset PW" on their row. A new temporary password is shown once.'),
            L('forgot2', 'PIN: tap "Edit" on their row and type a new 4-digit PIN.'),
            L('forgot3', 'Staff who leave: tap "Remove" so the account can no longer sign in.')
          ]
        }
      ];

  return (
    <div style={BOX} data-testid={`staff-login-guide-${variant}`}>
      <button type="button" style={TOGGLE} onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <span>{L('title', variant === 'login' ? 'Staff: how to sign in' : 'How staff accounts and PINs work')}</span>
        <span aria-hidden="true" style={{ color: '#6B7C93', fontSize: 12 }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{ padding: '0 14px 14px' }}>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: '#425466' }}>
            {withCode(L('intro', variant === 'login'
              ? 'Staff accounts are created by your store manager. Get your login ID, password and PIN from them.'
              : 'Staff do not sign up themselves. You create their account here and give them the login details.'))}
          </p>
          {sections.map(sec => (
            <div key={sec.title}>
              <div style={H}>{sec.title}</div>
              <ul style={OL}>
                {sec.items.map((it, i) => <li key={i} style={LI}>{withCode(it)}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default StaffLoginGuide;
