import React, { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
  getPreferences,
  updatePreferences,
  sendTestPush,
  isInNativeApp,
  getNativePushNow,
  waitNativePush,
  type NativePush
} from '../../services/push';
import { usePwaInstall } from '../../contexts/PwaInstallContext';
import { useIsNativeShell } from '../../hooks/useNativeShell';
import { Button } from '../UI/Button';

/**
 * Push notification preferences card.
 * - Master toggle (push_enabled)
 * - Muted hours (start/end + enabled)
 * - Test button (rate-limited 5/min on server)
 *
 * Category toggles live in NotificationSettingsPage (single source of truth =
 * `notification_preferences`, shared between email + push).
 */
const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div style={{ marginBottom: 24 }}>
    <h3 style={{ fontSize: 16, fontWeight: 600, color: '#0A2540', marginBottom: 12 }}>{title}</h3>
    {children}
  </div>
);

const Row: React.FC<{ label: string; desc?: string; right: React.ReactNode }> = ({ label, desc, right }) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #F1F4F8' }}>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 14, fontWeight: 500, color: '#0A2540' }}>{label}</div>
      {desc && <div style={{ fontSize: 12, color: '#4B5563', marginTop: 2 }}>{desc}</div>}
    </div>
    <div style={{ marginLeft: 16 }}>{right}</div>
  </div>
);

