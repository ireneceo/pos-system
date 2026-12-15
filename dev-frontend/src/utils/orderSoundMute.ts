// 새 주문(받는) 알림음 — 이 기기 스위치 하나 (2026-12-15 Irene «라이브오더나 포스에서 사운드 끄면 같이 꺼지게 해 … 꺼도 왜 나와?»)
//
// 예전엔 같은 기기 안에 스위치가 셋이었다(Live Orders `liveorders_sound_enabled` · Floor Plan `fp_ready_audio` ·
// 전역/POS Terminal `sound_enabled`). 한 곳에서 꺼도 다른 화면(특히 POS Terminal)에선 3초마다 계속 울렸다.
// 이제 `sound_enabled` 하나가 진실이다 — MainLayout(🔒 보호파일, 무수정)이 매 알림마다 이 값을 읽는다.
// 옛 Live Orders 끔(`liveorders_sound_enabled=false`)은 이어받는다.
//
// 이 스위치 밖(따로 둠): KDS 주방 소리 · 서빙 준비완료 소리(fp_ready_audio) · 공급업체 받은 발주 소리.
import { useEffect, useState } from 'react';

const KEY = 'sound_enabled';
const LEGACY_LIVE_KEY = 'liveorders_sound_enabled';
const EVENT = 'order-sound-mute-changed';

export function isOrderSoundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'false' && localStorage.getItem(LEGACY_LIVE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setOrderSoundOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, String(on));
    localStorage.setItem(LEGACY_LIVE_KEY, String(on));
  } catch { /* private mode */ }
  if (!on) {
    import('./notificationSound').then(({ stopRepeatingSound }) => stopRepeatingSound()).catch(() => { /* ignore */ });
  }
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* ignore */ }
}

/** 같은 탭의 다른 화면·다른 탭 변경까지 따라가는 현재 값. */
export function useOrderSoundOn(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => isOrderSoundOn());
  useEffect(() => {
    const sync = () => setOn(isOrderSoundOn());
    const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === KEY || e.key === LEGACY_LIVE_KEY) sync(); };
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', onStorage); };
  }, []);
  return [on, setOrderSoundOn];
}
