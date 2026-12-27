/**
 * printDiagnostics.ts — client-side pieces of the Print Self-Diagnose system.
 *
 * Design: docs/PRINT_SELF_DIAGNOSE_DESIGN.md.
 *
 * 🔒 Strictly READ-ONLY with respect to the print pipeline:
 *   - Reads localStorage / printer settings / window.__NATIVE_PRINT / qz.websocket.isActive().
 *   - Never opens a QZ websocket, never reshuffles printers, never touches the
 *     protected print files. The only outbound calls are the device-report POST
 *     (a passive snapshot) and, on explicit user action, runQZDiagnostic() /
 *     the existing test-print functions — all already exported by billPrint.js.
 *
 * This module is framework-free so both PrintDeviceReporter (App.tsx) and the
 * Settings self-diagnose panel can share it.
 */
import {
  getPrinterSettings,
  getPrinterMode,
  getActiveWorkstationId,
  getActiveBillPrinter,
  runQZDiagnostic,
} from './billPrint';
import { getAuthToken } from './auth';

// ─── Shared check shape (mirrors backend §2-3; title/cause/guide are i18n keys) ───
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'unknown' | 'na';
export type CheckSeverity = 'critical' | 'major' | 'minor';
export interface DiagCheck {
  id: string;
  scope: 'server' | 'device';
  domain: 'print';
  status: CheckStatus;
  severity: CheckSeverity;
  title: string;              // i18n key
  cause: string | null;       // i18n key (interpolated with evidence)
  guide: string[];            // i18n keys
  fix: { type: 'api' | 'navigate' | 'test-print'; action: string; label: string } | null;
  evidence: Record<string, any>;
}

export type Platform = 'windows-app' | 'android-app' | 'web-qz' | 'web-rawbt' | 'web';

// ─── Stable per-device id (localStorage, never leaves this browser) ───
const DEVICE_ID_KEY = 'print_device_id';
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : 'dev-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'dev-ephemeral';
  }
}

function nativeBridge(): any {
  return (typeof window !== 'undefined') ? (window as any).__NATIVE_PRINT : null;
}

export function detectPlatform(): Platform {
  const np = nativeBridge();
  if (np) {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    return /Android/i.test(ua) ? 'android-app' : 'windows-app';
  }
  const mode = (() => { try { return getPrinterMode(); } catch { return null; } })();
  if (mode === 'rawbt') return 'web-rawbt';
  if (mode === 'qztray') return 'web-qz';
  return 'web';
}

/**
 * Android native Bluetooth permission state (read-only). Returns one of
 * 'granted' | 'not_needed' | 'denied' | 'denied_forever', or null when it cannot
 * be read / is not applicable. Reads __NATIVE_PRINT_SETUP.getState() (Android-only
 * surface) with a diagnostics() fallback — never requests the permission here.
 */
async function readBtPermission(): Promise<string | null> {
  try {
    const setup = (window as any).__NATIVE_PRINT_SETUP;
    if (setup?.getState) {
      const st = await setup.getState();
      if (st && typeof st.btPermission === 'string') return st.btPermission;
    }
    const np = nativeBridge();
    if (np?.diagnostics) {
      const d = await np.diagnostics();
      if (d && typeof d.btPermission === 'string') return d.btPermission;
    }
  } catch { /* ignore */ }
  return null;
}

/**
 * Names registered on this Android tablet as network (Wi-Fi/LAN) printers, or null
 * when the setup surface cannot be read. Read-only (__NATIVE_PRINT_SETUP.getState()).
 */
async function readAndroidNetNames(): Promise<string[] | null> {
  try {
    const setup = (window as any).__NATIVE_PRINT_SETUP;
    if (!setup?.getState) return null;
    const st = await setup.getState();
    if (!st || st.error || !Array.isArray(st.net)) return null;
    return st.net.map((p: any) => String(p?.name || '')).filter(Boolean);
  } catch { return null; }
}

/** websocket.isActive() — a passive read. Never connects. */
export function readQzActive(): boolean | null {
  try {
    const qz = (window as any).qz;
    if (qz?.websocket?.isActive) return !!qz.websocket.isActive();
  } catch { /* ignore */ }
  return null;
}

