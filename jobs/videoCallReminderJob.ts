import Chat from '../models/Chat.js';
import Notification from '../models/Notification.js';
import { formatDoctorName } from '../utils/doctorName.js';
import { verboseLog } from '../utils/logger.js';

const CHECK_INTERVAL_MS = 30 * 1000;
const REMINDER_LEAD_MS = 10 * 60 * 1000;
const REMINDER_GRACE_MS = 30 * 60 * 1000;

export function startVideoCallReminderJob(io) {
    return setInterval(async () => {
        try {
            const now = new Date();
            const windowEnd = new Date(now.getTime() + REMINDER_LEAD_MS);
            const windowStart = new Date(now.getTime() - REMINDER_GRACE_MS);

            const upcomingVideoChats = await Chat.find({
                features: 'video',
                status: { $in: ['active', 'requested', 'rescheduled'] },
                reminderSent: false,
                $or: [
                    { doctorCallTime: { $lte: windowEnd, $gte: windowStart } },
                    { patientScheduledTime: { $lte: windowEnd, $gte: windowStart } }
                ]
            })
                .populate('patient', 'fullName')
                .populate('doctor', 'fullName');

            for (const chat of upcomingVideoChats) {
                chat.reminderSent = true;
                await chat.save();

                const scheduledAt = chat.doctorCallTime || chat.patientScheduledTime;
                const timeLabel = new Date(scheduledAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit'
                });
                const patientName = chat.patient?.fullName || 'Patient';
                const doctorName = chat.doctor?.fullName || 'Doctor';

                await Notification.create({
                    recipient: chat.doctor._id,
                    recipientModel: 'Doctor',
                    type: 'appointment_update',
                    title: 'Video Call Reminder',
                    message: `Reminder: You have a scheduled video call with ${patientName} around ${timeLabel}.`,
                    route: `/doctor/video-call?chatId=${chat._id}&isVideo=true`
                });

                await Notification.create({
                    recipient: chat.patient._id,
                    recipientModel: 'User',
                    type: 'appointment_update',
                    title: 'Video Call Reminder',
                    message: `Reminder: Your video consultation with ${formatDoctorName(doctorName)} is scheduled for ${timeLabel}.`,
                    route: `/patient/video-call?chatId=${chat._id}&isVideo=true`
                });

                io.to(`doctor_${chat.doctor._id}`).emit('videoCallReminder', {
                    chatId: chat._id,
                    patientName,
                    timeStr: timeLabel
                });
                io.to(`patient_${chat.patient._id}`).emit('videoCallReminder', {
                    chatId: chat._id,
                    doctorName,
                    timeStr: timeLabel
                });

                verboseLog(`[VideoCallReminder] Sent for chat ${chat._id} at ${timeLabel}`);
            }
        } catch (error) {
            console.error('[VideoCallReminder] Job error:', error.message);
        }
    }, CHECK_INTERVAL_MS);
}
