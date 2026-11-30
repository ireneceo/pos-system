import React, { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { getAuthToken } from '../../utils/auth';

/**
 * In-app notification toaster.
 * - Connects to /notifications socket.io namespace with JWT auth.
 * - Listens to category-mapped events (order:new, kitchen:alert, etc.).
 * - Plays a sound on each event with 200ms debounce (prevents ping spam — PlanQ improvement).
 * - Shows up to 3 stacked toast cards in the top-right corner.
 *
 * Sound strategy: Web Audio API chime (G5 + D6) generated on first user gesture; falls back to mp3
 * if the file is bundled. iOS silent-mode applies regardless — this is OS behavior.
 */

interface ToastItem {
  id: string;
  title: string;
  body?: string;
  category: string;
  url?: string;
  // 어느 매장 알림인지 — 제목이 잘려도 보이게 한 번 더 (2026-10-22 notification-addressee §5-5)
  entityName?: string;
  createdAt: number;
}

const PING_DEBOUNCE_MS = 200;

let audioCtx: AudioContext | null = null;
let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return;
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    audioCtx = new Ctx();
    audioCtx?.resume?.().catch(() => {});
    audioUnlocked = true;
  } catch {}
}

function playChime() {
  if (!audioCtx) return;
  try {
    const now = audioCtx.currentTime;
    const note = (freq: number, start: number, duration: number) => {
      const osc = audioCtx!.createOscillator();
      const gain = audioCtx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, now + start);
      gain.gain.linearRampToValueAtTime(0.18, now + start + 0.02);
      gain.gain.linearRampToValueAtTime(0, now + start + duration);
      osc.connect(gain).connect(audioCtx!.destination);
      osc.start(now + start);
      osc.stop(now + start + duration + 0.05);
    };
    note(783.99, 0, 0.18);   // G5
    note(1174.66, 0.10, 0.22); // D6
  } catch {}
}