/** Is THIS device configured to auto-print (workstation-aware where possible)? */
export function readIsAutoPrint(): boolean {
  try {
    const ps: any = getPrinterSettings() || {};
    const wsId = (() => { try { return getActiveWorkstationId(); } catch { return null; } })();
    if (wsId && Array.isArray(ps.workstations)) {
      const ws = ps.workstations.find((w: any) => String(w?.id) === String(wsId));
      if (ws?.kitchenPrinter) return !!(ws.kitchenPrinter.enabled && ws.kitchenPrinter.autoPrint);
    }
    const kp = ps.kitchenPrinter || {};
    if (kp.enabled && kp.autoPrint) return true;
    const bill = (() => { try { return getActiveBillPrinter(); } catch { return null; } })();
    return !!(bill && bill.enabled && bill.autoPrint);
  } catch {
    return false;
  }
}

function platformLabel(platform: Platform): string {
  switch (platform) {
    case 'windows-app': return 'Windows app';
    case 'android-app': return 'Android app';
    case 'web-qz': return 'Browser + QZ Tray';
    case 'web-rawbt': return 'Browser + RawBT';
    default: return 'Browser';
  }
}

/** Human label for this device, e.g. "POS1 (Windows app)". Best-effort, read-only. */
export function buildDeviceLabel(platform: Platform): string {
  let station: string | null = null;
  try {
    const wsId = getActiveWorkstationId();
    if (wsId) {
      const ps: any = getPrinterSettings() || {};
      const ws = Array.isArray(ps.workstations) ? ps.workstations.find((w: any) => String(w?.id) === String(wsId)) : null;
      station = ws?.name || String(wsId);
    }
  } catch { /* ignore */ }
  const pl = platformLabel(platform);
  return station ? `${station} (${pl})` : pl;
}

/** Assemble the passive device-report payload. Reads only — no side effects. */
export function buildDeviceReport(isDiag = false): Record<string, any> {
  const platform = detectPlatform();
  const np = nativeBridge();
  let ps: any = {};
  try { ps = getPrinterSettings() || {}; } catch { /* ignore */ }
  const bill = ps.billPrinter || {};
  const kp = ps.kitchenPrinter || {};
  const stationPrinters = ps.kitchenStationPrinters || {};
  return {
    device_id: getDeviceId(),
    workstation_id: (() => { try { return getActiveWorkstationId() || null; } catch { return null; } })(),
    label: buildDeviceLabel(platform),
    platform,
    app_version: np ? String(np.version || '') : null,
    printer_mode: (() => { try { return getPrinterMode(); } catch { return null; } })(),
    is_auto_print: readIsAutoPrint(),
    qz_active: readQzActive(),
    is_diag: isDiag,
    snapshot: {
      billPrinter: { method: bill.method, name: bill.address || bill.name, enabled: !!bill.enabled },
      kitchenPrinter: { method: kp.method, name: kp.address || kp.name, enabled: !!kp.enabled, autoPrint: !!kp.autoPrint },
      stations: Object.keys(stationPrinters).length,
      hasNativeBridge: !!np,
    },
  };
}

/** Fire-and-forget POST of the device snapshot. Failure is harmless. */
export async function postDeviceReport(isDiag = false): Promise<void> {
  try {
    const token = getAuthToken();
    if (!token) return;
    const res = await fetch('/api/print-diagnostics/device-report', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildDeviceReport(isDiag)),
    });
    // 답 내용을 끝까지 읽어야 브라우저가 이 요청을 «끝남» 으로 본다. 안 읽으면 계속 «진행 중» 으로 남아
    //   화면 일괄 검사(networkidle)가 20초를 채우고 실패했다(2026-12-27 배포 막힘).
    await res.text();
  } catch { /* fire-and-forget */ }
}

// ─── Device-side checks (D1..D8) — run only when the user presses "Run full check" ───

function chk(id: string, status: CheckStatus, opts: Partial<DiagCheck> = {}): DiagCheck {
  return {
    id, scope: 'device', domain: 'print', status,
    severity: opts.severity || 'minor',
    title: opts.title || `diag.check.${id}.title`,
    cause: opts.cause ?? null,
    guide: opts.guide || [],
    fix: opts.fix || null,
    evidence: opts.evidence || {},
  };
}

/**
 * Collect all configured printer names (bill + kitchen master + stations) so we
 * can 1:1 compare against the OS/QZ printer list (D3 — the #1 fake-green cause).
 */
