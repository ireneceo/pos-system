import React, { useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import { initOfflineOrderFlush } from '../utils/offlineOrderQueue';
import { hasKioskToken, verifyKioskRegistration } from '../utils/kioskDevice';
import { MobileOrderProvider } from './contexts/MobileOrderContext';
import { CustomerProvider } from '../contexts/CustomerContext';
import { StaffProvider } from '../contexts/StaffContext';
import OrderTypePage from './pages/OrderTypePage';
import NoStorePage from './pages/NoStorePage';
import MenuPage from './pages/MenuPage';
import { isMenuBoardMode } from './utils/kioskMode';
import ItemDetailPage from './pages/ItemDetailPage';
import CartPage from './pages/CartPage';
import PaymentPage from './pages/PaymentPage';
import QRPaymentPage from './pages/QRPaymentPage';
import BankTransferPage from './pages/BankTransferPage';
import OnlinePaymentPage from './pages/OnlinePaymentPage';
import OrderTrackingPage from './pages/OrderTrackingPage';
import OrdersPage from './pages/OrdersPage';
import AccountPage from './pages/AccountPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import ReservationPage from './pages/ReservationPage';
import ReservationsListPage from './pages/ReservationsListPage';
import ReservationDetailPage from './pages/ReservationDetailPage';

const MobileApp: React.FC = () => {
  // #9 오프라인 주문 큐 — 앱 진입 시 1회, online 복귀/주기 flush 등록(끊긴 중 큐잉된 주문 자동 전송).
  useEffect(() => { initOfflineOrderFlush(); }, []);
  // 등록된 키오스크 — 시작할 때 등록이 살아 있는지 1회 확인(해제됐으면 직원 로그인 화면으로 간다)
  useEffect(() => { if (hasKioskToken()) verifyKioskRegistration(); }, []);
  return (
    <CustomerProvider>
      <StaffProvider>
        <MobileOrderProvider>
      <Routes>
        {/* 매장 이름 없는 주소(/mobile) — 빈 화면 대신 QR 안내 */}
        <Route path="/" element={<NoStorePage />} />
        {/* 메뉴판 모드(?menu=1)는 «주문 유형 고르기» 관문을 지나지 않는다 — 주문이 없는 화면이라
            물어볼 것이 없다(2026-09-10 Irene). 새 경로를 만들지 않고 첫 화면만 바꾼다. */}
        <Route path="/:slug" element={isMenuBoardMode() ? <MenuPage /> : <OrderTypePage />} />
        <Route path="/:slug/order-type" element={<OrderTypePage />} />
        <Route path="/:slug/menu" element={<MenuPage />} />
        <Route path="/:slug/item/:itemId" element={<ItemDetailPage />} />
        <Route path="/:slug/cart" element={<CartPage />} />
        <Route path="/:slug/payment" element={<PaymentPage />} />
        <Route path="/:slug/payment/qr" element={<QRPaymentPage />} />
        <Route path="/:slug/payment/bank-transfer" element={<BankTransferPage />} />
        <Route path="/:slug/payment/online" element={<OnlinePaymentPage />} />
        <Route path="/:slug/order/:orderId" element={<OrderTrackingPage />} />
        <Route path="/:slug/orders" element={<OrdersPage />} />
        <Route path="/:slug/account" element={<AccountPage />} />
        <Route path="/:slug/login" element={<LoginPage />} />
        <Route path="/:slug/register" element={<RegisterPage />} />
        <Route path="/:slug/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/:slug/reset-password" element={<ResetPasswordPage />} />
        <Route path="/:slug/reservation" element={<ReservationPage />} />
        <Route path="/:slug/reservations" element={<ReservationsListPage />} />
        <Route path="/:slug/reservations/:id" element={<ReservationDetailPage />} />
      </Routes>
        </MobileOrderProvider>
      </StaffProvider>
    </CustomerProvider>
  );
};

export default MobileApp;