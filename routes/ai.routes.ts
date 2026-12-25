import express from 'express';
import { symptomCheck } from '../controllers/symptomChecker.controller.js';
import { prescriptionOcr } from '../controllers/prescriptionOcr.controller.js';
import { uploadSymptomImage } from '../controllers/upload.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import upload from '../middleware/upload.middleware.js';

const router = express.Router();

router.use(protect);

router.post('/symptom-check', symptomCheck);
router.post('/upload-symptom-image', upload.single('image'), uploadSymptomImage);
router.post('/prescription-ocr', upload.single('prescription'), prescriptionOcr);

export default router;

