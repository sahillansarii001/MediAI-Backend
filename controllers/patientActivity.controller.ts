import AuditLog from '../models/AuditLog.js';
import Appointment from '../models/Appointment.js';
import MedicineReminder from '../models/MedicineReminder.js';
import HealthVitals from '../models/HealthVitals.js';
import Report from '../models/Report.js';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const getWeeklyActivity = async (req, res, next) => {
    try {
        const patientId = req.user._id;
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
        sevenDaysAgo.setHours(0, 0, 0, 0);

        const [auditLogs, appointments, reminders, vitals, reports] = await Promise.all([
            AuditLog.find({
                performedBy: patientId,
                action: { $in: ['symptom_check', 'ai_chat'] },
                createdAt: { $gte: sevenDaysAgo }
            }).select('createdAt'),

            Appointment.find({
                patient: patientId,
                $or: [
                    { createdAt: { $gte: sevenDaysAgo } },
                    { status: 'completed', updatedAt: { $gte: sevenDaysAgo } }
                ]
            }).select('createdAt updatedAt status'),

            MedicineReminder.find({
                patient: patientId,
                status: 'taken',
                updatedAt: { $gte: sevenDaysAgo }
            }).select('updatedAt'),

            HealthVitals.find({
                patient: patientId,
                recordedAt: { $gte: sevenDaysAgo }
            }).select('recordedAt'),

            Report.find({
                patient: patientId,
                $or: [
                    { createdAt: { $gte: sevenDaysAgo } },
                    { updatedAt: { $gte: sevenDaysAgo } }
                ]
            }).select('createdAt')
        ]);

        const countByDay = {};
        for (let offset = 0; offset < 7; offset++) {
            const dayDate = new Date(sevenDaysAgo);
            dayDate.setDate(sevenDaysAgo.getDate() + offset);
            countByDay[dayDate.toDateString()] = 0;
        }

        const incrementDayCount = (date) => {
            const dateKey = new Date(date).toDateString();
            if (Object.prototype.hasOwnProperty.call(countByDay, dateKey)) {
                countByDay[dateKey]++;
            }
        };

        auditLogs.forEach((log) => incrementDayCount(log.createdAt));
        appointments.forEach((appointment) => {
            incrementDayCount(appointment.createdAt);
            if (appointment.status === 'completed') incrementDayCount(appointment.updatedAt);
        });
        reminders.forEach((reminder) => incrementDayCount(reminder.updatedAt));
        vitals.forEach((vital) => incrementDayCount(vital.recordedAt));
        reports.forEach((report) => incrementDayCount(report.createdAt));

        const weeklyCounts = [];
        for (let offset = 0; offset < 7; offset++) {
            const dayDate = new Date(sevenDaysAgo);
            dayDate.setDate(sevenDaysAgo.getDate() + offset);
            weeklyCounts.push({
                day: WEEKDAY_LABELS[dayDate.getDay()],
                activity: countByDay[dayDate.toDateString()] || 0
            });
        }

        res.status(200).json({ success: true, data: weeklyCounts });
    } catch (error) {
        next(error);
    }
};
