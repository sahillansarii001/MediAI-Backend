import Chat from '../models/Chat.js';
import Appointment from '../models/Appointment.js';
import Report from '../models/Report.js';
import Doctor from '../models/Doctor.js';
import { computeDoctorStatus } from '../utils/doctorStatus.js';
import aiClient from '../utils/aiClient.js';
import Notification from '../models/Notification.js';
import { formatDoctorName } from '../utils/doctorName.js';
import { verboseLog } from '../utils/logger.js';
import { attachChatPaidFlag, isChatPaid } from '../utils/chatPayment.js';
import CONSULTATION_PRICING from '../config/consultationPricing.js';
import { resolveDoctorPricing } from '../utils/doctorPricing.js';

// @desc    Create consultation chat
// @route   POST /api/chats
// @access  Private
export const createChat = async (req, res, next) => {
    try {
        const { appointmentId } = req.body;

        const appointment = await Appointment.findById(appointmentId);
        if (!appointment) return res.status(404).json({ success: false, message: 'Appointment not found' });

        if (req.user.role === 'patient' && String(appointment.patient) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: 'Not authorized to create a chat for this appointment' });
        }
        if (req.user.role === 'doctor' && String(appointment.doctor) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: 'Not authorized to create a chat for this appointment' });
        }

        // A chat can only be opened for a paid appointment.
        if (req.user.role === 'patient' && appointment.paymentStatus !== 'paid') {
            return res.status(403).json({ success: false, message: 'Please pay the consultation fee before starting the chat or call.' });
        }

        // Check if chat already exists
        let chat = await Chat.findOne({ appointment: appointmentId });
        if (chat) {
            if (appointment.paymentStatus === 'paid' && chat.paymentStatus !== 'paid') {
                chat.paymentStatus = 'paid';
                await chat.save();
            }
            return res.status(200).json({ success: true, data: chat });
        }

        chat = await Chat.create({
            appointment: appointmentId,
            patient: appointment.patient,
            doctor: appointment.doctor,
            paymentStatus: appointment.paymentStatus === 'paid' ? 'paid' : 'pending',
            status: appointment.paymentStatus === 'paid' ? 'active' : 'accepted',
            messages: []
        });

        res.status(201).json({ success: true, data: chat });
    } catch (error) {
        next(error);
    }
};



// @desc    Send message
// @route   POST /api/chats/:id/messages
// @access  Private
export const sendMessage = async (req, res, next) => {
    try {
        const { content, imageUrl } = req.body;
        const senderModel = req.user.role === 'doctor' ? 'Doctor' : 'User';

        if (!content && !imageUrl) {
            return res.status(400).json({ success: false, message: 'Message content or image is required' });
        }

        const chat = await Chat.findById(req.params.id);
        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        const senderId = String(req.user._id);
        const isParticipant = req.user.role === 'doctor'
            ? String(chat.doctor) === senderId
            : String(chat.patient) === senderId;
        if (!isParticipant) {
            return res.status(403).json({ success: false, message: 'Not authorized to message this chat' });
        }

        if (chat.status === 'ended') {
            return res.status(400).json({ success: false, message: 'Chat has ended' });
        }

        if (!(await isChatPaid(chat))) {
            return res.status(403).json({
                success: false,
                code: 'PAYMENT_REQUIRED',
                message: 'Please pay the consultation fee before starting the chat or call.'
            });
        }

        // Only transition an accepted, paid chat to active.
        if (chat.status === 'requested' || chat.status === 'accepted' || chat.status === 'doctor-requested') {
            chat.status = 'active';
        }

        // Message guards for patients
        if (req.user.role !== 'doctor') {
            const doctorDoc = await Doctor.findById(chat.doctor);
            if (doctorDoc) {
                const computed = await computeDoctorStatus(doctorDoc);
                
                // Guard 1: Doctor is on break
                if (computed === 'break') {
                    return res.status(400).json({
                        success: false,
                        message: `${formatDoctorName(doctorDoc.fullName)} is currently on break. Message sending is temporarily paused.`
                    });
                }

                // Guard 2: Auto-heal other stale active sessions for this doctor
                await Chat.updateMany(
                    {
                        doctor: chat.doctor,
                        _id: { $ne: chat._id },
                        status: 'active'
                    },
                    {
                        $set: { status: 'ended' }
                    }
                );
            }
        }

        const message = {
            senderModel,
            senderId: req.user._id,
            content: content || "",
            imageUrl
        };

        chat.messages.push(message);
        await chat.save();

        const savedMessage = chat.messages[chat.messages.length - 1];

        // Emit socket event to the chat room for instant real-time delivery
        const io = req.app.get('io');
        if (io) {
            io.to(`chat_${chat._id}`).emit('messageReceived', {
                chatId: chat._id,
                message: {
                    senderModel: savedMessage.senderModel,
                    senderId: savedMessage.senderId,
                    content: savedMessage.content,
                    imageUrl: savedMessage.imageUrl,
                    timestamp: savedMessage.timestamp,
                    status: savedMessage.status || 'delivered',
                    _id: savedMessage._id
                }
            });
        }

        res.status(200).json({ success: true, data: chat });
    } catch (error) {
        next(error);
    }
};

