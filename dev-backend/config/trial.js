/**
 * 무료 체험 기간(일) — 여기 한 곳 (2026-12-23 Irene «권고대로» 7 → 14 · D57)
 * 새로 가입하는 계정부터. 이미 체험 중인 곳의 trial_end_date 는 바꾸지 않는다.
 * 첫 구독 청구서 기한 = 체험 끝나는 날이라 같이 움직인다.
 * 문구의 «14»(seoPages · landing.json · SEOHead · FAQ · llms)는 check-seo-pipeline 이 이 값과 대조한다.
 */
const TRIAL_PERIOD_DAYS = 14;

/** 오늘부터 체험이 끝나는 날 */
function trialEndFrom(start = new Date()) {
  const end = new Date(start);
  end.setDate(end.getDate() + TRIAL_PERIOD_DAYS);
  return end;
}

module.exports = { TRIAL_PERIOD_DAYS, trialEndFrom };
