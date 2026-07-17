import React, { useEffect, useState } from 'react';
import { useDispatch } from 'react-redux';
import { unwrapResult } from '@reduxjs/toolkit'; // Add this import if using RTK's createAsyncThunk
import { Link } from 'react-router-dom';
import ReviewForm from '../../components/Orders/ReviewForm';
import { fetchReviewThunk } from '../../../../stores/thunks/review.thunk';

const OrderCard = ({ order, onCancel, onRefund, onStartReview, isReviewing, onCloseReview, getStatusBadge, formatPrice, formatDate }) => {
  const dispatch = useDispatch();
  const [existingReview, setExistingReview] = useState(null); // Local state to avoid global conflicts

  useEffect(() => {
    const loadReview = async () => {
      try {
        const orderId = order._id;
        const resultAction = await dispatch(fetchReviewThunk(orderId));
        const review = unwrapResult(resultAction);
        setExistingReview(review);
      } catch {
        setExistingReview(null);
      }
    };

    loadReview();
  }, [dispatch, order.orderID, order._id]);
  console.log('order: ', order);
  return (
    <div className="col-12">
      <div className="card border-0 shadow-sm">
        <div className="card-body p-4">
          <div className="d-flex justify-content-between align-items-start mb-3">
            <div>
              <h6 className="fw-bold mb-1 order-id">
                Mã đơn hàng: {order.orderID || order._id}
              </h6>
              <small className="text-muted">
                {formatDate(order.createdAt)}
              </small>
            </div>
            {getStatusBadge(order.orderStatus)}
          </div>

          {/* Order Items */}
          <div className="mb-3">
            {order.items && order.items.map((item, index) => (
              <div key={index} className="d-flex justify-content-between py-2 border-bottom">
                <div>
                  <div className="fw-semibold">{item.name || item.serviceName}</div>
                  <small className="text-muted">Số lượng: {item.quantity}</small>
                </div>
                <div className="fw-semibold text-end">
                  {formatPrice(item.price * item.quantity)}
                </div>
              </div>
            ))}
          </div>

          {/* Total */}
          <div className="d-flex justify-content-between align-items-center">
            <div className="fw-bold">Tổng cộng:</div>
            <div className="h5 fw-bold mb-0 order-amount">
              {formatPrice(order.finalTotal)}
            </div>
          </div>

          {/* Actions */}
          <div className="mt-3 d-flex gap-2">
            <Link 
              to={`/order/${order._id}`} 
              className="btn btn-outline-pink btn-sm"
            >
              Xem chi tiết
            </Link>
            {order.orderStatus !== 'completed' && order.orderStatus !== 'cancelled' && order.orderStatus !== 'refunded' && (
              <button
                className="btn btn-outline-danger btn-sm"
                onClick={() => onCancel(order._id)}
              >
                Hủy đơn hàng
              </button>
            )}
            {/* Hoàn tiền: cho đơn đã thanh toán/đang xử lý và chưa yêu cầu hoàn */}
            {['confirmed', 'processing', 'completed'].includes(order.orderStatus) &&
              (!order.refund || order.refund.status === 'none' || order.refund.status === 'rejected') && (
                <button
                  className="btn btn-outline-warning btn-sm"
                  onClick={() => onRefund(order._id)}
                >
                  Hoàn tiền
                </button>
              )}
            {order.refund?.status === 'requested' && (
              <span className="badge bg-warning text-dark align-self-center">Đang chờ hoàn tiền</span>
            )}
            {order.refund?.status === 'approved' && (
              <span className="badge bg-info align-self-center">Đã hoàn tiền</span>
            )}
            {order.orderStatus === 'completed' && (
              <button className="btn btn-gradient-pink btn-sm" onClick={() => onStartReview(order._id)}>
                {existingReview ? 'Xem đánh giá' : 'Đánh giá'}
              </button>
            )}
          </div>
          {/* REVIEW FORM HIỂN THỊ NGAY DƯỚI ĐƠN */}
          {isReviewing && (
            <div className="mt-4 border-top pt-4">
              <ReviewForm
                orderId={order._id}
                productId={order.items?.[0]?.serviceId._id}
                onClose={onCloseReview}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default OrderCard;