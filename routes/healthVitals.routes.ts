import express from 'express';
import { addVitals, getLatestVitals, getVitalsHistory } from '../controllers/healthVitals.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { vitalsSchema } from '../validation/schemas.js';

const router = express.Router();

router.use(protect);

router.post('/', validateBody(vitalsSchema), addVitals);
router.get('/latest', getLatestVitals);
router.get('/history', getVitalsHistory);

export default router;
