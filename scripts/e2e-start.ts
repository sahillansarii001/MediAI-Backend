// Starts a local API server for Playwright tests.
// It seeds a small E2E database, then starts the normal server.
process.env.NODE_ENV = 'test';
process.env.PORT = '5100';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/mediai_e2e';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e_test_jwt_secret';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.GOOGLE_OAUTH_EMAIL = '';
process.env.GOOGLE_OAUTH_CLIENT_ID = '';
process.env.GOOGLE_OAUTH_CLIENT_SECRET = '';
process.env.GOOGLE_OAUTH_REFRESH_TOKEN = '';
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';
process.env.GEMINI_API_KEY = '';
process.env.GROQ_API_KEY = '';
process.env.REDIS_URL = '';
process.env.FRONTEND_URL = 'http://localhost:3100';

const { default: mongoose } = await import('mongoose');
const { default: User } = await import('../models/User.js');
const { default: Doctor } = await import('../models/Doctor.js');

await mongoose.connect(process.env.MONGO_URI);
await mongoose.connection.dropDatabase();
await User.init();
await Doctor.init();

const password = 'E2ePass@123';
await User.create({
    fullName: 'E2E Patient', email: 'e2ep@test.local', password,
    role: 'patient', isVerified: true, isActive: true,
    age: 30, sex: 'male', bloodGroup: 'O+', emergencyEnabled: true
});
await User.create({
    fullName: 'E2E Admin', email: 'e2ea@test.local', password,
    role: 'admin', isVerified: true, isActive: true, hospitalName: 'E2E Hospital'
});
await Doctor.create({
    fullName: 'Dr E2E', email: 'e2ed@test.local', password,
    specialization: 'Cardiology', licenseNumber: 'E2E-LIC-1', yearsOfExperience: 5,
    hospitalName: 'E2E Hospital', clinicAddress: 'Delhi', phone: '9000000000',
    verificationStatus: 'approved', isVerified: true, accountStatus: 'active'
});
await mongoose.disconnect();

await import('../server.js');
