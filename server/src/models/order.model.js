import mongoose from 'mongoose';
import DailyCounter from './daily-counter.model.js';

const orderItemSchema = new mongoose.Schema(
  {
    serviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true
    },
    serviceName: String,
    quantity: {
      type: Number,
      required: true,
      min: 1
    },
    price: {
      type: Number,
      required: true,
      min: 0
    },
    selectedOptions: {
      guestCount: Number,
      theme: String,
      date: Date,
      additionalNotes: String
    }
  },
  { _id: true }
);

const orderSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    orderID: {
      type: String,
      unique: true,
      sparse: true,
      default: null
    },
    // Thông tin khách hàng
    customerInfo: {
      fullName: {
        type: String,
        required: true,
        trim: true
      },
      email: {
        type: String,
        required: true,
        lowercase: true
      },
      phone: {
        type: String,
        required: true
      },
      address: {
        type: String,
        required: true
      },
      city: String,
      district: String,
      ward: String,
      notes: String // Ghi chú đặc biệt
    },
    // Chi tiết đơn hàng
    items: [orderItemSchema],
    totalPrice: {
      type: Number,
      required: true,
      min: 0
    },
    tax: {
      type: Number,
      default: 0,
      min: 0
    },
    discount: {
      type: Number,
      default: 0,
      min: 0
    },
    finalTotal: {
      type: Number,
      required: true,
      min: 0
    },
    // Coupon và điểm
    couponId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Coupon',
      default: null
    },
    pointsRedeemed: {
      type: Number,
      default: 0
    },
    // Thanh toán
    paymentMethod: {
      type: String,
      enum: ['cod', 'zalopay', 'vnpay', 'credit_card'],
      default: 'cod'
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'completed', 'failed', 'cancelled', 'refunded'],
      default: 'pending'
    },
    // Hoàn tiền: user yêu cầu -> admin duyệt -> hoàn vào ví
    refund: {
      status: {
        type: String,
        enum: ['none', 'requested', 'approved', 'rejected'],
        default: 'none'
      },
      reason: String,
      amount: Number, // Số tiền đã hoàn (set khi admin duyệt)
      requestedAt: Date,
      processedAt: Date
    },
    // Payment tracking for admin workflow
    // Tracks which payment steps have been completed
    paymentTracking: {
      depositConfirmed: {
        type: Boolean,
        default: false
      },
      depositAmount: {
        type: Number,
        default: 0,
        min: 0
      },
      depositConfirmedAt: Date,
      fullPaymentConfirmed: {
        type: Boolean,
        default: false
      },
      fullPaymentConfirmedAt: Date,
      serviceCompletedConfirmed: {
        type: Boolean,
        default: false
      },
      serviceCompletedConfirmedAt: Date
    },
    // Payment gateway data (for ZaloPay, etc.)
    paymentData: {
      // ID giao dịch gửi sang ZaloPay lúc tạo yêu cầu. Thiếu khai báo thì
      // strict mode của Mongoose lặng lẽ bỏ field khi save.
      appTransId: String,
      transactionId: String,
      provider: String, // 'zalopay', 'stripe', etc.
      status: String, // 'pending', 'completed', 'failed'
      createdAt: Date,
      completedAt: Date,
      failedAt: Date,
      failureReason: String,
      zaloPayData: Object, // ZaloPay specific data
    },
    // Trạng thái đơn hàng
    orderStatus: {
      type: String,
      enum: ['pending', 'confirmed', 'processing', 'completed', 'cancelled', 'refunded'],
      default: 'pending'
    },
    // Thời gian
    eventDate: {
      type: Date,
      required: true
    },
    completedAt: {
      type: Date,
      default: null // Set khi order chuyển sang status 'completed'
    },
    deliveredAt: {
      type: Date,
      default: null // Set khi order đã giao
    },
    createdAt: {
      type: Date,
      default: Date.now
    },
    updatedAt: {
      type: Date,
      default: Date.now
    }
  },
  { timestamps: true }
);

/**
 * Số tiền THỰC SỰ đã nhận của khách. Không được hoàn quá con số này.
 *
 * Có 2 đường tiền vào và chúng KHÔNG đồng bộ với nhau:
 *  - Cổng online (VNPay/ZaloPay) và COD xác nhận  -> set paymentStatus='completed'
 *  - Luồng admin (deposit-30 / paid-100 / paid-remaining-70) -> chỉ set
 *    paymentTracking.*, KHÔNG đụng paymentStatus.
 * Vì vậy chỉ nhìn paymentStatus sẽ tưởng đơn cọc/đã thu tay là chưa trả đồng nào.
 *
 * @returns {number} số tiền đã nhận (0 nếu chưa nhận gì)
 */
orderSchema.methods.amountPaid = function () {
  if (this.paymentStatus === 'completed') return this.finalTotal;
  if (this.paymentTracking?.fullPaymentConfirmed) return this.finalTotal;
  if (this.paymentTracking?.depositConfirmed) {
    // Mới cọc: chỉ nhận đúng tiền cọc, hoàn finalTotal là cho không phần còn lại
    return this.paymentTracking.depositAmount || 0;
  }
  return 0;
};

// Middleware để tạo orderID tự động theo ngày (YYMMDD + sequential number)
// Sử dụng Atomic Update với DailyCounter để tránh race condition
orderSchema.pre('save', async function (next) {
  try {
    if (this.isNew && !this.orderID) {
      // Tạo key theo ngày hiện tại dạng YYMMDD (ví dụ: 251211)
      const now = new Date();
      const year = String(now.getFullYear()).slice(-2);
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const day = String(now.getDate()).padStart(2, '0');
      const dateKey = `${year}${month}${day}`;
      
      // Sử dụng findOneAndUpdate với $inc để tăng counter một cách atomic
      // Nếu document chưa tồn tại, nó sẽ được tạo với count = 1
      const counter = await DailyCounter.findOneAndUpdate(
        { date: dateKey },
        { 
          $inc: { count: 1 },
          $set: { updatedAt: new Date() }
        },
        { 
          new: true,  // Trả về document sau khi update
          upsert: true  // Tạo document nếu không tồn tại
        }
      );
      
      // Tạo orderID với sequential number được formatted (001, 002, ..., 999, 1000, ...)
      const sequentialNumber = String(counter.count).padStart(3, '0');
      this.orderID = `${dateKey}${sequentialNumber}`;
    }
    next();
  } catch (error) {
    next(error);
  }
});

// Middleware tính toán tự động (chạy sau orderID middleware)
orderSchema.pre('save', function (next) {
  try {
    // Tính totalPrice từ items
    this.totalPrice = this.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    
    // Tính tax (10%)
    this.tax = Math.round(this.totalPrice * 0.1 * 100) / 100;
    
    // Tính finalTotal
    this.finalTotal = this.totalPrice + this.tax - (this.discount || 0);
    
    next();
  } catch (error) {
    next(error);
  }
});

export default mongoose.model('Order', orderSchema);