// @desc    Get chat messages
// @route   GET /api/chats/:id
// @access  Private
export const getChat = async (req, res, next) => {
    try {
        const chat = await Chat.findById(req.params.id)
            .populate('patient', 'fullName')
            .populate('doctor', 'fullName specialization onlineStatus breakExpiresAt dailyBreak yearsOfExperience hospitalName clinicName practiceType averageRating totalRatings');

        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        const viewerId = String(req.user._id);
        const patientId = String(chat.patient?._id || chat.patient);
        const doctorId = String(chat.doctor?._id || chat.doctor);
        const canView = req.user.role === 'doctor' ? doctorId === viewerId : patientId === viewerId;
        if (!canView) {
            return res.status(403).json({ success: false, message: 'Not authorized to view this chat' });
        }

        // Mark incoming messages from the other user as 'seen'
        const currentModel = req.user.role === 'doctor' ? 'Doctor' : 'User';
        let hasSeenUpdates = false;
        chat.messages.forEach(m => {
            if (m.senderModel !== currentModel && m.status !== 'seen') {
                m.status = 'seen';
                hasSeenUpdates = true;
            }
        });

        if (hasSeenUpdates) {
            await chat.save();
            const io = req.app.get('io');
            if (io) {
                io.to(`chat_${chat._id}`).emit('messagesSeen', {
                    chatId: chat._id,
                    seenBy: req.user._id,
                    seenByModel: currentModel
                });
            }
        }

        const chatObj = await attachChatPaidFlag(chat);
        if (chatObj.doctor) {
            const docDoc = await Doctor.findById(chatObj.doctor._id);
            if (docDoc) {
                const computed = await computeDoctorStatus(docDoc);
                chatObj.doctor.onlineStatus = computed;
                chatObj.doctor.breakExpiresAt = docDoc.breakExpiresAt;
                chatObj.doctor.dailyBreak = docDoc.dailyBreak;
            }
        }

        res.status(200).json({ success: true, data: chatObj });
    } catch (error) {
        next(error);
    }
};

