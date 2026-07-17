/**
 * Sửa giá sai trong các giỏ hàng tạo trước fix (giỏ lưu giá gốc thay vì giá KM).
 *
 * Dry-run (mặc định, KHÔNG ghi gì):  node src/scripts/fix-cart-prices.js
 * Ghi thật:                          node src/scripts/fix-cart-prices.js --apply
 *
 * CHỈ đụng collection `carts`. KHÔNG đụng `orders` — đơn đã đặt là hồ sơ tài
 * chính (có đơn đã thanh toán), sửa giá cũ là viết lại lịch sử.
 */
import mongoose from 'mongoose';
import 'dotenv/config';
import cartModel from '../models/cart.model.js';
import productModel from '../models/product.model.js';

const APPLY = process.argv.includes('--apply');

// Cùng quy tắc với cart.controller.js
const correctPrice = (product) =>
  product.discountPrice && product.discountPrice < product.price
    ? product.discountPrice
    : product.price;

const fmt = (n) => (n ?? 0).toLocaleString('vi-VN') + 'đ';

const run = async () => {
  await mongoose.connect(process.env.DATABASE_URL);
  console.log(APPLY ? '⚠️  CHẾ ĐỘ GHI THẬT (--apply)\n' : 'ℹ️  DRY-RUN — không ghi gì. Thêm --apply để sửa thật.\n');

  const carts = await cartModel.find({ 'items.0': { $exists: true } });
  let cartsChanged = 0;
  let itemsChanged = 0;
  let orphanItems = 0;

  for (const cart of carts) {
    const diffs = [];

    for (const item of cart.items) {
      const product = await productModel.findById(item.serviceId);
      if (!product) {
        orphanItems++;
        console.log(`  ⚠️  cart ${cart._id}: item ${item._id} trỏ tới product đã bị xoá — bỏ qua`);
        continue;
      }

      const expected = correctPrice(product);
      if (item.price !== expected) {
        diffs.push({ name: product.name, from: item.price, to: expected });
        item.price = expected;
      }
    }

    if (diffs.length) {
      cartsChanged++;
      itemsChanged += diffs.length;
      console.log(`Cart ${cart._id} (user ${cart.userId}) — tổng cũ ${fmt(cart.totalPrice)}`);
      for (const d of diffs) {
        console.log(`   • ${d.name}: ${fmt(d.from)} -> ${fmt(d.to)}`);
      }

      if (APPLY) {
        // pre-save hook của cart tự tính lại totalPrice / tax / finalTotal
        await cart.save();
        console.log(`   => đã lưu, tổng mới ${fmt(cart.totalPrice)}`);
      } else {
        console.log(`   => (dry-run) tổng sẽ thành ${fmt(cart.items.reduce((s, i) => s + i.price * i.quantity, 0))}`);
      }
      console.log('');
    }
  }

  console.log('─'.repeat(50));
  console.log(`Đã quét   : ${carts.length} giỏ hàng có item`);
  console.log(`Cần sửa   : ${cartsChanged} giỏ / ${itemsChanged} dòng`);
  if (orphanItems) console.log(`Item mồ côi: ${orphanItems} (product đã xoá, không đụng)`);
  console.log(APPLY ? '✅ Đã ghi xong.' : 'ℹ️  Chưa ghi gì. Chạy lại với --apply để sửa thật.');
};

run()
  .catch((e) => {
    console.error('❌ Lỗi:', e.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
