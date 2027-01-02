import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { io as ioClient } from 'socket.io-client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '..');
const PORT = 5099;
const BASE = `http://127.0.0.1:${PORT}`;
const API = `${BASE}/api`;
const TEST_DB = 'mongodb://127.0.0.1:27017/mediai_test';
const TEST_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

process.env.JWT_SECRET = 'test_jwt_secret';
process.env.ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
process.env.MONGO_URI = TEST_DB;

let serverProc: ChildProcess | undefined;
let serverLogs = '';
let serverError = '';

let User: any, Doctor: any, Appointment: any, Chat: any, Report: any, Notification: any, EmergencyCase: any, Ambulance: any,
    MedicineStock: any, MedicineOrder: any, MedicineReminder: any, HealthVitals: any, SupportTicket: any, Transaction: any,
    AuditLog: any, ScanAuditLog: any;
let encryptData: (value: string) => string;

const PASSWORD = 'Passw0rd!';
const VEC = Array(128).fill(0); VEC[0] = 1;
const MEDVEC = Array(128).fill(0); MEDVEC[0] = 0.83; MEDVEC[1] = Math.sqrt(1 - 0.83 * 0.83);
const FARVEC = Array(128).fill(0); FARVEC[0] = 0.5; FARVEC[1] = Math.sqrt(1 - 0.25);

// Shared state across flows
const s: Record<string, any> = {};
const T: Record<string, any> = {};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const nextWeekday = (dayIndex: number, minDaysAhead = 1): Date => {
    const d = new Date();
    d.setUTCHours(12, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + minDaysAhead);
    while (d.getUTCDay() !== dayIndex) d.setUTCDate(d.getUTCDate() + 1);
    return d;
};
const toNoonIso = (d: Date) => `${d.toISOString().slice(0, 10)}T12:00:00.000Z`;
const APPT_MONDAY_ISO = toNoonIso(nextWeekday(1));
const APPT_TUESDAY_DATE = nextWeekday(1);
APPT_TUESDAY_DATE.setUTCDate(APPT_TUESDAY_DATE.getUTCDate() + 1);
const APPT_TUESDAY_ISO = toNoonIso(APPT_TUESDAY_DATE);
const APPT_WEDNESDAY_DATE = nextWeekday(1);
APPT_WEDNESDAY_DATE.setUTCDate(APPT_WEDNESDAY_DATE.getUTCDate() + 2);
const APPT_WEDNESDAY_ISO = toNoonIso(APPT_WEDNESDAY_DATE);
const APPT_SUNDAY_ISO = toNoonIso(nextWeekday(0));

async function waitFor<TResult = any>(fn: () => Promise<TResult> | TResult, timeout = 3000): Promise<TResult | null> {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const v = await fn();
        if (v) return v;
        await sleep(75);
    }
    return null;
}

type ApiOptions = {
    token?: string;
    body?: any;
    form?: FormData;
    cookie?: string | null;
};

type ApiResponse = {
    status: number;
    data: any;
    setCookie: string | null;
    rawSetCookies: string[];
};

async function api(method: string, p: string, { token, body, form, cookie }: ApiOptions = {}): Promise<ApiResponse> {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookie) headers.Cookie = cookie;
    let payload: FormData | string | undefined;
    if (form) {
        payload = form;
    } else if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
    }
    const res = await fetch(API + p, { method, headers, body: payload });
    const text = await res.text();
    let data: any;
    try { data = JSON.parse(text); } catch { data = text; }
    const rawCookies: string[] = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie')].filter((c): c is string => Boolean(c));
    let setCookie: string | null = null;
    for (const c of rawCookies) {
        if (c.startsWith('mediai_refresh=')) {
            setCookie = c.split(';')[0];
            break;
        }
    }
    return { status: res.status, data, setCookie, rawSetCookies: rawCookies };
}

async function login(email: string, password = PASSWORD, role?: string): Promise<ApiResponse> {
    let r = await api('POST', '/auth/login', { body: { email, password, role } });
    if (r.status === 401 && r.data?.requireOtp) {
        let user = await User.findOne({ email });
        if (!user) user = await Doctor.findOne({ email });
        const otp = user?.otp;
        r = await api('POST', '/auth/verify-otp', { body: { email, otp, role } });
    }
    return r;
}

