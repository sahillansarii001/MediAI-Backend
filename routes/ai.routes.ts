import express from 'express';
import { symptomCheck, doctorAiDiagnosis } from '../controllers/symptomChecker.controller.js';
import { authorize } from '../middleware/role.middleware.js';
import { prescriptionOcr } from '../controllers/prescriptionOcr.controller.js';
import { uploadSymptomImage } from '../controllers/upload.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimiter.middleware.js';
import upload, { validateUploadedFiles } from '../middleware/upload.middleware.js';

const router = express.Router();
const aiLimiter = createRateLimiter({ prefix: 'ai', max: 60, windowMs: 10 * 60 * 1000, byEmail: false, byUser: true });

router.use(protect);
router.use(aiLimiter);

router.post('/symptom-check', symptomCheck);
router.post('/doctor-diagnosis', authorize('doctor'), doctorAiDiagnosis);
router.post('/upload-symptom-image', upload.single('image'), validateUploadedFiles, uploadSymptomImage);
router.post('/prescription-ocr', upload.single('prescription'), validateUploadedFiles, prescriptionOcr);

export default router;