// @desc    End consultation and auto-generate draft report
// @route   PUT /api/chats/:id/end
// @access  Private (Doctor)
export const endConsultation = async (req, res, next) => {
    try {
        const chat = await Chat.findById(req.params.id);
        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        const enderId = String(req.user._id);
        const canEnd = req.user.role === 'doctor'
            ? String(chat.doctor) === enderId
            : String(chat.patient) === enderId;
        if (!canEnd) {
            return res.status(403).json({ success: false, message: 'Not authorized to end this consultation' });
        }

        chat.status = 'ended';

        // Auto-generate summary and clinical observations using AI (never auto-recommend medicines)
        let aiSummary = "Consultation completed. No significant chat history to summarize.";

        if (chat.messages.length > 0) {
            const conversationText = chat.messages.map(m => `${m.senderModel}: ${m.content}`).join('\n');

            const aiPrompt = `Analyze this medical consultation between a doctor and a patient.
            You must return strictly JSON format containing a standard consultation summary and a detailed AI clinical observations report structured exactly as:
            {
              "summary": "...",
              "aiReport": {
                "complaint": "patient's main complaint",
                "symptoms": "symptoms mentioned during chat",
                "duration": "duration of symptoms if available, else 'Not specified'",
                "severity": "severity of symptoms if available, else 'Not specified'",
                "condition": "possible clinical assessment or diagnostic considerations",
                "nextSteps": "recommended non-pharmacological clinical next steps or evaluation",
                "followUp": "follow-up advice",
                "doctorNote": "short doctor note summary to help the doctor"
              }
            }

            CRITICAL RULES:
            - Do NOT recommend, prescribe, or suggest any medicines, drug names, dosages, or pharmacies.
            - Only the consulting doctor decides and enters prescriptions.

            Conversation:
            ${conversationText}`;

            try {
                const response = await aiClient.chat.completions.create({
                    model: process.env.AI_MODEL || 'grok-beta',
                    messages: [{ role: 'user', content: aiPrompt }],
                    response_format: { type: 'json_object' }
                });

                const parsed = JSON.parse(response.choices[0].message.content);
                aiSummary = parsed.summary || aiSummary;
                if (parsed.aiReport) {
                    chat.aiReport = parsed.aiReport;
                }
            } catch (err) {
                console.error("Failed to generate AI summary and clinical report:", err.message || err);
            }
        }

        await chat.save();

        // Create draft report (prescription left blank for the doctor to fill if needed)
        const report = await Report.create({
            patient: chat.patient,
            doctor: chat.doctor,
            appointment: chat.appointment,
            chatId: chat._id,
            title: 'Consultation Report',
            summary: aiSummary,
            prescription: '',
            content: chat.aiReport ? `Main Complaint: ${chat.aiReport.complaint}\nSymptoms: ${chat.aiReport.symptoms}\nDuration: ${chat.aiReport.duration}\nSeverity: ${chat.aiReport.severity}` : 'Consultation observations.',
            assessment: chat.aiReport ? chat.aiReport.condition : 'Consultation assessment.',
            plan: chat.aiReport ? `${chat.aiReport.nextSteps}\nFollow-up: ${chat.aiReport.followUp}` : 'Clinical follow-up as advised by the consulting physician.',
            status: 'Draft by AI'
        });

        // Update appointment status to completed
        await Appointment.findByIdAndUpdate(chat.appointment, { status: 'completed' });

        // Notify the doctor and patient via socket that the consultation was ended
        const io = req.app.get('io');
        if (io) {
            io.to(`doctor_${chat.doctor}`).emit("consultationEnded", {
                chatId: chat._id,
                patientName: req.user?.fullName || 'Patient',
                endedBy: req.user?.role === 'doctor' ? 'doctor' : 'patient'
            });

            io.to(`chat_${chat._id}`).emit("consultationEnded", {
                chatId: chat._id,
                patientName: req.user?.fullName || 'Patient',
                endedBy: req.user?.role === 'doctor' ? 'doctor' : 'patient'
            });

            io.to(`doctor_${chat.doctor}`).emit("reportUpdated", {
                reportId: report._id,
                chatId: chat._id,
                status: report.status
            });

            // Retrieve doctor status and broadcast status changed event to update all patient panels in real-time
            const doctorDoc = await Doctor.findById(chat.doctor);
            if (doctorDoc) {
                const computed = await computeDoctorStatus(doctorDoc);
                io.emit('doctorStatusChanged', { 
                    doctorId: chat.doctor, 
                    status: computed 
                });
            }
        }

        res.status(200).json({ success: true, data: { chat, draftReport: report } });
    } catch (error) {
        next(error);
    }
};
// @desc    Request a consultation (Patient side)
// @route   POST /api/chats/request
// @access  Private (Patient)
export const requestConsultation = async (req, res, next) => {
    try {
        const { doctorId, resume, mode, features, callScheduleType, scheduledTime } = req.body;
        const rawFeatures = Array.isArray(features) ? features : (mode ? [mode] : ['chat']);
        const requestedFeatures = [...new Set(rawFeatures.filter((f) => ['chat', 'voice', 'video'].includes(f)))];
        if (requestedFeatures.length !== 1) {
            return res.status(400).json({
                success: false,
                message: 'Please select exactly one consultation option: chat, voice, or video.'
            });
        }
        const selectedMode = requestedFeatures[0] as 'chat' | 'voice' | 'video';
        const effectiveScheduleType = callScheduleType === 'scheduled' ? 'scheduled' : 'now';
        verboseLog(`[Chat Request] mode: ${selectedMode}, scheduleType: ${effectiveScheduleType}, resume: ${Boolean(resume)}`);

        // If resuming, check for an existing active chat first
        if (resume) {
            const activeChat = await Chat.findOne({
                patient: req.user._id,
                doctor: doctorId,
                status: 'active'
            });
            if (activeChat) {
                verboseLog(`[Chat Request] Resuming active chat`);
                return res.status(200).json({ success: true, data: activeChat });
            }
        }

        const doctorDoc = await Doctor.findById(doctorId);
        if (!doctorDoc) {
            return res.status(404).json({ success: false, message: 'Doctor not found' });
        }
        const computedStatus = await computeDoctorStatus(doctorDoc);
        if (computedStatus === 'busy' && (effectiveScheduleType !== 'scheduled' || !scheduledTime)) {
            return res.status(400).json({
                success: false,
                code: 'DOCTOR_BUSY',
                message: 'Doctor is currently busy. Please schedule a time and pay when the consultation begins.'
            });
        }
        if (effectiveScheduleType === 'scheduled' && !scheduledTime) {
            return res.status(400).json({
                success: false,
                message: 'Please select a date and time for your scheduled consultation.'
            });
        }

        // Close/end any stale active or requested chat sessions between this patient-doctor pair
        verboseLog(`[Chat Request] Ending stale chats for pair`);
        await Chat.updateMany(
            { patient: req.user._id, doctor: doctorId, status: { $in: ['active', 'requested', 'doctor-requested', 'accepted'] } },
            { $set: { status: 'ended' } }
        );

        // Check if patient has an active appointment with this doctor (optional for spontaneous chats)
        const activeAppointment = await Appointment.findOne({
            patient: req.user._id,
            doctor: doctorId,
            status: { $in: ['pending', 'scheduled', 'confirmed'] }
        });

        const resolvedPricing = await resolveDoctorPricing(doctorDoc);
        const modeAmount = resolvedPricing.effectivePricing[selectedMode] ?? CONSULTATION_PRICING[selectedMode];

        // Create a fresh pending consultation request; payment happens after approval or at scheduled time.
        const chatData: Record<string, any> = {
            patient: req.user._id,
            doctor: doctorId,
            status: 'requested',
            features: [selectedMode],
            amount: modeAmount,
            paymentStatus: 'pending',
            callScheduleType: effectiveScheduleType,
            messages: []
        };

        if (scheduledTime) {
            chatData.patientScheduledTime = new Date(scheduledTime);
            chatData.scheduledTime = new Date(scheduledTime).toLocaleString();
        }
        
        if (activeAppointment) {
            chatData.appointment = activeAppointment._id;
        }

        const chat = await Chat.create(chatData);

        verboseLog(`[Chat Request] Chat request created`);

        // Notify doctor when a consultation is scheduled for later
        const Notification = (await import('../models/Notification.js')).default;
        if (effectiveScheduleType === 'scheduled' && scheduledTime) {
            const formattedTime = new Date(scheduledTime).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
            const modeLabel = selectedMode === 'video' ? 'video call' : selectedMode === 'voice' ? 'voice call' : 'chat';
            await Notification.create({
                recipient: doctorId,
                recipientModel: 'Doctor',
                type: 'appointment_update',
                title: `New Scheduled ${selectedMode === 'video' ? 'Video Call' : selectedMode === 'voice' ? 'Voice Call' : 'Chat'}`,
                message: `${req.user.fullName || 'A Patient'} requested a scheduled ${modeLabel} consultation for ${formattedTime}.`,
                route: '/doctor/appointments'
            });
        }

        // Immediately emit newChatRequest to the doctor room
        const populatedChat = await Chat.findById(chat._id).populate('patient', 'fullName');
        const io = req.app.get('io');
        if (io) {
            verboseLog(`[Chat Request] Emitting newChatRequest to doctor room`);
            io.to(`doctor_${doctorId}`).emit("newChatRequest", populatedChat);
        } else {
            console.warn(`[Chat Request Warning] Socket.io server not found on app instance.`);
        }

        res.status(200).json({ success: true, data: chat });
    } catch (error) {
        console.error(`[Chat Request Error]`, error);
        next(error);
    }
};

