import mongoose from 'mongoose';
import Doctor from '../models/Doctor.js';
import Chat from '../models/Chat.js';
import Transaction from '../models/Transaction.js';
import { computeDoctorStatus } from '../utils/doctorStatus.js';
import { resolveDoctorPricing } from '../utils/doctorPricing.js';

const normalizeSpecialization = (spec) => {
    if (!spec) return '';
    let normalized = spec.toLowerCase().trim();
    
    const mapping = {
        'cardiologist': 'cardiology',
        'cardiology': 'cardiology',
        'dermatologist': 'dermatology',
        'dermatology': 'dermatology',
        'pulmonologist': 'pulmonology',
        'pulmonology': 'pulmonology',
        'general physician': 'general',
        'general doctor': 'general',
        'neurologist': 'neurology',
        'neurology': 'neurology',
        'orthopedic': 'orthopedics',
        'orthopedist': 'orthopedics',
        'gastroenterologist': 'gastroenterology',
        'gastroenterology': 'gastroenterology',
        'pediatrician': 'pediatrics',
        'psychiatrist': 'psychiatry',
        'ophthalmologist': 'ophthalmology',
        'gynecologist': 'gynecology',
        'urologist': 'urology'
    };

    return mapping[normalized] || normalized;
};

// @desc    Get all approved doctors
// @route   GET /api/doctors
// @access  Public
export const getApprovedDoctors = async (req, res, next) => {
    try {
        const query: Record<string, any> = { verificationStatus: 'approved', accountStatus: 'active' };
        
        if (req.query.specialization && req.query.specialization !== 'All') {
            const normalizedSpec = normalizeSpecialization(req.query.specialization);
            query.specialization = { $regex: new RegExp(normalizedSpec, 'i') };
        }

        const doctors = await Doctor.find(query).select('-password');
        
        // Dynamically compute 'busy' status and check break expiration
        const doctorsWithStatus = await Promise.all(doctors.map(async (doc) => {
            const computed = await computeDoctorStatus(doc);
            const docObj = doc.toObject();
            docObj.onlineStatus = computed;
            docObj.pricingInfo = await resolveDoctorPricing(doc);
            return docObj;
        }));

        res.status(200).json({ success: true, data: doctorsWithStatus });
    } catch (error) {
        console.error('getApprovedDoctors error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// @desc    Get single doctor
// @route   GET /api/doctors/:id
// @access  Public
export const getDoctor = async (req, res, next) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }
        const doctor = await Doctor.findById(req.params.id).select('-password');
        if (!doctor) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }
        
        const computed = await computeDoctorStatus(doctor);
        const docObj = doctor.toObject();
        docObj.onlineStatus = computed;
        docObj.pricingInfo = await resolveDoctorPricing(doctor);

        res.status(200).json({ success: true, data: docObj });
    } catch (error) {
        console.error('getDoctor error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// @desc    Get transactions for the logged-in doctor
// @route   GET /api/doctors/transactions
// @access  Private (Doctor)
export const getDoctorTransactions = async (req, res, next) => {
    try {
        const transactions = await Transaction.find({ doctor: req.user._id })
            .populate('patient', 'fullName email')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: transactions });
    } catch (error) {
        next(error);
    }
};

// @desc    Get real-time doctor dashboard statistics (earnings & weekly consultation volume)
// @route   GET /api/doctors/dashboard/stats
// @access  Private (Doctor)
export const getDoctorDashboardStats = async (req, res) => {
    try {
        const doctorId = req.user._id;

        // Calculate real consultation wallet from transactions
        const Transaction = (await import('../models/Transaction.js')).default;
        const Appointment = (await import('../models/Appointment.js')).default;

        const earningsAgg = await Transaction.aggregate([
            { $match: { doctor: doctorId, status: 'completed' } },
            { $group: { _id: null, total: { $sum: '$amount' } } }
        ]);
        const totalEarnings = earningsAgg[0]?.total || 0;

        // Calculate real 7-day consultation volume
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
        sevenDaysAgo.setHours(0, 0, 0, 0);

        const recentAppointments = await Appointment.find({
            doctor: doctorId,
            date: { $gte: sevenDaysAgo }
        }).select('date status');

        const daysMap = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const weeklyConsultations = [];

        for (let i = 6; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const dayStr = daysMap[d.getDay()];
            const dateStr = d.toISOString().split('T')[0];
            const count = recentAppointments.filter(a => {
                try {
                    return new Date(a.date).toISOString().split('T')[0] === dateStr;
                } catch {
                    return false;
                }
            }).length;

            weeklyConsultations.push({
                day: dayStr,
                date: dateStr,
                count
            });
        }

        res.status(200).json({
            success: true,
            data: {
                totalEarnings,
                weeklyConsultations
            }
        });
    } catch (error) {
        console.error('getDoctorDashboardStats error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// @desc    Get consultation pricing for the logged-in doctor
// @route   GET /api/doctors/pricing
// @access  Private (Doctor)
export const getMyPricing = async (req, res) => {
    try {
        const doctor = await Doctor.findById(req.user._id);
        if (!doctor) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }
        const pricingInfo = await resolveDoctorPricing(doctor);
        res.status(200).json({ success: true, data: pricingInfo });
    } catch (error) {
        console.error('getMyPricing error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

// @desc    Update consultation pricing for the logged-in clinic doctor
// @route   PUT /api/doctors/pricing
// @access  Private (Doctor - Clinic only)
export const updateMyPricing = async (req, res) => {
    try {
        const doctor = await Doctor.findById(req.user._id);
        if (!doctor) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }

        if (doctor.practiceType === 'hospital') {
            return res.status(403).json({
                success: false,
                message: 'Hospital doctors cannot modify consultation pricing. Pricing is managed by your associated hospital.',
            });
        }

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

        doctor.consultationPricing = {
            chat: Math.round(chat),
            voice: Math.round(voice),
            video: Math.round(video),
        };
        await doctor.save();

        const pricingInfo = await resolveDoctorPricing(doctor);
        res.status(200).json({
            success: true,
            message: 'Consultation pricing updated successfully',
            data: pricingInfo,
        });
    } catch (error) {
        console.error('updateMyPricing error:', error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

