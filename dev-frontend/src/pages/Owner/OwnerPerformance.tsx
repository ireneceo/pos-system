import React from 'react';
import BrandPerformance from '../BrandGeneral/BrandPerformance';

/** 레스토랑 오너 매장 실적 — 브랜드 Performance 와 같은 화면·같은 계산(오늘·어제·자동 갱신). 따로 만들지 않는다. */
const OwnerPerformance: React.FC = () => <BrandPerformance scope="owner" />;

export default OwnerPerformance;