// @desc    Respond to consultation request (Doctor side)
// @route   PUT /api/chats/:id/respond
// @access  Private (Doctor)
export const respondToConsultation = async (req, res, next) => {
    try {
        const { status, scheduledTime, doctorCallTime } = req.body; // status: 'active' or 'rescheduled'
        verboseLog(`[Chat Respond] Doctor responding with status: ${status}`);
        
        const chat = await Chat.findById(req.params.id);
        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        if (chat.doctor.toString() !== req.user._id.toString()) {
            return res.status(401).json({ success: false, message: 'Not authorized' });
        }

        const paid = await isChatPaid(chat);
        const requestedStatus = status;
        const nextStatus =
            (requestedStatus === 'active' || requestedStatus === 'accepted') && !paid
                ? 'accepted'
                : requestedStatus;

        chat.status = nextStatus;
        if (scheduledTime) chat.scheduledTime = scheduledTime;
        if (doctorCallTime) {
            chat.doctorCallTime = new Date(doctorCallTime);
            chat.scheduledTime = new Date(doctorCallTime).toLocaleString();
        }
        await chat.save();

        const chatObj = chat.toObject();
        chatObj.isPaid = paid;

        // Broadcast status change to all connected clients in real-time
        const io = req.app.get('io');
        if (io) {
            if (nextStatus === 'active') {
                io.emit('doctorStatusChanged', { 
                    doctorId: chat.doctor, 
                    status: 'busy' 
                });
            } else if (nextStatus === 'rescheduled' || nextStatus === 'declined' || nextStatus === 'ended') {
                io.emit('doctorStatusChanged', { 
                    doctorId: chat.doctor, 
                    status: 'available' 
                });
            }

            io.to(`chat_${chat._id}`).emit('consultationResponded', chatObj);
            io.to(`patient_${chat.patient}`).emit('consultationResponded', chatObj);
        }

        // Clean up other stale chats only once the chat is actually active (paid) or accepted
        if (nextStatus === 'accepted' || nextStatus === 'active') {
            verboseLog(`[Chat Respond] Cleaning up other pending requested chats`);
            await Chat.updateMany(
                {
                    patient: chat.patient,
                    doctor: chat.doctor,
                    _id: { $ne: chat._id },
                    status: 'requested'
                },
                {
                    $set: { status: 'ended' }
                }
            );
        }
        if (nextStatus === 'active') {
            // Also auto-end any other active chats for this doctor to avoid orphaned active sessions blocking the new active session
            await Chat.updateMany(
                {
                    doctor: chat.doctor,
                    _id: { $ne: chat._id },
                    status: 'active'
                },
                {
                    $set: { status: 'ended' }
                }
            );
        }

        // Notifications
        const Notification = (await import('../models/Notification.js')).default;
        if (nextStatus === 'rescheduled') {
            verboseLog(`[Chat Respond] Chat was rescheduled. Creating patient notification...`);
            await Notification.create({
                recipient: chat.patient,
                recipientModel: 'User',
                type: 'appointment_update',
                title: 'Consultation Scheduled',
                message: `${formatDoctorName(req.user.fullName)} scheduled your consultation for ${chat.scheduledTime || scheduledTime}. You will pay when it starts.`,
                route: `/patient/chat?chatId=${chat._id}`,
                relatedId: chat.appointment || undefined
            });
            verboseLog(`[Chat Respond] Notification created successfully.`);
        } else if ((nextStatus === 'active' || nextStatus === 'accepted') && doctorCallTime) {
            const formattedTime = new Date(doctorCallTime).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
            await Notification.create({
                recipient: chat.patient,
                recipientModel: 'User',
                type: 'appointment_update',
                title: 'Doctor Set Call Time',
                message: `${formatDoctorName(req.user.fullName)} accepted your video consultation and scheduled the call for ${formattedTime}.`,
                route: paid ? '/patient/appointments' : `/patient/chat?chatId=${chat._id}`
            });
        }

        res.status(200).json({ success: true, data: chatObj });
    } catch (error) {
        console.error(`[Chat Respond Error]`, error);
        next(error);
    }
};

