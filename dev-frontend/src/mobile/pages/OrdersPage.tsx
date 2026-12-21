import React, { useEffect, useState } from 'react';
import styled from 'styled-components';
import { useNavigate, useParams } from 'react-router-dom';
import MobileLayout from '../components/common/MobileLayout';
import { useMobileOrder } from '../contexts/MobileOrderContext';
import { useCustomer } from '../../contexts/CustomerContext';
import { formatCurrency } from '../../utils/currency';
import { mobileFetch } from '../utils/mobileApi';
import { fetchGuestOrder } from '../utils/orderViewKey';
import { formatDateTime as tzFormatDateTime } from '../../utils/timezone';

const OrdersContainer = styled.div`
  display: flex;
  flex-direction: column;
  gap: 16px;
`;

const EmptyState = styled.div`
  text-align: center;
  padding: 48px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
`;

const EmptyTitle = styled.h3`
  font-size: 18px;
  font-weight: 600;
  color: #1F2937;
  margin: 0;
`;

const EmptyDescription = styled.p`
  font-size: 14px;
  color: #4B5563;
  margin: 0;
`;

const OrderCard = styled.div`
  background: white;
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
  cursor: pointer;
  transition: transform 0.2s, box-shadow 0.2s;
  
  &:active {
    transform: scale(0.98);
  }
`;

const OrderHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
`;

const OrderInfo = styled.div`
  flex: 1;
`;

const OrderNumber = styled.h4`
  font-size: 16px;
  font-weight: 600;
  color: #1F2937;
  margin: 0 0 4px 0;
`;

const OrderDate = styled.p`
  font-size: 14px;
  color: #4B5563;
  margin: 0;
`;

const OrderStatus = styled.div<{ status: string }>`
  padding: 4px 12px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  background: ${props => {
    switch(props.status) {
      case 'completed': return '#D1FAE5';
      case 'preparing': return '#FEF3C7';
      case 'ready': return '#DBEAFE';
      case 'cancelled': return '#FEE2E2';
      case 'rejected': return '#FEE2E2';
      case 'payment_verification_pending': return '#FEF3C7';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.status) {
      case 'completed': return '#065F46';
      case 'preparing': return '#92400E';
      case 'ready': return '#1E40AF';
      case 'cancelled': return '#991B1B';
      case 'rejected': return '#991B1B';
      case 'payment_verification_pending': return '#92400E';
      default: return '#1F2937';
    }
  }};
`;

const OrderItems = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 12px;
`;

const OrderItem = styled.div`
  font-size: 14px;
  color: #374151;
  display: flex;
  justify-content: space-between;
`;

const OrderFooter = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 12px;
  border-top: 1px solid #C7CED6;
`;

const OrderTotal = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: #1F2937;
`;

const OrderType = styled.div<{ orderType?: string }>`
  font-size: 12px;
  font-weight: 500;
  padding: 4px 8px;
  border-radius: 4px;
  display: flex;
  align-items: center;
  gap: 4px;
  background: ${props => {
    switch(props.orderType) {
      case 'dine-in':
      case 'dine_in': return '#E0E7FF';
      case 'takeaway': return '#FEF3C7';
      case 'pickup': return '#EDE9FE';
      case 'delivery': return '#D1FAE5';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.orderType) {
      case 'dine-in':
      case 'dine_in': return '#3730A3';
      case 'takeaway': return '#92400E';
      case 'pickup': return '#6D28D9';
      case 'delivery': return '#065F46';
      default: return '#1F2937';
    }
  }};
`;

const getOrderTypeLabel = (orderType: string) => {
  switch(orderType) {
    case 'dine-in':
    case 'dine_in': return 'Dine In';
    case 'takeaway': return 'Takeaway';
    case 'pickup': return 'Pre-order Pickup';
    case 'delivery': return 'Delivery';
    default: return orderType;
  }
};