const NotificationToaster: React.FC = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const lastPingRef = useRef(0);
  const socketRef = useRef<Socket | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const pushToast = useCallback((item: ToastItem) => {
    setToasts(prev => [item, ...prev].slice(0, 3));
    const now = Date.now();
    if (now - lastPingRef.current > PING_DEBOUNCE_MS) {
      lastPingRef.current = now;
      playChime();
    }
    // Auto-dismiss after 8s for non-critical
    const isCritical = item.category === 'order_new' || item.category === 'kitchen_alert';
    if (!isCritical) setTimeout(() => removeToast(item.id), 8000);
  }, [removeToast]);

  useEffect(() => {
    const onGesture = () => {
      unlockAudio();
      window.removeEventListener('click', onGesture);
      window.removeEventListener('keydown', onGesture);
      window.removeEventListener('touchstart', onGesture);
    };
    window.addEventListener('click', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture);
    window.addEventListener('touchstart', onGesture, { passive: true });
    return () => {
      window.removeEventListener('click', onGesture);
      window.removeEventListener('keydown', onGesture);
      window.removeEventListener('touchstart', onGesture);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    const token = getAuthToken();
    if (!token) return;

    const sock = io('/notifications', {
      transports: ['websocket', 'polling'],
      auth: { token },
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000
    });
    socketRef.current = sock;
    // 재연결이면(첫 연결 제외) 끊긴 동안 놓친 모자 변화를 한 번 다시 읽게 한다.
    let connectedOnce = false;

    sock.on('connect', () => {
      // Auto-join user-scoped rooms based on role/identity
      sock.emit('join', {
        user_id: user.id,
        role: user.role,
        restaurant_id: user.restaurant_id,
        brand_id: user.brand_id,
        foodcourt_id: user.foodcourt_id,
        supplier_company_id: (user as any).supplier_company_id
      });
      if (connectedOnce) {
        window.dispatchEvent(new CustomEvent('context-changed', { detail: { kind: 'resync' } }));
        window.dispatchEvent(new CustomEvent('context-store-changed', { detail: { kind: 'resync' } }));
      }
      connectedOnce = true;
    });

    // 모자(컨텍스트) 상태 동기화 — 알림이 아니라 «다시 읽어라» 신호(.claude/fable-design-20261016-staff-approval-live.md §4.1).
    // 실제 반영은 듣는 쪽(AuthContext·선택 화면·직원 화면·요청 패널)이 자기 권한으로 다시 읽는다.
    sock.on('context:changed', (d: any) => {
      window.dispatchEvent(new CustomEvent('context-changed', { detail: d }));
      const kind = d?.kind;
      if (kind !== 'granted' && kind !== 'rejected' && kind !== 'revoked' && kind !== 'updated' && kind !== 'invited') return;
      const label = d?.label || '';
      // 브랜드 매니저 초대(2026-11-24)는 «직원으로» 문구가 아니라 브랜드 문구
      const liveKey = kind === 'invited' && d?.entity_type === 'brand' ? 'invitedBrand' : kind;
      pushToast({
        id: `context-${kind}-${Date.now()}`,
        title: tRef.current(`auth:context.live.${liveKey}`, { label }),
        category: 'context_change',
        url: kind === 'revoked' ? undefined : '/pos/select-context',
        createdAt: Date.now()
      });
    });
    // 매장 룸 전원이 받는다 — 토스트 없음.
    sock.on('context:store-changed', (d: any) => {
      window.dispatchEvent(new CustomEvent('context-store-changed', { detail: d }));
    });

    sock.on('notification', (data: any) => {
      pushToast({
        id: `${data.category}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: data.title,
        body: data.body,
        category: data.category,
        // 주문·예약 알림은 이동 주소를 data.url 에 싣는다(OS 알림 sw.js 와 같은 자리)
        url: data.url || data.data?.url,
        entityName: data.entity?.name || undefined,
        createdAt: Date.now()
      });
    });

    sock.on('connect_error', (err) => {
      // Auth failed → JWT likely expired. Stop reconnecting.
      if (String(err.message).toLowerCase().includes('auth')) {
        sock.io.opts.reconnection = false;
      }
    });

    return () => {
      sock.disconnect();
      socketRef.current = null;
    };
  }, [user, pushToast]);

  // Reconcile push permission state on focus
  useEffect(() => {
    const onFocus = () => {
      import('../../services/push').then(({ reconcilePermissionState }) => {
        reconcilePermissionState().catch(() => {});
      });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  if (toasts.length === 0) return null;

  return (
    <div
      data-notification-toaster=""
      style={{
        position: 'fixed',
        top: 16,
        right: 16,
        zIndex: 10000,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        maxWidth: 380
      }}
    >
      {/* 한 번에 지우기 — 주문·주방 알림은 저절로 안 닫혀 여러 장 쌓인다(2026-11-30 Irene «한번에 삭제하기가 있어야 해»). 2장 이상일 때만. */}
      {toasts.length >= 2 && (
        <button
          type="button"
          data-notification-clear-all=""
          onClick={() => setToasts([])}
          style={{
            alignSelf: 'flex-end',
            background: '#fff',
            border: '1px solid #C7CED6',
            borderRadius: 999,
            boxShadow: '0 2px 8px rgba(10,37,64,0.08)',
            color: '#0A2540',
            cursor: 'pointer',
            fontSize: 13,
            fontWeight: 600,
            minHeight: 32,
            padding: '6px 14px'
          }}
        >
          {t('common:clearAllNotifications', { count: toasts.length, defaultValue: 'Clear all ({{count}})' })}
        </button>
      )}
      {toasts.map(item => (
        <div
          key={item.id}
          style={{
            background: '#fff',
            border: '1px solid #C7CED6',
            borderLeft: '4px solid #635BFF',
            borderRadius: 10,
            boxShadow: '0 6px 20px rgba(10,37,64,0.10)',
            padding: '12px 14px',
            cursor: item.url ? 'pointer' : 'default'
          }}
          onClick={() => {
            if (item.url) window.location.href = item.url;
            removeToast(item.id);
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#0A2540', marginBottom: 2 }}>
                {item.title}
              </div>
              {item.entityName && !item.title.includes(item.entityName) && (
                <div style={{ fontSize: 12, color: '#6B7280', marginBottom: 2 }}>{item.entityName}</div>
              )}
              {item.body && (
                <div style={{ fontSize: 13, color: '#4B5563', lineHeight: 1.45 }}>
                  {item.body}
                </div>
              )}
            </div>
            <button
              type="button"
              aria-label={t('common:close')}
              onClick={(e) => { e.stopPropagation(); removeToast(item.id); }}
              style={{
                background: 'transparent', border: 'none', color: '#4B5563',
                cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: 0
              }}
            >×</button>
          </div>
        </div>
      ))}
    </div>
  );
};

export default NotificationToaster;