// @desc    Get pending requests for doctor
// @route   GET /api/chats/doctor/pending
// @access  Private (Doctor)
export const getPendingRequests = async (req, res, next) => {
    try {
        // Only return requests created in the last 2 minutes to prevent stale popups
        const twoMinutesAgo = new Date(Date.now() - 120 * 1000);
        const requests = await Chat.find({ 
            doctor: req.user._id, 
            status: 'requested',
            createdAt: { $gte: twoMinutesAgo }
        }).populate('patient', 'fullName');
        
        res.status(200).json({ success: true, data: requests });
    } catch (error) {
        next(error);
    }
};

// @desc    Get patient chat history with a specific doctor
// @route   GET /api/chats/patient/history/:doctorId
// @access  Private (Patient)
export const getPatientChatHistory = async (req, res, next) => {
    try {
        const history = await Chat.find({
            patient: req.user._id,
            doctor: req.params.doctorId,
            status: 'ended'
        }).sort({ updatedAt: -1 });

        res.status(200).json({ success: true, data: history });
    } catch (error) {
        next(error);
    }
};

// @desc    Get all chats for a doctor (active, requested, ended, rescheduled)
// @route   GET /api/chats/doctor/all
// @access  Private (Doctor)
export const getDoctorChats = async (req, res, next) => {
    try {
        const chats = await Chat.find({ doctor: req.user._id })
            .populate('patient', 'fullName')
            .sort({ updatedAt: -1 });
        const withFlags = await Promise.all(chats.map((c) => attachChatPaidFlag(c)));
        res.status(200).json({ success: true, data: withFlags });
    } catch (error) {
        next(error);
    }
};

