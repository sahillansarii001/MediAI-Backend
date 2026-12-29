import express from 'express';
import { getPlatformSettings, updatePlatformSettings } from '../controllers/superAdmin.controller.js';
import { protect } from '../middleware/auth.middleware.js';
import { authorize } from '../middleware/role.middleware.js';

const router = express.Router();

router.use(protect);
router.use(authorize('admin', 'super_admin'));

router.route('/')
    .get(getPlatformSettings)
    .put(updatePlatformSettings);

export default router;
