import Appointment from '../models/Appointment.js';
import MedicineOrder from '../models/MedicineOrder.js';
import Transaction from '../models/Transaction.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import Doctor from '../models/Doctor.js';
import Chat from '../models/Chat.js';
import crypto from 'crypto';
import Razorpay from 'razorpay';

import CONSULTATION_PRICING from '../config/consultationPricing.js';
import { resolveDoctorPricing } from '../utils/doctorPricing.js';
import { formatDoctorName } from '../utils/doctorName.js';

const getRazorpay = () => {
    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!keyId || !keySecret) return null;
    return new Razorpay({
        key_id: keyId,
        key_secret: keySecret
    });
};

const hasRazorpayKeys = () => Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());

const verifyRazorpaySignature = (orderId: string, paymentId: string, signature: string): boolean => {
    const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!secret || !orderId || !paymentId || !signature) return false;
    const expected = crypto
        .createHmac('sha256', secret)
        .update(`${orderId}|${paymentId}`)
        .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(signature), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
};

const createRazorpayOrder = async ({
    amount,
    receipt,
    notes,
}: {
    amount: number;
    receipt: string;
    notes: Record<string, string>;
}) => {
    const paise = Math.round(Number(amount) * 100);
    if (!Number.isFinite(paise) || paise < 100) {
        const err: any = new Error('Payment amount must be at least ₹1');
        err.statusCode = 400;
        throw err;
    }

    const client = getRazorpay();
    if (!client) return null;

    try {
        return await client.orders.create({
            amount: paise,
            currency: 'INR',
            receipt: String(receipt).slice(0, 40),
            notes
        });
    } catch (rzpErr: any) {
        const desc = rzpErr?.error?.description || rzpErr?.message || 'Unable to connect to Razorpay';
        console.error('[Razorpay] Order creation failed:', rzpErr?.statusCode, rzpErr?.error?.code, desc);
        const err: any = new Error(`Payment gateway connection failed: ${desc}`);
        err.statusCode = rzpErr?.statusCode === 400 ? 400 : 502;
        throw err;
    }
};

const activatePaidChat = async (req: any, chat: any) => {
    if (!chat) return null;
    chat.paymentStatus = 'paid';
    if (chat.status !== 'ended') {
        chat.status = 'active';
    }
    await chat.save();

    if (chat.status === 'active' && chat.doctor) {
        await Chat.updateMany(
            {
                patient: chat.patient,
                doctor: chat.doctor,
                _id: { $ne: chat._id },
                status: { $in: ['requested', 'accepted', 'doctor-requested'] }
            },
            { $set: { status: 'ended' } }
        );
        await Chat.updateMany(
            {
                doctor: chat.doctor,
                _id: { $ne: chat._id },
                status: 'active'
            },
            { $set: { status: 'ended' } }
        );
    }

    const io = req.app.get('io');
    if (io) {
        const patientId = String(chat.patient?._id || chat.patient);
        const doctorId = chat.doctor ? String(chat.doctor?._id || chat.doctor) : '';
        const payload = {
            ...(typeof chat.toObject === 'function' ? chat.toObject() : chat),
            _id: String(chat._id),
            isPaid: true,
            paymentStatus: 'paid'
        };
        io.to(`chat_${chat._id}`).emit('chat_paid', payload);
        io.to(`patient_${patientId}`).emit('chat_paid', payload);
        if (doctorId) {
            io.to(`doctor_${doctorId}`).emit('chat_paid', payload);
            if (chat.status === 'active') {
                io.emit('doctorStatusChanged', {
                    doctorId,
                    status: 'busy'
                });
            }
        }
    }
    return chat;
};

