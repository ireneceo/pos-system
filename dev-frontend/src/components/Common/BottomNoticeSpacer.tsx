import React, { useLayoutEffect, useState } from 'react';
import { noticeHeightAboveBar, noticeStackHeight, watchBottom } from '../../utils/bottomNotice';

/**
 * 본문 맨 끝에 두는 빈 자리 — 아래 안내(설치·새 버전 카드 · «프린터 미지정» 알림)가 떠 있는 동안만 그 높이만큼.
 * 단추가 바닥에 붙지 않고 본문 끝에 있는 화면은 끝까지 내려도 안내 밑에 깔려 눌리지 않는다(재고 실사 2026-12-29).
 * 바닥에 붙은 단추 줄이면 이것 말고 `data-bottom-bar`. 그 줄 바로 위에도 누를 것이 있으면 줄 앞에 `<BottomNoticeSpacer aboveBar />` 를 같이 둔다.
 */
const BottomNoticeSpacer: React.FC<{ aboveBar?: boolean }> = ({ aboveBar = false }) => {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setHeight(aboveBar ? noticeHeightAboveBar() : noticeStackHeight());
    measure();
    return watchBottom(measure);
  }, [aboveBar]);
  return <div aria-hidden data-testid="bottom-notice-spacer" style={{ height, flexShrink: 0 }} />;
};

export default BottomNoticeSpacer;
