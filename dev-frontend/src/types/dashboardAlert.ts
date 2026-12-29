import type { useTranslation } from 'react-i18next';

type Translate = ReturnType<typeof useTranslation>['t'];

/** 대시보드 «Notifications» 줄(오너·브랜드·푸드코트). 글은 저장하지 않고 그릴 때 번역한다 — 번역된 글을 저장하면
 *  화면 언어가 바뀐 뒤에도 다음 자동 갱신(약 1분)까지 옛 언어로 남는다(2026-12-29). */
export type DashboardAlert = {
  type: 'warning' | 'info' | 'success';
  title: (t: Translate) => string;
  message: (t: Translate) => string;
  link?: string;
};
