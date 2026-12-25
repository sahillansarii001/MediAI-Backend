import express from 'express';
import { addAmbulance, getAmbulances, updateAmbulance, deleteAmbulance } from '../controllers/ambulance.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { ambulanceCreateSchema, ambulanceUpdateSchema } from '../validation/schemas.js';

const router = express.Router();

router.use(protect);

// Admin / Hospital routes (add, edit, delete)
router.route('/')
    .get(authorize('admin', 'super_admin'), getAmbulances)
    .post(authorize('admin', 'super_admin'), validateBody(ambulanceCreateSchema), addAmbulance);

router.route('/:id')
    .put(authorize('admin', 'super_admin'), validateBody(ambulanceUpdateSchema), updateAmbulance)
    .delete(authorize('admin', 'super_admin'), deleteAmbulance);

export default router;
