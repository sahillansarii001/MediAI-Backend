import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';

// Set deterministic env before importing app modules
process.env.JWT_SECRET = 'unit_test_secret';
process.env.ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
// Empty strings stay in process.env so dotenv does not load real values from .env
process.env.GOOGLE_OAUTH_EMAIL = '';
process.env.GOOGLE_OAUTH_CLIENT_ID = '';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = '';
process.env.GOOGLE_OAUTH_REFRESH_TOKEN = '';
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';

let calculateDistance, otpUtils, encryption, tokenUtils, pricing, aiClientModule, faceService;

before(async () => {
    calculateDistance = (await import('../utils/calculateDistance.js')).default;
    otpUtils = await import('../utils/otp.js');
    encryption = await import('../utils/encryption.js');
    tokenUtils = await import('../utils/generateToken.js');
    pricing = (await import('../config/consultationPricing.js')).default;
    aiClientModule = await import('../utils/aiClient.js');
    faceService = await import('../services/faceRecognition.service.js');
});

describe('calculateDistance (Haversine)', () => {
    test('returns 0 for the same point', () => {
        assert.ok(calculateDistance(28.6139, 77.2090, 28.6139, 77.2090) < 1e-9);
    });

    test('calculates Delhi to Mumbai distance (~1148 km)', () => {
        const d = calculateDistance(28.6139, 77.2090, 19.0760, 72.8777);
        assert.ok(d > 1100 && d < 1200, `got ${d}`);
    });

    test('is symmetric', () => {
        const a = calculateDistance(10, 20, 30, 40);
        const b = calculateDistance(30, 40, 10, 20);
        assert.ok(Math.abs(a - b) < 1e-9);
    });
});

describe('otp utilities', () => {
    test('generateOTP returns a 6 digit numeric string', () => {
        for (let i = 0; i < 20; i++) {
            assert.match(otpUtils.generateOTP(), /^\d{6}$/);
        }
    });

    test('getOtpExpiry is about 10 minutes ahead', () => {
        const diff = otpUtils.getOtpExpiry().getTime() - Date.now();
        assert.ok(diff > 9 * 60 * 1000 && diff <= 10 * 60 * 1000 + 1000);
    });
});

describe('encryption (AES-256-CBC)', () => {
    test('encrypts and decrypts round trip', () => {
        const text = JSON.stringify([0.1, 0.2, 0.3]);
        const enc = encryption.encryptData(text);
        assert.notEqual(enc, text);
        assert.match(enc, /^[0-9a-f]+:[0-9a-f]+$/);
        assert.equal(encryption.decryptData(enc), text);
    });

    test('produces different ciphertext for the same input (random IV)', () => {
        assert.notEqual(encryption.encryptData('abc'), encryption.encryptData('abc'));
    });

    test('empty input returns empty output', () => {
        assert.equal(encryption.encryptData(''), '');
        assert.equal(encryption.decryptData(''), '');
    });

    test('tampered ciphertext returns null', () => {
        const enc = encryption.encryptData('secret');
        const bad = enc.slice(0, -2) + (enc.endsWith('00') ? 'ff' : '00');
        assert.equal(encryption.decryptData(bad), null);
        assert.equal(encryption.decryptData('not-a-valid-payload'), null);
    });
});

describe('generateToken', () => {
    test('access token signs id and role and expires in 15m', async () => {
        const jwt = (await import('jsonwebtoken')).default;
        const token = tokenUtils.generateAccessToken('507f1f77bcf86cd799439011', 'patient');
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        assert.equal(decoded.id, '507f1f77bcf86cd799439011');
        assert.equal(decoded.role, 'patient');
        assert.equal(decoded.exp - decoded.iat, 15 * 60);
    });

    test('refresh token carries isRefreshToken flag and long expiry', async () => {
        const jwt = (await import('jsonwebtoken')).default;
        const token = tokenUtils.generateRefreshToken('507f1f77bcf86cd799439011', 'doctor');
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        assert.equal(decoded.isRefreshToken, true);
        assert.equal(decoded.role, 'doctor');
        assert.equal(decoded.exp - decoded.iat, 30 * 24 * 60 * 60);
    });

    test('default export matches access token generator', () => {
        assert.equal(tokenUtils.default, tokenUtils.generateAccessToken);
    });
});

describe('consultation pricing', () => {
    test('has expected tier prices', () => {
        assert.deepEqual(pricing, { chat: 100, voice: 200, video: 300 });
    });
});