// @desc    Get all chats for a patient (active, requested, ended, rescheduled)
// @route   GET /api/chats/patient/all
// @access  Private (Patient)
export const getPatientChats = async (req, res, next) => {
    try {
        const chats = await Chat.find({ patient: req.user._id })
            .populate('doctor', 'fullName specialization onlineStatus breakExpiresAt dailyBreak yearsOfExperience hospitalName clinicName practiceType averageRating totalRatings')
            .sort({ updatedAt: -1 });

        const chatsWithDoctorStatus = await Promise.all(chats.map(async (c) => {
            const chatObj = await attachChatPaidFlag(c);
            if (chatObj.doctor) {
                const docDoc = await Doctor.findById(chatObj.doctor._id);
                if (docDoc) {
                    const computed = await computeDoctorStatus(docDoc);
                    chatObj.doctor.onlineStatus = computed;
                    chatObj.doctor.breakExpiresAt = docDoc.breakExpiresAt;
                    chatObj.doctor.dailyBreak = docDoc.dailyBreak;
                }
            }
            return chatObj;
        }));

        res.status(200).json({ success: true, data: chatsWithDoctorStatus });
    } catch (error) {
        next(error);
    }
};

// @desc    Cancel a consultation request (Patient side)
// @route   PUT /api/chats/:id/cancel
// @access  Private (Patient)
export const cancelConsultation = async (req, res, next) => {
    try {
        const chat = await Chat.findById(req.params.id);
        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        if (chat.patient.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized to cancel this request' });
        }

        if (chat.status !== 'requested') {
            return res.status(400).json({ success: false, message: 'Consultation has already been processed' });
        }

        chat.status = 'ended';
        await chat.save();

        // Emit cancel event to the doctor
        const io = req.app.get('io');
        if (io) {
            verboseLog(`[Chat Request] Emitting cancelChatRequest to doctor room`);
            io.to(`doctor_${chat.doctor}`).emit("cancelChatRequest", { chatId: chat._id });
        }

        res.status(200).json({ success: true, message: 'Consultation request cancelled successfully' });
    } catch (error) {
        next(error);
    }
};

// @desc    Delete a message from a chat (Doctor or Patient)
// @route   DELETE /api/chats/:chatId/messages/:messageIndex
// @access  Private (Doctor or Patient)
export const deleteMessage = async (req, res, next) => {
    try {
        const { chatId, messageIndex } = req.params;
        const idx = parseInt(messageIndex, 10);

        const chat = await Chat.findById(chatId);
        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        const deleterId = String(req.user._id);
        const canDelete = req.user.role === 'doctor'
            ? String(chat.doctor) === deleterId
            : String(chat.patient) === deleterId;
        if (!canDelete) {
            return res.status(403).json({ success: false, message: 'Not authorized to delete messages in this chat' });
        }

        if (isNaN(idx) || idx < 0 || idx >= chat.messages.length) {
            return res.status(400).json({ success: false, message: 'Invalid message index' });
        }

        // Remove the message at the given index
        chat.messages.splice(idx, 1);
        await chat.save();

        const io = req.app.get('io');
        if (io) {
            io.to(`chat_${chatId}`).emit('messageDeleted', { chatId, index: idx });
        }

        res.status(200).json({ success: true, data: chat });
    } catch (error) {
        next(error);
    }
};

// @desc    Delete/Archive a chat session
// @route   DELETE /api/chats/:id
// @access  Private
export const deleteChat = async (req, res, next) => {
    try {
        const chat = await Chat.findById(req.params.id);
        if (!chat) {
            return res.status(404).json({ success: false, message: 'Chat not found' });
        }
        
        // Ensure only the patient or doctor involved can delete it
        if (chat.patient.toString() !== req.user._id.toString() && chat.doctor.toString() !== req.user._id.toString()) {
            return res.status(401).json({ success: false, message: 'Not authorized to delete this consultation' });
        }

        await Chat.findByIdAndDelete(req.params.id);
        res.status(200).json({ success: true, message: 'Consultation deleted successfully' });
    } catch (error) {
        next(error);
    }
};

