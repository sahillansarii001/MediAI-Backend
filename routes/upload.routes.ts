import express from 'express';
import upload, { validateUploadedFiles } from '../middleware/upload.middleware.js';
import { protect } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimiter.middleware.js';
import { uploadMedia } from '../controllers/upload.controller.js';

const router = express.Router();
const uploadLimiter = createRateLimiter({ prefix: 'upload', max: 30, windowMs: 10 * 60 * 1000, byEmail: false, byUser: true });

router.use(protect);
router.use(uploadLimiter);
router.post('/', upload.single('file'), validateUploadedFiles, uploadMedia);

export default router;
