import express from 'express';
import { 
    createOrder, 
    getPatientOrders, 
    getAllOrders, 
    updateOrderStatus,
    deleteOrder
} from '../controllers/medicineOrder.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { medicineOrderCreateSchema, orderStatusSchema } from '../validation/schemas.js';

const router = express.Router();

router.use(protect);

router.post('/', authorize('patient'), validateBody(medicineOrderCreateSchema), createOrder);
router.get('/patient', authorize('patient'), getPatientOrders);

router.get('/', authorize('admin'), getAllOrders);
router.put('/:id/status', authorize('admin'), validateBody(orderStatusSchema), updateOrderStatus);

// Both patient and admin can delete (controller handles ownership check)
router.delete('/:id', deleteOrder);

export default router;