// @desc    Request a consultation (Doctor side)
// @route   POST /api/chats/doctor-request
// @access  Private (Doctor)
export const doctorRequestConsultation = async (req, res, next) => {
    try {
        const { patientId } = req.body;
        verboseLog(`[Chat Request] Doctor initiated chat request`);

        // Check if there is an active chat already
        const activeChat = await Chat.findOne({
            patient: patientId,
            doctor: req.user._id,
            status: 'active'
        });
        if (activeChat) {
            return res.status(200).json({ success: true, data: activeChat });
        }

        // Close any stale active chats between this patient-doctor pair
        await Chat.updateMany(
            { patient: patientId, doctor: req.user._id, status: 'active' },
            { $set: { status: 'ended' } }
        );

        // Check for an existing 'doctor-requested' chat
        const existingChat = await Chat.findOne({
            patient: patientId,
            doctor: req.user._id,
            status: 'doctor-requested'
        });
        
        let chat;
        if (existingChat) {
            chat = existingChat;
        } else {
            chat = await Chat.create({
                patient: patientId,
                doctor: req.user._id,
                status: 'doctor-requested',
                messages: []
            });
        }

        // Emit newChatRequest to the patient room
        const populatedChat = await Chat.findById(chat._id).populate('doctor', 'fullName specialization');
        const io = req.app.get('io');
        if (io) {
            verboseLog(`[Chat Request] Emitting doctorChatRequest to patient room`);
            io.to(`patient_${patientId}`).emit("doctorChatRequest", populatedChat);
        }

        res.status(200).json({ success: true, data: chat });
    } catch (error) {
        console.error(`[Chat Request Error]`, error);
        next(error);
    }
};

// @desc    Doctor sends a follow-up message to an ended chat
// @route   POST /api/chats/:id/followup
// @access  Private (Doctor)
export const sendFollowUp = async (req, res, next) => {
    try {
        const { content } = req.body;
        if (!content || !content.trim()) {
            return res.status(400).json({ success: false, message: 'Message content is required' });
        }

        const chat = await Chat.findById(req.params.id)
            .populate('patient', 'fullName _id')
            .populate('doctor', 'fullName _id');

        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        if (chat.doctor._id.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized' });
        }

        if (!(await isChatPaid(chat))) {
            return res.status(403).json({
                success: false,
                code: 'PAYMENT_REQUIRED',
                message: 'Follow-up messages are unavailable until the consultation fee is paid.'
            });
        }

        const message = {
            senderModel: 'Doctor',
            senderId: req.user._id,
            content: content.trim()
        };

        chat.messages.push(message);
        await chat.save();

        const savedMessage = chat.messages[chat.messages.length - 1];

        // Save notification to database so the bell icon updates
        const patientId = chat.patient._id || chat.patient;
        try {
            await Notification.create({
                recipient: patientId,
                recipientModel: 'User',
                title: `New message from ${formatDoctorName(chat.doctor?.fullName)}`,
                message: savedMessage.content.length > 50 ? savedMessage.content.substring(0, 50) + '...' : savedMessage.content,
                type: 'general',
                route: `/patient/chat?chatId=${chat._id}`,
                isRead: false
            });
        } catch (notifErr) {
            console.error('[Notification] Failed to save chat notification:', notifErr);
        }

        // Emit to the patient's personal room for the notification popup + sound
        const io = req.app.get('io');
        if (io) {
            verboseLog(`[Follow-Up] Emitting doctorFollowUpMessage to patient room`);
            io.to(`patient_${patientId}`).emit('doctorFollowUpMessage', {
                chatId: chat._id,
                doctorName: chat.doctor?.fullName || 'Your Doctor',
                message: {
                    senderModel: 'Doctor',
                    senderId: savedMessage.senderId,
                    content: savedMessage.content,
                    timestamp: savedMessage.timestamp,
                    _id: savedMessage._id
                }
            });
            // Also emit to the chat room in case the patient has it open
            io.to(`chat_${chat._id}`).emit('messageReceived', {
                chatId: chat._id,
                message: {
                    senderModel: 'Doctor',
                    senderId: savedMessage.senderId,
                    content: savedMessage.content,
                    timestamp: savedMessage.timestamp,
                    _id: savedMessage._id
                }
            });
        }

        res.status(200).json({ success: true, data: chat });
    } catch (error) {
        console.error('[Follow-Up Error]', error);
        next(error);
    }
};

