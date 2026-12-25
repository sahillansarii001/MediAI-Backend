import { incrementCounter, getCounter, deleteCounter } from '../utils/rateStore.js';

// Shared rate limiter backed by Redis when REDIS_URL is set, otherwise memory.
// Uses req.ip (set trust proxy through TRUST_PROXY in server.ts) instead of raw header values.

const LOGIN_MAX_FAILURES = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export const isLoginLocked = async (key) => {
    return (await getCounter(`login:${key}`)) >= LOGIN_MAX_FAILURES;
};

export const recordLoginFailure = async (key) => {
    await incrementCounter(`login:${key}`, LOGIN_WINDOW_MS);
};

export const clearLoginFailures = async (key) => {
    await deleteCounter(`login:${key}`);
};

export const createRateLimiter = ({ prefix, max, windowMs, byEmail = true, byUser = false }) => {
    return async (req, res, next) => {
        try {
            const ip = req.ip || 'unknown';
            const email = byEmail && req.body?.email ? String(req.body.email).toLowerCase() : '';
            const userPart = byUser && req.user?._id ? String(req.user._id) : '';
            const key = `${prefix}:${email}:${userPart}|${ip}`;
            const count = await incrementCounter(key, windowMs);
            if (count > max) {
                return res.status(429).json({
                    success: false,
                    message: 'Too many requests. Please wait before trying again.'
                });
            }
            next();
        } catch (error) {
            next(error);
        }
    };
};

export const guestSosRateLimiter = async (req, res, next) => {
    try {
        const ip = req.ip || 'unknown';
        const phone = req.body?.guestPhone || 'no-phone';

        const phoneCount = await incrementCounter(`sos_phone:${phone}`, 10 * 60 * 1000);
        if (phoneCount > 3) {
            return res.status(429).json({
                success: false,
                message: 'Too many SOS requests from this phone number. Please wait 10 minutes before trying again.'
            });
        }

        const ipCount = await incrementCounter(`sos_ip:${ip}`, 10 * 60 * 1000);
        if (ipCount > 10) {
            return res.status(429).json({
                success: false,
                message: 'Too many SOS requests from this network. Please wait before trying again.'
            });
        }

        next();
    } catch (error) {
        next(error);
    }
};