function configuredPrinterNames(ps: any): string[] {
  const names = new Set<string>();
  const add = (p: any) => {
    if (!p || !p.enabled) return;
    const n = p.address || p.name;
    // Only NAMED printers can be matched against a list; LAN IPs / OS default cannot.
    if (n && typeof n === 'string' && !/^\d{1,3}(\.\d{1,3}){3}/.test(n)) names.add(n);
  };
  add(ps.billPrinter);
  add(ps.kitchenPrinter);
  Object.values(ps.kitchenStationPrinters || {}).forEach(add);
  return Array.from(names);
}

/**
 * Run the device-side diagnostic. Reuses runQZDiagnostic() (which itself branches
 * to the native bridge) — no new connection logic here.
 */
export async function runDeviceChecks(): Promise<DiagCheck[]> {
  const checks: DiagCheck[] = [];
  const platform = detectPlatform();
  const np = nativeBridge();
  let ps: any = {};
  try { ps = getPrinterSettings() || {}; } catch { /* ignore */ }

  const isAuto = readIsAutoPrint();

  // D1 role_identity — always first, to fix expectations.
  checks.push(chk('role_identity', isAuto ? 'pass' : 'na', {
    severity: 'minor',
    title: 'diag.check.role_identity.title',
    cause: isAuto ? 'diag.check.role_identity.printerCause' : 'diag.check.role_identity.displayCause',
    evidence: { platform, isAutoPrint: isAuto, label: buildDeviceLabel(platform) },
  }));

  // RawBT: sending is a fire-and-forget Android intent with no return value —
  // there is nothing to probe. Be honest: unknown + test print.
  if (platform === 'web-rawbt') {
    checks.push(chk('bridge_or_qz', 'unknown', {
      severity: 'major',
      cause: 'diag.check.bridge_or_qz.rawbtUnknown',
      guide: ['diag.check.bridge_or_qz.guide'],
      evidence: { platform },
    }));
    checks.push(...settingsAndFormatChecks(ps, platform));
    checks.push(testPrintCheck());
    return checks;
  }

  // D2 bridge_or_qz — reuse the existing 5-step probe (native branch included).
  let diag: any = null;
  try {
    diag = await runQZDiagnostic();
  } catch (e: any) {
    diag = { ok: false, steps: [], summary: { lastError: String(e?.message || e) } };
  }
  const bridgeOk = !!diag?.ok;
  checks.push(chk('bridge_or_qz', bridgeOk ? 'pass' : 'fail', {
    severity: 'critical',
    cause: bridgeOk ? null : (np ? 'diag.check.bridge_or_qz.nativeFail' : 'diag.check.bridge_or_qz.qzFail'),
    // The app has no separate print app to install — tell it to restart/update the app instead.
    guide: bridgeOk ? [] : [np ? 'diag.check.bridge_or_qz.guideNative' : 'diag.check.bridge_or_qz.guide'],
    evidence: {
      platform,
      qzVersion: diag?.summary?.qzVersion || null,
      lastError: diag?.summary?.lastError || null,
      steps: (diag?.steps || []).map((s: any) => ({ key: s.key, status: s.status, detail: s.detail })),
    },
  }));

  // D3 printers_visible — configured NAMED printers must appear in the detected list.
  const detected: string[] = (() => {
    const step = (diag?.steps || []).find((s: any) => s.key === 'printers');
    // The native bridge reports an empty list as status 'failed' + detail "none found" — that is no printer, not a printer named "none found".
    if (np && step?.status === 'failed') return [];
    if (step?.detail && typeof step.detail === 'string') {
      return step.detail.split(',').map((x: string) => x.trim()).filter(Boolean);
    }
    return [];
  })();
  const wanted = configuredPrinterNames(ps);
  // Android: the list is this tablet's own registry (Wi-Fi/LAN names + paired Bluetooth),
  // so an empty list is real, and the fix is "add it on this tablet", not "check the cable".
  const visibleGuide = platform === 'android-app' ? 'diag.check.printers_visible.guideAndroid' : 'diag.check.printers_visible.guide';
  if (wanted.length === 0) {
    checks.push(chk('printers_visible', 'na', { evidence: { wanted, detected } }));
  } else if (detected.length === 0 && platform === 'android-app' && bridgeOk) {
    checks.push(chk('printers_visible', 'fail', {
      severity: 'critical',
      cause: 'diag.check.printers_visible.noneAndroid',
      guide: [visibleGuide],
      evidence: { wanted, detected, missingList: wanted.join(', ') },
    }));
  } else if (detected.length === 0) {
    // Could not read the list (e.g. bridge failed) — don't fake green.
    checks.push(chk('printers_visible', 'unknown', {
      severity: 'major',
      cause: 'diag.check.printers_visible.noList',
      guide: ['diag.check.printers_visible.guide'],
      evidence: { wanted, detected },
    }));
  } else {
    const missing = wanted.filter(n => !detected.includes(n));
    checks.push(chk('printers_visible', missing.length ? 'fail' : 'pass', {
      severity: 'critical',
      cause: missing.length ? 'diag.check.printers_visible.missing' : null,
      guide: missing.length ? [visibleGuide] : [],
      evidence: { wanted, detected, missing, missingList: missing.join(', ') },
    }));
  }

  // D4 cert_trusted — QZ only (native has no handshake). Reads the existing probe.
  if (!np && platform === 'web-qz') {
    const certStep = (diag?.steps || []).find((s: any) => s.key === 'cert' || s.key === 'trust' || s.key === 'sign');
    const summaryTrust = diag?.summary?.certHandshake;
    const trusted = bridgeOk && (summaryTrust === 'ok' || summaryTrust === 'trusted' || (certStep && certStep.status === 'ok') || summaryTrust === 'n/a');
    checks.push(chk('cert_trusted', bridgeOk ? (trusted ? 'pass' : 'warn') : 'na', {
      severity: 'major',
      cause: trusted || !bridgeOk ? null : 'diag.check.cert_trusted.fail',
      guide: trusted || !bridgeOk ? [] : ['diag.check.cert_trusted.guide'],
      evidence: { certHandshake: summaryTrust ?? null },
    }));
  }

  // D7 bt_permission — Android native only. Bluetooth printing needs the runtime
  // permission (Android 12+). Honest states: granted/not_needed → pass, denied →
  // warn (can re-prompt), denied_forever → fail (must enable in OS settings).
  // 2026-11-04 Irene «전체 테스트하면 왜 굳이 블루투스 문제 있는 거 안내와?» — only when a printer
  // this shop chose could be Bluetooth: a chosen name that is not a registered Wi-Fi/LAN printer
  // (IP addresses are never Bluetooth). All-Wi-Fi / nothing chosen → no Bluetooth line at all.
  // If the registry cannot be read we keep the check (don't hide a possible cause).
  const androidNet = platform === 'android-app' ? await readAndroidNetNames() : null;
  const btCandidates = androidNet
    ? wanted.filter((n) => !androidNet.some((x) => x.toLowerCase() === n.toLowerCase()))
    : wanted;
  if (platform === 'android-app' && btCandidates.length > 0) {
    const bt = await readBtPermission();
    if (bt === 'granted' || bt === 'not_needed') {
      checks.push(chk('bt_permission', 'pass', { evidence: { state: bt } }));
    } else if (bt === 'denied') {
      checks.push(chk('bt_permission', 'warn', {
        severity: 'major',
        cause: 'diag.check.bt_permission.denied',
        guide: ['diag.check.bt_permission.guide'],
        evidence: { state: bt, btList: btCandidates.join(', ') },
      }));
    } else if (bt === 'denied_forever') {
      checks.push(chk('bt_permission', 'fail', {
        severity: 'major',
        cause: 'diag.check.bt_permission.deniedForever',
        guide: ['diag.check.bt_permission.guideSettings'],
        evidence: { state: bt, btList: btCandidates.join(', ') },
      }));
    } else {
      checks.push(chk('bt_permission', 'unknown', {
        cause: 'diag.check.bt_permission.unknown',
        evidence: { state: bt },
      }));
    }
  }

  checks.push(...settingsAndFormatChecks(ps, platform));
  checks.push(testPrintCheck());
  return checks;
}

