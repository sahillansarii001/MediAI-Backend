import express from 'express';
import { 
    getAllUsers, addUser, editUser, deleteUser, toggleUserStatus,
    getAllDoctors, addDoctor, getPendingDoctors, verifyDoctor, editDoctor, deleteDoctor,
    getAllAppointments, getAllReports, getAllEmergencies, getUserEmergencies, updateEmergencyStatus, archiveEmergency, getDashboardStats,
    getAllTransactions, addTransaction, updateTransactionStatus, deleteTransaction, getAllAuditLogs,
    getHospitalPricing, updateHospitalPricing, updateDoctorPricingByAdmin
} from '../controllers/admin.controller.js';
import { 
    getAllTickets, updateTicketStatus, deleteTicketAdmin 
} from '../controllers/supportTicket.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { adminUserSchema, emergencyStatusSchema, transactionCreateSchema, transactionStatusSchema, supportTicketUpdateSchema } from '../validation/schemas.js';

const router = express.Router();

// All routes are protected and require admin role
router.use(protect);
router.use(authorize('admin', 'super_admin'));

// User routes
router.route('/users')
    .get(getAllUsers)
    .post(validateBody(adminUserSchema), addUser);
router.route('/users/:id')
    .put(editUser)
    .delete(deleteUser);
router.put('/users/:id/status', toggleUserStatus);
router.get('/users/:id/emergencies', getUserEmergencies);

// Doctor routes
router.route('/doctors')
    .get(getAllDoctors)
    .post(addDoctor);
router.route('/doctors/pending')
    .get(getPendingDoctors);
router.put('/doctors/:id/verify', verifyDoctor);
router.put('/doctors/:id/pricing', updateDoctorPricingByAdmin);
router.route('/doctors/:id')
    .put(editDoctor)
    .delete(deleteDoctor);

// General Management
router.get('/appointments', getAllAppointments);
router.get('/reports', getAllReports);
router.get('/emergencies', getAllEmergencies);
router.patch('/emergencies/:id/status', validateBody(emergencyStatusSchema), updateEmergencyStatus);
router.patch('/emergencies/:id/archive', archiveEmergency);

// Transactions
router.route('/transactions')
    .get(getAllTransactions)
    .post(validateBody(transactionCreateSchema), addTransaction);
router.patch('/transactions/:id/status', validateBody(transactionStatusSchema), updateTransactionStatus);
router.delete('/transactions/:id', deleteTransaction);

// Audit Logs
router.get('/audit-logs', getAllAuditLogs);

// Support Ticket Management
router.get('/support-tickets', getAllTickets);
router.patch('/support-tickets/:id', validateBody(supportTicketUpdateSchema), updateTicketStatus);
router.delete('/support-tickets/:id', deleteTicketAdmin);

router.get('/stats', getDashboardStats);
router.get('/hospital/pricing', getHospitalPricing);
router.put('/hospital/pricing', updateHospitalPricing);

export default router;
