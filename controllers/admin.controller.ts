import User from '../models/User.js';
import Doctor from '../models/Doctor.js';
import Appointment from '../models/Appointment.js';
import Report from '../models/Report.js';
import EmergencyCase from '../models/EmergencyCase.js';
import sendEmail from '../utils/sendEmail.js';
import Notification from '../models/Notification.js';
import { generateOTP, getOtpExpiry } from '../utils/otp.js';
import Transaction from '../models/Transaction.js';
import AuditLog from '../models/AuditLog.js';
import { createAuditLog } from '../utils/auditLogger.js';
import { formatDoctorName } from '../utils/doctorName.js';
import { verboseLog } from '../utils/logger.js';

// --- Users Management ---
export const getAllUsers = async (req, res) => {
    try {
        const users = await User.find({ role: 'patient', isVerified: true })
            .select('-password')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: users });
    } catch (error) {
        console.error('getAllUsers error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const addUser = async (req, res) => {
    try {
        const { password, mustChangePassword, ...userData } = req.body;
        if (userData.email) userData.email = String(userData.email).toLowerCase();

        const existing = await User.findOne({ email: userData.email });
        if (existing) {
            return res.status(400).json({ success: false, message: 'Email already registered' });
        }

        const user = await User.create({ 
            ...userData, 
            password: password || 'password123', 
            mustChangePassword: mustChangePassword === true || mustChangePassword === 'true',
            role: 'patient' 
        });

        await createAuditLog({
            action: 'USER_CREATED',
            req,
            target: 'User',
            targetId: user._id,
            details: { email: user.email, fullName: user.fullName }
        });

        const userObj = user.toObject();
        delete userObj.password;
        res.status(201).json({ success: true, data: userObj });
    } catch (error) {
        console.error('addUser error:', error.message);
        if (error.name === 'ValidationError' || error.code === 11000) {
            return res.status(400).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const EDITABLE_USER_FIELDS = new Set([
    'fullName', 'email', 'phone', 'avatar', 'age', 'sex', 'bloodGroup', 'dob', 'address',
    'allergies', 'currentMedications', 'previousDiseaseHistory', 'familyDiseaseHistory',
    'documents', 'emergencyContact', 'location', 'consultationAccess',
    'emergencyLocationEnabled', 'wearableSource', 'familyContact', 'region',
    'hospitalName', 'hospitalContactNumber', 'hospitalMapLink', 'hospitalRegistrationNumber',
    'organizationPan', 'hospitalRegistrationCertificate', 'legalEntityProof',
    'authorizedRepGovId', 'authorizationProof', 'hospitalAddressProof', 'nabhCertificate',
    'gstCertificate', 'isActive', 'isVerified', 'verificationStatus', 'mustChangePassword'
]);

export const editUser = async (req, res) => {
    try {
        const { password, accountStatus, ...raw } = req.body;
        const updateData: Record<string, any> = {};
        for (const [key, value] of Object.entries(raw)) {
            if (EDITABLE_USER_FIELDS.has(key)) updateData[key] = value;
        }
        if (accountStatus !== undefined) {
            updateData.isActive = accountStatus !== 'suspended';
        }

        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        if (updateData.email) {
            const email = String(updateData.email).toLowerCase();
            const existingUser = await User.findOne({ email, _id: { $ne: user._id } });
            const existingDoctor = await Doctor.findOne({ email });
            if (existingUser || existingDoctor) {
                return res.status(400).json({ success: false, message: 'Email already in use' });
            }
            updateData.email = email;
        }

        Object.assign(user, updateData);

        // Update password if provided (hashed by the pre-save hook)
        if (password && String(password).trim() !== "") {
            user.password = password;
        }

        await user.save();

        await createAuditLog({
            action: 'USER_UPDATED',
            req,
            target: 'User',
            targetId: user._id,
            details: { email: user.email, updatedFields: Object.keys(updateData) }
        });

        const userObj = user.toObject();
        delete userObj.password;

        const io = req.app.get('io');
        if (io) {
            io.to(`patient_${user._id.toString()}`).emit('userProfileUpdated', userObj);
        }

        try {
            await Notification.create({
                recipient: user._id,
                recipientModel: 'User',
                title: 'Profile Updated',
                message: 'Your profile details have been updated by an administrator.',
                type: 'general',
                route: '/patient/profile'
            });
        } catch (e) {
            console.error('Failed to create notification', e);
        }

        res.status(200).json({ success: true, data: userObj });
    } catch (error) {
        console.error('editUser error:', error.message);
        if (error.name === 'ValidationError' || error.code === 11000) {
            return res.status(400).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const deleteUser = async (req, res) => {
    try {
        const user = await User.findByIdAndDelete(req.params.id);
        
        if (user) {
            await createAuditLog({
                action: 'USER_DELETED',
                req,
                target: 'User',
                targetId: user._id,
                details: { email: user.email, fullName: user.fullName }
            });
        }

        res.status(200).json({ success: true, data: {} });
    } catch (error) {
        console.error('deleteUser error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const toggleUserStatus = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        const updatedUser = await User.findByIdAndUpdate(
            req.params.id,
            { $set: { isActive: !user.isActive } },
            { new: true, runValidators: false }
        ).select('-password');

        await createAuditLog({
            action: 'USER_STATUS_TOGGLED',
            req,
            target: 'User',
            targetId: updatedUser._id,
            details: { email: updatedUser.email, isActive: updatedUser.isActive }
        });

        res.status(200).json({ success: true, data: updatedUser });
    } catch (error) {
        console.error('toggleUserStatus error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Doctors Management ---
export const getAllDoctors = async (req, res) => {
    try {
        const query: Record<string, any> = {};
        if (req.user?.role === 'admin') {
            query.practiceType = { $ne: 'clinic' };
            query.$or = [
                { hospitalId: req.user._id },
                { hospitalId: null },
                { hospitalId: { $exists: false } },
            ];
        }

        const doctors = await Doctor.find(query)
            .select('-password')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: doctors });
    } catch (error) {
        console.error('getAllDoctors error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const getPendingDoctors = async (req, res) => {
    try {
        const doctors = await Doctor.find({ verificationStatus: 'pending' })
            .select('-password')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: doctors });
    } catch (error) {
        console.error('getPendingDoctors error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// Add Doctor (Hospital can add their doctors, created in pending status awaiting admin approval)
export const addDoctor = async (req, res) => {
    try {
        const { fullName, email, password, specialization, licenseNumber, yearsOfExperience, clinicAddress, phone, hospitalName } = req.body;

        if (!fullName || !email || !password || !specialization || !licenseNumber) {
            return res.status(400).json({ success: false, message: 'Full name, email, password, specialization, and license number are required' });
        }

        const existingDoc = await Doctor.findOne({ email: email.toLowerCase() });
        const existingUser = await User.findOne({ email: email.toLowerCase() });
        if (existingDoc || existingUser) {
            return res.status(400).json({ success: false, message: 'Email already registered' });
        }

        const hospitalVal = hospitalName || req.user.hospitalName || req.user.fullName || 'Hospital';

        const doctor = await Doctor.create({
            fullName,
            email: email.toLowerCase(),
            password,
            specialization,
            licenseNumber,
            yearsOfExperience: Number(yearsOfExperience) || 1,
            practiceType: 'hospital',
            hospitalId: req.user?.role === 'admin' ? req.user._id : null,
            clinicAddress: clinicAddress || 'Hospital Clinic',
            hospitalName: hospitalVal,
            phone: phone || '',
            verificationStatus: 'pending',
            accountStatus: 'active'
        });

        const docObj = doctor.toObject();
        delete docObj.password;

        res.status(201).json({ success: true, data: docObj, message: 'Doctor added successfully. Awaiting Admin verification.' });
    } catch (error) {
        console.error('addDoctor error:', error.message);
        if (error.name === 'ValidationError' || error.code === 11000) {
            return res.status(400).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const verifyDoctor = async (req, res) => {
    try {
        // Enforce that only platform super_admin (Admin) can approve/reject doctor verification
        if (req.user.role !== 'super_admin') {
            return res.status(403).json({ success: false, message: 'Only Platform Admin is authorized to verify doctors' });
        }

        const { status, rejectionReason } = req.body;

        if (!status || !['approved', 'rejected'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid status. Must be "approved" or "rejected".' });
        }

        const updateData: Record<string, any> = { verificationStatus: status };
        if (status === 'approved') {
            updateData.accountStatus = 'active';
        } else if (status === 'rejected') {
            updateData.rejectionReason = rejectionReason;
        }

        const doctor = await Doctor.findByIdAndUpdate(
            req.params.id,
            { $set: updateData },
            { new: true, runValidators: false }
        ).select('-password');

        if (!doctor) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        verboseLog('Doctor verification status updated to:', status);

        // If approved, generate OTP and send to doctor
        if (status === 'approved') {
          const otp = generateOTP();
          const otpExpire = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes expiry
          doctor.otp = otp;
          doctor.otpExpire = otpExpire;
          await doctor.save();
        }

        // Send email notification (non-blocking)
        try {
            if (status === 'approved') {
                const approvalMessage = `Dear ${formatDoctorName(doctor.fullName)},\n\nCongratulations! Your account has been approved.\n\nLogin at: ${process.env.FRONTEND_URL || 'http://localhost:3000'}/auth/login?role=doctor\n\nBest regards,\nMediAI Team`;
                
                // HTML template for the email
                const htmlTemplate = `
                <div style="font-family: Arial, sans-serif; padding: 20px; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px;">
                  <h2 style="color: #0d9488; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px;">MediAI Healthcare</h2>
                  <p>Dear ${formatDoctorName(doctor.fullName)},</p>
                  <p>Congratulations! Your account verification has been approved.</p>
                  <p>Before you can log in, please verify your email address. Your verification code is:</p>
                  <div style="font-size: 32px; font-weight: bold; letter-spacing: 5px; color: #0d9488; margin: 20px 0; padding: 15px; background: #f0fdfa; border-radius: 8px; text-align: center; border: 1px dashed #5eead4;">
                    ${doctor.otp}
                  </div>
                  <p>This code will expire in 5 minutes.</p>
                  <p>You can login here: <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}/auth/login?role=doctor">Login Page</a></p>
                  <br>
                  <p style="color: #64748b; font-size: 14px;">Best regards,<br>The MediAI Team</p>
                </div>
                `;

                await sendEmail({
                    email: doctor.email,
                    subject: 'MediAI - Account Approved! 🎉',
                    message: `${approvalMessage}\n\nYour verification OTP is: ${doctor.otp}\nIt will expire in 5 minutes.`,
                    html: htmlTemplate
                });
            } else {
                const rejectionMessage = `Dear ${formatDoctorName(doctor.fullName)},\n\nYour account verification was rejected.\n\nReason: ${rejectionReason || 'Not specified'}\n\nBest regards,\nMediAI Team`;
                await sendEmail({ email: doctor.email, subject: 'MediAI - Account Verification Update', message: rejectionMessage });
            }
        } catch (emailError) {
            console.error('Failed to send email:', emailError.message);
        }

        // Create in-app notification (non-blocking)
        try {
            const notifData = status === 'approved'
                ? { title: 'Account Approved', message: 'Your doctor account has been approved. You can now start accepting appointments.', type: 'account_approved', route: '/doctor/dashboard' }
                : { title: 'Account Verification Rejected', message: `Your account verification was rejected. Reason: ${rejectionReason || 'Not specified'}`, type: 'account_rejected', route: '/doctor/settings' };

            await Notification.create({ recipient: doctor._id, recipientModel: 'Doctor', ...notifData });
        } catch (notifError) {
            console.error('Failed to create notification:', notifError.message);
        }

        const doctorObj = doctor.toObject();
        delete doctorObj.password;
        delete doctorObj.otp;
        delete doctorObj.otpExpire;
        res.status(200).json({ success: true, data: doctorObj });
    } catch (error) {
        console.error('verifyDoctor error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const EDITABLE_DOCTOR_FIELDS = new Set([
    'fullName', 'email', 'phone', 'specialization', 'licenseNumber', 'yearsOfExperience',
    'hospitalName', 'clinicAddress', 'location', 'region', 'verificationStatus',
    'rejectionReason', 'accountStatus', 'onlineStatus', 'dailyBreak', 'weeklyAvailability',
    'degreeCertificate', 'governmentId', 'medicalLicenseProof', 'avatar'
]);

export const editDoctor = async (req, res) => {
    try {
        const { password, ...raw } = req.body;
        const updateData: Record<string, any> = {};
        for (const [key, value] of Object.entries(raw)) {
            if (EDITABLE_DOCTOR_FIELDS.has(key)) updateData[key] = value;
        }

        const doctor = await Doctor.findById(req.params.id);
        if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' });

        if (updateData.email) {
            const email = String(updateData.email).toLowerCase();
            const existingDoctor = await Doctor.findOne({ email, _id: { $ne: doctor._id } });
            const existingUser = await User.findOne({ email });
            if (existingDoctor || existingUser) {
                return res.status(400).json({ success: false, message: 'Email already in use' });
            }
            updateData.email = email;
        }

        Object.assign(doctor, updateData);
        if (password && String(password).trim() !== '') {
            doctor.password = password;
        }
        await doctor.save();

        const doctorObj = doctor.toObject();
        delete doctorObj.password;
        
        const io = req.app.get('io');
        if (io) {
            io.to(`doctor_${doctor._id.toString()}`).emit('userProfileUpdated', doctorObj);
        }

        try {
            await Notification.create({
                recipient: doctor._id,
                recipientModel: 'Doctor',
                title: 'Profile Updated',
                message: 'Your profile details have been updated by an administrator.',
                type: 'general',
                route: '/doctor/settings'
            });
        } catch (e) {
            console.error('Failed to create notification', e);
        }

        res.status(200).json({ success: true, data: doctorObj });
    } catch (error) {
        console.error('editDoctor error:', error.message);
        if (error.name === 'ValidationError' || error.code === 11000) {
            return res.status(400).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const deleteDoctor = async (req, res) => {
    try {
        await Doctor.findByIdAndDelete(req.params.id);
        res.status(200).json({ success: true, data: {} });
    } catch (error) {
        console.error('deleteDoctor error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Emergency history for one user ---
export const getUserEmergencies = async (req, res) => {
    try {
        const emergencies = await EmergencyCase.find({ patient: req.params.id })
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: emergencies });
    } catch (error) {
        console.error('getUserEmergencies error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Appointments Management ---
export const getAllAppointments = async (req, res) => {
    try {
        const appointments = await Appointment.find()
            .populate('patient', 'fullName email')
            .populate('doctor', 'fullName specialization')
            .sort({ updatedAt: -1 });
        res.status(200).json({ success: true, data: appointments });
    } catch (error) {
        console.error('getAllAppointments error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Reports Management ---
export const getAllReports = async (req, res) => {
    try {
        const reports = await Report.find()
            .populate('patient', 'fullName email')
            .populate('doctor', 'fullName')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: reports });
    } catch (error) {
        console.error('getAllReports error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Emergency Monitoring ---
export const getAllEmergencies = async (req, res) => {
    try {
        const emergencies = await EmergencyCase.find({ source: { $ne: 'guest' } })
            .populate('patient', 'fullName email phone emergencyContact')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: emergencies });
    } catch (error) {
        console.error('getAllEmergencies error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Transactions Management ---
export const getAllTransactions = async (req, res) => {
    try {
        const transactions = await Transaction.find()
            .populate('patient', 'fullName email')
            .populate('doctor', 'fullName specialization')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: transactions });
    } catch (error) {
        console.error('getAllTransactions error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const addTransaction = async (req, res) => {
    try {
        const transaction = await Transaction.create(req.body);
        res.status(201).json({ success: true, data: transaction });
    } catch (error) {
        console.error('addTransaction error:', error.message);
        if (error.name === 'ValidationError' || error.code === 11000) {
            return res.status(400).json({ success: false, message: error.message });
        }
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const updateTransactionStatus = async (req, res) => {
    try {
        const validStatuses = ['pending', 'completed', 'failed', 'refunded'];
        if (!validStatuses.includes(req.body.status)) {
            return res.status(400).json({ success: false, message: 'Invalid transaction status' });
        }
        const transaction = await Transaction.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true });
        if (!transaction) return res.status(404).json({ success: false, message: 'Transaction not found' });
        res.status(200).json({ success: true, data: transaction });
    } catch (error) {
        console.error('updateTransactionStatus error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const deleteTransaction = async (req, res) => {
    try {
        const transaction = await Transaction.findByIdAndDelete(req.params.id);
        if (!transaction) return res.status(404).json({ success: false, message: 'Transaction not found' });
        res.status(200).json({ success: true, message: 'Transaction deleted successfully' });
    } catch (error) {
        console.error('deleteTransaction error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Audit Logs ---
export const getAllAuditLogs = async (req, res) => {
    try {
        const logs = await AuditLog.find()
            .populate('performedBy', 'fullName email')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: logs });
    } catch (error) {
        console.error('getAllAuditLogs error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Dashboard Stats (Updated) ---
export const getDashboardStats = async (req, res) => {
    try {
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

        const getTrend = async (Model, query = {}) => {
            const current = await Model.countDocuments({ ...query, createdAt: { $gte: thirtyDaysAgo } });
            const previous = await Model.countDocuments({ ...query, createdAt: { $gte: sixtyDaysAgo, $lt: thirtyDaysAgo } });
            if (previous === 0) return current > 0 ? 100 : 0;
            return Math.round(((current - previous) / previous) * 100);
        };

        const [userCount, doctorCount, appointmentCount, reportCount, emergencyCount, totalRevenue] = await Promise.all([
            User.countDocuments({ role: 'patient' }),
            Doctor.countDocuments({ verificationStatus: 'approved' }),
            Appointment.countDocuments(),
            Report.countDocuments(),
            EmergencyCase.countDocuments(),
            Transaction.aggregate([
                { $match: { status: 'completed' } },
                { $group: { _id: null, total: { $sum: '$amount' } } }
            ])
        ]);

        const [userTrend, doctorTrend, appointmentTrend, reportTrend, emergencyTrend] = await Promise.all([
            getTrend(User, { role: 'patient' }),
            getTrend(Doctor, { verificationStatus: 'approved' }),
            getTrend(Appointment),
            getTrend(Report),
            getTrend(EmergencyCase)
        ]);

        const currentRevAggr = await Transaction.aggregate([
            { $match: { status: 'completed', createdAt: { $gte: thirtyDaysAgo } } },
            { $group: { _id: null, total: { $sum: '$amount' } } }
        ]);
        const previousRevAggr = await Transaction.aggregate([
            { $match: { status: 'completed', createdAt: { $gte: sixtyDaysAgo, $lt: thirtyDaysAgo } } },
            { $group: { _id: null, total: { $sum: '$amount' } } }
        ]);
        const currentRev = currentRevAggr[0]?.total || 0;
        const previousRev = previousRevAggr[0]?.total || 0;
        let revenueTrend = 0;
        if (previousRev === 0) {
            revenueTrend = currentRev > 0 ? 100 : 0;
        } else {
            revenueTrend = Math.round(((currentRev - previousRev) / previousRev) * 100);
        }

        // Real 7-day registration/appointment trend for admin activity chart
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
        sevenDaysAgo.setHours(0, 0, 0, 0);

        const recentAppointments = await Appointment.find({
            createdAt: { $gte: sevenDaysAgo }
        }).select('createdAt');

        const daysMap = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const weeklyActivity = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const dayStr = daysMap[d.getDay()];
            const dateStr = d.toISOString().split('T')[0];
            const count = recentAppointments.filter(a => 
                new Date(a.createdAt).toISOString().split('T')[0] === dateStr
            ).length;
            weeklyActivity.push({ day: dayStr, count });
        }

        res.status(200).json({
            success: true,
            data: {
                users: userCount,
                doctors: doctorCount,
                appointments: appointmentCount,
                reports: reportCount,
                emergencies: emergencyCount,
                revenue: totalRevenue[0]?.total || 0,
                weeklyActivity,
                uptime: '99.9%',
                trends: {
                    users: userTrend,
                    doctors: doctorTrend,
                    appointments: appointmentTrend,
                    reports: reportTrend,
                    emergencies: emergencyTrend,
                    revenue: revenueTrend
                }
            }
        });
    } catch (error) {
        console.error('getDashboardStats error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Update Emergency Status with Auditing ---
export const updateEmergencyStatus = async (req, res) => {
    try {
        const validStatuses = ['pending', 'assigned', 'dispatched', 'resolved'];
        if (!validStatuses.includes(req.body.status)) {
            return res.status(400).json({ success: false, message: 'Invalid status' });
        }
        const emergency = await EmergencyCase.findByIdAndUpdate(
            req.params.id, 
            { status: req.body.status }, 
            { new: true }
        ).populate('patient', 'fullName email phone emergencyContact');

        if (!emergency) return res.status(404).json({ success: false, message: 'Emergency case not found' });

        await createAuditLog({
            action: 'EMERGENCY_STATUS_UPDATED',
            req,
            target: 'EmergencyCase',
            targetId: emergency._id,
            details: { status: emergency.status, patientName: emergency.patient?.fullName }
        });

        res.status(200).json({ success: true, data: emergency });
    } catch (error) {
        console.error('updateEmergencyStatus error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Archive Emergency ---
export const archiveEmergency = async (req, res) => {
    try {
        const emergency = await EmergencyCase.findByIdAndUpdate(
            req.params.id,
            { isArchived: true },
            { new: true }
        ).populate('patient', 'fullName email phone emergencyContact');

        if (!emergency) return res.status(404).json({ success: false, message: 'Emergency case not found' });

        await createAuditLog({
            action: 'EMERGENCY_ARCHIVED',
            req,
            target: 'EmergencyCase',
            targetId: emergency._id,
            details: { patientName: emergency.patient?.fullName }
        });

        res.status(200).json({ success: true, data: emergency });
    } catch (error) {
        console.error('archiveEmergency error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Hospital Consultation Pricing ---
export const getHospitalPricing = async (req, res) => {
    try {
        const hospital = await User.findById(req.user._id).select('hospitalName fullName consultationPricing');
        if (!hospital) {
            return res.status(404).json({ success: false, message: 'Hospital account not found' });
        }
        res.status(200).json({
            success: true,
            data: {
                hospitalName: hospital.hospitalName || hospital.fullName,
                consultationPricing: hospital.consultationPricing || null,
            },
        });
    } catch (error) {
        console.error('getHospitalPricing error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

export const updateHospitalPricing = async (req, res) => {
    try {
        const chat = Number(req.body.chat);
        const voice = Number(req.body.voice);
        const video = Number(req.body.video);

        if (
            !Number.isFinite(chat) || chat < 0 ||
            !Number.isFinite(voice) || voice < 0 ||
            !Number.isFinite(video) || video < 0
        ) {
            return res.status(400).json({
                success: false,
                message: 'Chat, voice, and video prices must be valid non-negative numbers.',
            });
        }

        const hospital = await User.findByIdAndUpdate(
            req.user._id,
            {
                $set: {
                    consultationPricing: {
                        chat: Math.round(chat),
                        voice: Math.round(voice),
                        video: Math.round(video),
                    },
                },
            },
            { new: true }
        ).select('hospitalName fullName consultationPricing');

        if (!hospital) {
            return res.status(404).json({ success: false, message: 'Hospital account not found' });
        }

        await createAuditLog({
            action: 'HOSPITAL_PRICING_UPDATED',
            req,
            target: 'User',
            targetId: hospital._id,
            details: { consultationPricing: hospital.consultationPricing },
        });

        res.status(200).json({
            success: true,
            message: 'Hospital consultation pricing updated successfully',
            data: {
                hospitalName: hospital.hospitalName || hospital.fullName,
                consultationPricing: hospital.consultationPricing,
            },
        });
    } catch (error) {
        console.error('updateHospitalPricing error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// --- Per-Doctor Consultation Pricing (set by Hospital Admin) ---
export const updateDoctorPricingByAdmin = async (req, res) => {
    try {
        const chat = Number(req.body.chat);
        const voice = Number(req.body.voice);
        const video = Number(req.body.video);

        if (
            !Number.isFinite(chat) || chat < 0 ||
            !Number.isFinite(voice) || voice < 0 ||
            !Number.isFinite(video) || video < 0
        ) {
            return res.status(400).json({
                success: false,
                message: 'Chat, voice, and video prices must be valid non-negative numbers.',
            });
        }

        const existingDoctor = await Doctor.findById(req.params.id);
        if (!existingDoctor) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }
        if (existingDoctor.practiceType === 'clinic') {
            return res.status(403).json({
                success: false,
                message: 'Clinic doctors manage their own consultation pricing.',
            });
        }

        const doctor = await Doctor.findByIdAndUpdate(
            req.params.id,
            {
                $set: {
                    consultationPricing: {
                        chat: Math.round(chat),
                        voice: Math.round(voice),
                        video: Math.round(video),
                    },
                },
            },
            { new: true }
        ).select('-password');

        if (!doctor) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        await createAuditLog({
            action: 'DOCTOR_PRICING_UPDATED',
            req,
            target: 'Doctor',
            targetId: doctor._id,
            details: { doctorName: doctor.fullName, consultationPricing: doctor.consultationPricing },
        });

        res.status(200).json({
            success: true,
            message: `Consultation pricing updated for ${doctor.fullName}`,
            data: doctor,
        });
    } catch (error) {
        console.error('updateDoctorPricingByAdmin error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};