// @desc    Simulate creating a checkout session
// @route   POST /api/payment/checkout
// @access  Private (Patient)
export const createCheckoutSession = async (req, res, next) => {
    try {
        const { itemId, type, mode } = req.body; // type: 'appointment', 'medicine_order', or 'chat'
        
        let item;
        let amount = 0;
        let itemName = '';
        const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
        const ownsItem = (doc) => String(doc.patient?._id || doc.patient) === String(req.user._id);

        if (type === 'appointment') {
            item = await Appointment.findById(itemId).populate('doctor', 'fullName');
            if (!item) return res.status(404).json({ success: false, message: 'Appointment not found' });
            if (!isAdmin && !ownsItem(item)) return res.status(403).json({ success: false, message: 'Not authorized to pay for this appointment' });
            amount = item.amount || 500;
            itemName = `Consultation with ${formatDoctorName(item.doctor.fullName)}`;
        } else if (type === 'medicine_order') {
            item = await MedicineOrder.findById(itemId);
            if (!item) return res.status(404).json({ success: false, message: 'Order not found' });
            if (!isAdmin && !ownsItem(item)) return res.status(403).json({ success: false, message: 'Not authorized to pay for this order' });
            // Use the order total calculated from the medicine stock prices.
            amount = item.totalAmount > 0
                ? item.totalAmount
                : item.items.reduce((sum, i) => sum + ((i.price || 0) * i.quantity), 0);
            if (item.totalAmount !== amount) {
                item.totalAmount = amount;
                await item.save();
            }
            itemName = `Pharmacy Order #${item._id.toString().substring(0, 8).toUpperCase()}`;
        } else if (type === 'chat') {
            item = await Chat.findById(itemId);
            if (!item) return res.status(404).json({ success: false, message: 'Chat not found' });
            if (!isAdmin && !ownsItem(item)) return res.status(403).json({ success: false, message: 'Not authorized to pay for this chat' });
            amount = item.amount || 100;
            itemName = 'Chat Consultation';
            await Chat.findByIdAndUpdate(itemId, { amount, mode });
        } else {
            return res.status(400).json({ success: false, message: 'Invalid payment type' });
        }

        let razorpayOrderId = null;
        const keyId = process.env.RAZORPAY_KEY_ID?.trim() || undefined;
        if (hasRazorpayKeys()) {
            const order = await createRazorpayOrder({
                amount,
                receipt: String(item._id),
                notes: { type, itemId: String(item._id) }
            });
            razorpayOrderId = order?.id || null;
        }

        // Return a checkout URL with the Razorpay order id and public key id (if configured)
        const params = new URLSearchParams({
            type,
            id: String(item._id),
            amount: String(amount),
            name: itemName
        });
        if (razorpayOrderId) params.set('razorpayOrderId', razorpayOrderId);
        if (keyId && razorpayOrderId) params.set('keyId', keyId);
        const checkoutUrl = `/payment/checkout?${params.toString()}`;

        res.status(200).json({ success: true, data: { url: checkoutUrl, razorpayOrderId, amount, currency: 'INR', keyId } });
    } catch (error) {
        next(error);
    }
};

