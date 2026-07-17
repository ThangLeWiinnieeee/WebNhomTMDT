import express from 'express';
import uploadController from '../controllers/upload.controller.js';
import upload from '../middlewares/upload.middleware.js';
import { verifyToken } from '../middlewares/user/auth.middleware.js';

const router = express.Router();

/**
 * Upload một ảnh lên Cloudinary và tự động cập nhật avatar vào database
 * Sử dụng multer middleware để xử lý file upload
 * Yêu cầu authentication để lưu vào database
 * @route POST /upload/image
 * @param {File} req.file - File ảnh (field name: 'image')
 */
router.post('/image', verifyToken, upload.single('image'), uploadController.uploadImage);

/**
 * Upload ảnh lên Cloudinary, chỉ trả về URL (không lưu database)
 * Dùng cho category, product images, etc.
 * @route POST /upload/image-only
 * @param {File} req.file - File ảnh (field name: 'image')
 */
router.post('/image-only', verifyToken, upload.single('image'), uploadController.uploadImageOnly);

/**
 * Upload nhiều ảnh lên Cloudinary cùng lúc
 * Tối đa 10 ảnh mỗi lần upload
 * @route POST /upload/images
 * @param {Array<File>} req.files - Danh sách file ảnh (field name: 'images', max: 10)
 */
router.post('/images', upload.array('images', 10), uploadController.uploadMultipleImages);

export default router;

