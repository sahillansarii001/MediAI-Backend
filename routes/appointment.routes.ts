import express from 'express';
import { createAppointment, getPatientAppointments, getDoctorAppointments, updateAppointment, deleteAppointment, getDoctorPatients, getDoctorPatientDetail } from '../controllers/appointment.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { appointmentCreateSchema, appointmentUpdateSchema } from '../validation/schemas.js';

const router = express.Router();

router.use(protect);

router.post('/', validateBody(appointmentCreateSchema), createAppointment);
router.get('/patient', authorize('patient'), getPatientAppointments);
router.get('/doctor', authorize('doctor'), getDoctorAppointments);
router.get('/doctor/patients', authorize('doctor'), getDoctorPatients);
router.get('/doctor/patient/:patientId', authorize('doctor'), getDoctorPatientDetail);
router.route('/:id')
    .put(validateBody(appointmentUpdateSchema), updateAppointment)
    .delete(deleteAppointment);

export default router;
