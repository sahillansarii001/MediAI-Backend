import crypto from 'crypto';
import jwt from 'jsonwebtoken';

export const generateAccessToken = (id, role, tokenVersion = 0) => {
    return jwt.sign({ id, role, tv: tokenVersion }, process.env.JWT_SECRET, {
        expiresIn: '15m',
    });
};

export const generateRefreshToken = (id, role, tokenVersion = 0, jti = crypto.randomUUID()) => {
    return jwt.sign({ id, role, isRefreshToken: true, tv: tokenVersion, jti }, process.env.JWT_SECRET, {
        expiresIn: '30d',
    });
};

export const hashToken = (token) =>
    crypto.createHash('sha256').update(String(token)).digest('hex');

const generateToken = generateAccessToken;
export default generateToken;