// @desc    Simulate successful payment webhook
// @route   POST /api/payment/simulate-webhook
// @access  Private
export const simulateWebhook = async (req, res, next) => {
    try {
        const { itemId, type } = req.body;
        const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
        const ownsItem = (doc) => String(doc.patient?._id || doc.patient) === String(req.user._id);
        
        let updatedItem;
        if (type === 'appointment') {
            const existing = await Appointment.findById(itemId);
            if (existing && !isAdmin && !ownsItem(existing)) {
                return res.status(403).json({ success: false, message: 'Not authorized to pay for this appointment' });
            }
            if (existing?.paymentStatus === 'paid') {
                return res.status(200).json({ success: true, message: 'Payment already processed', data: existing });
            }
            updatedItem = existing ? await Appointment.findByIdAndUpdate(itemId, { paymentStatus: 'paid', status: 'scheduled' }, { new: true }) : null;
        } else if (type === 'medicine_order') {
            const existing = await MedicineOrder.findById(itemId);
            if (existing && !isAdmin && !ownsItem(existing)) {
                return res.status(403).json({ success: false, message: 'Not authorized to pay for this order' });
            }
            if (existing?.paymentStatus === 'paid') {
                return res.status(200).json({ success: true, message: 'Payment already processed', data: existing });
            }
            updatedItem = existing ? await MedicineOrder.findByIdAndUpdate(itemId, { paymentStatus: 'paid' }, { new: true }) : null;
        } else if (type === 'chat') {
            const existing = await Chat.findById(itemId);
            if (existing && !isAdmin && !ownsItem(existing)) {
                return res.status(403).json({ success: false, message: 'Not authorized to pay for this chat' });
            }
            if (existing?.paymentStatus === 'paid') {
                return res.status(200).json({ success: true, message: 'Payment already processed', data: existing });
            }
            updatedItem = existing ? await activatePaidChat(req, existing) : null;
            // Create notification for patient about payment
            const chat = updatedItem ? await Chat.findById(itemId).populate('patient', 'fullName') : null;
            if (chat && chat.patient) {
                await Notification.create({
                    recipient: chat.patient._id,
                    recipientModel: 'User',
                    title: 'Chat Payment Received',
                    message: `Payment of ₹${chat.amount || 0} received for your consultation.`,
                    type: 'general',
                    route: `/patient/chat?chatId=${chat._id}`
                });
                const io = req.app.get('io');
                if (io) {
                    io.to(`patient_${chat.patient._id}`).emit('new_notification', {
                        title: 'Chat Payment Received',
                        message: `Payment of ₹${chat.amount || 0} received.`,
                        route: `/patient/chat?chatId=${chat._id}`
                    });
                }
            }
        } else {
            return res.status(400).json({ success: false, message: 'Invalid payment type' });
        }

        if (!updatedItem) {
            return res.status(404).json({ success: false, message: 'Item not found' });
        }

        const admins = await User.find({ role: 'admin' });

        if (type === 'appointment') {
            const populatedApt = await Appointment.findById(itemId);
            await Transaction.create({
                patient: populatedApt.patient,
                doctor: populatedApt.doctor,
                appointment: populatedApt._id,
                amount: populatedApt.amount || 500,
                status: 'completed',
                transactionType: 'consultation'
            });

            // Notify Admins
            for (const admin of admins) {
                await Notification.create({
                    recipient: admin._id,
                    recipientModel: 'User',
                    title: 'Appointment Payment Received',
                    message: `A payment of ₹${populatedApt.amount || 500} was received for an appointment.`,
                    type: 'general',
                    route: '/admin/transactions'
                });
            }
            
            const io = req.app.get('io');
            if (io) {
                io.to('admin_room').emit('new_appointment_payment', {
                    patientName: populatedApt.patient?.fullName || 'A Patient',
                    amount: populatedApt.amount || 500
                });
                io.to('admin_room').emit('new_transaction');
            }
        } else if (type === 'medicine_order') {
            const io = req.app.get('io');
            const populatedOrder = await MedicineOrder.findById(itemId).populate('patient', 'fullName');
            
            await Transaction.create({
                patient: populatedOrder.patient._id,
                medicineOrder: populatedOrder._id,
                amount: populatedOrder.totalAmount || 0,
                status: 'completed',
                transactionType: 'pharmacy'
            });

            // Notify Admins via DB
            for (const admin of admins) {
                await Notification.create({
                    recipient: admin._id,
                    recipientModel: 'User',
                    title: 'Pharmacy Payment Received',
                    message: `Payment of ₹${populatedOrder.totalAmount} received from ${populatedOrder.patient?.fullName || 'Patient'} for Order #${populatedOrder._id.toString().substring(0, 8).toUpperCase()}.`,
                    type: 'general',
                    route: '/admin/transactions'
                });
            }

            if (io) {
                io.to('admin_room').emit('new_medicine_order', {
                    orderId: populatedOrder._id,
                    patientName: populatedOrder.patient?.fullName || 'A Patient',
                    items: populatedOrder.items.length
                });
                io.to('admin_room').emit('new_transaction');
            }
        }

        res.status(200).json({ success: true, message: 'Payment simulated successfully', data: updatedItem });
    } catch (error) {
        next(error);
    }
};

export const verifyPayment = async (req, res, next) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, itemId, type } = req.body;

        if (!verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
            return res.status(400).json({ success: false, message: 'Payment verification failed' });
        }

        // Reuse the existing payment completion logic
        req.body = { itemId, type };
        return simulateWebhook(req, res, next);
    } catch (error) {
        next(error);
    }
};

