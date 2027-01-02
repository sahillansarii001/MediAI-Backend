import crypto from 'crypto';
import jwt, { type JwtPayload } from 'jsonwebtoken';

export const ACCESS_TOKEN_EXPIRES_IN = '15m';
export const REFRESH_TOKEN_EXPIRES_IN = '30d';
export const REFRESH_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_SECRET_LENGTH = 32;

let warnedWeakSecret = false;

export const getJwtSecret = (): string => {
    const secret = process.env.JWT_SECRET?.trim();
    if (!secret) {
        throw new Error('JWT_SECRET is not configured');
    }
    if (!warnedWeakSecret && secret.length < MIN_SECRET_LENGTH && process.env.NODE_ENV !== 'test') {
        warnedWeakSecret = true;
        console.warn(`[Auth] JWT_SECRET is shorter than ${MIN_SECRET_LENGTH} characters. Use a strong random secret.`);
    }
    return secret;
};

export const generateAccessToken = (id, role, tokenVersion = 0) => {
    return jwt.sign({ id, role, tv: tokenVersion }, getJwtSecret(), {
        algorithm: 'HS256',
        expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    });
};

export const generateRefreshToken = (id, role, tokenVersion = 0, jti = crypto.randomUUID()) => {
    return jwt.sign({ id, role, isRefreshToken: true, tv: tokenVersion, jti }, getJwtSecret(), {
        algorithm: 'HS256',
        expiresIn: REFRESH_TOKEN_EXPIRES_IN,
    });
};

export const verifyJwt = (token: string): JwtPayload => {
    return jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as JwtPayload;
};

export const hashToken = (token) =>
    crypto.createHash('sha256').update(String(token)).digest('hex');

const generateToken = generateAccessToken;
export default generateToken;
