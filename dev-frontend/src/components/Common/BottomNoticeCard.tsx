import React, { useLayoutEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { noticeBottom, noticeCardHidden, watchBottom, NOTICE_GAP } from '../../utils/bottomNotice';

const RIGHT = 16;
const MAX_WIDTH = 360;

/** 우측 하단 안내 카드의 겉 상자 — 앱 설치(PwaInstallBanner)·새 버전(NativeAppUpdateBanner)이 같이 쓴다. 바닥 단추 줄 위로 비켜난다. */
const BottomNoticeCard: React.FC<React.HTMLAttributes<HTMLDivElement> & { border?: string }> = ({ border = '1px solid #C7CED6', children, ...rest }) => {
  const { pathname } = useLocation();
  const [bottom, setBottom] = useState(NOTICE_GAP);
  const [hidden, setHidden] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      setBottom(noticeBottom(pathname, { left: window.innerWidth - RIGHT - MAX_WIDTH, right: window.innerWidth - RIGHT }));
      setHidden(noticeCardHidden());
    };
    measure();
    return watchBottom(measure);
  }, [pathname]);
  return (
    <div
      {...rest}
      data-bottom-notice
      style={{
        display: hidden ? 'none' : undefined,
        position: 'fixed',
        bottom,
        right: RIGHT,
        maxWidth: MAX_WIDTH,
        // 2026-09-27 F3 — 9000 이면 모달(dim·창) 위로 떠 버튼을 가렸다. 모달보다 아래, 화면 내용보다 위.
        zIndex: 900,
        background: '#fff',
        borderRadius: 12,
        boxShadow: '0 10px 30px rgba(10,37,64,0.15)',
        border,
        padding: 16,
      }}
    >
      {children}
    </div>
  );
};

export default BottomNoticeCard;
