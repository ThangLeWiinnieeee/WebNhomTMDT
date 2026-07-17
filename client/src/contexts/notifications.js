import { createContext, useContext } from 'react';

export const NotificationContext = createContext();

export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within NotificationProvider');
  }
  return context;
};

// Notification types
export const NOTIFICATION_TYPES = {
  ORDER_CREATED: 'order_created',
  PAYMENT_RECEIVED: 'payment_received',
  ORDER_CANCELLED: 'order_cancelled',
  ORDER_COMPLETED: 'order_completed',
  PAYMENT_FAILED: 'payment_failed',
};
