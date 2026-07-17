import mongoose from 'mongoose';

const connectDatabase = async () => {
    try {
        await mongoose.connect(process.env.DATABASE_URL);
        console.log("Kết nối database thành công");
    } catch (error) {
        console.error("Kết nối database thất bại:", error.message);
        // Phải ném lại: nuốt lỗi ở đây làm promise vẫn resolve, server vẫn
        // listen dù không có DB, và .catch ở index.js thành code chết.
        throw error;
    }
}

export default { connectDatabase };