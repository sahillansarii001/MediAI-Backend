import HealthVitals from '../models/HealthVitals.js';

const resolveTargetPatientId = (req) => {
    if ((req.user.role === 'doctor' || req.user.role === 'admin') && req.query.patientId) {
        return req.query.patientId;
    }
    return req.user._id;
};

export const addVitals = async (req, res, next) => {
    try {
        const {
            heartRate,
            systolicBP,
            diastolicBP,
            temperature,
            oxygenLevel,
            weight,
            bloodSugar,
            source,
            recordedAt
        } = req.body;

        const vitals = await HealthVitals.create({
            patient: req.user._id,
            heartRate,
            systolicBP,
            diastolicBP,
            temperature,
            oxygenLevel,
            weight,
            bloodSugar,
            source: source || 'manual',
            recordedAt: recordedAt || new Date()
        });

        res.status(201).json({
            success: true,
            message: 'Vitals recorded successfully',
            data: vitals
        });
    } catch (error) {
        next(error);
    }
};

export const getLatestVitals = async (req, res, next) => {
    try {
        const patientId = resolveTargetPatientId(req);
        const vitals = await HealthVitals.findOne({ patient: patientId })
            .sort({ recordedAt: -1, createdAt: -1 });

        if (!vitals) {
            return res.status(200).json({
                success: true,
                message: 'No vitals recorded yet',
                data: null
            });
        }

        res.status(200).json({ success: true, data: vitals });
    } catch (error) {
        next(error);
    }
};

export const getVitalsHistory = async (req, res, next) => {
    try {
        const patientId = resolveTargetPatientId(req);
        const history = await HealthVitals.find({ patient: patientId })
            .sort({ recordedAt: -1, createdAt: -1 });

        res.status(200).json({ success: true, data: history });
    } catch (error) {
        next(error);
    }
};
