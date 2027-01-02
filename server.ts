import dotenv from 'dotenv';
dotenv.config({ quiet: true });

import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';

import connectDatabase from './config/database.js';
import { corsOriginHandler } from './config/cors.js';
import { errorHandler } from './middleware/error.middleware.js';
import { createRateLimiter } from './middleware/rateLimiter.middleware.js';
import { initSocketServer } from './sockets/socketServer.js';
import { startVideoCallReminderJob } from './jobs/videoCallReminderJob.js';
import { initFaceRecognition } from './services/faceRecognition.service.js';
import { redactPath, redactSensitive } from './utils/logSanitizer.js';
import { getJwtSecret } from './utils/generateToken.js';

import authRoutes from './routes/auth.routes.js';
import doctorRoutes from './routes/doctor.routes.js';
import adminRoutes from './routes/admin.routes.js';
import superAdminRoutes from './routes/superAdmin.routes.js';
import appointmentRoutes from './routes/appointment.routes.js';
import reportRoutes from './routes/report.routes.js';
import medicineReminderRoutes from './routes/medicineReminder.routes.js';
import medicineStockRoutes from './routes/medicineStock.routes.js';
import medicineOrderRoutes from './routes/medicineOrder.routes.js';
import emergencyRoutes from './routes/emergency.routes.js';
import ambulanceRoutes from './routes/ambulance.routes.js';
import aiRoutes from './routes/ai.routes.js';
import chatRoutes from './routes/chat.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import supportTicketRoutes from './routes/supportTicket.routes.js';
import healthVitalsRoutes from './routes/healthVitals.routes.js';
import patientActivityRoutes from './routes/patientActivity.routes.js';
import paymentRoutes from './routes/payment.routes.js';
import uploadRoutes from './routes/upload.routes.js';
import settingsRoutes from './routes/settings.routes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.basename(__dirname) === 'dist' ? path.join(__dirname, '..') : __dirname;

getJwtSecret();
connectDatabase();

const app = express();
const httpServer = http.createServer(app);
const io = initSocketServer(httpServer);

app.set('io', io);
app.disable('x-powered-by');
const trustProxy = process.env.TRUST_PROXY;
if (trustProxy) {
    app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
}
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cookieParser());
app.use('/uploads', express.static(path.join(projectRoot, 'uploads'), {
    dotfiles: 'deny',
    index: false,
    redirect: false,
    setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    }
}));
app.use(express.json({ limit: '1mb' }));

const LOG_REQUEST_BODIES = process.env.LOG_REQUEST_BODIES === 'true';
const LOG_REQUESTS = process.env.LOG_REQUESTS === 'true' || process.env.LOG_VERBOSE === 'true';

app.use((req, _res, next) => {
    if (LOG_REQUESTS && req.method !== 'OPTIONS' && process.env.NODE_ENV !== 'test') {
        // Do not log query strings, resource IDs, or request bodies: they can contain IDs, tokens, OTPs and health data.
        const safePath = redactPath(req.originalUrl || req.url || '');
        console.log(`[${new Date().toISOString()}] ${req.method} ${safePath}`);
    }
    if (LOG_REQUEST_BODIES && LOG_REQUESTS && req.method !== 'GET' && req.method !== 'OPTIONS' && process.env.NODE_ENV !== 'test') {
        console.log('Body:', JSON.stringify(redactSensitive(req.body), null, 2));
    }
    next();
});

app.use(cors({ origin: corsOriginHandler, credentials: true }));

const apiLimiter = createRateLimiter({ prefix: 'api', max: 3000, windowMs: 15 * 60 * 1000, byEmail: false });
app.use('/api', apiLimiter);

app.use('/api/auth', authRoutes);
app.use('/api/doctors', doctorRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/super-admin', superAdminRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/medicines', medicineReminderRoutes);
app.use('/api/medicine-stock', medicineStockRoutes);
app.use('/api/medicine-orders', medicineOrderRoutes);
app.use('/api/emergency', emergencyRoutes);
app.use('/api/ambulances', ambulanceRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/support-tickets', supportTicketRoutes);
app.use('/api/patient/vitals', healthVitalsRoutes);
app.use('/api/patient/activity', patientActivityRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/uploads', uploadRoutes);

app.get('/', (_req, res) => {
    res.status(200).json({ message: 'Medi AI Backend is running successfully!' });
});

app.use(errorHandler);

const configuredPort = Number(process.env.PORT);
const PORT = Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : 5000;
httpServer.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    // Preload face-recognition models in the background so the first emergency scan is fast
    void initFaceRecognition().catch(() => {});
});

startVideoCallReminderJob(io);
