import express from 'express';
import { registerPatient, registerDoctor, registerHospital, getApprovedHospitals, login, logout, getMe, forgotPassword, verifyResetOtp, resetPassword, resetPasswordWithOtp, changePassword, reverifyDoctor, updateProfile, updateAvatar, verifyOtp, resendOtp, updateEmergencyProfile, refreshAccessToken } from '../controllers/auth.controller.js';
import upload, { validateUploadedFiles } from '../middleware/upload.middleware.js';
import { protect } from '../middleware/auth.middleware.js';
import { createRateLimiter } from '../middleware/rateLimiter.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';
import { loginSchema, forgotPasswordSchema, resetPasswordSchema, changePasswordSchema } from '../validation/schemas.js';

const otpLimiter = createRateLimiter({ prefix: 'otp', max: 20, windowMs: 10 * 60 * 1000 });
const resetLimiter = createRateLimiter({ prefix: 'reset', max: 20, windowMs: 10 * 60 * 1000, byEmail: false });
const forgotLimiter = createRateLimiter({ prefix: 'forgot', max: 10, windowMs: 10 * 60 * 1000 });

const router = express.Router();

router.get('/hospitals', getApprovedHospitals);
router.post('/register', upload.single('profilePhoto'), validateUploadedFiles, registerPatient);
router.post('/verify-otp', otpLimiter, verifyOtp);
router.post('/resend-otp', otpLimiter, resendOtp);

// Doctor registration might include file uploads
router.post('/doctor/register', upload.fields([
    { name: 'degreeCertificate', maxCount: 1 },
    { name: 'governmentId', maxCount: 1 },
    { name: 'medicalLicenseProof', maxCount: 1 },
    { name: 'profilePhoto', maxCount: 1 }
]), validateUploadedFiles, registerDoctor);

router.put('/doctor/reverify', protect, upload.fields([
    { name: 'degreeCertificate', maxCount: 1 },
    { name: 'governmentId', maxCount: 1 },
    { name: 'medicalLicenseProof', maxCount: 1 },
    { name: 'profilePhoto', maxCount: 1 }
]), validateUploadedFiles, reverifyDoctor);

// Hospital registration
router.post('/hospital/register', upload.fields([
    { name: 'hospitalRegistrationCertificate', maxCount: 1 },
    { name: 'legalEntityProof', maxCount: 1 },
    { name: 'authorizedRepGovId', maxCount: 1 },
    { name: 'authorizationProof', maxCount: 1 },
    { name: 'hospitalAddressProof', maxCount: 1 },
    { name: 'nabhCertificate', maxCount: 1 },
    { name: 'gstCertificate', maxCount: 1 }
]), validateUploadedFiles, registerHospital);

router.post('/login', validateBody(loginSchema), login);
router.post('/refresh', refreshAccessToken);
router.post('/logout', logout);
router.get('/me', protect, getMe);

// Password Management
router.post('/forgot-password', forgotLimiter, validateBody(forgotPasswordSchema), forgotPassword);
router.post('/verify-reset-otp', otpLimiter, verifyResetOtp);
router.post('/reset-password/:token', resetLimiter, validateBody(resetPasswordSchema), resetPassword);
router.post('/reset-password-otp', resetLimiter, resetPasswordWithOtp);
router.put('/change-password', protect, validateBody(changePasswordSchema), changePassword);
router.patch('/profile', protect, updateProfile);
router.patch('/avatar', protect, upload.single('avatar'), validateUploadedFiles, updateAvatar);
router.patch('/emergency-profile', protect, upload.single('faceImage'), validateUploadedFiles, updateEmergencyProfile);

export default router;
