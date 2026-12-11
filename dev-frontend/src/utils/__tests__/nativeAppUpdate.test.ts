import { parseFeed, parseVersion, isNewer, isDismissed, writeDismiss, installedFromPlay, appDownloadTarget, PLAY_STORE_URL, isRequired, writeSnooze, isSnoozed, REQUIRED_SNOOZE_MS } from '../nativeAppUpdate';

const SHA = 'a'.repeat(64);
const feed = (o: any = {}) => parseFeed({ versionName: '0.3.1', versionCode: 4, file: 'PurplePOS-0.3.1.apk', sha256: SHA, size: 3000000, ...o })!;

describe('nativeAppUpdate', () => {
  test('parseVersion', () => {
    expect(parseVersion('0.3.1-dev')).toEqual([0, 3, 1]);
    expect(parseVersion('x')).toBeNull();
    expect(parseVersion(null)).toBeNull();
  });
  test('isNewer — semver 폴백', () => {
    expect(isNewer(feed(), { versionName: '0.2.0', versionCode: null })).toBe(true);
    expect(isNewer(feed({ versionName: '0.3.0', file: 'PurplePOS-0.3.0.apk', versionCode: 3 }), { versionName: '0.3.0', versionCode: null })).toBe(false);
    expect(isNewer(feed(), { versionName: '0.3.1-dev', versionCode: null })).toBe(false);
  });
  test('isNewer — versionCode 우선', () => {
    expect(isNewer(feed(), { versionName: '9.9.9', versionCode: 3 })).toBe(true);
    expect(isNewer(feed(), { versionName: '0.0.1', versionCode: 4 })).toBe(false);
  });
  test('isNewer — 현재 버전 모르면 true', () => {
    expect(isNewer(feed(), { versionName: null, versionCode: null })).toBe(true);
  });
  test('parseFeed — 모양 불량·정규식 불일치 null', () => {
    expect(parseFeed(null)).toBeNull();
    expect(parseFeed({ versionName: '0.3.1', file: '../evil.apk', sha256: SHA, size: 1 })).toBeNull();
    expect(parseFeed({ versionName: '0.3.1', file: 'PurplePOS-0.3.1.apk', sha256: 'zz', size: 1 })).toBeNull();
    expect(parseFeed({ versionName: '0.3.1', file: 'PurplePOS-0.3.1.apk', sha256: SHA, size: 0 })).toBeNull();
    expect(feed().versionCode).toBe(4);
  });
  // 2026-12-06 최소 버전(Fable .claude/fable-design-20261206-android-force-update.md §3-5)
  describe('최소 버전 — 꼭 업데이트', () => {
    const f10 = (min: any) => feed({ versionName: '0.4.2', versionCode: 10, file: 'PurplePOS-0.4.2.apk', minVersionCode: min });
    test('parseFeed — 칸 없음/틀림은 null, 피드는 살림', () => {
      expect(feed().minVersionCode).toBeNull();
      expect(f10('x').minVersionCode).toBeNull();
      expect(f10(0).minVersionCode).toBeNull();
      expect(f10(1.5).minVersionCode).toBeNull();
      expect(f10(10).minVersionCode).toBe(10);
    });
    test('isRequired 경계', () => {
      expect(isRequired(f10(10), { versionName: '0.3.4', versionCode: 9 })).toBe(true);   // min-1
      expect(isRequired(f10(10), { versionName: '0.3.4', versionCode: 7 })).toBe(true);
      expect(isRequired(f10(10), { versionName: '0.4.2', versionCode: 10 })).toBe(false); // = min (새것 아님)
      expect(isRequired(f10(8), { versionName: '0.4.1', versionCode: 9 })).toBe(false);  // 새것이지만 min 이상 → 일반 카드
      expect(isRequired(f10(10), { versionName: '0.3.4', versionCode: null })).toBe(false); // 못 읽음 → 일반 카드
      expect(isRequired(f10(null), { versionName: '0.3.4', versionCode: 7 })).toBe(false); // 칸 없음 → 지금과 같음
    });
    test('미루기 — 세션·2시간·같은 버전만', () => {
      sessionStorage.clear();
      expect(isSnoozed(f10(10))).toBe(false);
      writeSnooze('0.4.2');
      expect(isSnoozed(f10(10))).toBe(true);
      expect(isSnoozed(feed({ versionName: '0.4.3', versionCode: 11, file: 'PurplePOS-0.4.3.apk', minVersionCode: 11 }))).toBe(false);
      const now = Date.now();
      const spy = jest.spyOn(Date, 'now').mockReturnValue(now + REQUIRED_SNOOZE_MS + 1);
      expect(isSnoozed(f10(10))).toBe(false);
      spy.mockRestore();
      expect(localStorage.getItem('pos.native-update.snoozed')).toBeNull(); // 24시간 저장소와 섞이지 않음
    });
  });
  test('isDismissed — 같은 버전만', () => {
    localStorage.clear();
    writeDismiss('0.3.1');
    expect(isDismissed(feed())).toBe(true);
    expect(isDismissed(feed({ versionName: '0.3.2', file: 'PurplePOS-0.3.2.apk' }))).toBe(false);
  });
  // 2026-10-12 Play 등록 D3 — Play 설치본은 Play 로만, 사이드로드본은 기존 브라우저 넘김
  describe('Play 설치 출처', () => {
    afterEach(() => { delete (window as any).__PURPLE_DESKTOP; delete (window as any).__NATIVE_PRINT; });
    test('installedFromPlay — installer 가 com.android.vending 일 때만', () => {
      expect(installedFromPlay()).toBe(false);
      (window as any).__NATIVE_PRINT = { installer: null };
      expect(installedFromPlay()).toBe(false);
      (window as any).__NATIVE_PRINT = { installer: 'com.google.android.packageinstaller' };
      expect(installedFromPlay()).toBe(false);
      (window as any).__NATIVE_PRINT = { installer: 'com.android.vending' };
      expect(installedFromPlay()).toBe(true);
    });
    test('appDownloadTarget — 안드로이드 앱: Play 본 → Play 페이지, 사이드로드본 → APK 넘김', () => {
      (window as any).__PURPLE_DESKTOP = { isDesktop: true, platform: 'android' };
      (window as any).__NATIVE_PRINT = { installer: 'com.android.vending' };
      expect(appDownloadTarget()).toEqual({ kind: 'handoff', href: PLAY_STORE_URL });
      (window as any).__NATIVE_PRINT = { installer: null };
      const t = appDownloadTarget();
      expect(t.kind).toBe('handoff');
      expect(t.href).toMatch(/\/desktop\/PurplePOS\.apk$/);
    });
  });
});
