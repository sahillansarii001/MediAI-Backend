import express from 'express';
import { addReminder, getPatientReminders, updateReminder, deleteReminder, updateReminderStatus } from '../controllers/medicineReminder.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { reminderCreateSchema, reminderUpdateSchema, reminderStatusSchema } from '../validation/schemas.js';

const router = express.Router();

router.use(protect);
router.use(authorize('patient'));

router.post('/', validateBody(reminderCreateSchema), addReminder);
router.get('/patient', getPatientReminders);
router.route('/:id')
    .put(validateBody(reminderUpdateSchema), updateReminder)
    .delete(deleteReminder);
router.put('/:id/status', validateBody(reminderStatusSchema), updateReminderStatus);

export default router;
