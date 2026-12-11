/**
 * 안드로이드 앱 알림을 눌렀을 때 그 화면으로 — .claude/fable-design-20261211-android-fcm-push.md D6
 * - 앱(Capacitor) 안일 때만 동작. 브릿지(window.__NATIVE_PUSH)가 늦게 끼워지므로 최대 10초 기다린다.
 * - 같은 사이트 경로(«/» 로 시작 · «//» 아님)만 화면 안 이동(navigate). 그 밖은 앱만 앞으로(아무것도 안 함).
 * - ⛔ 전체 새로고침(location.href) 금지 — 계산대 태블릿에서 인쇄 폴러가 도는 화면을 다시 띄우게 된다.
 * - 토큰이 바뀌면 지금 계정으로 옮기는 감시도 여기서 한 번 건다(services/push.ts watchNativeTokenChanges).
 * Router 안에 둔다(App.tsx · NotificationToaster 옆). 그리는 것 없음.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { isInNativeApp, waitNativePush, watchNativeTokenChanges } from '../../services/push';

let openWatchOn = false;
// onOpen 은 한 번만 건다 — 다시 그려져도 가장 최근 화면의 이동 함수로 보낸다.
let currentGo: ((open: { url?: string } | null) => void) | null = null;

export function isSameSitePath(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\');
}

const NativePushOpenHandler: React.FC = () => {
  const navigate = useNavigate();
  useEffect(() => {
    if (!isInNativeApp()) return;
    let alive = true;
    const go = (open: { url?: string } | null) => {
      if (!alive || !open || !isSameSitePath(open.url)) return;
      navigate(open.url);
    };
    currentGo = go;
    waitNativePush().then((n) => {
      if (!n || !alive) return;
      watchNativeTokenChanges(n);
      go(n.takePendingOpen());
      if (!openWatchOn) {
        openWatchOn = true;
        n.onOpen((open) => { if (currentGo) currentGo(open); });
      }
    }).catch(() => {});
    return () => { alive = false; if (currentGo === go) currentGo = null; };
  }, [navigate]);
  return null;
};

export default NativePushOpenHandler;