// @desc    Respond to doctor consultation request (Patient side)
// @route   PUT /api/chats/:id/patient-respond
// @access  Private (Patient)
export const patientRespondToConsultation = async (req, res, next) => {
    try {
        const { status } = req.body; // status: 'active' or 'declined'
        verboseLog(`[Chat Respond] Patient responding with status: ${status}`);
        
        const chat = await Chat.findById(req.params.id);
        if (!chat) return res.status(404).json({ success: false, message: 'Chat not found' });

        if (chat.patient.toString() !== req.user._id.toString()) {
            return res.status(401).json({ success: false, message: 'Not authorized' });
        }

        const paid = await isChatPaid(chat);
        const nextStatus =
            (status === 'active' || status === 'accepted') && !paid
                ? 'accepted'
                : status;

        chat.status = nextStatus;
        await chat.save();

        const chatObj = chat.toObject();
        chatObj.isPaid = paid;

        // If the patient accepts the chat, transition other 'requested' or 'doctor-requested' chats to ended
        if (nextStatus === 'accepted' || nextStatus === 'active') {
            await Chat.updateMany(
                {
                    patient: chat.patient,
                    doctor: chat.doctor,
                    _id: { $ne: chat._id },
                    status: { $in: ['requested', 'doctor-requested'] }
                },
                {
                    $set: { status: 'ended' }
                }
            );
        }
        if (nextStatus === 'active') {
            await Chat.updateMany(
                {
                    doctor: chat.doctor,
                    _id: { $ne: chat._id },
                    status: 'active'
                },
                {
                    $set: { status: 'ended' }
                }
            );
        }

        // Notify the doctor about the response
        const io = req.app.get('io');
        if (io) {
            io.to(`doctor_${chat.doctor}`).emit("patientChatResponse", { chatId: chat._id, status: nextStatus });
        }

        res.status(200).json({ success: true, data: chatObj });
    } catch (error) {
        console.error(`[Chat Respond Error]`, error);
        next(error);
    }
};

// @desc    Rate a doctor after finishing a consultation (chat, voice, or video)
// @route   POST /api/chats/:id/rate
// @access  Private (Patient)
export const rateConsultation = async (req, res, next) => {
    try {
        const ratingVal = Number(req.body.rating);
        const review = typeof req.body.review === 'string' ? req.body.review.trim().slice(0, 500) : '';

        if (!Number.isFinite(ratingVal) || ratingVal < 1 || ratingVal > 5) {
            return res.status(400).json({
                success: false,
                message: 'Rating must be between 1 and 5.',
            });
        }

        const chat = await Chat.findById(req.params.id);
        if (!chat) {
            return res.status(404).json({ success: false, message: 'Consultation not found' });
        }

        if (String(chat.patient) !== String(req.user._id)) {
            return res.status(403).json({
                success: false,
                message: 'Only the patient in this consultation can submit a rating.',
            });
        }

        if (chat.status !== 'ended') {
            return res.status(400).json({
                success: false,
                message: 'Consultation must be finished before rating the doctor.',
            });
        }

        if (chat.patientRating?.rating) {
            return res.status(400).json({
                success: false,
                message: 'You have already rated this consultation.',
            });
        }

        chat.patientRating = {
            rating: Math.round(ratingVal),
            review,
            ratedAt: new Date(),
        };
        await chat.save();

        // Recompute doctor's real average rating across all rated consultations
        const agg = await Chat.aggregate([
            {
                $match: {
                    doctor: chat.doctor,
                    'patientRating.rating': { $gte: 1, $lte: 5 },
                },
            },
            {
                $group: {
                    _id: '$doctor',
                    avgRating: { $avg: '$patientRating.rating' },
                    totalRatings: { $sum: 1 },
                },
            },
        ]);

        const avgRating = agg[0]?.avgRating ? Number(agg[0].avgRating.toFixed(1)) : Math.round(ratingVal);
        const totalRatings = agg[0]?.totalRatings || 1;

        await Doctor.findByIdAndUpdate(chat.doctor, {
            averageRating: avgRating,
            totalRatings,
        });

        res.status(200).json({
            success: true,
            message: 'Thank you for rating your consultation!',
            data: {
                chatId: chat._id,
                patientRating: chat.patientRating,
                doctorAverageRating: avgRating,
                doctorTotalRatings: totalRatings,
            },
        });
    } catch (error) {
        console.error('[Rate Consultation Error]', error);
        next(error);
    }
};
