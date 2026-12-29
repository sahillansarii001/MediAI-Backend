import mongoose from 'mongoose';

const platformSettingsSchema = new mongoose.Schema({
    key: { type: String, default: 'platform', unique: true },
    platformName: { type: String, default: 'MediAI Ecosystem' },
    supportEmail: { type: String, default: 'mediaiofficial@gmail.com' },
    maintenanceMode: { type: Boolean, default: false },
    registrationOpen: { type: Boolean, default: true },
    emailNotifs: { type: Boolean, default: true },
    smsNotifs: { type: Boolean, default: false },
    emergencyAlerts: { type: Boolean, default: true },
    appointmentReminders: { type: Boolean, default: true },
    requireEmailVerification: { type: Boolean, default: true },
    autoSuspendInactive: { type: Boolean, default: false },
    twoFactorAdmin: { type: Boolean, default: false },
    sessionTimeout: { type: Number, default: 60 },
    aiDiagnostics: { type: Boolean, default: true },
    aiRiskScoring: { type: Boolean, default: true },
    aiConfidenceThreshold: { type: Number, default: 75 }
}, { timestamps: true });

const PlatformSettings: any = mongoose.model('PlatformSettings', platformSettingsSchema);
export default PlatformSettings;
