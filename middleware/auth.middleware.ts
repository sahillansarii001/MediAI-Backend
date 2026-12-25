import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Doctor from '../models/Doctor.js';

export const protect = async (req, res, next) => {
    let token;

    if (
        req.headers.authorization &&
        req.headers.authorization.startsWith('Bearer')
    ) {
        try {
            token = req.headers.authorization.split(' ')[1];

            const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as any;

            if (decoded.role === 'doctor') {
                req.user = await Doctor.findById(decoded.id).select('-password');
            } else {
                req.user = await User.findById(decoded.id).select('-password');
            }

            if (!req.user) {
                console.warn(`[Auth] User not found for ID: ${decoded.id}, Role: ${decoded.role}`);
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
            
            console.log(`[Auth Middleware] Found user: ${userObj.email}, DB Role: ${userObj.role}, Token Role: ${decoded.role}`);

            // Use the current database role so role changes take effect immediately.
            if (userObj.role !== decoded.role) {
                console.warn(`[Auth] Role mismatch! Token: ${decoded.role}, DB: ${userObj.role}. Using database role.`);
            }
            
            req.user = userObj;
            req.user.role = userObj.role;
            req.user.id = String(userObj._id);
            
            console.log(`[Auth] Authenticated: ${req.user.email} as ${req.user.role}`);
            
            next();
        } catch (error) {
            console.error(error);
            res.status(401).json({ success: false, message: 'Not authorized, token failed' });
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
            const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as any;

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