describe('aiClient provider routing', () => {
    test('gemini model uses Google Gemini provider', () => {
        process.env.GEMINI_API_KEY = 'gemini-dummy';
        process.env.GROQ_API_KEY = 'groq-dummy';
        const cfg = aiClientModule.getAIProviderConfig('gemini-3.5-flash-lite');
        assert.equal(cfg.provider, 'Google Gemini');
        assert.equal(cfg.model, 'gemini-3.5-flash-lite');
        assert.ok(cfg.client);
    });

    test('legacy 2.5 gemini name maps to gemini-3.5-flash-lite', () => {
        process.env.GEMINI_API_KEY = 'gemini-dummy';
        const cfg = aiClientModule.getAIProviderConfig('gemini-2.5-pro');
        assert.equal(cfg.provider, 'Google Gemini');
        assert.equal(cfg.model, 'gemini-3.5-flash-lite');
    });

    test('llama model routes to Groq and maps to qwen', () => {
        process.env.GEMINI_API_KEY = 'gemini-dummy';
        process.env.GROQ_API_KEY = 'groq-dummy';
        const cfg = aiClientModule.getAIProviderConfig('llama-3.3-70b-versatile');
        assert.equal(cfg.provider, 'Groq');
        assert.equal(cfg.model, 'qwen/qwen3.8-27b');
        assert.equal(cfg.fallbackModel, 'allam-2-7b');
    });

    test('missing Gemini key with Groq key falls back to Groq', () => {
        process.env.GEMINI_API_KEY = '';
        process.env.GROQ_API_KEY = 'groq-dummy';
        const cfg = aiClientModule.getAIProviderConfig('gemini-3.5-flash-lite');
        assert.equal(cfg.provider, 'Groq');
        process.env.GEMINI_API_KEY = 'gemini-dummy';
    });
});

describe('faceRecognition.cosineSimilarity', () => {
    test('identical vectors give 1', () => {
        assert.equal(faceService.cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
    });

    test('orthogonal vectors give 0', () => {
        assert.equal(faceService.cosineSimilarity([1, 0], [0, 1]), 0);
    });

    test('opposite vectors give -1', () => {
        assert.equal(faceService.cosineSimilarity([1, 0], [-1, 0]), -1);
    });

    test('mismatched length or zero vector gives 0', () => {
        assert.equal(faceService.cosineSimilarity([1, 0], [1, 0, 0]), 0);
        assert.equal(faceService.cosineSimilarity([0, 0], [1, 1]), 0);
        assert.equal(faceService.cosineSimilarity(null, [1]), 0);
    });
});

describe('sendEmail mock mode', () => {
    test('resolves without throwing when OAuth env is missing', async () => {
        const sendEmail = (await import('../utils/sendEmail.js')).default;
        await assert.doesNotReject(sendEmail({ email: 'x@test.local', subject: 's', message: 'm' }));
    });
});

describe('doctorStatus.computeDoctorStatus', () => {
    test('returns available for missing doctor', async () => {
        const { computeDoctorStatus } = await import('../utils/doctorStatus.js');
        assert.equal(await computeDoctorStatus(null), 'available');
    });
});

describe('auth token security helpers', () => {
    test('access and refresh tokens carry tokenVersion; refresh tokens have unique jti', async () => {
        const jwt = (await import('jsonwebtoken')).default;
        const access = tokenUtils.generateAccessToken('507f1f77bcf86cd799439011', 'patient', 3);
        const d1 = jwt.verify(access, process.env.JWT_SECRET);
        assert.equal(d1.tv, 3);

        const r1 = tokenUtils.generateRefreshToken('507f1f77bcf86cd799439011', 'patient', 3);
        const r2 = tokenUtils.generateRefreshToken('507f1f77bcf86cd799439011', 'patient', 3);
        const d2 = jwt.verify(r1, process.env.JWT_SECRET);
        const d3 = jwt.verify(r2, process.env.JWT_SECRET);
        assert.equal(d2.tv, 3);
        assert.ok(d2.jti);
        assert.notEqual(d2.jti, d3.jti);
    });

    test('hashToken is stable sha256 hex and differs for different tokens', () => {
        const a = tokenUtils.hashToken('token-a');
        const b = tokenUtils.hashToken('token-b');
        assert.match(a, /^[a-f0-9]{64}$/);
        assert.equal(a, tokenUtils.hashToken('token-a'));
        assert.notEqual(a, b);
    });
});

describe('upload content validation', () => {
    test('accepts real image and PDF signatures and rejects spoofed files', async () => {
        const { validateBufferContent } = await import('../middleware/upload.middleware.js');
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
        const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
        const pdf = Buffer.from('%PDF-1.4\n...');
        assert.equal(validateBufferContent(png, 'a.png', 'image/png'), true);
        assert.equal(validateBufferContent(jpeg, 'a.jpg', 'image/jpeg'), true);
        assert.equal(validateBufferContent(pdf, 'a.pdf', 'application/pdf'), true);
        assert.equal(validateBufferContent(Buffer.from('not a png'), 'fake.png', 'image/png'), false);
        assert.equal(validateBufferContent(png, 'a.txt', 'text/plain'), false);
        assert.equal(validateBufferContent(png, 'a.svg', 'image/svg+xml'), false);
    });
});
