import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema({
    senderModel: {
        type: String,
        required: true,
        enum: ['User', 'Doctor']
    },
    senderId: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        refPath: 'messages.senderModel'
    },
    content: {
        type: String,
        required: false
    },
    imageUrl: {
        type: String,
        required: false
    },
    timestamp: {
        type: Date,
        default: Date.now
    },
    status: {
        type: String,
        enum: ['delivered', 'seen'],
        default: 'delivered'
    }
});

const chatSchema = new mongoose.Schema({
    appointment: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Appointment',
        required: false // Optional for spontaneous chats
    },
    patient: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    doctor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Doctor',
        required: true
    },
    messages: [messageSchema],
    paymentStatus: {
        type: String,
        enum: ['pending', 'paid'],
        default: 'pending'
    },
    amount: {
        type: Number,
        default: 0
    },
    features: {
        type: [String],
        enum: ['chat', 'voice', 'video'],
        default: ['chat']
    },
    status: {
        type: String,
        enum: ['requested', 'accepted', 'doctor-requested', 'active', 'ended', 'rescheduled', 'declined'],
        default: 'requested'
    },
    scheduledTime: {
        type: String // For rescheduling
    },
    callScheduleType: {
        type: String,
        enum: ['now', 'scheduled'],
        default: 'now'
    },
    patientScheduledTime: {
        type: Date
    },
    doctorCallTime: {
        type: Date
    },
    reminderSent: {
        type: Boolean,
        default: false
    },
    aiReport: {
        complaint: { type: String },
        symptoms: { type: String },
        duration: { type: String },
        severity: { type: String },
        condition: { type: String },
        nextSteps: { type: String },
        followUp: { type: String },
        doctorNote: { type: String }
    },
    patientRating: {
        rating: { type: Number, min: 1, max: 5 },
        review: { type: String, maxlength: 500 },
        ratedAt: { type: Date }
    }
}, { timestamps: true });

const Chat: any = mongoose.model('Chat', chatSchema);
export default Chat;