const OrdersPage: React.FC = () => {
  const navigate = useNavigate();
  const { slug } = useParams<{ slug: string }>();
  const [orders, setOrders] = useState<any[]>([]);
  // 첫 로드 완료 전엔 빈 상태("No orders") 대신 로딩 표시 → "주문 없음/찾을 수 없음" 깜빡임 방지.
  // 초기 true, 첫 loadOrders 완료 후 false 로 고정(5초 폴링마다 다시 true 로 안 만듦).
  const [isLoading, setIsLoading] = useState(true);
  const { currentStore, setCurrentStore, currency } = useMobileOrder();
  const { currentCustomer } = useCustomer();

  // Load restaurant data from slug on mount
  useEffect(() => {
    const loadRestaurant = async () => {
      if (!currentStore && slug) {
        try {
          const response = await fetch(`/api/restaurants/slug/${slug}`);
          if (response.ok) {
            const result = await response.json();
            if (result.success && result.data) {
              setCurrentStore({
                id: result.data.id.toString(),
                name: result.data.name,
                slug: result.data.slug,
                description: result.data.description || '',
                logo: result.data.logo || '',
                isOpen: result.data.is_open || true,
                openingHours: result.data.opening_hours || {}
              });
            }
          }
        } catch (error) {
          console.error('Failed to load restaurant:', error);
        }
      }
    };
    loadRestaurant();
  }, [slug, currentStore, setCurrentStore]);

  useEffect(() => {
    if (currentStore) {
      loadOrders();

      // Poll for updates every 5 seconds
      const interval = setInterval(() => {
        loadOrders();
      }, 5000);

      return () => {
        clearInterval(interval);
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStore, currentCustomer]);

  const loadOrders = async () => {
    if (!currentStore) {
      console.warn('No currentStore available');
      setIsLoading(false);
      return;
    }

    try {
      // 로그인한 회원인 경우 - 고객 ID 기반으로 주문 조회 (현재 레스토랑의 주문만)
      if (currentCustomer && currentCustomer.id) {
        console.log('🔄 Loading orders for logged-in customer:', currentCustomer.id, 'restaurant:', currentStore.id);

        const response = await mobileFetch(`/api/customers/${currentCustomer.id}/orders?restaurant_id=${currentStore.id}&limit=100`);
        if (response.ok) {
          const result = await response.json();
          if (result.success && result.data) {
            console.log(`✅ Loaded ${result.data.length} orders for customer from API`);
            setOrders(result.data);
            return;
          }
        }
        console.log('ℹ️ No orders found for this customer');
        setOrders([]);
        return;
      }

      // 비회원인 경우 - localStorage 기반 (현재 세션에서 주문한 것만)
      console.log('🔄 Loading guest orders from localStorage...');

      // Get customer's order IDs from localStorage
      const customerOrderIds = JSON.parse(localStorage.getItem('customerOrderIds') || '[]');

      if (customerOrderIds.length === 0) {
        console.log('ℹ️ No orders found in localStorage');
        setOrders([]);
        return;
      }

      console.log(`📋 Found ${customerOrderIds.length} order IDs in localStorage:`, customerOrderIds);

      // Fetch each order from API
      const orderPromises = customerOrderIds.map(async (orderId: number) => {
        try {
          const response = await fetchGuestOrder(orderId);
          if (response.ok) {
            const result = await response.json();
            return result.data;
          }
          return null;
        } catch (error) {
          console.error(`Failed to load order ${orderId}:`, error);
          return null;
        }
      });

      const loadedOrders = (await Promise.all(orderPromises)).filter(order => order !== null);
      console.log(`✅ Loaded ${loadedOrders.length} orders from API`);

      // Sort by date (newest first)
      const sortedOrders = [...loadedOrders].sort((a: any, b: any) => {
        const dateA = new Date(a.createdAt || a.order_date || a.created_at).getTime();
        const dateB = new Date(b.createdAt || b.order_date || b.created_at).getTime();
        return dateB - dateA;
      });

      setOrders(sortedOrders);
    } catch (error) {
      console.error('❌ Error loading orders:', error);
      setOrders([]);
    } finally {
      setIsLoading(false);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const today = new Date();
    const isToday = date.toDateString() === today.toDateString();

    if (isToday) {
      return `Today at ${tzFormatDateTime(dateString, null, { year: undefined, month: undefined, day: undefined })}`;
    }

    return tzFormatDateTime(dateString, null, { year: undefined });
  };

  const getStatusText = (status: string) => {
    switch(status) {
      case 'pending': return 'Order Placed';
      case 'payment_verification_pending': return 'Payment Verification';
      case 'preparing': return 'Preparing';
      case 'ready': return 'Ready for Pickup';
      case 'completed': return 'Completed';
      case 'cancelled': return 'Cancelled';
      case 'rejected': return 'Payment Rejected';
      default: return status;
    }
  };

  const handleOrderClick = (orderId: string) => {
    navigate(`/mobile/${slug}/order/${orderId}`);
  };

  return (
    <MobileLayout title="My Orders" currentPage="orders">
      <OrdersContainer>
        {isLoading ? (
          <EmptyState>
            <EmptyTitle>Loading orders…</EmptyTitle>
          </EmptyState>
        ) : orders.length === 0 ? (
          <EmptyState>
            <EmptyTitle>No orders yet</EmptyTitle>
            <EmptyDescription>
              Your order history will appear here
            </EmptyDescription>
          </EmptyState>
        ) : (
          orders.map((order, orderIndex) => {
            // Safely extract order data
            if (!order || !order.id) {
              console.warn('Invalid order data:', order);
              return null;
            }

            const orderId = order.id;

            // Generate pickup number from order ID if not available
            const pickupNumber = order.pickup_number ||
                                 order.pickupNumber ||
                                 (order.order_number ? String(order.order_number).split('-').pop() : null) ||
                                 (order.orderNumber ? String(order.orderNumber).split('-').pop() : null) ||
                                 String(orderId).padStart(3, '0');

            const createdAt = order.createdAt || order.order_date || order.created_at || new Date().toISOString();
            // Ensure orderItems is always an array
            let orderItems = order.order_items || order.items || [];
            if (!Array.isArray(orderItems)) {
              console.warn(`Order ${orderId}: orderItems is not an array:`, orderItems);
              orderItems = [];
            }
            const totalAmount = order.total_amount || order.total || 0;
            const orderType = order.order_type || order.orderType || 'takeaway';
            const paymentStatus = order.payment_status || order.paymentStatus;
            const orderStatus = order.status || 'pending';

            // Determine display status based on both payment and order status
            let displayStatus: string;
            if (paymentStatus === 'rejected') {
              displayStatus = 'rejected';
            } else if (paymentStatus === 'payment_verification_pending') {
              displayStatus = 'payment_verification_pending';
            } else if (paymentStatus === 'completed' || paymentStatus === 'paid') {
              displayStatus = orderStatus;
            } else {
              displayStatus = orderStatus;
            }

            console.log(`Order ${orderId}: pickupNumber=${pickupNumber}, paymentStatus=${paymentStatus}, orderStatus=${orderStatus}, displayStatus=${displayStatus}, items=${orderItems.length}`);

            return (
              <OrderCard key={`order-${orderId}-${orderIndex}`} onClick={() => handleOrderClick(String(orderId))}>
                <OrderHeader>
                  <OrderInfo>
                    <OrderNumber>Order #{pickupNumber}</OrderNumber>
                    <OrderDate>{formatDate(createdAt)}</OrderDate>
                  </OrderInfo>
                  <OrderStatus status={displayStatus}>
                    {getStatusText(displayStatus)}
                  </OrderStatus>
                </OrderHeader>

                {orderItems.length > 0 ? (
                  <OrderItems>
                    {orderItems.slice(0, 2).map((item: any, index: number) => {
                      const itemName = item.name || item.menuItem?.name || 'Item';
                      const itemQuantity = item.quantity || 1;
                      // Support both snake_case (API) and camelCase (localStorage)
                      const itemPrice = item.item_price || item.price || item.menuItem?.price || 0;

                      return (
                        <OrderItem key={`item-${index}`}>
                          <span>{itemQuantity}x {itemName}</span>
                          <span>{formatCurrency(Number(itemPrice) * itemQuantity, currency)}</span>
                        </OrderItem>
                      );
                    })}
                    {orderItems.length > 2 && (
                      <OrderItem>
                        <span style={{ color: '#4B5563' }}>
                          +{orderItems.length - 2} more items
                        </span>
                      </OrderItem>
                    )}
                  </OrderItems>
                ) : (
                  <OrderItems>
                    <OrderItem>
                      <span style={{ color: '#4B5563' }}>No items</span>
                    </OrderItem>
                  </OrderItems>
                )}

                <OrderFooter>
                  <OrderTotal>{formatCurrency(Number(totalAmount), currency)}</OrderTotal>
                  <OrderType orderType={orderType}>
                    {getOrderTypeLabel(orderType)}
                  </OrderType>
                </OrderFooter>
              </OrderCard>
            );
          }).filter(Boolean)
        )}
      </OrdersContainer>
    </MobileLayout>
  );
};

export default OrdersPage;