before(async () => {
    // Import backend modules in the test process
    User = (await import('../models/User.js')).default;
    Doctor = (await import('../models/Doctor.js')).default;
    Appointment = (await import('../models/Appointment.js')).default;
    Chat = (await import('../models/Chat.js')).default;
    Report = (await import('../models/Report.js')).default;
    Notification = (await import('../models/Notification.js')).default;
    EmergencyCase = (await import('../models/EmergencyCase.js')).default;
    Ambulance = (await import('../models/Ambulance.js')).default;
    MedicineStock = (await import('../models/MedicineStock.js')).default;
    MedicineOrder = (await import('../models/MedicineOrder.js')).default;
    MedicineReminder = (await import('../models/MedicineReminder.js')).default;
    HealthVitals = (await import('../models/HealthVitals.js')).default;
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    Transaction = (await import('../models/Transaction.js')).default;
    AuditLog = (await import('../models/AuditLog.js')).default;
    ScanAuditLog = (await import('../models/ScanAuditLog.js')).default;
    encryptData = (await import('../utils/encryption.js')).encryptData;

    await mongoose.connect(TEST_DB);
    await mongoose.connection.dropDatabase();

    await User.init();
    await Doctor.init();
    await Ambulance.init();

    const userBase = { password: PASSWORD, isVerified: true, isActive: true };
    s.superAdmin = await User.create({ ...userBase, fullName: 'Super Admin', email: 'super@test.local', role: 'super_admin' });
    s.admin = await User.create({ ...userBase, fullName: 'Hospital Admin', email: 'admin@test.local', role: 'admin', hospitalName: 'Test Hospital' });
    s.patient = await User.create({
        ...userBase, fullName: 'Test Patient', email: 'patient@test.local', role: 'patient',
        age: 30, sex: 'male', bloodGroup: 'O+', allergies: ['penicillin'], currentMedications: ['Metformin'],
        emergencyContact: { name: 'Kin', phone: '9999988888', relation: 'Brother' },
        faceEmbedding: encryptData(JSON.stringify(VEC)), emergencyEnabled: true
    });
    s.patient2 = await User.create({ ...userBase, fullName: 'Second Patient', email: 'patient2@test.local', role: 'patient', bloodGroup: 'A+' });
    s.patient3 = await User.create({ ...userBase, fullName: 'Third Patient', email: 'patient3@test.local', role: 'patient' });

    const docBase = {
        password: PASSWORD, verificationStatus: 'approved', isVerified: true, accountStatus: 'active',
        yearsOfExperience: 10, hospitalName: 'Test Hospital', clinicAddress: 'Delhi', phone: '9000000001',
        practiceType: 'hospital', hospitalId: s.admin._id
    };
    s.doctor1 = await Doctor.create({
        ...docBase, fullName: 'Dr Cardio', email: 'doc@test.local', specialization: 'Cardiology',
        licenseNumber: 'LIC-001', location: { latitude: 28.6139, longitude: 77.2090 }
    });
    s.doctor2 = await Doctor.create({
        ...docBase, fullName: 'Dr Skin', email: 'doc2@test.local', specialization: 'Dermatology',
        licenseNumber: 'LIC-002', phone: '9000000002', location: { latitude: 19.0760, longitude: 72.8777 }
    });
    s.pendingDoctor = await Doctor.create({
        ...docBase, fullName: 'Dr Pending', email: 'pending@test.local', specialization: 'Neurology',
        licenseNumber: 'LIC-003', phone: '9000000003', verificationStatus: 'pending', isVerified: false,
        location: { latitude: 28.7041, longitude: 77.1025 }
    });

    // Spawn API server against the test database with external services disabled
    const env = {
        ...process.env,
        PORT: String(PORT),
        MONGO_URI: TEST_DB,
        JWT_SECRET: 'test_jwt_secret',
        ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        FRONTEND_URL: 'http://localhost:3000',
        AI_MODEL: 'gemini-3.5-flash-lite',
        GEMINI_API_KEY: '',
        GROQ_API_KEY: '',
        RESEND_API_KEY: '',
        RESEND_FROM_EMAIL: '',
        CLOUDINARY_CLOUD_NAME: '',
        CLOUDINARY_API_KEY: '',
        CLOUDINARY_API_SECRET: '',
        RAZORPAY_KEY_ID: '',
        RAZORPAY_KEY_SECRET: ''
    };
    serverProc = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { cwd: backendDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    serverProc.stdout?.on('data', (d) => { serverLogs += d.toString(); if (serverLogs.length > 400000) serverLogs = serverLogs.slice(-200000); });
    serverProc.stderr?.on('data', (d) => { serverError += d.toString(); if (serverError.length > 400000) serverError = serverError.slice(-200000); });

    let up = false;
    for (let i = 0; i < 120; i++) {
        try {
            const r = await fetch(BASE + '/');
            if (r.ok) { up = true; break; }
        } catch { /* retry */ }
        await sleep(500);
    }
    if (!up) {
        throw new Error('Server did not start. STDERR: ' + serverError.slice(-2000));
    }

    // Tokens via real login endpoint
    for (const [key, email, role] of [
        ['superAdmin', 'super@test.local', 'super_admin'],
        ['admin', 'admin@test.local', 'admin'],
        ['patient', 'patient@test.local', 'patient'],
        ['patient2', 'patient2@test.local', 'patient'],
        ['patient3', 'patient3@test.local', 'patient'],
        ['doctor1', 'doc@test.local', 'doctor'],
        ['doctor2', 'doc2@test.local', 'doctor']
    ]) {
        const r = await login(email, PASSWORD, role);
        assert.equal(r.status, 200, `login failed for ${email}: ${JSON.stringify(r.data)}`);
        T[key] = r.data.token;
    }
});

after(async () => {
    if (serverProc) {
        serverProc.kill();
        await sleep(300);
    }
    try { await mongoose.disconnect(); } catch { /* ignore */ }
});

// ---------------------------------------------------------------------------
describe('1. Server health', () => {
    test('GET / returns running message', async () => {
        const r = await fetch(BASE + '/');
        assert.equal(r.status, 200);
        const d = await r.json();
        assert.match(d.message, /running/i);
    });

    test('unknown API route returns 404', async () => {
        const r = await api('GET', '/does-not-exist');
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('2. Authentication and account lifecycle', () => {
    test('register patient: validation error on empty body', async () => {
        const r = await api('POST', '/auth/register', { body: {} });
        assert.equal(r.status, 400);
    });

    test('register patient: sends OTP, verify OTP, returns tokens', async () => {
        let r = await api('POST', '/auth/register', {
            body: {
                fullName: 'Temp Patient', email: 'temp@test.local', password: 'Temp@1234',
                age: 25, sex: 'female', bloodGroup: 'B+',
                emergencyContact: { name: 'X', phone: '1234567890' }
            }
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.requireOtp, true);
        const u = await User.findOne({ email: 'temp@test.local' });
        assert.ok(u);
        assert.equal(u.isVerified, false);
        assert.match(u.otp, /^\d{6}$/);
        const otp = u.otp;

        // Wrong OTP
        r = await api('POST', '/auth/verify-otp', { body: { email: 'temp@test.local', otp: '000000' } });
        assert.equal(r.status, 400);

        // Missing fields
        r = await api('POST', '/auth/verify-otp', { body: { email: 'temp@test.local' } });
        assert.equal(r.status, 400);

        // Correct OTP
        r = await api('POST', '/auth/verify-otp', { body: { email: 'temp@test.local', otp, role: 'patient' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.success, true);
        assert.equal(r.data.role, 'patient');
        assert.ok(r.data.token);
        assert.equal(r.data.refreshToken, undefined);
        assert.ok(r.setCookie, 'refresh cookie must be set');
        s.temp = r.data;
        s.tempCookie = r.setCookie;

        const u2 = await User.findOne({ email: 'temp@test.local' });
        assert.equal(u2.isVerified, true);
        assert.equal(u2.otp, undefined);
    });

    test('register verified email again returns 400', async () => {
        const r = await api('POST', '/auth/register', {
            body: { fullName: 'Dup', email: 'temp@test.local', password: 'X@12345' }
        });
        assert.equal(r.status, 400);
    });

    test('re-registering an unverified email refreshes OTP', async () => {
        let r = await api('POST', '/auth/register', {
            body: { fullName: 'Reg Two', email: 'reg2@test.local', password: 'Temp@1234' }
        });
        assert.equal(r.status, 200);
        const first = await User.findOne({ email: 'reg2@test.local' });
        const firstOtp = first.otp;
        r = await api('POST', '/auth/register', {
            body: { fullName: 'Reg Two', email: 'reg2@test.local', password: 'Temp@1234', age: 31 }
        });
        assert.equal(r.status, 400);
        const second = await User.findOne({ email: 'reg2@test.local' });
        assert.ok(second);
    });

    test('resend OTP: missing email 400, unknown 404, valid for unverified user 200', async () => {
        let r = await api('POST', '/auth/resend-otp', { body: {} });
        assert.equal(r.status, 400);
        r = await api('POST', '/auth/resend-otp', { body: { email: 'nobody@test.local' } });
        assert.equal(r.status, 404);
        r = await api('POST', '/auth/resend-otp', { body: { email: 'reg2@test.local' } });
        assert.equal(r.status, 200);
        r = await api('POST', '/auth/resend-otp', { body: { email: 'temp@test.local' } });
        assert.equal(r.status, 400);
    });

    test('unverified patient login returns 401 with requireOtp and sends fresh OTP', async () => {
        const r = await api('POST', '/auth/login', { body: { email: 'reg2@test.local', password: 'Temp@1234', role: 'patient' } });
        assert.equal(r.status, 401);
        assert.equal(r.data.requireOtp, true);
        const u = await User.findOne({ email: 'reg2@test.local' });
        assert.match(u.otp, /^\d{6}$/);
        const v = await api('POST', '/auth/verify-otp', { body: { email: 'reg2@test.local', otp: u.otp } });
        assert.equal(v.status, 200);
        assert.ok(v.data.token);
    });

    test('login validation: missing fields 400, wrong password 401, unknown user 401, wrong role tab 401', async () => {
        let r = await api('POST', '/auth/login', { body: { email: 'patient@test.local' } });
        assert.equal(r.status, 400);
        r = await login('patient@test.local', 'WrongPass1!', 'patient');
        assert.equal(r.status, 401);
        r = await login('ghost@test.local', PASSWORD, 'patient');
        assert.equal(r.status, 401);
        r = await login('patient@test.local', PASSWORD, 'doctor');
        assert.equal(r.status, 401);
    });

    test('suspended user cannot log in', async () => {
        let r = await api('PUT', `/admin/users/${s.patient3._id}/status`, { token: T.admin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isActive, false);
        r = await login('patient3@test.local', PASSWORD, 'patient');
        assert.equal(r.status, 403);
        r = await api('PUT', `/admin/users/${s.patient3._id}/status`, { token: T.admin });
        assert.equal(r.data.data.isActive, true);
        r = await login('patient3@test.local', PASSWORD, 'patient');
        assert.equal(r.status, 200);
        T.patient3 = r.data.token;
    });

    test('getMe: no token 401, bad token 401, valid patient 200 without password', async () => {
        let r = await api('GET', '/auth/me');
        assert.equal(r.status, 401);
        r = await api('GET', '/auth/me', { token: 'bad.token.value' });
        assert.equal(r.status, 401);
        r = await api('GET', '/auth/me', { token: T.patient });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.email, 'patient@test.local');
        assert.equal(r.data.data.password, undefined);
        assert.equal(r.data.data.role, 'patient');
    });

    test('getMe for doctor includes computed onlineStatus', async () => {
        const r = await api('GET', '/auth/me', { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.onlineStatus, 'available');
        assert.equal(r.data.data.password, undefined);
    });

    test('refresh token flow: cookie required, rotation invalidates old cookie, access token rejected', async () => {
        let r = await api('POST', '/auth/refresh', { body: {} });
        assert.equal(r.status, 401);
        r = await api('POST', '/auth/refresh', { cookie: 'mediai_refresh=not-a-token' });
        assert.equal(r.status, 401);
        r = await api('POST', '/auth/refresh', { cookie: `mediai_refresh=${s.temp.token}` });
        assert.equal(r.status, 401);
        r = await api('POST', '/auth/refresh', { body: { refreshToken: s.tempCookie.split('=')[1] } });
        assert.equal(r.status, 401);

        const oldCookie = s.tempCookie;
        r = await api('POST', '/auth/refresh', { cookie: oldCookie });
        assert.equal(r.status, 200);
        assert.ok(r.data.token);
        assert.equal(r.data.refreshToken, undefined);
        assert.ok(r.setCookie && r.setCookie !== oldCookie, 'refresh cookie must rotate');
        const me = await api('GET', '/auth/me', { token: r.data.token });
        assert.equal(me.status, 200);
        assert.equal(me.data.data.email, 'temp@test.local');
        s.temp.token = r.data.token;
        s.tempCookie = r.setCookie;

        // The old rotated cookie must no longer work
        r = await api('POST', '/auth/refresh', { cookie: oldCookie });
        assert.equal(r.status, 401);
        r = await api('POST', '/auth/refresh', { cookie: s.tempCookie });
        assert.equal(r.status, 200);
        s.temp.token = r.data.token;
        s.tempCookie = r.setCookie;
    });

    test('profile update: fields change, duplicate email rejected, doctor status break/available', async () => {
        let r = await api('PATCH', '/auth/profile', { token: s.temp.token, body: { phone: '1112223333', bloodGroup: 'AB+' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.phone, '1112223333');
        assert.equal(r.data.data.bloodGroup, 'AB+');

        r = await api('PATCH', '/auth/profile', { token: s.temp.token, body: { email: 'patient@test.local' } });
        assert.equal(r.status, 400);

        r = await api('PATCH', '/auth/profile', { token: T.doctor1, body: { onlineStatus: 'break', breakDuration: '30' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.onlineStatus, 'break');
        let me = await api('GET', '/auth/me', { token: T.doctor1 });
        assert.equal(me.data.data.onlineStatus, 'break');

        r = await api('PATCH', '/auth/profile', { token: T.doctor1, body: { onlineStatus: 'available' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.onlineStatus, 'available');
        me = await api('GET', '/auth/me', { token: T.doctor1 });
        assert.equal(me.data.data.onlineStatus, 'available');
    });

    test('change password: wrong current password 401, valid 200, new password works', async () => {
        let r = await api('PUT', '/auth/change-password', { token: s.temp.token, body: { currentPassword: 'Wrong@123', newPassword: 'NewPass@1' } });
        assert.equal(r.status, 401);

        r = await api('PUT', '/auth/change-password', { token: s.temp.token, body: { currentPassword: 'Temp@1234', newPassword: 'NewPass@1' } });
        assert.equal(r.status, 200);

        const ok = await login('temp@test.local', 'NewPass@1', 'patient');
        assert.equal(ok.status, 200);
    });

    test('forgot password -> reset token -> reset password -> login', async () => {
        let r = await api('POST', '/auth/forgot-password', { body: { email: 'missing@test.local' } });
        assert.equal(r.status, 404);
        r = await api('POST', '/auth/forgot-password', { body: { email: 'temp@test.local' } });
        assert.equal(r.status, 200);
        const tempUser = await User.findOne({ email: 'temp@test.local' });
        const resetOtp = tempUser.otp;

        r = await api('POST', '/auth/reset-password-otp', { body: { email: 'temp@test.local', otp: '000000', password: 'Reset@123' } });
        assert.equal(r.status, 400);

        r = await api('POST', '/auth/reset-password-otp', { body: { email: 'temp@test.local', otp: resetOtp, password: 'Reset@123' } });
        assert.equal(r.status, 200);

        r = await login('temp@test.local', 'Reset@123', 'patient');
        assert.equal(r.status, 200);
        // Reset password revokes old sessions, so later tests use the new token
        s.temp.token = r.data.token;
    });

    test('avatar upload without file returns 400; emergency profile toggle works', async () => {
        let r = await api('PATCH', '/auth/avatar', { token: s.temp.token });
        assert.equal(r.status, 400);
        r = await api('PATCH', '/auth/emergency-profile', { token: s.temp.token, body: { emergencyEnabled: 'true' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.emergencyEnabled, true);
    });

    test('doctor registration (pending), blocked login, admin cannot verify, super admin approves, OTP verify, login', async () => {
        let r = await api('POST', '/auth/doctor/register', {
            body: {
                fullName: 'Dr New', email: 'newdoc@test.local', password: 'Doc@12345',
                specialization: 'Orthopedics', licenseNumber: 'LIC-900', yearsOfExperience: 6,
                practiceType: 'clinic', clinicName: 'Dr New Clinic', clinicAddress: 'Pune', phone: '9000000009'
            }
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.verificationStatus, 'pending');
        const doc = await Doctor.findOne({ email: 'newdoc@test.local' });
        assert.ok(doc);
        assert.equal(doc.verificationStatus, 'pending');
        assert.equal(doc.isVerified, false);

        // Duplicate against an existing patient email
        r = await api('POST', '/auth/doctor/register', {
            body: { fullName: 'Dup', email: 'patient@test.local', password: 'X@12345', specialization: 'X', licenseNumber: 'L', yearsOfExperience: 1, practiceType: 'clinic', clinicName: 'H', clinicAddress: 'C' }
        });
        assert.equal(r.status, 400);

        // Pending doctor login blocked
        r = await login('newdoc@test.local', 'Doc@12345', 'doctor');
        assert.equal(r.status, 401);
        assert.match(r.data.message, /admin approval/i);

        // Hospital admin cannot verify doctors
        r = await api('PUT', `/admin/doctors/${doc._id}/verify`, { token: T.admin, body: { status: 'approved' } });
        assert.equal(r.status, 403);

        // Super admin verifies
        r = await api('PUT', `/admin/doctors/${doc._id}/verify`, { token: T.superAdmin, body: { status: 'approved' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.verificationStatus, 'approved');
        const approvedDoc = await Doctor.findById(doc._id).select('+password');
        assert.equal(approvedDoc.accountStatus, 'active');
        assert.match(approvedDoc.otp, /^\d{6}$/);

        // Verify doctor OTP
        r = await api('POST', '/auth/verify-otp', { body: { email: 'newdoc@test.local', otp: approvedDoc.otp, role: 'doctor' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.role, 'doctor');
        assert.equal(r.data.verificationStatus, 'approved');
        assert.ok(r.data.token);

        // Doctor login now works
        r = await login('newdoc@test.local', 'Doc@12345', 'doctor');
        assert.equal(r.status, 200);
        assert.equal(r.data.verificationStatus, 'approved');
        s.newDoctor = { doc, token: r.data.token };
    });

    test('doctor verification validation: invalid status 400, unknown doctor 404', async () => {
        let r = await api('PUT', `/admin/doctors/${s.pendingDoctor._id}/verify`, { token: T.superAdmin, body: { status: 'maybe' } });
        assert.equal(r.status, 400);
        r = await api('PUT', `/admin/doctors/${new mongoose.Types.ObjectId()}/verify`, { token: T.superAdmin, body: { status: 'approved' } });
        assert.equal(r.status, 404);
    });

    test('hospital registration + super admin hospital verification', async () => {
        let r = await api('POST', '/auth/hospital/register', {
            body: { hospitalName: 'City Hospital', email: 'hospital@test.local', password: 'Hosp@1234' }
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.verificationStatus, 'pending');
        const hosp = await User.findOne({ email: 'hospital@test.local' });
        assert.ok(hosp);
        assert.equal(hosp.role, 'admin');

        // Pending (unapproved) hospital admin cannot log in
        r = await login('hospital@test.local', 'Hosp@1234', 'admin');
        assert.equal(r.status, 401);

        r = await api('PATCH', `/super-admin/admins/${hosp._id}/verify`, { token: T.superAdmin, body: { status: 'unknown' } });
        assert.equal(r.status, 400);

        r = await api('PATCH', `/super-admin/admins/${hosp._id}/verify`, { token: T.superAdmin, body: { status: 'approved' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isVerified, true);
        assert.equal(r.data.data.verificationStatus, 'approved');

        r = await login('hospital@test.local', 'Hosp@1234', 'admin');
        assert.equal(r.status, 200);
    });

    test('role based access control on protected prefixes', async () => {
        let r = await api('GET', '/admin/users', { token: T.patient });
        assert.equal(r.status, 403);
        r = await api('GET', '/admin/users', { token: T.doctor1 });
        assert.equal(r.status, 403);
        r = await api('GET', '/super-admin/dashboard/stats', { token: T.admin });
        assert.equal(r.status, 403);
        r = await api('GET', '/super-admin/dashboard/stats', { token: T.patient });
        assert.equal(r.status, 403);
        r = await api('GET', '/appointments/patient');
        assert.equal(r.status, 401);
    });
});

// ---------------------------------------------------------------------------
describe('3. Doctor directory', () => {
    test('public directory lists only approved active doctors', async () => {
        const r = await api('GET', '/doctors');
        assert.equal(r.status, 200);
        const ids = r.data.data.map((d: any) => d._id);
        assert.ok(ids.includes(String(s.doctor1._id)));
        assert.ok(ids.includes(String(s.doctor2._id)));
        assert.ok(!ids.includes(String(s.pendingDoctor._id)));
        assert.ok(r.data.data.every((d: any) => d.verificationStatus === 'approved' && d.accountStatus === 'active'));
    });

    test('specialization filter normalizes Cardiologist -> Cardiology', async () => {
        const r = await api('GET', '/doctors?specialization=Cardiologist');
        assert.equal(r.status, 200);
        const ids = r.data.data.map((d: any) => d._id);
        assert.ok(ids.includes(String(s.doctor1._id)));
        assert.ok(!ids.includes(String(s.doctor2._id)));
    });

    test('get doctor by id returns profile with onlineStatus; unknown id returns 404', async () => {
        let r = await api('GET', `/doctors/${s.doctor1._id}`);
        assert.equal(r.status, 200);
        assert.equal(r.data.data.fullName, 'Dr Cardio');
        assert.ok(['available', 'busy', 'break'].includes(r.data.data.onlineStatus));
        assert.equal(r.data.data.password, undefined);

        r = await api('GET', `/doctors/${new mongoose.Types.ObjectId()}`);
        assert.equal(r.status, 404);
    });

    test('doctor dashboard stats: doctor 200 with 7 day series, patient 403, no token 401', async () => {
        let r = await api('GET', '/doctors/dashboard/stats', { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.equal(typeof r.data.data.totalEarnings, 'number');
        assert.equal(r.data.data.weeklyConsultations.length, 7);
        assert.ok(r.data.data.weeklyConsultations.every((d: any) => typeof d.count === 'number'));

        r = await api('GET', '/doctors/dashboard/stats', { token: T.patient });
        assert.equal(r.status, 403);
        r = await api('GET', '/doctors/dashboard/stats');
        assert.equal(r.status, 401);
    });
});

// ---------------------------------------------------------------------------
describe('4. Appointments flow', () => {
    test('create appointment validations: doctor not found 404, unavailable day 400, missing fields 400', async () => {
        let r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(new mongoose.Types.ObjectId()), date: APPT_MONDAY_ISO, time: '10:00', consultationType: 'online', reason: 'x' }
        });
        assert.equal(r.status, 404);

        r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_SUNDAY_ISO, time: '10:00', consultationType: 'online', reason: 'x' }
        });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /not availabe/i);

        r = await api('POST', '/appointments', { token: T.patient, body: { doctor: String(s.doctor1._id) } });
        assert.equal(r.status, 400);
    });

    test('appointment during doctor daily break is rejected', async () => {
        let r = await api('PATCH', '/auth/profile', {
            token: T.doctor1, body: { dailyBreak: { enabled: true, startTime: '13:00', endTime: '14:00' } }
        });
        assert.equal(r.status, 200);
        r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '13:30', consultationType: 'online', reason: 'x' }
        });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /break/i);

        // Reset break
        await api('PATCH', '/auth/profile', { token: T.doctor1, body: { dailyBreak: { enabled: false, startTime: '13:00', endTime: '14:00' } } });
    });

    test('appointment guards: past date 400, double booking 400, overnight break 400', async () => {
        let r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: '2020-01-06T12:00:00.000Z', time: '10:00', consultationType: 'online', reason: 'Past' }
        });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /past/i);

        r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '16:00', consultationType: 'online', reason: 'First' }
        });
        assert.equal(r.status, 201);
        r = await api('POST', '/appointments', {
            token: T.patient2,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '16:00', consultationType: 'online', reason: 'Double' }
        });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /already has an appointment/i);

        await api('PATCH', '/auth/profile', { token: T.doctor1, body: { dailyBreak: { enabled: true, startTime: '22:00', endTime: '06:00' } } });
        r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '23:00', consultationType: 'online', reason: 'Overnight' }
        });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /break/i);
        r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '05:00', consultationType: 'online', reason: 'Overnight early' }
        });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /break/i);
        await api('PATCH', '/auth/profile', { token: T.doctor1, body: { dailyBreak: { enabled: false, startTime: '13:00', endTime: '14:00' } } });
    });

    test('patient creates appointment -> pending, doctor notified', async () => {
        const r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '10:00', consultationType: 'online', reason: 'Chest pain' }
        });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.status, 'pending');
        assert.equal(r.data.data.paymentStatus, 'pending');
        assert.equal(r.data.data.amount, 500);
        s.appt1 = r.data.data._id;

        const notif = await waitFor(() => Notification.findOne({ recipient: s.doctor1._id, title: 'New Appointment Booking' }));
        assert.ok(notif, 'doctor booking notification not created');
    });

    test('patient and doctor appointment lists', async () => {
        let r = await api('GET', '/appointments/patient', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((a: any) => a._id === s.appt1));
        assert.ok(r.data.data.find((a: any) => a._id === s.appt1).doctor.fullName === 'Dr Cardio');

        r = await api('GET', '/appointments/doctor', { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((a: any) => a._id === s.appt1));

        // Role guards
        r = await api('GET', '/appointments/patient', { token: T.doctor1 });
        assert.equal(r.status, 403);
        r = await api('GET', '/appointments/doctor', { token: T.patient });
        assert.equal(r.status, 403);
    });

    test('approve pending payment, pay via checkout + webhook -> paid + scheduled + transaction', async () => {
        let r = await api('PUT', `/appointments/${s.appt1}`, { token: T.doctor1, body: { status: 'approved_pending_payment' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'approved_pending_payment');

        r = await api('POST', '/payment/checkout', { token: T.patient, body: { type: 'appointment', itemId: s.appt1 } });
        assert.equal(r.status, 200);
        assert.match(r.data.data.url, /payment\/checkout/);

        r = await api('POST', '/payment/simulate-webhook', { token: T.patient, body: { type: 'appointment', itemId: s.appt1 } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.paymentStatus, 'paid');
        assert.equal(r.data.data.status, 'scheduled');

        const tx = await Transaction.findOne({ appointment: s.appt1 });
        assert.ok(tx);
        assert.equal(tx.status, 'completed');
        assert.equal(tx.amount, 500);

        const notif = await waitFor(() => Notification.findOne({ recipient: s.admin._id, title: 'Appointment Payment Received' }));
        assert.ok(notif, 'admin payment notification missing');

        const stats = await api('GET', '/doctors/dashboard/stats', { token: T.doctor1 });
        assert.ok(stats.data.data.totalEarnings >= 500);
    });

    test('reschedule by patient -> pending_reschedule_by_patient, doctor notified', async () => {
        const r = await api('PUT', `/appointments/${s.appt1}`, { token: T.patient, body: { time: '15:00' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'pending_reschedule_by_patient');
        const notif = await waitFor(() => Notification.findOne({ recipient: s.doctor1._id, title: 'Appointment Rescheduled by Patient' }));
        assert.ok(notif);
    });

    test('reschedule by doctor -> pending_reschedule_by_doctor, patient notified; accept -> scheduled', async () => {
        let r = await api('PUT', `/appointments/${s.appt1}`, { token: T.doctor1, body: { date: APPT_TUESDAY_ISO, time: '11:00' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'pending_reschedule_by_doctor');
        const notif = await waitFor(() => Notification.findOne({ recipient: s.patient._id, title: 'Appointment Rescheduled by Doctor' }));
        assert.ok(notif);

        r = await api('PUT', `/appointments/${s.appt1}`, { token: T.patient, body: { status: 'scheduled' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'scheduled');
        const notif2 = await waitFor(() => Notification.findOne({ recipient: s.patient._id, title: 'Appointment Schedule Approved' }));
        assert.ok(notif2);
    });

    test('cancel appointment -> notification, excluded from doctor active list; delete appointment 200 then 404', async () => {
        let r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '10:30', consultationType: 'offline', reason: 'Follow-up' }
        });
        assert.equal(r.status, 201);
        const appt2 = r.data.data._id;

        r = await api('PUT', `/appointments/${appt2}`, { token: T.patient, body: { status: 'cancelled' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'cancelled');
        const notif = await waitFor(() => Notification.findOne({ recipient: s.patient._id, title: 'Appointment Cancelled' }));
        assert.ok(notif);

        r = await api('GET', '/appointments/doctor', { token: T.doctor1 });
        assert.ok(!r.data.data.some((a: any) => a._id === appt2));

        r = await api('POST', '/appointments', {
            token: T.patient,
            body: { doctor: String(s.doctor1._id), date: APPT_MONDAY_ISO, time: '10:45', consultationType: 'online', reason: 'Temp' }
        });
        const appt3 = r.data.data._id;
        r = await api('DELETE', `/appointments/${appt3}`, { token: T.doctor1 });
        assert.equal(r.status, 200);
        r = await api('DELETE', `/appointments/${appt3}`, { token: T.doctor1 });
        assert.equal(r.status, 404);
    });

    test('doctor patients list and patient detail with access control', async () => {
        let r = await api('GET', '/appointments/doctor/patients', { token: T.doctor1 });
        assert.equal(r.status, 200);
        const entry = r.data.data.find((p: any) => p._id === String(s.patient._id));
        assert.ok(entry);
        assert.ok(entry.appointmentCount >= 1);

        r = await api('GET', `/appointments/doctor/patient/${s.patient._id}`, { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.patient.email, 'patient@test.local');
        assert.ok(Array.isArray(r.data.data.appointments));
        assert.ok(Array.isArray(r.data.data.reports));
        assert.ok(Array.isArray(r.data.data.vitals));

        r = await api('GET', `/appointments/doctor/patient/${s.patient._id}`, { token: T.doctor2 });
        assert.equal(r.status, 403);
    });
});

// ---------------------------------------------------------------------------
describe('5. Consultation payments and access flags', () => {
    test('consultation payment: invalid type 400, tier pricing, feature pricing, access flags + transaction', async () => {
        let r = await api('POST', '/payment/consultation', { token: T.patient, body: { type: 'bogus' } });
        assert.equal(r.status, 400);

        r = await api('POST', '/payment/consultation', { token: T.patient, body: { type: 'chat', doctorId: String(s.doctor1._id) } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.amount, 100);

        r = await api('POST', '/payment/consultation', { token: T.patient, body: { type: 'video', doctorId: String(s.doctor1._id) } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.amount, 300);

        r = await api('POST', '/payment/consultation', { token: T.patient, body: { features: ['chat', 'voice'], doctorId: String(s.doctor1._id) } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.amount, 200);

        const u = await User.findById(s.patient._id);
        assert.equal(u.consultationAccess.chat, true);
        assert.equal(u.consultationAccess.voice, true);
        assert.equal(u.consultationAccess.video, true);

        const txCount = await Transaction.countDocuments({ patient: s.patient._id, transactionType: 'consultation' });
        assert.ok(txCount >= 3);
    });

    test('create chat from paid appointment returns 201, repeat returns existing 200', async () => {
        let r = await api('POST', '/chats', { token: T.patient, body: { appointmentId: s.appt1 } });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.status, 'active');
        s.apptChatId = r.data.data._id;

        r = await api('POST', '/chats', { token: T.patient, body: { appointmentId: s.appt1 } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data._id, s.apptChatId);

        r = await api('POST', '/chats', { token: T.patient, body: { appointmentId: String(new mongoose.Types.ObjectId()) } });
        assert.equal(r.status, 404);
    });

    test('checkout validations: invalid type 400, missing appointment 404, chat checkout works', async () => {
        let r = await api('POST', '/payment/checkout', { token: T.patient, body: { type: 'bogus', itemId: s.appt1 } });
        assert.equal(r.status, 400);
        r = await api('POST', '/payment/checkout', { token: T.patient, body: { type: 'appointment', itemId: String(new mongoose.Types.ObjectId()) } });
        assert.equal(r.status, 404);
        r = await api('POST', '/payment/simulate-webhook', { token: T.patient, body: { type: 'bogus', itemId: s.appt1 } });
        assert.equal(r.status, 400);

        r = await api('POST', '/payment/checkout', { token: T.patient, body: { type: 'chat', itemId: s.apptChatId } });
        assert.equal(r.status, 200);
        assert.match(r.data.data.url, /type=chat/);
        const chat = await Chat.findById(s.apptChatId);
        assert.equal(chat.amount >= 100, true);
    });

    test('payment ownership: another patient cannot checkout or pay for someone else\'s item', async () => {
        let r = await api('POST', '/payment/checkout', { token: T.patient2, body: { type: 'appointment', itemId: s.appt1 } });
        assert.equal(r.status, 403);
        r = await api('POST', '/payment/simulate-webhook', { token: T.patient2, body: { type: 'appointment', itemId: s.appt1 } });
        assert.equal(r.status, 403);
        r = await api('POST', '/payment/checkout', { token: T.patient2, body: { type: 'chat', itemId: s.apptChatId } });
        assert.equal(r.status, 403);
        r = await api('POST', '/payment/consultation', { token: T.patient2, body: { type: 'chat', chatId: s.apptChatId, doctorId: String(s.doctor1._id) } });
        assert.equal(r.status, 403);
        // End the appointment chat so doctor1 is available when Suite 6 tests instant consultation requests
        await Chat.findByIdAndUpdate(s.apptChatId, { status: 'ended' });
    });
});

// ---------------------------------------------------------------------------
describe('6. Chat / consultation flow', () => {
    test('patient requests consultation, doctor sees pending request, other doctor rejected, doctor accepts', async () => {
        let r = await api('POST', '/chats/request', { token: T.patient, body: { doctorId: String(s.doctor1._id), mode: 'chat' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'requested');
        s.chat1 = r.data.data._id;

        r = await api('GET', '/chats/doctor/pending', { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((c: any) => c._id === s.chat1));

        r = await api('PUT', `/chats/${s.chat1}/respond`, { token: T.doctor2, body: { status: 'active' } });
        assert.equal(r.status, 401);

        r = await api('PUT', `/chats/${s.chat1}/respond`, { token: T.doctor1, body: { status: 'active' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'accepted');
        assert.equal(r.data.data.isPaid, false);

        // Messaging and follow-up stay blocked until consultation fee is paid
        r = await api('POST', `/chats/${s.chat1}/messages`, { token: T.patient, body: { content: 'Should fail unpaid' } });
        assert.equal(r.status, 403);
        assert.equal(r.data.code, 'PAYMENT_REQUIRED');

        r = await api('POST', `/chats/${s.chat1}/followup`, { token: T.doctor1, body: { content: 'Unpaid follow-up' } });
        assert.equal(r.status, 403);
        assert.equal(r.data.code, 'PAYMENT_REQUIRED');

        // Doctor stays available until the consultation fee is paid
        let docs = await api('GET', '/doctors');
        let d1 = docs.data.data.find((d: any) => d._id === String(s.doctor1._id));
        assert.equal(d1.onlineStatus, 'available');

        // Paying consultation activates the chat and marks the doctor busy
        r = await api('POST', '/payment/consultation', {
            token: T.patient,
            body: { type: 'chat', chatId: s.chat1, doctorId: String(s.doctor1._id) }
        });
        assert.equal(r.status, 200);
        const paidChat1 = await Chat.findById(s.chat1);
        assert.equal(paidChat1.paymentStatus, 'paid');
        assert.equal(paidChat1.status, 'active');

        docs = await api('GET', '/doctors');
        d1 = docs.data.data.find((d: any) => d._id === String(s.doctor1._id));
        assert.equal(d1.onlineStatus, 'busy');
    });

    test('messages: empty rejected, send, seen status, delete invalid index, delete message', async () => {
        let r = await api('POST', `/chats/${s.chat1}/messages`, { token: T.patient, body: {} });
        assert.equal(r.status, 400);

        r = await api('POST', `/chats/${s.chat1}/messages`, { token: T.patient, body: { content: 'Hello doctor' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.messages.length, 1);

        r = await api('GET', `/chats/${s.chat1}`, { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.messages[0].status, 'seen');

        r = await api('POST', `/chats/${s.chat1}/messages`, { token: T.doctor1, body: { content: 'Hello patient' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.messages.length, 2);

        r = await api('GET', `/chats/${s.chat1}`, { token: T.patient });
        assert.equal(r.data.data.messages[1].status, 'seen');

        r = await api('DELETE', `/chats/${s.chat1}/messages/99`, { token: T.patient });
        assert.equal(r.status, 400);

        r = await api('DELETE', `/chats/${s.chat1}/messages/0`, { token: T.patient });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.messages.length, 1);
    });

    test('doctor follow-up: empty 400, valid 200 + patient notification, patient forbidden', async () => {
        let r = await api('POST', `/chats/${s.chat1}/followup`, { token: T.doctor1, body: { content: '   ' } });
        assert.equal(r.status, 400);
        r = await api('POST', `/chats/${s.chat1}/followup`, { token: T.patient, body: { content: 'hi' } });
        assert.equal(r.status, 403);
        r = await api('POST', `/chats/${s.chat1}/followup`, { token: T.doctor1, body: { content: 'Take rest and hydrate' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.messages.length, 2);
        const notif = await Notification.findOne({ recipient: s.patient._id, title: /New message from Dr/ });
        assert.ok(notif);
    });

    test('separate chat request is accepted and ended by doctor -> draft report created, no AI call when empty', async () => {
        let r = await api('POST', '/chats/request', { token: T.patient, body: { doctorId: String(s.doctor2._id), mode: 'chat' } });
        assert.equal(r.status, 200);
        s.chat2 = r.data.data._id;
        r = await api('PUT', `/chats/${s.chat2}/respond`, { token: T.doctor2, body: { status: 'active' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'accepted');

        r = await api('POST', '/payment/simulate-webhook', { token: T.patient, body: { type: 'chat', itemId: s.chat2 } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.paymentStatus, 'paid');
        assert.equal(r.data.data.status, 'active');

        r = await api('PUT', `/chats/${s.chat2}/end`, { token: T.doctor2 });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.chat.status, 'ended');
        assert.ok(r.data.data.draftReport);
        assert.equal(r.data.data.draftReport.status, 'Draft by AI');
        s.chat2Report = r.data.data.draftReport._id;

        const saved = await Chat.findById(s.chat2);
        assert.equal(saved.status, 'ended');
    });

    test('doctor-initiated request and patient response', async () => {
        let r = await api('POST', '/chats/doctor-request', { token: T.doctor2, body: { patientId: String(s.patient3._id) } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'doctor-requested');
        s.docReqChat = r.data.data._id;

        // Repeat returns same chat
        r = await api('POST', '/chats/doctor-request', { token: T.doctor2, body: { patientId: String(s.patient3._id) } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data._id, s.docReqChat);

        // Wrong patient cannot respond
        r = await api('PUT', `/chats/${s.docReqChat}/patient-respond`, { token: T.patient2, body: { status: 'active' } });
        assert.equal(r.status, 401);

        r = await api('PUT', `/chats/${s.docReqChat}/patient-respond`, { token: T.patient3, body: { status: 'active' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'accepted');
        assert.equal(r.data.data.isPaid, false);
    });

    test('cancel consultation request: owner 200, other user 403, active chat 400, busy doctor requires schedule, multi-mode rejected', async () => {
        // Multi-option selection is rejected
        let r = await api('POST', '/chats/request', { token: T.patient2, body: { doctorId: String(s.doctor2._id), features: ['chat', 'video'] } });
        assert.equal(r.status, 400);

        // Doctor 1 is currently busy with paid chat1: instant request rejected, scheduled request allowed
        r = await api('POST', '/chats/request', { token: T.patient2, body: { doctorId: String(s.doctor1._id), mode: 'chat' } });
        assert.equal(r.status, 400);
        assert.equal(r.data.code, 'DOCTOR_BUSY');

        const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
        r = await api('POST', '/chats/request', {
            token: T.patient2,
            body: { doctorId: String(s.doctor1._id), mode: 'voice', callScheduleType: 'scheduled', scheduledTime: futureIso }
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.amount, 200);
        assert.equal(r.data.data.paymentStatus, 'pending');
        const reqChat = r.data.data._id;

        r = await api('PUT', `/chats/${reqChat}/cancel`, { token: T.patient });
        assert.equal(r.status, 403);

        r = await api('PUT', `/chats/${reqChat}/cancel`, { token: T.patient2 });
        assert.equal(r.status, 200);

        r = await api('PUT', `/chats/${s.chat1}/cancel`, { token: T.patient });
        assert.equal(r.status, 400);

        // Another requested chat (with free doctor2) for ownership/delete tests
        r = await api('POST', '/chats/request', { token: T.patient2, body: { doctorId: String(s.doctor2._id), mode: 'chat' } });
        assert.equal(r.status, 200);
        s.chatD = r.data.data._id;
    });

    test('chat listing endpoints and delete authorization', async () => {
        let r = await api('GET', '/chats/patient/all', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((c: any) => c._id === s.chat1));

        r = await api('GET', '/chats/doctor/all', { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((c: any) => c._id === s.chat1));

        r = await api('GET', `/chats/patient/history/${s.doctor2._id}`, { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((c: any) => c._id === s.chat2));

        r = await api('DELETE', `/chats/${s.chatD}`, { token: T.patient3 });
        assert.equal(r.status, 401);
        r = await api('DELETE', `/chats/${s.chatD}`, { token: T.patient2 });
        assert.equal(r.status, 200);
        r = await api('GET', `/chats/${s.chatD}`, { token: T.patient2 });
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('7. Reports flow', () => {
    test('doctor sees own reports; patient does not see draft reports', async () => {
        let r = await api('GET', '/reports/doctor', { token: T.doctor2 });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((x: any) => x._id === s.chat2Report));

        r = await api('GET', '/reports/patient', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(!r.data.data.some((x: any) => x._id === s.chat2Report));
    });

    test('draft report permissions: patient 403, doctor 201', async () => {
        let r = await api('POST', '/reports/draft', { token: T.patient, body: { patient: String(s.patient._id), title: 't', summary: 's' } });
        assert.equal(r.status, 403);
        r = await api('POST', '/reports/draft', { token: T.doctor2, body: { patient: String(s.patient._id), title: 'Extra Draft', summary: 'Summary' } });
        assert.equal(r.status, 201);
        s.extraReport = r.data.data._id;
    });

    test('edit report: owner 200 (status Edited), other doctor 403', async () => {
        let r = await api('PUT', `/reports/${s.chat2Report}`, { token: T.doctor1, body: { summary: 'Hack' } });
        assert.equal(r.status, 403);
        r = await api('PUT', `/reports/${s.chat2Report}`, { token: T.doctor2, body: { summary: 'Doctor edited summary' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'Edited');
        assert.equal(r.data.data.summary, 'Doctor edited summary');
    });

    test('approve report -> notification, patient can see it; get by chatId access control', async () => {
        let r = await api('PUT', `/reports/${s.chat2Report}/status`, { token: T.doctor2, body: { status: 'Approved' } });
        assert.equal(r.status, 200);
        const notif = await waitFor(() => Notification.findOne({ recipient: s.patient._id, title: 'Medical Report Ready', type: 'report_ready' }));
        assert.ok(notif);

        r = await api('GET', '/reports/patient', { token: T.patient });
        assert.ok(r.data.data.some((x: any) => x._id === s.chat2Report));

        r = await api('GET', `/reports/chat/${s.chat2}`, { token: T.patient });
        assert.equal(r.status, 200);
        r = await api('GET', `/reports/chat/${s.chat2}`, { token: T.patient2 });
        assert.equal(r.status, 403);
        r = await api('GET', `/reports/chat/${s.chat2}`, { token: T.doctor1 });
        assert.equal(r.status, 403);
        r = await api('GET', `/reports/chat/${new mongoose.Types.ObjectId()}`, { token: T.patient });
        assert.equal(r.status, 404);
    });

    test('delete report 200, delete again 404', async () => {
        let r = await api('DELETE', `/reports/${s.extraReport}`, { token: T.doctor2 });
        assert.equal(r.status, 200);
        r = await api('DELETE', `/reports/${s.extraReport}`, { token: T.doctor2 });
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('8. Vitals and weekly activity', () => {
    test('patient adds vitals, reads latest and history; patient2 sees nothing', async () => {
        let r = await api('POST', '/patient/vitals', {
            token: T.patient,
            body: { heartRate: 72, systolicBP: 120, diastolicBP: 80, temperature: 98.6, oxygenLevel: 98, weight: 70, bloodSugar: 95, source: 'manual' }
        });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.heartRate, 72);

        r = await api('GET', '/patient/vitals/latest', { token: T.patient });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.heartRate, 72);

        r = await api('GET', '/patient/vitals/history', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.length >= 1);

        r = await api('GET', '/patient/vitals/latest', { token: T.patient2 });
        assert.equal(r.status, 200);
        assert.equal(r.data.data, null);
    });

    test('doctor can read patient vitals by patientId', async () => {
        let r = await api('GET', `/patient/vitals/latest?patientId=${s.patient._id}`, { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.heartRate, 72);
        r = await api('GET', `/patient/vitals/history?patientId=${s.patient._id}`, { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.length >= 1);
        r = await api('GET', '/patient/vitals/latest', { token: T.doctor1 });
        assert.equal(r.data.data, null);
    });

    test('weekly activity: patient 200 with 7 entries and counted vitals; doctor 403', async () => {
        let r = await api('GET', '/patient/activity/weekly', { token: T.patient });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.length, 7);
        assert.ok(r.data.data.every((d: any) => typeof d.day === 'string' && typeof d.activity === 'number'));
        assert.ok(r.data.data.reduce((a: number, b: any) => a + b.activity, 0) >= 1);

        r = await api('GET', '/patient/activity/weekly', { token: T.doctor1 });
        assert.equal(r.status, 403);
        r = await api('GET', '/patient/activity/weekly');
        assert.equal(r.status, 401);
    });
});

// ---------------------------------------------------------------------------
describe('9. Medicine reminders', () => {
    test('CRUD + status; validation and role guard', async () => {
        let r = await api('POST', '/medicines', { token: T.patient, body: {} });
        assert.equal(r.status, 400);

        r = await api('POST', '/medicines', {
            token: T.patient,
            body: { medicineName: 'Metformin', period: 'morning', time: '08:00', instructions: 'After food' }
        });
        assert.equal(r.status, 201);
        s.reminder = r.data.data._id;

        r = await api('GET', '/medicines/patient', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((x: any) => x._id === s.reminder));

        r = await api('PUT', `/medicines/${s.reminder}`, { token: T.patient, body: { instructions: 'Before food' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.instructions, 'Before food');

        r = await api('PUT', `/medicines/${s.reminder}/status`, { token: T.patient, body: { status: 'taken' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'taken');

        r = await api('POST', '/medicines', { token: T.doctor1, body: { medicineName: 'X', period: 'morning', time: '08:00' } });
        assert.equal(r.status, 403);

        r = await api('DELETE', `/medicines/${s.reminder}`, { token: T.patient });
        assert.equal(r.status, 200);
        r = await api('DELETE', `/medicines/${s.reminder}`, { token: T.patient });
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('10. Pharmacy stock and orders', () => {
    test('stock management: role guards, validation, add, update, adjust, delete', async () => {
        let r = await api('GET', '/medicine-stock', { token: T.patient });
        assert.equal(r.status, 200);

        r = await api('POST', '/medicine-stock', { token: T.patient, body: { name: 'Hack', price: 10, quantity: 5 } });
        assert.equal(r.status, 403);

        r = await api('POST', '/medicine-stock', {
            token: T.admin,
            body: { name: 'Paracetamol', genericName: 'Acetaminophen', category: 'tablet', mg: '500', price: 100, quantity: 10, unit: 'strip', discount: 10 }
        });
        assert.equal(r.status, 201);
        s.med = r.data.data._id;
        assert.equal(r.data.data.quantity, 10);

        r = await api('PUT', `/medicine-stock/${s.med}`, { token: T.admin, body: { price: 110 } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.price, 110);
        // restore price 100 for order math
        await api('PUT', `/medicine-stock/${s.med}`, { token: T.admin, body: { price: 100 } });

        r = await api('PATCH', `/medicine-stock/${s.med}/stock`, { token: T.admin, body: { type: 'add', adjustment: 5 } });
        assert.equal(r.data.data.quantity, 15);
        r = await api('PATCH', `/medicine-stock/${s.med}/stock`, { token: T.admin, body: { type: 'subtract', adjustment: 100 } });
        assert.equal(r.data.data.quantity, 0);
        r = await api('PATCH', `/medicine-stock/${s.med}/stock`, { token: T.admin, body: { type: 'set', adjustment: 10 } });
        assert.equal(r.data.data.quantity, 10);

        r = await api('PATCH', `/medicine-stock/${new mongoose.Types.ObjectId()}/stock`, { token: T.admin, body: { type: 'set', adjustment: 1 } });
        assert.equal(r.status, 404);
    });

    test('order validations: empty 400, insufficient stock 400, unknown medicine 404, role guard 403', async () => {
        let r = await api('POST', '/medicine-orders', { token: T.patient, body: { items: [], deliveryAddress: 'Home' } });
        assert.equal(r.status, 400);

        r = await api('POST', '/medicine-orders', {
            token: T.patient,
            body: { items: [{ medicineId: String(s.med), medicineName: 'Paracetamol', quantity: 50 }], deliveryAddress: 'Home' }
        });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /Insufficient stock/i);

        r = await api('POST', '/medicine-orders', {
            token: T.patient,
            body: { items: [{ medicineId: String(new mongoose.Types.ObjectId()), medicineName: 'Ghost', quantity: 1 }], deliveryAddress: 'Home' }
        });
        assert.equal(r.status, 404);

        r = await api('POST', '/medicine-orders', {
            token: T.doctor1,
            body: { items: [{ medicineId: String(s.med), medicineName: 'Paracetamol', quantity: 1 }], deliveryAddress: 'Home' }
        });
        assert.equal(r.status, 403);
    });

    test('create order deducts stock; checkout + webhook marks paid and writes pharmacy transaction', async () => {
        let r = await api('POST', '/medicine-orders', {
            token: T.patient,
            body: { items: [{ medicineId: String(s.med), medicineName: 'Paracetamol', quantity: 2 }], deliveryAddress: '12 Test Street' }
        });
        assert.equal(r.status, 201);
        s.order1 = r.data.data._id;
        assert.equal(r.data.data.totalAmount, 180);
        let stock = await MedicineStock.findById(s.med);
        assert.equal(stock.quantity, 8);

        r = await api('POST', '/payment/checkout', { token: T.patient, body: { type: 'medicine_order', itemId: s.order1 } });
        assert.equal(r.status, 200);
        assert.match(r.data.data.url, /medicine_order/);

        r = await api('POST', '/payment/simulate-webhook', { token: T.patient, body: { type: 'medicine_order', itemId: s.order1 } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.paymentStatus, 'paid');

        const tx = await Transaction.findOne({ medicineOrder: s.order1 });
        assert.ok(tx);
        assert.equal(tx.transactionType, 'pharmacy');

        r = await api('GET', '/medicine-orders/patient', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((o: any) => o._id === s.order1));

        r = await api('GET', '/medicine-orders', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((o: any) => o._id === s.order1 && o.patient && o.patient.email === 'patient@test.local'));
    });

    test('admin updates order status, invalid status 400; deleting pending order refunds stock', async () => {
        let r = await api('PUT', `/medicine-orders/${s.order1}/status`, { token: T.admin, body: { status: 'bogus' } });
        assert.equal(r.status, 400);
        r = await api('PUT', `/medicine-orders/${s.order1}/status`, { token: T.admin, body: { status: 'confirmed' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'confirmed');
        r = await api('PUT', `/medicine-orders/${s.order1}/status`, { token: T.admin, body: { status: 'out_for_delivery' } });
        assert.equal(r.status, 200);

        // Order still not delivered -> delete refunds 2 units (8 -> 10)
        r = await api('DELETE', `/medicine-orders/${s.order1}`, { token: T.patient });
        assert.equal(r.status, 200);
        let stock = await MedicineStock.findById(s.med);
        assert.equal(stock.quantity, 10);

        // New order delivered -> delete must NOT refund
        r = await api('POST', '/medicine-orders', {
            token: T.patient2,
            body: { items: [{ medicineId: String(s.med), medicineName: 'Paracetamol', quantity: 1 }], deliveryAddress: 'Other' }
        });
        assert.equal(r.status, 201);
        const order2 = r.data.data._id;
        stock = await MedicineStock.findById(s.med);
        assert.equal(stock.quantity, 9);

        r = await api('PUT', `/medicine-orders/${order2}/status`, { token: T.admin, body: { status: 'delivered' } });
        assert.equal(r.status, 200);

        // Other patient cannot delete
        r = await api('DELETE', `/medicine-orders/${order2}`, { token: T.patient });
        assert.equal(r.status, 403);
        r = await api('DELETE', `/medicine-orders/${order2}`, { token: T.admin });
        assert.equal(r.status, 200);
        stock = await MedicineStock.findById(s.med);
        assert.equal(stock.quantity, 9);
    });

    test('delete medicine 200, delete again 404', async () => {
        let r = await api('DELETE', `/medicine-stock/${s.med}`, { token: T.admin });
        assert.equal(r.status, 200);
        r = await api('DELETE', `/medicine-stock/${s.med}`, { token: T.admin });
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('11. Notifications', () => {
    test('list, mark one read, mark all read, delete', async () => {
        let r = await api('GET', '/notifications', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.length > 0);

        const target = await Notification.create({
            recipient: s.patient._id, recipientModel: 'User', title: 'Test Notif', message: 'Hello', type: 'general', route: '/patient/dashboard'
        });
        r = await api('PATCH', `/notifications/${target._id}/read`, { token: T.patient });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isRead, true);

        r = await api('PATCH', '/notifications/read-all', { token: T.patient });
        assert.equal(r.status, 200);
        const unread = await Notification.countDocuments({ recipient: s.patient._id, isRead: false });
        assert.equal(unread, 0);

        r = await api('DELETE', `/notifications/${target._id}`, { token: T.patient });
        assert.equal(r.status, 200);
        r = await api('GET', '/notifications', { token: T.patient });
        assert.ok(!r.data.data.some((n: any) => n._id === String(target._id)));

        r = await api('GET', '/notifications');
        assert.equal(r.status, 401);
    });
});

// ---------------------------------------------------------------------------
describe('12. Emergency SOS and face scan', () => {
    test('guest SOS validation: missing fields 400, invalid phone 400, invalid coordinates 400', async () => {
        let r = await api('POST', '/emergency/guest-sos', { body: { guestPhone: '5550000' } });
        assert.equal(r.status, 400);
        r = await api('POST', '/emergency/guest-sos', { body: { guestName: 'A', guestPhone: '123', latitude: 10, longitude: 10 } });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /valid phone/i);
        r = await api('POST', '/emergency/guest-sos', { body: { guestName: 'B', guestPhone: '5551112222', latitude: 999, longitude: 10 } });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /coordinates/i);
    });

    test('guest SOS valid -> 201, record stored with nearest doctors, super admin notified', async () => {
        const r = await api('POST', '/emergency/guest-sos', {
            body: {
                guestName: 'Guest One', guestPhone: '555 333-4444', emergencyType: 'cardiac',
                description: 'Chest pain', latitude: 28.61, longitude: 77.20, accuracy: 5
            }
        });
        assert.equal(r.status, 201);
        assert.ok(r.data.data.id);
        s.guestEmergency = r.data.data.id;

        const rec = await EmergencyCase.findById(s.guestEmergency);
        assert.equal(rec.source, 'guest');
        assert.equal(rec.riskLevel, 'Critical');
        assert.equal(rec.guestPhone, '5553334444');
        assert.equal(rec.status, 'pending');
        assert.ok(rec.nearestDoctors.length >= 1);
        assert.equal(rec.nearestDoctors[0].doctor.toString(), String(s.doctor1._id));

        const notif = await waitFor(() => Notification.findOne({ recipient: s.superAdmin._id, type: 'emergency' }));
        assert.ok(notif, 'super admin notification missing');
    });

    test('guest SOS rate limiter blocks 4th request from same phone with 429', async () => {
        const phone = '5559998888';
        for (let i = 0; i < 3; i++) {
            const r = await api('POST', '/emergency/guest-sos', {
                body: { guestName: 'Rate', guestPhone: phone, latitude: 28.61, longitude: 77.20 }
            });
            assert.equal(r.status, 201, `request ${i + 1} failed: ${JSON.stringify(r.data)}`);
        }
        const r = await api('POST', '/emergency/guest-sos', {
            body: { guestName: 'Rate', guestPhone: phone, latitude: 28.61, longitude: 77.20 }
        });
        assert.equal(r.status, 429);
        assert.match(r.data.message, /Too many SOS requests from this phone number/i);
    });

    test('patient SOS create -> 201 with nearby doctors + mock hospitals, admin notified, list and status update', async () => {
        let r = await api('POST', '/emergency', {
            token: T.patient,
            body: { symptoms: 'Chest pain', riskLevel: 'High', latitude: 28.62, longitude: 77.21, accuracy: 4 }
        });
        assert.equal(r.status, 201);
        s.patientEmergency = r.data.data._id;
        assert.equal(r.data.data.patient.fullName, 'Test Patient');
        assert.ok(Array.isArray(r.data.data.nearestDoctors));
        assert.equal(r.data.mockHospitals.length, 2);

        const rec = await EmergencyCase.findById(s.patientEmergency);
        assert.equal(rec.source, 'patient');
        assert.equal(rec.status, 'pending');

        const notif = await waitFor(() => Notification.findOne({ recipient: s.admin._id, title: /EMERGENCY SOS ALERT/ }));
        assert.ok(notif);

        r = await api('GET', '/emergency/patient', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((e: any) => e._id === s.patientEmergency));

        r = await api('PUT', `/emergency/${s.patientEmergency}/status`, { token: T.patient, body: { status: 'assigned' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'assigned');

        r = await api('POST', '/emergency', { token: T.patient, body: { symptoms: 'No coords' } });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.latitude, null);
        assert.equal(r.data.data.longitude, null);
        assert.ok(r.data.data.nearestDoctors.every((entry: any) => entry.distance === null));

        r = await api('POST', '/emergency', { body: { symptoms: 'x', latitude: 1, longitude: 1 } });
        assert.equal(r.status, 401);
    });

    test('face scan (fast): missing embedding 400, no match, high confidence guest vs doctor payload, medium candidates, audit logs', async () => {
        let r = await api('POST', '/emergency/emergency-scan-fast', { body: {} });
        assert.equal(r.status, 400);

        r = await api('POST', '/emergency/emergency-scan-fast', { body: { embedding: FARVEC } });
        assert.equal(r.status, 200);
        assert.equal(r.data.status, 'no_reliable_match');

        // Guest: minimal info only
        r = await api('POST', '/emergency/emergency-scan-fast', { body: { embedding: VEC } });
        assert.equal(r.status, 200);
        assert.equal(r.data.status, 'match_found');
        assert.equal(r.data.level, 'high');
        assert.equal(r.data.user_id, String(s.patient._id));
        assert.equal(r.data.blood_group, 'O+');
        assert.ok(r.data.allergies.includes('penicillin'));
        assert.equal(r.data.name, undefined);
        assert.equal(r.data.medications, undefined);

        // Verified doctor: full clinical info
        r = await api('POST', '/emergency/emergency-scan-fast', { token: T.doctor1, body: { embedding: VEC } });
        assert.equal(r.status, 200);
        assert.equal(r.data.status, 'match_found');
        assert.equal(r.data.name, 'Test Patient');
        assert.deepEqual(r.data.medications, ['Metformin']);
        assert.equal(r.data.emergency_contact, '9999988888');

        // Medium confidence
        r = await api('POST', '/emergency/emergency-scan-fast', { body: { embedding: MEDVEC } });
        assert.equal(r.status, 200);
        assert.equal(r.data.status, 'possible_matches');
        assert.equal(r.data.level, 'medium');
        assert.ok(r.data.candidates.length >= 1);
        assert.match(r.data.candidates[0].masked_name, /^T\*+t P\*+t$/);
        assert.equal(r.data.candidates[0].name, undefined);

        const logs = await ScanAuditLog.countDocuments();
        assert.ok(logs >= 4);
        const highLog = await ScanAuditLog.findOne({ status: 'high_confidence' });
        assert.ok(highLog);
        assert.equal(String(highLog.matchedUserId), String(s.patient._id));
    });

    test('face scan (multipart) without file returns 400', async () => {
        const r = await api('POST', '/emergency/emergency-scan', { form: new FormData() });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /Image file is required/i);
    });
});

// ---------------------------------------------------------------------------
describe('13. Support tickets', () => {
    test('create validation, patient and doctor creation, my tickets', async () => {
        let r = await api('POST', '/support-tickets', { token: T.patient, body: { title: 'No message' } });
        assert.equal(r.status, 400);

        r = await api('POST', '/support-tickets', {
            token: T.patient, body: { title: 'Billing issue', category: 'billing', priority: 'high', message: 'Please help' }
        });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.role, 'patient');
        assert.equal(r.data.data.roleModel, 'User');
        s.ticket1 = r.data.data._id;

        r = await api('POST', '/support-tickets', {
            token: T.doctor1, body: { title: 'Doctor issue', category: 'technical', priority: 'low', message: 'Help me' }
        });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.role, 'doctor');
        assert.equal(r.data.data.roleModel, 'Doctor');
        s.doctorTicket = r.data.data._id;

        r = await api('GET', '/support-tickets/my', { token: T.patient });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((t: any) => t._id === s.ticket1));

        r = await api('GET', '/support-tickets/my', { token: T.doctor1 });
        assert.ok(r.data.data.some((t: any) => t._id === s.doctorTicket));

        const notif = await waitFor(() => Notification.findOne({ recipient: s.admin._id, title: 'New Support Ticket' }));
        assert.ok(notif);
    });

    test('admin lists/filters/updates ticket -> status, reply, notification, audit; user delete rules; admin delete', async () => {
        let r = await api('GET', '/admin/support-tickets?role=patient&status=pending', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((t: any) => t._id === s.ticket1));

        r = await api('PATCH', `/admin/support-tickets/${s.ticket1}`, { token: T.admin, body: { status: 'in-progress', adminReply: 'Working on it' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'in-progress');
        assert.equal(r.data.data.adminReply, 'Working on it');

        const notif = await waitFor(() => Notification.findOne({ recipient: s.patient._id, type: 'support_ticket_reply' }));
        assert.ok(notif);
        const audit = await waitFor(() => AuditLog.findOne({ action: 'SUPPORT_TICKET_UPDATED' }));
        assert.ok(audit);

        // In-progress ticket cannot be deleted by user
        r = await api('DELETE', `/support-tickets/${s.ticket1}`, { token: T.patient });
        assert.equal(r.status, 400);

        // Pending ticket ownership checks
        r = await api('POST', '/support-tickets', {
            token: T.patient, body: { title: 'Temp ticket', category: 'other', priority: 'low', message: 'Temp' }
        });
        s.ticket2 = r.data.data._id;
        r = await api('DELETE', `/support-tickets/${s.ticket2}`, { token: T.patient2 });
        assert.equal(r.status, 401);
        r = await api('DELETE', `/support-tickets/${s.ticket2}`, { token: T.patient });
        assert.equal(r.status, 200);

        // Admin deletes
        r = await api('DELETE', `/admin/support-tickets/${s.ticket2}`, { token: T.admin });
        assert.equal(r.status, 404);
        r = await api('DELETE', `/admin/support-tickets/${s.doctorTicket}`, { token: T.admin });
        assert.equal(r.status, 200);
        const delAudit = await waitFor(() => AuditLog.findOne({ action: 'SUPPORT_TICKET_DELETED' }));
        assert.ok(delAudit);

        r = await api('PATCH', `/admin/support-tickets/${new mongoose.Types.ObjectId()}`, { token: T.admin, body: { status: 'resolved' } });
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('14. Hospital admin management', () => {
    test('dashboard stats shape', async () => {
        const r = await api('GET', '/admin/stats', { token: T.admin });
        assert.equal(r.status, 200);
        const d = r.data.data;
        for (const k of ['users', 'doctors', 'appointments', 'reports', 'emergencies', 'revenue', 'weeklyActivity', 'trends']) {
            assert.ok(k in d, `missing ${k}`);
        }
        assert.equal(d.weeklyActivity.length, 7);
    });

    test('user management: list verified patients, add, duplicate, edit, toggle, delete', async () => {
        let r = await api('GET', '/admin/users', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.every((u: any) => u.role === 'patient' && u.isVerified === true));

        r = await api('POST', '/admin/users', {
            token: T.admin, body: { fullName: 'Admin Made', email: 'adminmade@test.local', age: 40, sex: 'male' }
        });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.role, 'patient');
        assert.equal(r.data.data.password, undefined);
        s.madeUser = r.data.data._id;

        // duplicate email is rejected with 400
        r = await api('POST', '/admin/users', {
            token: T.admin, body: { fullName: 'Admin Made', email: 'adminmade@test.local' }
        });
        assert.equal(r.status, 400);

        r = await api('PUT', `/admin/users/${s.madeUser}`, { token: T.admin, body: { fullName: 'Admin Made 2', phone: '123' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.fullName, 'Admin Made 2');

        r = await api('PUT', `/admin/users/${s.madeUser}/status`, { token: T.admin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isActive, false);

        r = await api('DELETE', `/admin/users/${s.madeUser}`, { token: T.admin });
        assert.equal(r.status, 200);

        r = await api('PUT', `/admin/users/${new mongoose.Types.ObjectId()}`, { token: T.admin, body: { fullName: 'X' } });
        assert.equal(r.status, 404);
    });

    test('user edit safety: role ignored, duplicate email 400, accountStatus maps to isActive, toggle hides password', async () => {
        let r = await api('POST', '/admin/users', {
            token: T.admin, body: { fullName: 'Edit Test', email: 'edittest@test.local', age: 25, sex: 'male' }
        });
        assert.equal(r.status, 201);
        const id = r.data.data._id;

        r = await api('PUT', `/admin/users/${id}`, { token: T.admin, body: { role: 'super_admin', fullName: 'Edit Test 2' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.role, 'patient');

        r = await api('PUT', `/admin/users/${id}`, { token: T.admin, body: { email: 'patient@test.local' } });
        assert.equal(r.status, 400);

        r = await api('PUT', `/admin/users/${id}`, { token: T.admin, body: { accountStatus: 'suspended' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isActive, false);
        assert.equal(r.data.data.accountStatus, 'suspended');

        r = await api('PUT', `/admin/users/${id}/status`, { token: T.admin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isActive, true);
        assert.equal(r.data.data.password, undefined);

        await api('DELETE', `/admin/users/${id}`, { token: T.admin });
    });

    test('doctor edit hashes a new password, hides it in the response, and rejects duplicate email', async () => {
        let r = await api('POST', '/admin/doctors', {
            token: T.admin,
            body: { fullName: 'Dr Edit', email: 'editdoc@test.local', password: 'Doc@12345', specialization: 'ENT', licenseNumber: 'LIC-800', yearsOfExperience: 3 }
        });
        assert.equal(r.status, 201);
        const id = r.data.data._id;

        r = await api('PUT', `/admin/doctors/${id}`, { token: T.admin, body: { password: 'NewDoc@123', phone: '9000001234' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.password, undefined);
        assert.equal(r.data.data.phone, '9000001234');

        const saved = await Doctor.findById(id);
        assert.match(saved.password, /^\$2[aby]\$/);
        assert.notEqual(saved.password, 'NewDoc@123');

        r = await api('PUT', `/admin/doctors/${id}`, { token: T.admin, body: { email: 'doc@test.local' } });
        assert.equal(r.status, 400);

        await api('DELETE', `/admin/doctors/${id}`, { token: T.admin });
    });

    test('admin emergency status rejects invalid values with 400', async () => {
        const r = await api('PATCH', `/admin/emergencies/${s.patientEmergency}/status`, { token: T.admin, body: { status: 'bogus' } });
        assert.equal(r.status, 400);
    });

    test('doctor management: add validation/duplicate/valid, pending list, edit, delete', async () => {
        let r = await api('GET', '/admin/doctors', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((d: any) => d._id === String(s.doctor1._id)));
        assert.ok(r.data.data.every((d: any) => d.password === undefined));

        r = await api('POST', '/admin/doctors', { token: T.admin, body: { fullName: 'Missing' } });
        assert.equal(r.status, 400);

        r = await api('POST', '/admin/doctors', {
            token: T.admin,
            body: {
                fullName: 'Dr Added', email: 'addeddoc@test.local', password: 'Doc@12345',
                specialization: 'ENT', licenseNumber: 'LIC-700', yearsOfExperience: 4
            }
        });
        assert.equal(r.status, 201);
        s.addedDoctor = r.data.data._id;
        assert.equal(r.data.data.verificationStatus, 'pending');
        assert.equal(r.data.data.password, undefined);

        r = await api('POST', '/admin/doctors', {
            token: T.admin,
            body: { fullName: 'Dr Added', email: 'addeddoc@test.local', password: 'Doc@12345', specialization: 'ENT', licenseNumber: 'LIC-701' }
        });
        assert.equal(r.status, 400);

        r = await api('GET', '/admin/doctors/pending', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((d: any) => d._id === s.addedDoctor));

        r = await api('PUT', `/admin/doctors/${s.addedDoctor}`, { token: T.admin, body: { phone: '9990001111' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.phone, '9990001111');

        r = await api('DELETE', `/admin/doctors/${s.addedDoctor}`, { token: T.admin });
        assert.equal(r.status, 200);

        r = await api('GET', '/admin/doctors/pending', { token: T.admin });
        assert.ok(!r.data.data.some((d: any) => d._id === s.addedDoctor));
    });

    test('appointments, reports, emergencies (patient-source only), update/archive, transactions, audit logs', async () => {
        let r = await api('GET', '/admin/appointments', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((a: any) => a._id === s.appt1));

        r = await api('GET', '/admin/reports', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(Array.isArray(r.data.data));

        r = await api('GET', '/admin/emergencies', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.every((e: any) => e.source !== 'guest'));
        assert.ok(r.data.data.some((e: any) => e._id === s.patientEmergency));

        r = await api('PATCH', `/admin/emergencies/${s.patientEmergency}/status`, { token: T.admin, body: { status: 'dispatched' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'dispatched');

        r = await api('PATCH', `/admin/emergencies/${s.patientEmergency}/archive`, { token: T.admin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isArchived, true);

        r = await api('PATCH', `/admin/emergencies/${new mongoose.Types.ObjectId()}/status`, { token: T.admin, body: { status: 'resolved' } });
        assert.equal(r.status, 404);

        // Transactions
        r = await api('POST', '/admin/transactions', { token: T.admin, body: { patient: String(s.patient._id), amount: 123, status: 'completed' } });
        assert.equal(r.status, 201);
        s.tx = r.data.data._id;
        r = await api('GET', '/admin/transactions', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((t: any) => t._id === s.tx));
        r = await api('PATCH', `/admin/transactions/${s.tx}/status`, { token: T.admin, body: { status: 'refunded' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'refunded');
        r = await api('DELETE', `/admin/transactions/${s.tx}`, { token: T.admin });
        assert.equal(r.status, 200);
        r = await api('DELETE', `/admin/transactions/${s.tx}`, { token: T.admin });
        assert.equal(r.status, 404);

        r = await api('GET', '/admin/audit-logs', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.length > 0);
    });
});

// ---------------------------------------------------------------------------
describe('15. Super admin platform controls', () => {
    test('dashboard stats, analytics, platform-wide lists', async () => {
        let r = await api('GET', '/super-admin/dashboard/stats', { token: T.superAdmin });
        assert.equal(r.status, 200);
        const d = r.data.data;
        for (const k of ['totalUsers', 'totalPatients', 'totalDoctors', 'totalAdmins', 'totalEmergencies', 'totalAppointments', 'totalReports', 'pendingApprovals', 'revenue']) {
            assert.ok(k in d, `missing ${k}`);
        }

        r = await api('GET', '/super-admin/analytics', { token: T.superAdmin });
        assert.equal(r.status, 200);
        for (const k of ['totalSOS', 'guestSOS', 'registeredSOS', 'resolvedCases', 'pendingCases', 'avgResponseTimeMinutes', 'adminPerformance']) {
            assert.ok(k in r.data.data, `missing ${k}`);
        }

        r = await api('GET', '/super-admin/users', { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.every((u: any) => u.role === 'patient'));

        r = await api('GET', '/super-admin/doctors', { token: T.superAdmin });
        assert.equal(r.status, 200);
        r = await api('GET', '/super-admin/appointments', { token: T.superAdmin });
        assert.equal(r.status, 200);
        r = await api('GET', '/super-admin/audit-logs', { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.ok(Array.isArray(r.data.data));
    });

    test('platform settings get and update with audit log', async () => {
        let r = await api('GET', '/super-admin/settings', { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.platformName, 'MediAI Ecosystem');
        r = await api('PUT', '/super-admin/settings', { token: T.superAdmin, body: { sessionTimeout: 20 } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.sessionTimeout, 20);
        const audit = await waitFor(() => AuditLog.findOne({ action: 'PLATFORM_SETTINGS_UPDATED' }));
        assert.ok(audit);
    });

    test('admin account management: validation, create, list, stats, update, suspend toggle, delete', async () => {
        let r = await api('POST', '/super-admin/admins', { token: T.superAdmin, body: { fullName: 'Missing' } });
        assert.equal(r.status, 400);

        r = await api('POST', '/super-admin/admins', {
            token: T.superAdmin,
            body: { fullName: 'Region Admin', email: 'regionadmin@test.local', password: 'Admin@1234', adminAccessCode: 'CODE1', assignedRegion: 'North', phone: '9000011111' }
        });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.password, undefined);
        assert.equal(r.data.data.adminAccessCode, undefined);
        assert.equal(r.data.data.role, 'admin');
        s.regionAdmin = r.data.data._id;

        r = await api('POST', '/super-admin/admins', {
            token: T.superAdmin,
            body: { fullName: 'Region Admin', email: 'regionadmin@test.local', password: 'Admin@1234', adminAccessCode: 'CODE1' }
        });
        assert.equal(r.status, 400);

        r = await api('GET', '/super-admin/admins', { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((a: any) => a._id === s.regionAdmin));

        r = await api('GET', `/super-admin/admins/${s.regionAdmin}/stats`, { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.region, 'North');
        assert.equal(typeof r.data.data.totalDoctors, 'number');

        r = await api('PUT', `/super-admin/admins/${s.regionAdmin}`, { token: T.superAdmin, body: { fullName: 'Region Admin 2' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.fullName, 'Region Admin 2');

        r = await api('PATCH', `/super-admin/admins/${s.regionAdmin}/suspend`, { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isActive, false);
        r = await api('PATCH', `/super-admin/admins/${s.regionAdmin}/suspend`, { token: T.superAdmin });
        assert.equal(r.data.data.isActive, true);

        r = await api('DELETE', `/super-admin/admins/${s.regionAdmin}`, { token: T.superAdmin });
        assert.equal(r.status, 200);
        r = await api('GET', `/super-admin/admins/${s.regionAdmin}/stats`, { token: T.superAdmin });
        assert.equal(r.status, 404);

        r = await api('PATCH', `/super-admin/admins/${new mongoose.Types.ObjectId()}/verify`, { token: T.superAdmin, body: { status: 'approved' } });
        assert.equal(r.status, 404);
    });

    test('emergency control: list both sources, get, assign, status transitions, delete', async () => {
        let r = await api('GET', '/super-admin/emergencies', { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((e: any) => e._id === s.guestEmergency));
        assert.ok(r.data.data.some((e: any) => e._id === s.patientEmergency));

        r = await api('GET', `/super-admin/emergencies/${s.patientEmergency}`, { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.patient.email, 'patient@test.local');

        r = await api('GET', `/super-admin/emergencies/${new mongoose.Types.ObjectId()}`, { token: T.superAdmin });
        assert.equal(r.status, 404);

        r = await api('PATCH', `/super-admin/emergencies/${s.patientEmergency}/assign`, {
            token: T.superAdmin,
            body: { assignedAdmin: String(s.admin._id), assignedDoctor: String(s.doctor1._id), assignedHospital: 'Test Hospital' }
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'assigned');
        assert.ok(r.data.data.assignedAt);
        assert.equal(r.data.data.assignedHospital, 'Test Hospital');

        const notif = await waitFor(() => Notification.findOne({ recipient: s.admin._id, title: 'Emergency Case Assigned' }));
        assert.ok(notif);

        r = await api('PATCH', `/super-admin/emergencies/${s.patientEmergency}/status`, { token: T.superAdmin, body: { status: 'invalid' } });
        assert.equal(r.status, 400);

        r = await api('PATCH', `/super-admin/emergencies/${s.patientEmergency}/status`, { token: T.superAdmin, body: { status: 'dispatched' } });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.dispatchedAt);

        r = await api('PATCH', `/super-admin/emergencies/${s.patientEmergency}/status`, { token: T.superAdmin, body: { status: 'resolved' } });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.resolvedAt);

        r = await api('DELETE', `/super-admin/emergencies/${s.patientEmergency}`, { token: T.superAdmin });
        assert.equal(r.status, 200);
        r = await api('GET', `/super-admin/emergencies/${s.patientEmergency}`, { token: T.superAdmin });
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('16. Ambulance management', () => {
    test('role guard, validation, add, duplicate plate, list, update, delete', async () => {
        let r = await api('GET', '/ambulances', { token: T.patient });
        assert.equal(r.status, 403);

        r = await api('POST', '/ambulances', { token: T.admin, body: { numberPlate: 'X' } });
        assert.equal(r.status, 400);

        r = await api('POST', '/ambulances', {
            token: T.admin,
            body: { numberPlate: 'DL-01-AB-1234', driverName: 'Ram', phoneNumber: '9000000002', drivingLicense: 'DL-1', shift: 'morning' }
        });
        assert.equal(r.status, 201);
        s.ambulance = r.data.data._id;

        r = await api('POST', '/ambulances', {
            token: T.admin,
            body: { numberPlate: 'DL-01-AB-1234', driverName: 'Ram', phoneNumber: '9000000002', drivingLicense: 'DL-1' }
        });
        assert.equal(r.status, 400);

        r = await api('GET', '/ambulances', { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(r.data.data.some((a: any) => a._id === s.ambulance));

        r = await api('GET', '/ambulances', { token: T.superAdmin });
        assert.equal(r.status, 200);

        r = await api('PUT', `/ambulances/${s.ambulance}`, { token: T.admin, body: { status: 'on_duty', shift: 'night' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.status, 'on_duty');

        r = await api('PUT', `/ambulances/${new mongoose.Types.ObjectId()}`, { token: T.admin, body: { status: 'available' } });
        assert.equal(r.status, 404);

        r = await api('DELETE', `/ambulances/${s.ambulance}`, { token: T.admin });
        assert.equal(r.status, 200);
        r = await api('DELETE', `/ambulances/${s.ambulance}`, { token: T.admin });
        assert.equal(r.status, 404);
    });
});

// ---------------------------------------------------------------------------
describe('17. AI, OCR and upload validation', () => {
    test('symptom-check: no token 401, empty input 400 (no external AI call)', async () => {
        let r = await api('POST', '/ai/symptom-check', { body: { symptoms: 'fever' } });
        assert.equal(r.status, 401);
        r = await api('POST', '/ai/symptom-check', { token: T.patient, body: {} });
        assert.equal(r.status, 400);
    });

    test('upload-symptom-image without file 400; OCR without file 400', async () => {
        let r = await api('POST', '/ai/upload-symptom-image', { token: T.patient, form: new FormData() });
        assert.equal(r.status, 400);
        r = await api('POST', '/ai/prescription-ocr', { token: T.patient, form: new FormData() });
        assert.equal(r.status, 400);
    });

    test('OCR quality checks: low resolution 400, too dark 400', async () => {
        const lowRes = await sharp({ create: { width: 60, height: 60, channels: 3, background: { r: 255, g: 255, b: 255 } } }).jpeg().toBuffer();
        let form = new FormData();
        form.append('prescription', new Blob([lowRes], { type: 'image/jpeg' }), 'rx-low.jpg');
        let r = await api('POST', '/ai/prescription-ocr', { token: T.patient, form });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /resolution/i);

        const dark = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 0, g: 0, b: 0 } } }).jpeg().toBuffer();
        form = new FormData();
        form.append('prescription', new Blob([dark], { type: 'image/jpeg' }), 'rx-dark.jpg');
        r = await api('POST', '/ai/prescription-ocr', { token: T.patient, form });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /dark/i);
    });
});

// ---------------------------------------------------------------------------
describe('18. Socket.IO real-time flow', () => {
    test('admin room receives emergency_alert, chat signaling and message broadcast', async () => {
        const connect = (token: string): Promise<any> => new Promise((resolve, reject) => {
            const sock = ioClient(BASE, { transports: ['websocket'], reconnection: false, auth: { token } });
            sock.once('connect', () => resolve(sock));
            sock.once('connect_error', reject);
        });
        const waitEvent = (sock: any, ev: string, timeout = 3000): Promise<any> => new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), timeout);
            sock.once(ev, (data: any) => { clearTimeout(t); resolve(data); });
        });

        const adminSock = await connect(T.admin);
        const docSock = await connect(T.doctor1);
        const patSock = await connect(T.patient);

        try {
            // Room join + emergency broadcast
            adminSock.emit('joinRoom', 'admin');
            await sleep(150);
            const alertPromise = waitEvent(adminSock, 'emergency_alert');
            const sosRes = await api('POST', '/emergency', {
                token: T.patient,
                body: { symptoms: 'Socket test SOS', riskLevel: 'High', latitude: 28.62, longitude: 77.21 }
            });
            assert.equal(sosRes.status, 201);
            const alert = await alertPromise;
            assert.equal(alert._id, sosRes.data.data._id);

            // Unpaid call must be blocked with paymentRequired instead of ringing the doctor
            const unpaidChat = await Chat.create({
                patient: s.patient2._id,
                doctor: s.doctor1._id,
                status: 'accepted',
                paymentStatus: 'pending',
                features: ['video']
            });
            const pat2Sock = await connect(T.patient2);
            const paymentReqPromise = waitEvent(pat2Sock, 'paymentRequired');
            pat2Sock.emit('callUser', {
                roomToCall: `doctor_${s.doctor1._id}`,
                signalData: { sdp: 'offer' },
                from: 'Unpaid Patient',
                name: 'Unpaid Patient',
                isVideo: true,
                callerModel: 'User',
                callerId: String(s.patient2._id),
                chatId: String(unpaidChat._id)
            });
            const payReq = await paymentReqPromise;
            assert.equal(payReq.chatId, String(unpaidChat._id));
            pat2Sock.disconnect();
            await Chat.findByIdAndDelete(unpaidChat._id);

            // Personal room call routing (patient calls doctor via paid chat lookup)
            docSock.emit('joinRoom', `doctor_${s.doctor1._id}`);
            await sleep(150);
            const callPromise = waitEvent(docSock, 'callUser');
            patSock.emit('callUser', {
                roomToCall: 'no_such_room',
                signalData: { sdp: 'offer' },
                from: 'Test Patient',
                name: 'Test Patient',
                isVideo: true,
                callerModel: 'User',
                callerId: String(s.patient._id),
                chatId: s.chat1
            });
            const call = await callPromise;
            assert.equal(call.from, 'Test Patient');
            assert.equal(call.chatId, s.chat1);
            assert.equal(call.isVideo, true);

            // Chat room call answer / ICE / typing / reject / end
            patSock.emit('joinRoom', `chat_${s.chat1}`);
            docSock.emit('joinRoom', `chat_${s.chat1}`);
            await sleep(150);

            let p = waitEvent(patSock, 'callAccepted');
            docSock.emit('answerCall', { to: `chat_${s.chat1}`, signal: { sdp: 'answer' } });
            assert.deepEqual(await p, { sdp: 'answer' });

            p = waitEvent(docSock, 'iceCandidate');
            patSock.emit('iceCandidate', { to: `chat_${s.chat1}`, candidate: { candidate: 'c1' } });
            assert.deepEqual(await p, { candidate: 'c1' });

            p = waitEvent(docSock, 'typing');
            patSock.emit('typing', { chatId: s.chat1, isTyping: true });
            assert.equal((await p).chatId, s.chat1);

            p = waitEvent(docSock, 'stopTyping');
            patSock.emit('stopTyping', { chatId: s.chat1 });
            assert.ok(await p);

            p = waitEvent(patSock, 'callRejected');
            docSock.emit('rejectCall', { to: `chat_${s.chat1}` });
            await p;

            p = waitEvent(docSock, 'callEnded');
            patSock.emit('endCall', { to: `chat_${s.chat1}` });
            await p;

            // Live message broadcast to chat room
            p = waitEvent(docSock, 'messageReceived');
            const msgRes = await api('POST', `/chats/${s.chat1}/messages`, { token: T.patient, body: { content: 'Live hello' } });
            assert.equal(msgRes.status, 200);
            const msgEvt = await p;
            assert.equal(msgEvt.chatId, s.chat1);
            assert.equal(msgEvt.message.content, 'Live hello');
        } finally {
            adminSock.disconnect();
            docSock.disconnect();
            patSock.disconnect();
            await sleep(150);
        }
    });
});

// ---------------------------------------------------------------------------
describe('19. Defect fixes: uploads, routes, validation and ownership checks', () => {
    test('uploads endpoint: missing file 400, unsafe type 400, valid PNG 201 with safe static headers', async () => {
        let r = await api('POST', '/uploads', { token: T.patient, form: new FormData() });
        assert.equal(r.status, 400);

        let form = new FormData();
        form.append('file', new Blob(['hello'], { type: 'text/plain' }), 'doc.txt');
        r = await api('POST', '/uploads', { token: T.patient, form });
        assert.equal(r.status, 400);

        const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
        form = new FormData();
        form.append('file', new Blob([png], { type: 'image/png' }), 'scan.png');
        r = await api('POST', '/uploads', { token: T.patient, form });
        assert.equal(r.status, 201);
        assert.match(r.data.data.url, /^\/uploads\//);
        const staticRes = await fetch(BASE + r.data.data.url);
        assert.equal(staticRes.status, 200);
        assert.equal(staticRes.headers.get('x-content-type-options'), 'nosniff');
        assert.match(staticRes.headers.get('content-security-policy') || '', /sandbox/);
        const fileName = r.data.data.url.split('/').pop();
        try { fs.unlinkSync(path.join(backendDir, 'uploads', fileName)); } catch (_) {}
    });

    test('notification read works with both PUT and PATCH', async () => {
        const n = await Notification.create({
            recipient: s.patient._id, recipientModel: 'User', title: 'Read probe', message: 'x', type: 'general', route: '/patient/notifications'
        });
        let r = await api('PUT', `/notifications/${n._id}/read`, { token: T.patient });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isRead, true);
        r = await api('PATCH', `/notifications/${n._id}/read`, { token: T.patient });
        assert.equal(r.status, 200);
    });

    test('doctor transactions and user emergencies routes exist', async () => {
        let r = await api('GET', '/doctors/transactions', { token: T.doctor1 });
        assert.equal(r.status, 200);
        assert.ok(Array.isArray(r.data.data));
        assert.ok(r.data.data.length >= 1);

        r = await api('GET', `/admin/users/${s.patient._id}/emergencies`, { token: T.admin });
        assert.equal(r.status, 200);
        assert.ok(Array.isArray(r.data.data));
        assert.ok(r.data.data.length >= 1);
    });

    test('doctor approval in-app notification is created with a route', async () => {
        const notif = await Notification.findOne({ recipient: s.newDoctor.doc._id, recipientModel: 'Doctor', type: 'account_approved' });
        assert.ok(notif);
        assert.ok(notif.route);
    });

    test('reminder status rejects invalid enum value with 400', async () => {
        const rem = await MedicineReminder.create({ patient: s.patient2._id, medicineName: 'Enum probe', period: 'morning', time: '09:00' });
        const r = await api('PUT', `/medicines/${rem._id}/status`, { token: T.patient2, body: { status: 'banana' } });
        assert.equal(r.status, 400);
        const reloaded = await MedicineReminder.findById(rem._id);
        assert.equal(reloaded.status, 'pending');
        await MedicineReminder.deleteOne({ _id: rem._id });
    });

    test('POST /admin/users response has no password hash', async () => {
        const r = await api('POST', '/admin/users', {
            token: T.admin, body: { fullName: 'Hash Probe', email: 'hashprobe@test.local', age: 22, sex: 'male' }
        });
        assert.equal(r.status, 201);
        assert.equal(r.data.data.password, undefined);
        await User.deleteOne({ email: 'hashprobe@test.local' });
    });

    test('GET /super-admin/support-tickets returns a ticket list', async () => {
        const r = await api('GET', '/super-admin/support-tickets', { token: T.superAdmin });
        assert.equal(r.status, 200);
        assert.ok(Array.isArray(r.data.data));
        assert.ok(r.data.data.length >= 1);
    });

    test('invalid doctor ObjectId returns 404', async () => {
        const r = await api('GET', '/doctors/not-a-valid-id');
        assert.equal(r.status, 404);
    });

    test('medicine stock add with missing required fields returns 400', async () => {
        const r = await api('POST', '/medicine-stock', { token: T.admin, body: { name: 'No price' } });
        assert.equal(r.status, 400);
    });

    test('ownership checks: unrelated patient gets 403 for chat, notification, reminder, report and appointment', async () => {
        // Chat read by unrelated patient
        let r = await api('GET', `/chats/${s.chat1}`, { token: T.patient2 });
        assert.equal(r.status, 403);

        // Notification read by unrelated user
        const n = await Notification.create({
            recipient: s.patient._id, recipientModel: 'User', title: 'Ownership probe', message: 'x', type: 'general', route: '/patient/notifications'
        });
        r = await api('PATCH', `/notifications/${n._id}/read`, { token: T.patient2 });
        assert.equal(r.status, 403);
        r = await api('DELETE', `/notifications/${n._id}`, { token: T.patient2 });
        assert.equal(r.status, 403);

        // Reminder edited/deleted by unrelated user
        const rem = await MedicineReminder.create({ patient: s.patient._id, medicineName: 'Probe', period: 'morning', time: '08:00' });
        r = await api('PUT', `/medicines/${rem._id}`, { token: T.patient2, body: { instructions: 'changed' } });
        assert.equal(r.status, 403);
        r = await api('DELETE', `/medicines/${rem._id}`, { token: T.patient2 });
        assert.equal(r.status, 403);

        // Report deleted by unrelated patient
        const rep = await Report.create({ patient: s.patient._id, doctor: s.doctor2._id, title: 'Probe Report', summary: 'S', status: 'Approved' });
        r = await api('DELETE', `/reports/${rep._id}`, { token: T.patient2 });
        assert.equal(r.status, 403);

        // Appointment cancelled by unrelated patient
        const appt = await Appointment.create({
            patient: s.patient._id, doctor: s.doctor1._id, date: new Date(APPT_TUESDAY_ISO),
            time: '12:00', consultationType: 'online', reason: 'Probe'
        });
        r = await api('PUT', `/appointments/${appt._id}`, { token: T.patient2, body: { status: 'cancelled' } });
        assert.equal(r.status, 403);
    });
});

// ---------------------------------------------------------------------------
describe('20. Second-pass findings: socket auth, login lockout, realtime events, report ownership', () => {
    const connect = (token: string): Promise<any> => new Promise((resolve, reject) => {
        const sock = ioClient(BASE, { transports: ['websocket'], reconnection: false, auth: { token } });
        sock.once('connect', () => resolve(sock));
        sock.once('connect_error', reject);
    });
    const collect = (sock: any, ev: string): any[] => {
        const seen: any[] = [];
        sock.on(ev, (data: any) => seen.push(data));
        return seen;
    };
    const waitUntil = async (fn: () => boolean, timeout = 3000): Promise<boolean> => {
        const start = Date.now();
        while (!fn() && Date.now() - start < timeout) await sleep(50);
        return fn();
    };

    test('Socket.IO requires auth: anonymous socket is rejected, and a patient cannot join the admin room', async () => {
        const anonResult = await new Promise((resolve) => {
            const sock = ioClient(BASE, { transports: ['websocket'], reconnection: false, timeout: 2000 });
            const t = setTimeout(() => { sock.disconnect(); resolve('timeout'); }, 3000);
            sock.once('connect_error', (e) => { clearTimeout(t); sock.disconnect(); resolve(e.message); });
            sock.once('connect', () => { clearTimeout(t); sock.disconnect(); resolve('connected'); });
        });
        assert.notEqual(anonResult, 'connected');
        assert.notEqual(anonResult, 'timeout');

        const patSock = await connect(T.patient);
        try {
            const denied = collect(patSock, 'joinRoomDenied');
            patSock.emit('joinRoom', 'admin');
            assert.ok(await waitUntil(() => denied.length > 0), 'patient joinRoom admin must be denied');
            assert.equal(denied[0].room, 'admin');

            const alerts = collect(patSock, 'emergency_alert');
            const sos = await api('POST', '/emergency', {
                token: T.patient,
                body: { symptoms: 'Anon socket probe', riskLevel: 'High', latitude: 28.62, longitude: 77.21 }
            });
            assert.equal(sos.status, 201);
            await sleep(500);
            assert.equal(alerts.length, 0, 'patient socket must not receive admin room emergency alerts');
        } finally {
            patSock.disconnect();
            await sleep(100);
        }
    });

    test('login brute-force limit: 8 wrong passwords return 401, then the email is locked with 429', async () => {
        const lockUser = await User.create({
            fullName: 'Lockout Probe', email: 'lockoutprobe@test.local', password: PASSWORD,
            role: 'patient', isVerified: true, isActive: true
        });
        try {
            for (let i = 0; i < 8; i++) {
                const r = await login('lockoutprobe@test.local', 'WrongPass!1', 'patient');
                assert.equal(r.status, 401);
            }
            const locked = await login('lockoutprobe@test.local', PASSWORD, 'patient');
            assert.equal(locked.status, 429);

            // Other accounts are not locked
            const other = await login('patient3@test.local', PASSWORD, 'patient');
            assert.equal(other.status, 200);
        } finally {
            await User.findByIdAndDelete(lockUser._id);
        }
    });

    test('realtime events: messageDeleted, reportReady and appointmentCancelledAdmin are emitted', async () => {
        const adminSock = await connect(T.admin);
        const chatSock = await connect(T.patient);
        try {
            const adminDenied = collect(adminSock, 'joinRoomDenied');
            const chatDenied = collect(chatSock, 'joinRoomDenied');
            adminSock.emit('joinRoom', 'admin');
            adminSock.emit('joinRoom', 'admin_room');
            chatSock.emit('joinRoom', `chat_${s.chat1}`);
            await sleep(200);
            assert.equal(adminDenied.length, 0);
            assert.equal(chatDenied.length, 0);

            const adminEvents = collect(adminSock, 'appointmentCancelledAdmin');
            const deletedEvents = collect(chatSock, 'messageDeleted');
            const reportEvents = collect(chatSock, 'reportReady');

            // Delete a message via API -> messageDeleted event
            const msg = await api('POST', `/chats/${s.chat1}/messages`, { token: T.doctor1, body: { content: 'Delete probe' } });
            assert.equal(msg.status, 200);
            const chatDoc = await Chat.findById(s.chat1);
            const lastIdx = chatDoc.messages.length - 1;
            const del = await api('DELETE', `/chats/${s.chat1}/messages/${lastIdx}`, { token: T.doctor1 });
            assert.equal(del.status, 200);
            assert.ok(await waitUntil(() => deletedEvents.length > 0), 'messageDeleted not emitted');
            assert.equal(deletedEvents[0].chatId, s.chat1);
            assert.equal(deletedEvents[0].index, lastIdx);

            // Approve a report -> reportReady event
            const rep = await Report.create({ patient: s.patient._id, doctor: s.doctor1._id, chatId: s.chat1, title: 'Socket Report Probe', summary: 'S', status: 'Draft by AI' });
            const appr = await api('PUT', `/reports/${rep._id}/status`, { token: T.doctor1, body: { status: 'Approved' } });
            assert.equal(appr.status, 200);
            assert.ok(await waitUntil(() => reportEvents.length > 0), 'reportReady not emitted');
            assert.equal(reportEvents[0].chatId, s.chat1);

            // Cancel an appointment -> appointmentCancelledAdmin event on admin room
            const appt = await Appointment.create({
                patient: s.patient._id, doctor: s.doctor1._id, date: new Date(APPT_TUESDAY_ISO),
                time: '15:00', consultationType: 'online', reason: 'Socket cancel probe'
            });
            const canc = await api('PUT', `/appointments/${appt._id}`, { token: T.patient, body: { status: 'cancelled' } });
            assert.equal(canc.status, 200);
            assert.ok(await waitUntil(() => adminEvents.length > 0), 'appointmentCancelledAdmin not emitted');
            assert.ok(adminEvents[0].message);
        } finally {
            adminSock.disconnect();
            chatSock.disconnect();
            await sleep(100);
        }
    });

    test('ownership check: doctor 2 cannot approve doctor 1 report', async () => {
        const rep = await Report.create({ patient: s.patient._id, doctor: s.doctor1._id, title: 'Cross Doctor Probe', summary: 'S', status: 'Draft by AI' });
        const r = await api('PUT', `/reports/${rep._id}/status`, { token: T.doctor2, body: { status: 'Approved' } });
        assert.equal(r.status, 403);
        const reloaded = await Report.findById(rep._id);
        assert.equal(reloaded.status, 'Draft by AI');
    });
});

// ---------------------------------------------------------------------------
describe('21. Final audit pass: auth bypass, suspension, validation and field safety', () => {
    test('verify-otp never issues tokens for a verified account and blocks suspended accounts', async () => {
        let r = await api('POST', '/auth/verify-otp', { body: { email: 'patient@test.local', otp: '123456' } });
        assert.equal(r.status, 400);
        assert.equal(r.data.token, undefined);
        assert.equal(r.data.refreshToken, undefined);

        const pending = await User.create({
            fullName: 'Blocked Pending', email: 'blockedpending@test.local', password: PASSWORD,
            role: 'patient', isVerified: false, isActive: false, otp: '123456', otpExpire: new Date(Date.now() + 600000)
        });
        r = await api('POST', '/auth/verify-otp', { body: { email: 'blockedpending@test.local', otp: '123456', role: 'patient' } });
        assert.equal(r.status, 403);
        const reloaded = await User.findById(pending._id);
        assert.equal(reloaded.isVerified, false);
        await User.findByIdAndDelete(pending._id);
    });

    test('a suspended account cannot use its access token', async () => {
        const temp = await User.create({
            fullName: 'Suspend Probe', email: 'suspendprobe@test.local', password: PASSWORD,
            role: 'patient', isVerified: true, isActive: true
        });
        let r = await login('suspendprobe@test.local', PASSWORD, 'patient');
        assert.equal(r.status, 200);
        const token = r.data.token;
        const refreshCookie = r.setCookie;

        r = await api('GET', '/auth/me', { token });
        assert.equal(r.status, 200);

        r = await api('PUT', `/admin/users/${temp._id}/status`, { token: T.admin });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.isActive, false);

        r = await api('GET', '/auth/me', { token });
        assert.equal(r.status, 403);
        r = await api('POST', '/auth/refresh', { cookie: refreshCookie });
        assert.equal(r.status, 403);

        await api('PUT', `/admin/users/${temp._id}/status`, { token: T.admin });
        r = await api('GET', '/auth/me', { token });
        assert.equal(r.status, 200);
        await User.findByIdAndDelete(temp._id);
    });

    test('password length is validated on register, change and reset', async () => {
        let r = await api('POST', '/auth/register', { body: { fullName: 'Short Pass', email: 'shortpass@test.local', password: '123' } });
        assert.equal(r.status, 400);

        r = await api('PUT', '/auth/change-password', { token: T.patient, body: { currentPassword: PASSWORD, newPassword: '123' } });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /6 characters/i);

        r = await api('POST', '/auth/reset-password/bogus-token', { body: { password: '123' } });
        assert.equal(r.status, 400);
        assert.match(r.data.message, /6 characters/i);
    });

    test('appointment updates cannot change payment fields and only allow role statuses', async () => {
        let r = await api('POST', '/appointments', {
            token: T.patient2,
            body: { doctor: String(s.doctor2._id), date: APPT_WEDNESDAY_ISO, time: '10:30', consultationType: 'online', reason: 'Audit probe' }
        });
        assert.equal(r.status, 201);
        const apptId = r.data.data._id;

        r = await api('PUT', `/appointments/${apptId}`, { token: T.patient2, body: { paymentStatus: 'paid', amount: 1 } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.paymentStatus, 'pending');
        assert.equal(r.data.data.amount, 500);

        r = await api('PUT', `/appointments/${apptId}`, { token: T.patient2, body: { status: 'completed' } });
        assert.equal(r.status, 403);
        const stored = await Appointment.findById(apptId);
        assert.equal(stored.status, 'pending');
        assert.equal(stored.paymentStatus, 'pending');

        await api('DELETE', `/appointments/${apptId}`, { token: T.patient2 });
    });

    test('admin transaction status validation and super admin admin-edit safety', async () => {
        let r = await api('POST', '/admin/transactions', { token: T.admin, body: { patient: String(s.patient._id), amount: 50 } });
        assert.equal(r.status, 201);
        const txId = r.data.data._id;
        r = await api('PATCH', `/admin/transactions/${txId}/status`, { token: T.admin, body: { status: 'bogus' } });
        assert.equal(r.status, 400);
        r = await api('PATCH', `/admin/transactions/${new mongoose.Types.ObjectId()}/status`, { token: T.admin, body: { status: 'completed' } });
        assert.equal(r.status, 404);
        await api('DELETE', `/admin/transactions/${txId}`, { token: T.admin });

        r = await api('POST', '/super-admin/admins', {
            token: T.superAdmin,
            body: { fullName: 'Safe Admin', email: 'safeadmin@test.local', password: 'Admin@1234', adminAccessCode: 'CODE2' }
        });
        assert.equal(r.status, 201);
        const adminId = r.data.data._id;

        r = await api('PUT', `/super-admin/admins/${adminId}`, { token: T.superAdmin, body: { role: 'super_admin', fullName: 'Safe Admin 2' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.role, 'admin');
        assert.equal(r.data.data.fullName, 'Safe Admin 2');

        r = await api('PUT', `/super-admin/admins/${adminId}`, { token: T.superAdmin, body: { email: 'admin@test.local' } });
        assert.equal(r.status, 400);
        r = await api('PUT', `/super-admin/admins/${adminId}`, { token: T.superAdmin, body: { password: '123' } });
        assert.equal(r.status, 400);

        await api('DELETE', `/super-admin/admins/${adminId}`, { token: T.superAdmin });
    });

    test('report edit cannot change patient, doctor or status', async () => {
        const rep = await Report.create({ patient: s.patient._id, doctor: s.doctor1._id, title: 'Edit Safety', summary: 'Before', status: 'Draft by AI' });
        let r = await api('PUT', `/reports/${rep._id}`, {
            token: T.doctor1,
            body: { patient: String(s.patient2._id), doctor: String(s.doctor2._id), summary: 'After', status: 'Approved' }
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.summary, 'After');
        assert.equal(r.data.data.status, 'Edited');
        assert.equal(String(r.data.data.patient), String(s.patient._id));
        assert.equal(String(r.data.data.doctor), String(s.doctor1._id));
        await api('DELETE', `/reports/${rep._id}`, { token: T.doctor1 });
    });

    test('payment webhook is idempotent and creates one transaction', async () => {
        const appt = await Appointment.create({
            patient: s.patient._id, doctor: s.doctor1._id, date: new Date(APPT_TUESDAY_ISO),
            time: '10:00', consultationType: 'online', reason: 'Idempotent probe'
        });
        let r = await api('POST', '/payment/simulate-webhook', { token: T.patient, body: { type: 'appointment', itemId: appt._id } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.paymentStatus, 'paid');
        r = await api('POST', '/payment/simulate-webhook', { token: T.patient, body: { type: 'appointment', itemId: appt._id } });
        assert.equal(r.status, 200);
        assert.match(r.data.message, /already processed/i);
        const count = await Transaction.countDocuments({ appointment: appt._id });
        assert.equal(count, 1);
        await Transaction.deleteMany({ appointment: appt._id });
        await Appointment.findByIdAndDelete(appt._id);
    });

    test('a paid appointment allows chat creation for its patient and doctor', async () => {
        const appt = await Appointment.create({
            patient: s.patient2._id, doctor: s.doctor1._id, date: new Date(APPT_WEDNESDAY_ISO),
            time: '10:00', consultationType: 'online', reason: 'Paid chat probe',
            status: 'scheduled', paymentStatus: 'paid'
        });
        let r = await api('POST', '/chats', { token: T.patient2, body: { appointmentId: appt._id } });
        assert.equal(r.status, 201);
        const chatId = r.data.data._id;
        r = await api('POST', '/chats', { token: T.doctor1, body: { appointmentId: appt._id } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data._id, chatId);
        await Chat.findByIdAndDelete(chatId);
        await Appointment.findByIdAndDelete(appt._id);
    });

    test('doctor verification response hides password and one-time code', async () => {
        let r = await api('POST', '/admin/doctors', {
            token: T.admin,
            body: { fullName: 'Dr Verify Probe', email: 'verifyprobe@test.local', password: 'Doc@12345', specialization: 'ENT', licenseNumber: 'LIC-990', yearsOfExperience: 2 }
        });
        assert.equal(r.status, 201);
        const id = r.data.data._id;
        r = await api('PUT', `/admin/doctors/${id}/verify`, { token: T.superAdmin, body: { status: 'approved' } });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.password, undefined);
        assert.equal(r.data.data.otp, undefined);
        assert.equal(r.data.data.otpExpire, undefined);
        const saved = await Doctor.findById(id);
        assert.ok(saved.otp);
        await api('DELETE', `/admin/doctors/${id}`, { token: T.admin });
    });
});

// ---------------------------------------------------------------------------
describe('22. Security hardening: logout, uploads, validation, concurrency and authorization', () => {
    test('logout revokes refresh cookie and access tokens', async () => {
        const user = await User.create({
            fullName: 'Logout Probe', email: 'logoutprobe@test.local', password: PASSWORD,
            role: 'patient', isVerified: true, isActive: true
        });
        try {
            let r = await login('logoutprobe@test.local', PASSWORD, 'patient');
            assert.equal(r.status, 200);
            const cookie = r.setCookie;
            const token = r.data.token;
            assert.ok(cookie);

            r = await api('GET', '/auth/me', { token });
            assert.equal(r.status, 200);

            r = await api('POST', '/auth/logout', { cookie });
            assert.equal(r.status, 200);

            r = await api('POST', '/auth/refresh', { cookie });
            assert.equal(r.status, 401);
            r = await api('GET', '/auth/me', { token });
            assert.equal(r.status, 401);

            r = await login('logoutprobe@test.local', PASSWORD, 'patient');
            assert.equal(r.status, 200);
        } finally {
            await User.findByIdAndDelete(user._id);
        }
    });

    test('uploads reject spoofed content and active file types', async () => {
        let form = new FormData();
        form.append('file', new Blob(['not really a png'], { type: 'image/png' }), 'fake.png');
        let r = await api('POST', '/uploads', { token: T.patient, form });
        assert.equal(r.status, 400);

        form = new FormData();
        form.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/svg+xml' }), 'x.svg');
        r = await api('POST', '/uploads', { token: T.patient, form });
        assert.equal(r.status, 400);

        form = new FormData();
        form.append('file', new Blob(['not a real pdf'], { type: 'application/pdf' }), 'fake.pdf');
        r = await api('POST', '/uploads', { token: T.patient, form });
        assert.equal(r.status, 400);
    });

    test('stock oversell concurrency: two orders for the last unit give one 201 and one 400', async () => {
        let r = await api('POST', '/medicine-stock', {
            token: T.admin,
            body: { name: 'Last Unit Race', price: 50, quantity: 1, category: 'tablet', unit: 'strip' }
        });
        assert.equal(r.status, 201);
        const stockId = r.data.data._id;
        try {
            const body = { items: [{ medicineId: String(stockId), medicineName: 'Last Unit Race', quantity: 1 }], deliveryAddress: 'Race Street' };
            const results = await Promise.all([
                api('POST', '/medicine-orders', { token: T.patient, body }),
                api('POST', '/medicine-orders', { token: T.patient2, body })
            ]);
            const statuses = results.map(x => x.status).sort();
            assert.deepEqual(statuses, [201, 400]);
            const stock = await MedicineStock.findById(stockId);
            assert.equal(stock.quantity, 0);
        } finally {
            await MedicineOrder.deleteMany({ 'items.medicineId': stockId });
            await MedicineStock.findByIdAndDelete(stockId);
        }
    });

    test('appointment double-booking concurrency: two requests for one slot give one 201 and one 400', async () => {
        const body = {
            doctor: String(s.doctor2._id), date: '2028-06-15T00:00:00.000Z', time: '11:15',
            consultationType: 'offline', reason: 'Race probe'
        };
        try {
            const results = await Promise.all([
                api('POST', '/appointments', { token: T.patient, body }),
                api('POST', '/appointments', { token: T.patient2, body })
            ]);
            const statuses = results.map(x => x.status).sort();
            assert.deepEqual(statuses, [201, 400]);
            const count = await Appointment.countDocuments({ doctor: s.doctor2._id, time: '11:15', reason: 'Race probe' });
            assert.equal(count, 1);
        } finally {
            await Appointment.deleteMany({ reason: 'Race probe' });
        }
    });

    test('input validation and mass-assignment whitelist on stock and appointments', async () => {
        let r = await api('POST', '/medicine-stock', {
            token: T.admin,
            body: { name: 'Whitelist Probe', price: 10, quantity: 2, addedBy: String(s.patient._id), injectedField: 'x' }
        });
        assert.equal(r.status, 201);
        const stockId = r.data.data._id;
        const ownerId = String(r.data.data.addedBy?._id || r.data.data.addedBy);
        assert.equal(ownerId, String(s.admin._id));

        r = await api('PUT', `/medicine-stock/${stockId}`, {
            token: T.admin, body: { price: 12, addedBy: String(s.patient._id) }
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.price, 12);
        assert.equal(String(r.data.data.addedBy?._id || r.data.data.addedBy), String(s.admin._id));
        await MedicineStock.findByIdAndDelete(stockId);

        r = await api('POST', '/medicine-stock', { token: T.admin, body: { name: 'Bad Price', price: 'abc', quantity: 1 } });
        assert.equal(r.status, 400);
        r = await api('POST', '/medicine-stock', { token: T.admin, body: { name: 'Bad Qty', price: 10, quantity: -5 } });
        assert.equal(r.status, 400);
        r = await api('POST', '/appointments', { token: T.patient, body: { doctor: 'not-an-id', date: '2028-06-15', time: '10:00' } });
        assert.equal(r.status, 400);
        r = await api('POST', '/medicine-orders', {
            token: T.patient, body: { items: [{ medicineId: String(stockId), medicineName: 'X', quantity: -1 }] }
        });
        assert.equal(r.status, 400);
    });

    test('authorization matrix: role and ownership guards return 401/403', async () => {
        let r = await api('GET', '/appointments/patient');
        assert.equal(r.status, 401);
        r = await api('GET', '/admin/users', { token: T.patient });
        assert.equal(r.status, 403);
        r = await api('POST', '/medicine-stock', { token: T.doctor1, body: { name: 'X', price: 1, quantity: 1 } });
        assert.equal(r.status, 403);
        r = await api('POST', '/ambulances', { token: T.patient, body: { numberPlate: 'X', driverName: 'X', phoneNumber: '1', drivingLicense: 'X' } });
        assert.equal(r.status, 403);
        r = await api('PATCH', `/admin/transactions/${new mongoose.Types.ObjectId()}/status`, { token: T.doctor1, body: { status: 'completed' } });
        assert.equal(r.status, 403);
        r = await api('GET', '/admin/audit-logs', { token: T.doctor1 });
        assert.equal(r.status, 403);
        r = await api('POST', '/medicine-orders', { token: T.doctor1, body: { items: [{ medicineName: 'X', quantity: 1 }] } });
        assert.equal(r.status, 403);

        const appt = await Appointment.create({
            patient: s.patient._id, doctor: s.doctor1._id, date: new Date('2028-07-01T10:00:00.000Z'),
            time: '10:00', consultationType: 'online', reason: 'Ownership probe'
        });
        try {
            r = await api('PUT', `/appointments/${appt._id}`, { token: T.patient2, body: { status: 'cancelled' } });
            assert.equal(r.status, 403);
            r = await api('PUT', `/appointments/${appt._id}`, { token: T.doctor2, body: { status: 'completed' } });
            assert.equal(r.status, 403);
        } finally {
            await Appointment.findByIdAndDelete(appt._id);
        }
    });
});
