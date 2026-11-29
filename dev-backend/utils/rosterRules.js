/**
 * 근무표 보드 «Shift rules» — 매장 설정 operation_settings.attendance 의 세 키 검사·정리 한 곳.
 * 설계: .claude/fable-design-20261129-roster-board.md §2-1 (Fable 2026-11-29).
 *   shift_presets [{id,label,start,end,duty}] ≤8 · meal_breaks [{from,to,minutes}] ≤3 · roster_notes 글 ≤1500자
 * 저장 경로는 기존 PUT /settings 하나(행 잠금 · attendance 칸만). 여기서는 값만 검사해 돌려준다.
 */
const crypto = require('crypto');
const W = require('./workSchedule');

const MAX_PRESETS = 8;
const MAX_BREAKS = 3;
const MAX_NOTES = 1500;

const toMin = (hhmm) => { const m = W.TIME_RE.exec(String(hhmm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const err = (code, message) => ({ error: { code, message } });

/** → { value } | { error:{code,message} } · 새 줄은 id 없이 오면 서버가 붙임 · 있던 id 는 그대로 */
function cleanPresets(input) {
  if (!Array.isArray(input)) return err('VALIDATION_ERROR', 'shift_presets must be a list');
  if (input.length > MAX_PRESETS) return err('TOO_MANY_SHIFTS', `At most ${MAX_PRESETS} named shifts`);
  const out = [];
  const seenLabel = new Set();
  const seenId = new Set();
  for (const p of input) {
    const label = String(p?.label || '').trim();
    if (label.length < 1 || label.length > 16) return err('VALIDATION_ERROR', 'Shift name must be 1–16 characters');
    const key = label.toLowerCase();
    if (seenLabel.has(key)) return err('DUPLICATE_SHIFT', `Two shifts are named "${label}"`);
    seenLabel.add(key);
    const n = W.normalizeSegments([{ start: p?.start, end: p?.end }]);
    if (n.error) return err(n.error, `Check the times of "${label}"`);
    const duty = p?.duty ? String(p.duty).trim().slice(0, 61) : '';
    if (duty.length > 60) return err('VALIDATION_ERROR', 'Before-leaving note must be 60 characters or less');
    let id = typeof p?.id === 'string' && W.SHIFT_ID_RE.test(p.id) ? p.id : null;
    while (!id || seenId.has(id)) id = 's' + crypto.randomBytes(3).toString('hex');
    seenId.add(id);
    out.push({ id, label, start: n.segments[0].start, end: n.segments[0].end, duty });
  }
  return { value: out };
}

function cleanBreaks(input) {
  if (!Array.isArray(input)) return err('VALIDATION_ERROR', 'meal_breaks must be a list');
  if (input.length > MAX_BREAKS) return err('TOO_MANY_BREAKS', `At most ${MAX_BREAKS} meal breaks`);
  const out = [];
  for (const b of input) {
    const f = toMin(b?.from); const t = toMin(b?.to); const m = Number(b?.minutes);
    if (f == null || t == null) return err('VALIDATION_ERROR', 'Meal times must be HH:MM');
    if (f >= t) return err('BREAK_RANGE', 'A meal window must end after it starts (same day)');
    if (!Number.isInteger(m) || m < 5 || m > 120) return err('VALIDATION_ERROR', 'Meal minutes must be 5–120');
    if (m > t - f) return err('BREAK_TOO_LONG', 'Meal minutes are longer than the window');
    out.push({ from: b.from, to: b.to, minutes: m });
  }
  const sorted = [...out].sort((a, b) => toMin(a.from) - toMin(b.from));
  for (let i = 1; i < sorted.length; i++) {
    if (toMin(sorted[i].from) < toMin(sorted[i - 1].to)) return err('BREAKS_OVERLAP', 'Meal windows overlap');
  }
  return { value: sorted };
}

function cleanNotes(input) {
  const v = input == null ? '' : String(input).replace(/\r\n/g, '\n');
  if (v.length > MAX_NOTES) return err('NOTES_TOO_LONG', `Store notes must be ${MAX_NOTES} characters or less`);
  return { value: v };
}

/** 구간에 근무 이름 붙이기(화면용) — 모르는 id 는 그대로 */
function decorateSegments(segments, presets) {
  const pm = new Map((presets || []).map(p => [p.id, p]));
  return (segments || []).map(s => {
    const p = s.shift ? pm.get(s.shift) : null;
    return p ? { ...s, label: p.label, duty: p.duty || '' } : s;
  });
}

/** 저장 전: 그 매장 근무 이름 목록에 없는 shift id 는 조용히 뗀다 */
function stripUnknownShift(segments, presets) {
  const ids = new Set((presets || []).map(p => p.id));
  return (segments || []).map(s => (s.shift && !ids.has(s.shift) ? { start: s.start, end: s.end } : s));
}

module.exports = { cleanPresets, cleanBreaks, cleanNotes, decorateSegments, stripUnknownShift, MAX_PRESETS, MAX_BREAKS, MAX_NOTES };