/** D5 settings_sync + D6 print_format_fit — pure reads, no network. */
function settingsAndFormatChecks(ps: any, platform: Platform): DiagCheck[] {
  const out: DiagCheck[] = [];

  // D5 settings_sync — localStorage printerSettings vs (best-effort) its own persisted copy.
  // We compare the live in-memory settings against the raw localStorage string to
  // catch a drifted/emptied cache (the printer-settings-wipe family).
  let drift = false;
  try {
    const raw = localStorage.getItem('printerSettings');
    if (raw) {
      const cached = JSON.parse(raw);
      const liveHasKitchen = !!(ps.kitchenPrinter && (ps.kitchenPrinter.address || ps.kitchenPrinter.name));
      const cachedHasKitchen = !!(cached.kitchenPrinter && (cached.kitchenPrinter.address || cached.kitchenPrinter.name));
      drift = liveHasKitchen !== cachedHasKitchen;
    }
  } catch { /* ignore */ }
  out.push(chk('settings_sync', drift ? 'warn' : 'pass', {
    severity: 'major',
    cause: drift ? 'diag.check.settings_sync.drift' : null,
    guide: drift ? ['diag.check.settings_sync.guide'] : [],
    evidence: {},
  }));

  // D6 print_format_fit — informational guidance about blank-paper (withmin) class.
  if (platform === 'windows-app' || platform === 'web-qz' || platform === 'android-app') {
    let fmt = 'auto';
    try { fmt = (ps && ps.printFormat) || 'auto'; } catch { /* ignore */ }
    out.push(chk('print_format_fit', 'unknown', {
      severity: 'minor',
      cause: 'diag.check.print_format_fit.info',
      guide: ['diag.check.print_format_fit.guide'],
      evidence: { format: fmt },
    }));
  }
  return out;
}