export const payForConsultation = async (req, res, next) => {
    try {
        const { type, doctorId, chatId, features, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        
        let amount = 0;
        let finalFeatures: string[] = [];
        let typeString = type || 'chat';

        let activePricing = CONSULTATION_PRICING;
        if (doctorId) {
            const doc = await Doctor.findById(doctorId);
            if (doc) {
                const resolved = await resolveDoctorPricing(doc);
                activePricing = resolved.effectivePricing;
            }
        }

        if (features && Array.isArray(features)) {
            finalFeatures = [...new Set(features.filter((f) => ['chat', 'voice', 'video'].includes(f)))];
            if (finalFeatures.length === 0) {
                return res.status(400).json({ success: false, message: 'Select a consultation option' });
            }
            amount =
                finalFeatures.length === 1
                    ? activePricing[finalFeatures[0]]
                    : finalFeatures.length * 100;
            typeString = finalFeatures.join(' + ');
        } else {
            const validTypes = ['chat', 'voice', 'video'];
            if (!validTypes.includes(type)) {
                return res.status(400).json({ success: false, message: 'Invalid consultation type' });
            }
            amount = activePricing[type];
            finalFeatures = type === 'video' ? ['chat', 'voice', 'video'] : type === 'voice' ? ['chat', 'voice'] : ['chat'];
        }
        let chat = null;
        if (chatId) {
            chat = await Chat.findById(chatId);
            if (!chat) {
                return res.status(404).json({ success: false, message: 'Consultation chat not found' });
            }
            const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
            if (!isAdmin && String(chat.patient) !== String(req.user._id)) {
                return res.status(403).json({ success: false, message: 'Not authorized to pay for this chat' });
            }
            if (chat.paymentStatus === 'paid') {
                return res.status(200).json({ success: true, data: { amount: chat.amount || amount, type, chatId }, message: 'Payment already completed' });
            }
            if (!doctorId && chat.doctor) {
                const chatDoc = await Doctor.findById(chat.doctor);
                if (chatDoc) {
                    const resolved = await resolveDoctorPricing(chatDoc);
                    const modeKey = features?.length === 1 ? features[0] : type;
                    if (modeKey && resolved.effectivePricing[modeKey] != null) {
                        amount = resolved.effectivePricing[modeKey];
                    }
                }
            }
        }

        const razorpayConfigured = hasRazorpayKeys();
        const hasRazorpayResponse = Boolean(razorpay_order_id && razorpay_payment_id && razorpay_signature);
        if (razorpayConfigured && !hasRazorpayResponse) {
            const order = await createRazorpayOrder({
                amount,
                receipt: String(chatId || req.user._id),
                notes: { type: 'consultation', chatId: String(chatId || '') }
            });
            return res.status(200).json({
                success: true,
                requiresPayment: true,
                data: {
                    razorpayOrderId: order!.id,
                    amount,
                    currency: 'INR',
                    keyId: process.env.RAZORPAY_KEY_ID?.trim(),
                    chatId
                }
            });
        }

        if (razorpayConfigured && hasRazorpayResponse) {
            if (!verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
                return res.status(400).json({ success: false, message: 'Payment verification failed' });
            }
        }

        if (chatId && chat) {
            chat.amount = amount;
            chat.features = finalFeatures;
            await activatePaidChat(req, chat);
        }

        // Update user's consultationAccess flags (legacy support)
        const update = { $set: {} };
        if (finalFeatures.includes('chat')) update.$set['consultationAccess.chat'] = true;
        if (finalFeatures.includes('voice')) update.$set['consultationAccess.voice'] = true;
        if (finalFeatures.includes('video')) update.$set['consultationAccess.video'] = true;
        await User.findByIdAndUpdate(req.user._id, update, { new: true });
        
        // Create Transaction for admin panel
        await Transaction.create({
            patient: req.user._id,
            doctor: doctorId || (chat ? chat.doctor : null),
            amount: amount,
            status: 'completed',
            transactionType: 'consultation'
        });

        // Notify patient
        await Notification.create({
            recipient: req.user._id,
            recipientModel: 'User',
            title: 'Consultation Payment Received',
            message: `Payment of ₹${amount} received for ${typeString} consultation.`,
            type: 'general',
            route: chat ? `/patient/chat?chatId=${chat._id}` : '/patient/dashboard',
        });
        
        // Notify Admins about the transaction
        const admins = await User.find({ role: 'admin' });
        for (const admin of admins) {
            await Notification.create({
                recipient: admin._id,
                recipientModel: 'User',
                title: 'Consultation Payment',
                message: `Payment of ₹${amount} received for a ${typeString} consultation.`,
                type: 'general',
                route: '/admin/transactions'
            });
        }

        // Emit socket event to update UI
        const io = req.app.get('io');
        if (io) {
            io.to(`patient_${req.user._id}`).emit('payment_success', { type, amount, chatId });
            io.to('admin_room').emit('new_transaction');
        }
        res.status(200).json({ success: true, data: { amount, type, chatId }, message: 'Payment successful' });
    } catch (error) {
        next(error);
    }
};
