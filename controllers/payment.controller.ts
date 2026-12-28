import Appointment from '../models/Appointment.js';
import MedicineOrder from '../models/MedicineOrder.js';
import Transaction from '../models/Transaction.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import Chat from '../models/Chat.js';
import crypto from 'crypto';
import Razorpay from 'razorpay';

import CONSULTATION_PRICING from '../config/consultationPricing.js';

const getRazorpay = () => {
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) return null;
    return new Razorpay({
        key_id: process.env.RAZORPAY_KEY_ID,
        key_secret: process.env.RAZORPAY_KEY_SECRET
    });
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
            const doctorName = String(item.doctor.fullName || '').replace(/^Dr\.?\s*/i, '');
            itemName = `Consultation with Dr. ${doctorName}`;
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
        if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
            // Create a Razorpay order for this payment
            const order = await getRazorpay()!.orders.create({
                amount: Math.round(amount * 100),
                currency: 'INR',
                receipt: String(item._id).slice(0, 40),
                notes: { type, itemId: String(item._id) }
            });
            razorpayOrderId = order.id;
        }

        // Return a checkout URL with the Razorpay order id (if configured)
        const checkoutUrl = razorpayOrderId
            ? `/payment/checkout?type=${type}&id=${item._id}&amount=${amount}&name=${encodeURIComponent(itemName)}&razorpayOrderId=${razorpayOrderId}`
            : `/payment/checkout?type=${type}&id=${item._id}&amount=${amount}&name=${encodeURIComponent(itemName)}`;

        res.status(200).json({ success: true, data: { url: checkoutUrl, razorpayOrderId, amount, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID } });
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
            // Update chat payment status and store mode & amount (amount already part of chat)
            updatedItem = existing ? await Chat.findByIdAndUpdate(itemId, { paymentStatus: 'paid' }, { new: true }) : null;
            // Create notification for patient about payment
            const chat = await Chat.findById(itemId).populate('patient', 'fullName');
            if (chat && chat.patient) {
                await Notification.create({
                    recipient: chat.patient._id,
                    recipientModel: 'User',
                    title: 'Chat Payment Received',
                    message: `Payment of ₹${chat.amount || 0} received for your ${chat.mode || 'chat'} consultation.`,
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

        const expectedSignature = crypto
            .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET || '')
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest('hex');

        if (expectedSignature !== razorpay_signature) {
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
        let finalFeatures = [];
        let typeString = type || 'chat';

        if (features && Array.isArray(features)) {
            finalFeatures = features;
            amount = finalFeatures.length * 100;
            typeString = finalFeatures.join(' + ');
        } else {
            const validTypes = ['chat', 'voice', 'video'];
            if (!validTypes.includes(type)) {
                return res.status(400).json({ success: false, message: 'Invalid consultation type' });
            }
            amount = CONSULTATION_PRICING[type];
            finalFeatures = type === 'video' ? ['chat', 'voice', 'video'] : type === 'voice' ? ['chat', 'voice'] : ['chat'];
        }
        const Chat = (await import('../models/Chat.js')).default;
        let chat = null;
        if (chatId) {
            chat = await Chat.findById(chatId);
            if (chat) {
                const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
                if (!isAdmin && String(chat.patient) !== String(req.user._id)) {
                    return res.status(403).json({ success: false, message: 'Not authorized to pay for this chat' });
                }
            }
        }

        const razorpayConfigured = !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
        const hasRazorpayResponse = razorpay_order_id && razorpay_payment_id && razorpay_signature;
        if (razorpayConfigured && !hasRazorpayResponse) {
            const order = await getRazorpay()!.orders.create({
                amount: Math.round(amount * 100),
                currency: 'INR',
                receipt: String(chatId || req.user._id).slice(0, 40),
                notes: { type: 'consultation', chatId: String(chatId || '') }
            });
            return res.status(200).json({ success: true, requiresPayment: true, data: { razorpayOrderId: order.id, amount, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID, chatId } });
        }

        if (razorpayConfigured && hasRazorpayResponse) {
            const expectedSignature = crypto
                .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET || '')
                .update(`${razorpay_order_id}|${razorpay_payment_id}`)
                .digest('hex');
            if (expectedSignature !== razorpay_signature) {
                return res.status(400).json({ success: false, message: 'Payment verification failed' });
            }
        }

        if (chatId) {
            chat = chat || await Chat.findById(chatId);
            if (chat) {
                chat.paymentStatus = 'paid';
                chat.status = 'active';
                chat.amount = amount;
                await chat.save();
            }
        }

        // Update user's consultationAccess flags (legacy support)
        const update = { $set: {} };
        if (finalFeatures.includes('chat')) update.$set['consultationAccess.chat'] = true;
        if (finalFeatures.includes('voice')) update.$set['consultationAccess.voice'] = true;
        if (finalFeatures.includes('video')) update.$set['consultationAccess.video'] = true;
        const updatedUser = await User.findByIdAndUpdate(req.user._id, update, { new: true });
        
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
            route: '/patient/dashboard',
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
            if (chat) {
                io.to(`chat_${chat._id}`).emit('chat_paid', chat);
                if (chat.doctor) {
                    io.to(`doctor_${chat.doctor}`).emit('chat_paid', chat);
                }
            }
        }
        res.status(200).json({ success: true, data: { amount, type, chatId }, message: 'Payment successful' });
    } catch (error) {
        next(error);
    }
};