const PushPreferencesCard: React.FC = () => {
  const { t } = useTranslation();
  const [webSupported] = useState(isPushSupported());
  const { platform, isStandalone, openInstallGuide } = usePwaInstall();
  const nativeApp = useIsNativeShell('android');
  // 안드로이드 앱 안: 앱 알림 브릿지(window.__NATIVE_PUSH)가 있으면 보통 카드를 보인다(설계 D6).
  // 브릿지는 늦게 끼워지므로 최대 10초 기다리는 동안은 아무것도 안 그린다(«지원 안 함» 이 깜빡이지 않게).
  const [inApp] = useState(isInNativeApp());
  const [nativePush, setNativePush] = useState<NativePush | null>(() => getNativePushNow());
  const [nativeChecked, setNativeChecked] = useState<boolean>(() => !isInNativeApp() || !!getNativePushNow());
  const supported = inApp ? !!nativePush : webSupported;
  const [permission, setPermission] = useState<'default' | 'granted' | 'denied' | 'unknown'>(
    !isInNativeApp() && typeof Notification !== 'undefined' ? Notification.permission as any : 'unknown'
  );
  useEffect(() => {
    if (!inApp) return;
    let alive = true;
    (async () => {
      const n = nativePush || await waitNativePush();
      if (!alive) return;
      setNativePush(n);
      setNativeChecked(true);
      if (n) {
        const p = await n.checkPermission().catch(() => 'prompt' as const);
        if (alive) setPermission(p === 'prompt' ? 'default' : p);
      }
    })();
    return () => { alive = false; };
  }, [inApp]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<{
    push_enabled: boolean;
    muted_hours: { enabled: boolean; start: number; end: number; timezone?: string };
    // 내가 속한 매장(소속 + 연결 권한)마다 기기 알림 켜짐 여부 — 2개 이상일 때만 목록을 보인다(2026-11-13)
    stores?: Array<{ id: number; name: string; on: boolean }>;
  } | null>(null);
  const [storeError, setStoreError] = useState('');
  const [testStatus, setTestStatus] = useState<string>('');

  const load = useCallback(async () => {
    try {
      const data = await getPreferences();
      setPrefs(data);
    } catch {}
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleEnableChange = async (next: boolean) => {
    setBusy(true);
    setTestStatus('');
    try {
      // 켤 때는 허락이 이미 있어도 이 기기를 이 계정으로 등록한다 (2026-11-14) — 예전엔 허락이 있으면 등록을
      // 건너뛰어, 껐다 켜면(끄기에서 브라우저 구독을 지움) 기기 알림이 아예 끊기고 다른 계정에 묶인 기기도 안 옮겨졌다.
      if (next) {
        const result = await subscribeToPush();
        if (!result.ok) {
          if (inApp && result.reason === 'denied') { setPermission('denied'); setTestStatus(t('notifications:ui.push.nativeDenied')); }
          else if (inApp && result.reason === 'token_failed') setTestStatus(t('notifications:ui.push.nativeNoGms'));
          else setTestStatus(`Failed to enable: ${result.reason}`);
          setBusy(false);
          return;
        }
        setPermission('granted');
      }
      const data = await updatePreferences({ push_enabled: next });
      setPrefs(data);
      if (!next) await unsubscribeFromPush();
    } catch (e: any) {
      setTestStatus(e?.message || 'Update failed');
    } finally {
      setBusy(false);
    }
  };

  const handleMutedChange = async (patch: Partial<{ enabled: boolean; start: number; end: number }>) => {
    if (!prefs) return;
    const next = { ...prefs.muted_hours, ...patch };
    setPrefs({ ...prefs, muted_hours: next });
    try { await updatePreferences({ muted_hours: next }); } catch {}
  };

  const handleStoreToggle = async (storeId: number, on: boolean) => {
    if (!prefs?.stores) return;
    const prev = prefs;
    const stores = prefs.stores.map(s => (s.id === storeId ? { ...s, on } : s));
    setPrefs({ ...prefs, stores });
    setStoreError('');
    try {
      const data = await updatePreferences({ store_off: stores.filter(s => !s.on).map(s => s.id) });
      setPrefs(data);
    } catch {
      setPrefs(prev);
      setStoreError(t('notifications:pushStores.failed'));
    }
  };

  const handleTest = async () => {
    setBusy(true); setTestStatus('');
    const r = await sendTestPush();
    if (r.ok) setTestStatus(`Sent: ${JSON.stringify(r.result)}`);
    else if (r.reason === 'rate_limited') setTestStatus('Rate limit reached (5/min). Try again in a minute.');
    else setTestStatus(`Failed: ${r.reason}`);
    setBusy(false);
  };

  if (inApp && !nativeChecked) return null;

  if (!supported) {
    // 아이폰·아이패드는 «홈 화면에 추가» 로 연 앱에서만 웹 알림이 된다(iOS 16.4+). 사파리 탭이면 설치 안내로,
    // 설치했는데도 안 되면 iOS 가 낮은 것. 안드로이드 앱(WebView)은 웹 알림이 없다 — 앱 알림은 앱 업데이트로(2026-12-11).
    const msg = (nativeApp || inApp)
      ? t('notifications:ui.push.nativeAppNotYet')
      : platform === 'ios'
        ? (isStandalone ? t('notifications:ui.push.iosTooOld') : t('notifications:ui.push.iosNeedsInstall'))
        : t('notifications:ui.push.unsupported');
    return (
      <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', borderRadius: 12, padding: 16, color: '#92400E' }}>
        <div style={{ fontSize: 14, lineHeight: 1.5 }}>{msg}</div>
        {!nativeApp && platform === 'ios' && !isStandalone && (
          <div style={{ marginTop: 12 }}>
            <Button variant="secondary" size="small" onClick={openInstallGuide}>
              {t('notifications:ui.push.iosHowToInstall')}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ background: '#fff', border: '1px solid #C7CED6', borderRadius: 12, padding: 24 }}>
      <Section title={t('notifications:ui.push.title')}>
        <Row
          label={t('notifications:ui.push.enable')}
          desc={permission === 'denied' && inApp
            ? t('notifications:ui.push.nativeDenied')
            : permission === 'denied'
            ? 'Browser permission is blocked. Re-enable in your browser settings, then toggle this on.'
            : 'Receive OS-level alerts when you are not actively viewing the app.'}
          right={
            <label style={{ position: 'relative', display: 'inline-block', width: 44, height: 24 }}>
              <input
                type="checkbox"
                checked={!!prefs?.push_enabled}
                disabled={busy || permission === 'denied'}
                onChange={(e) => handleEnableChange(e.target.checked)}
                style={{ opacity: 0, width: 0, height: 0 }}
              />
              <span style={{
                position: 'absolute', cursor: busy || permission === 'denied' ? 'not-allowed' : 'pointer', inset: 0,
                background: prefs?.push_enabled ? '#635BFF' : '#64748B',
                opacity: permission === 'denied' ? 0.5 : 1,
                borderRadius: 24, transition: 'background 0.15s'
              }} />
              <span style={{
                position: 'absolute', height: 18, width: 18, left: prefs?.push_enabled ? 22 : 4, bottom: 3,
                background: '#fff', borderRadius: '50%', transition: 'left 0.15s'
              }} />
            </label>
          }
        />
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            onClick={handleTest}
            disabled={busy || !prefs?.push_enabled}
            style={{
              background: '#635BFF', color: '#fff', border: 'none', padding: '8px 14px',
              borderRadius: 8, fontSize: 13, fontWeight: 600,
              cursor: (busy || !prefs?.push_enabled) ? 'not-allowed' : 'pointer',
              opacity: (busy || !prefs?.push_enabled) ? 0.5 : 1
            }}
          >
            Send test push
          </button>
          {testStatus && <span style={{ marginLeft: 12, fontSize: 13, color: '#4B5563' }}>{testStatus}</span>}
        </div>
      </Section>

      {prefs?.stores && prefs.stores.length >= 2 && (
        <Section title={t('notifications:pushStores.title')}>
          <div style={{ fontSize: 12, color: '#4B5563', marginBottom: 4 }}>{t('notifications:pushStores.desc')}</div>
          {prefs.stores.map(store => (
            <Row
              key={store.id}
              label={store.name}
              right={
                <input
                  type="checkbox"
                  data-testid={`push-store-${store.id}`}
                  checked={store.on}
                  onChange={(e) => handleStoreToggle(store.id, e.target.checked)}
                  disabled={!prefs.push_enabled}
                  style={{ width: 18, height: 18, accentColor: '#635BFF' }}
                />
              }
            />
          ))}
          {storeError && <div style={{ fontSize: 13, color: '#EF4444', marginTop: 8 }}>{storeError}</div>}
        </Section>
      )}

      <Section title={t('notifications:ui.push.muted')}>
        <Row
          label={t('notifications:ui.push.suppress')}
          desc="In-app alerts and sound continue; only OS-level push is paused."
          right={
            <input
              type="checkbox"
              checked={!!prefs?.muted_hours?.enabled}
              onChange={(e) => handleMutedChange({ enabled: e.target.checked })}
              disabled={!prefs?.push_enabled}
              style={{ width: 18, height: 18, accentColor: '#635BFF' }}
            />
          }
        />
        {prefs?.muted_hours?.enabled && (
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 12 }}>
            <label style={{ fontSize: 13, color: '#4B5563' }}>{t('common:time.from')}</label>
            <select
              value={prefs.muted_hours.start}
              onChange={(e) => handleMutedChange({ start: parseInt(e.target.value, 10) })}
              style={{ padding: '6px 10px', border: '1px solid #C7CED6', borderRadius: 6 }}
            >
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </select>
            <label style={{ fontSize: 13, color: '#4B5563' }}>{t('common:time.to')}</label>
            <select
              value={prefs.muted_hours.end}
              onChange={(e) => handleMutedChange({ end: parseInt(e.target.value, 10) })}
              style={{ padding: '6px 10px', border: '1px solid #C7CED6', borderRadius: 6 }}
            >
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </select>
          </div>
        )}
      </Section>
    </div>
  );
};

export default PushPreferencesCard;