/** D8 test_print — a manual, user-driven check. Status stays unknown until they answer. */
function testPrintCheck(): DiagCheck {
  return chk('test_print', 'unknown', {
    severity: 'minor',
    cause: 'diag.check.test_print.prompt',
    fix: { type: 'test-print', action: 'test_print', label: 'diag.fix.test_print' },
    evidence: {},
  });
}

// ─── Printer-setup guide: which device is this? (2026-11-08 Fable design
//     .claude/fable-design-20261108-printer-setup-guide.md D1) ───
// Guide text only — never affects printer_settings or the print path. Unlike
// detectPlatform() (print mode), this reports the physical device + app shell.
export type SetupDevice = 'android-app' | 'windows-app' | 'pc-browser' | 'android-browser' | 'ipad-browser';
export type SetupOs = 'windows' | 'mac' | 'linux' | 'android' | 'ios' | 'other';
export const SETUP_DEVICE_KEY = 'printer_setup_device';
const BROWSER_DEVICES: SetupDevice[] = ['pc-browser', 'android-browser', 'ipad-browser'];

export function detectSetupDevice(): { device: SetupDevice; detected: SetupDevice; os: SetupOs; standalone: boolean; overridable: boolean } {
  const w: any = typeof window !== 'undefined' ? window : {};
  const nav: any = typeof navigator !== 'undefined' ? navigator : {};
  const ua: string = String(nav.userAgent || '');
  let standalone = false;
  try {
    standalone = !!(w.matchMedia && w.matchMedia('(display-mode: standalone)').matches) || nav.standalone === true;
  } catch { /* ignore */ }
  if (w.__NATIVE_PRINT_SETUP) return { device: 'android-app', detected: 'android-app', os: 'android', standalone: false, overridable: false };
  if (w.__NATIVE_PRINT) return { device: 'windows-app', detected: 'windows-app', os: 'windows', standalone: false, overridable: false };
  let detected: SetupDevice = 'pc-browser';
  let os: SetupOs = 'other';
  if (/Android/i.test(ua)) { detected = 'android-browser'; os = 'android'; }
  else if (/iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(nav.maxTouchPoints || 0) > 1)) { detected = 'ipad-browser'; os = 'ios'; }
  else if (/Windows/i.test(ua)) os = 'windows';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'mac';
  else if (/Linux|X11|CrOS/i.test(ua)) os = 'linux';
  let device: SetupDevice = detected;
  try {
    const v = localStorage.getItem(SETUP_DEVICE_KEY) as SetupDevice | null;
    // 골라 둔 값은 판정이 틀릴 수 있는 기기(데스크톱 모드 안드로이드=Linux, 아이패드=Mac+터치)에서만 쓴다.
    // 터치 없는 Mac·Windows 는 안드로이드·아이패드일 수 없으므로 옛 선택을 버린다
    // (2026-11-17 Irene 맥 크롬에서 «안드로이드 태블릿 · 웹브라우저» 로 보임 — 예전에 고른 값이 영구히 남았던 것).
    const impossible = (os === 'mac' || os === 'windows') && v !== 'pc-browser';
    if (v && impossible) localStorage.removeItem(SETUP_DEVICE_KEY);
    else if (v && BROWSER_DEVICES.includes(v)) device = v;
  } catch { /* ignore */ }
  // 터치 없는 Mac·Windows 는 고르기 칸을 숨긴다(골라도 위에서 버려짐)
  return { device, detected, os, standalone, overridable: !(os === 'mac' || os === 'windows') };
}
