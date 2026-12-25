import express from 'express';
import { createGuestEmergency, createEmergencyCase, getPatientEmergencyCases, updateEmergencyStatus } from '../controllers/emergency.controller.js';
import { handleEmergencyScan, handleEmergencyScanFast } from '../controllers/emergencyScan.controller.js';
import { protect, optionalProtect } from '../middleware/auth.middleware.js';
import { guestSosRateLimiter, createRateLimiter } from '../middleware/rateLimiter.middleware.js';
import { validateUploadedFiles } from '../middleware/upload.middleware.js';
import multer from 'multer';

const router = express.Router();

// Face scan images stay in memory and are limited to image types only.
const scanUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
        if (!allowed.includes(file.mimetype)) {
            const err: any = new Error('File type is not allowed');
            err.status = 400;
            return cb(err);
        }
        cb(null, true);
    }
});
const scanLimiter = createRateLimiter({ prefix: 'faceScan', max: 30, windowMs: 10 * 60 * 1000, byEmail: false });

// PUBLIC route — Guest SOS (no login required)
router.post('/guest-sos', guestSosRateLimiter, createGuestEmergency);

// OPTIONAL AUTH route — Emergency face scan
router.post('/emergency-scan', optionalProtect, scanLimiter, scanUpload.single('image'), validateUploadedFiles, handleEmergencyScan);
router.post('/emergency-scan-fast', optionalProtect, scanLimiter, express.json(), handleEmergencyScanFast);

// Protected routes below
router.use(protect);

router.post('/', createEmergencyCase);
router.get('/patient', getPatientEmergencyCases);
router.put('/:id/status', updateEmergencyStatus);

export default router;
