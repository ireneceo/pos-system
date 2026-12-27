import React, { useEffect, useRef } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { ModalWarning } from './Modal';

/**
 * 긴 글자 칸 · 저장 실패 안내 — 공용 (2026-12-27 브랜드 상품 이름 · 직원 추가 창도 이것을 쓴다)
 *
 *  <CharsLeft value max />     칸 아래 «남은 글자 수». 넘으면 빨강 «N자 넘음».
 *  <FormSaveError message />   저장 단추 **바로 위**에 두는 실패 안내 — 뜨면 화면 안으로 들어온다.
 *  fieldTooLongText(t, …)      «너무 깁니다 · N자 줄이세요» 한 문장(4개 언어).
 *
 * maxLength 로 자르지 않는다 — 붙여 넣은 글이 말없이 잘리면 틀린 이름이 저장된다. 넘친 채로 보여 주고 저장에서 막는다.
 * 제한 숫자 = DB 칸 길이. 서버 짝: dev-backend/utils/fieldLimits.js (400 FIELD_TOO_LONG).
 */
/** DB VARCHAR(n) 과 같은 셈 — 이모지 1개 = 1자, 앞뒤 빈칸은 저장 때 빠진다 */
export const charLength = (value: string): number => Array.from((value || '').trim()).length;

export const fieldTooLongText = (t: any, label: string, max: number, length: number): string =>
  t('common:fieldLimit.tooLong', {
    defaultValue: '{{label}} is too long. Make it {{over}} characters shorter (limit {{max}}).',
    label, max, over: length - max,
  }) as string;

const Hint = styled.div<{ $over: boolean }>`
  margin-top: 4px;
  font-size: 12px;
  text-align: right;
  color: ${({ $over }) => ($over ? '#DC2626' : 'var(--pos-text-muted, #6B7280)')};
  font-weight: ${({ $over }) => ($over ? 600 : 400)};
`;

export const CharsLeft: React.FC<{ value: string; max: number; id?: string }> = ({ value, max, id }) => {
  const { t } = useTranslation('common');
  const left = max - charLength(value);
  return (
    <Hint $over={left < 0} id={id} data-chars-left={left}>
      {left < 0
        ? t('common:fieldLimit.over', { defaultValue: '{{n}} characters over the limit', n: -left })
        : t('common:fieldLimit.left', { defaultValue: '{{n}} characters left', n: left })}
    </Hint>
  );
};

const Box = styled(ModalWarning)`
  margin: 0 0 12px;
  text-align: left;
  overflow-wrap: anywhere;
`;

export const FormSaveError: React.FC<{ message?: string | null }> = ({ message }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 안내와 그 아래 단추가 같이 보이게 — 둘을 감싼 칸을 화면 안으로
    if (message) ref.current?.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [message]);
  if (!message) return null;
  return <Box ref={ref} role="alert" data-form-save-error>{message}</Box>;
};

export default FormSaveError;
