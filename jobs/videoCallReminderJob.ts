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

            const upcomingChats = await Chat.find({
                status: { $in: ['active', 'accepted', 'rescheduled'] },
                reminderSent: false,
                $or: [
                    { doctorCallTime: { $lte: windowEnd, $gte: windowStart } },
                    { patientScheduledTime: { $lte: windowEnd, $gte: windowStart } }
                ]
            })
                .populate('patient', 'fullName')
                .populate('doctor', 'fullName');

            for (const chat of upcomingChats) {
                chat.reminderSent = true;
                await chat.save();

                const scheduledAt = chat.doctorCallTime || chat.patientScheduledTime;
                const timeLabel = new Date(scheduledAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit'
                });
                const patientName = chat.patient?.fullName || 'Patient';
                const doctorName = chat.doctor?.fullName || 'Doctor';
                const isPaid = chat.paymentStatus === 'paid';
                const mode = chat.features?.[0] || 'chat';
                const modeLabel = mode === 'video' ? 'video call' : mode === 'voice' ? 'voice call' : 'chat';

                const doctorRoute = !isPaid
                    ? `/doctor/chat/${chat._id}`
                    : mode === 'video'
                        ? `/doctor/video-call?chatId=${chat._id}&isVideo=true`
                        : mode === 'voice'
                            ? `/doctor/video-call?chatId=${chat._id}&isVideo=false`
                            : `/doctor/chat/${chat._id}`;
                const patientRoute = !isPaid
                    ? `/patient/chat?chatId=${chat._id}`
                    : mode === 'video'
                        ? `/patient/video-call?chatId=${chat._id}&isVideo=true`
                        : mode === 'voice'
                            ? `/patient/video-call?chatId=${chat._id}&isVideo=false`
                            : `/patient/chat?chatId=${chat._id}`;

                await Notification.create({
                    recipient: chat.doctor._id,
                    recipientModel: 'Doctor',
                    type: 'appointment_update',
                    title: 'Scheduled Consultation Reminder',
                    message: isPaid
                        ? `Reminder: You have a scheduled ${modeLabel} with ${patientName} around ${timeLabel}.`
                        : `Reminder: Your scheduled ${modeLabel} with ${patientName} is due (${timeLabel}). Waiting for patient payment.`,
                    route: doctorRoute
                });

                await Notification.create({
                    recipient: chat.patient._id,
                    recipientModel: 'User',
                    type: 'appointment_update',
                    title: isPaid ? 'Scheduled Consultation Reminder' : 'Pay Now to Start Scheduled Consultation',
                    message: isPaid
                        ? `Reminder: Your ${modeLabel} consultation with ${formatDoctorName(doctorName)} is scheduled for ${timeLabel}.`
                        : `It is time for your ${modeLabel} consultation with ${formatDoctorName(doctorName)} (${timeLabel}). Please pay to start.`,
                    route: patientRoute
                });

                io.to(`doctor_${chat.doctor._id}`).emit('videoCallReminder', {
                    chatId: chat._id,
                    patientName,
                    timeStr: timeLabel,
                    mode,
                    requiresPayment: !isPaid
                });
                io.to(`patient_${chat.patient._id}`).emit('videoCallReminder', {
                    chatId: chat._id,
                    doctorName,
                    timeStr: timeLabel,
                    mode,
                    requiresPayment: !isPaid
                });

                verboseLog(`[VideoCallReminder] Sent for chat ${chat._id} (${mode}, paid=${isPaid}) at ${timeLabel}`);
            }
        } catch (error) {
            console.error('[VideoCallReminder] Job error:', error.message);
        }
    }, CHECK_INTERVAL_MS);
}
