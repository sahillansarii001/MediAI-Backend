import { verifyJwt } from '../utils/generateToken.js';
import User from '../models/User.js';
import Doctor from '../models/Doctor.js';
import { maskEmail } from '../utils/logSanitizer.js';
import { verboseLog } from '../utils/logger.js';

export const protect = async (req, res, next) => {
    let token;

    if (
        req.headers.authorization &&
        req.headers.authorization.startsWith('Bearer')
    ) {
        try {
            token = req.headers.authorization.split(' ')[1];

            const decoded = verifyJwt(token) as any;
            if (decoded.isRefreshToken) {
                return res.status(401).json({ success: false, message: 'Not authorized, wrong token type' });
            }

            if (decoded.role === 'doctor') {
                req.user = await Doctor.findById(decoded.id).select('-password');
            } else {
                req.user = await User.findById(decoded.id).select('-password');
            }

            if (!req.user) {
                console.warn(`[Auth] Account not found for role: ${decoded.role}`);
                return res.status(401).json({ success: false, message: 'Not authorized, user not found' });
            }

            const suspended = decoded.role === 'doctor'
                ? req.user.accountStatus === 'suspended'
                : req.user.isActive === false;
            if (suspended) {
                return res.status(403).json({ success: false, message: 'Account is suspended' });
            }

            if ((decoded.tv ?? 0) !== (req.user.tokenVersion ?? 0)) {
                return res.status(401).json({ success: false, message: 'Session is no longer valid' });
            }

            // Convert to object to allow role override and prevent Mongoose "hidden" role issues
            const userObj = req.user.toObject();
            
            // Use the current database role so role changes take effect immediately.
            if (userObj.role !== decoded.role) {
                console.warn(`[Auth] Role mismatch! Token: ${decoded.role}, DB: ${userObj.role}. Using database role.`);
            }
            
            req.user = userObj;
            req.user.role = userObj.role;
            req.user.id = String(userObj._id);
            
            verboseLog(`[Auth] Authenticated: ${maskEmail(req.user.email)} as ${req.user.role}`);
            
            next();
        } catch (error) {
            verboseLog('[Auth] Token validation failed:', error?.name || 'Error');
            const message = error?.name === 'TokenExpiredError'
                ? 'Not authorized, token expired'
                : 'Not authorized, token failed';
            res.status(401).json({ success: false, message });
        }
    }

    if (!token) {
        res.status(401).json({ success: false, message: 'Not authorized, no token' });
    }
};

export const optionalProtect = async (req, res, next) => {
    if (
        req.headers.authorization &&
        req.headers.authorization.startsWith('Bearer')
    ) {
        try {
            const token = req.headers.authorization.split(' ')[1];
            const decoded = verifyJwt(token) as any;
            if (decoded.isRefreshToken) {
                return next();
            }

            if (decoded.role === 'doctor') {
                req.user = await Doctor.findById(decoded.id).select('-password');
            } else {
                req.user = await User.findById(decoded.id).select('-password');
            }

            if (req.user) {
                const suspended = decoded.role === 'doctor'
                    ? req.user.accountStatus === 'suspended'
                    : req.user.isActive === false;
                if (suspended || (decoded.tv ?? 0) !== (req.user.tokenVersion ?? 0)) {
                    req.user = undefined;
                    return next();
                }
                const userObj = req.user.toObject();
                req.user = userObj;
                req.user.role = userObj.role;
                req.user.id = String(userObj._id);
            }
        } catch (error) {
            console.error('[Optional Auth] Token validation failed:', error.message);
        }
    }
    next();
};
