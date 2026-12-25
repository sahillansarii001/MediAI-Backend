import express from 'express';
import upload from '../middleware/upload.middleware.js';
import { protect } from '../middleware/auth.middleware.js';
import { uploadMedia } from '../controllers/upload.controller.js';

const router = express.Router();

router.use(protect);
router.post('/', upload.single('file'), uploadMedia);

export default router;
