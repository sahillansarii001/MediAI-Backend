import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import Chat from '../models/Chat.js';
import User from '../models/User.js';
import Doctor from '../models/Doctor.js';
import { corsOriginHandler } from '../config/cors.js';
import { verboseLog } from '../utils/logger.js';
import { isChatPaid } from '../utils/chatPayment.js';

const extractToken = (socket) => {
    const authToken = socket.handshake.auth?.token;
    if (authToken) return String(authToken).replace(/^Bearer\s+/i, '');
    const bearer = socket.handshake.headers?.authorization;
    if (bearer && bearer.startsWith('Bearer ')) return bearer.split(' ')[1];
    if (socket.handshake.query?.token) return String(socket.handshake.query.token);
    return null;
};

export function initSocketServer(httpServer) {
    const io = new Server(httpServer, {
        cors: {
            origin: corsOriginHandler,
            methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
            credentials: true
        }
    });

    // Every socket must prove its identity with a valid JWT access token.
    io.use(async (socket: any, next) => {
        try {
            const token = extractToken(socket);
            if (!token) return next(new Error('Not authorized, no token'));
            const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as any;
            if (decoded.isRefreshToken) return next(new Error('Not authorized, wrong token type'));

            const Model = decoded.role === 'doctor' ? Doctor : User;
            const account = await Model.findById(decoded.id).select('-password');
            if (!account) return next(new Error('Not authorized, user not found'));

            const accountStatus = decoded.role === 'doctor'
                ? account.accountStatus
                : (account.isActive ? 'active' : 'suspended');
            if (accountStatus === 'suspended') {
                return next(new Error('Account is suspended'));
            }
            if ((decoded.tv ?? 0) !== (account.tokenVersion ?? 0)) {
                return next(new Error('Session is no longer valid'));
            }

            const role = decoded.role === 'doctor' ? 'doctor' : account.role;
            socket.user = {
                _id: String(account._id),
                role,
                email: account.email,
                fullName: account.fullName
            };
            next();
        } catch (error) {
            next(new Error('Not authorized, token failed'));
        }
    });

    const canAccessRoom = async (user, room) => {
        if (!user || typeof room !== 'string' || !room) return false;

        if (room === 'super_admin') {
            return user.role === 'super_admin';
        }
        if (room === 'admin' || room === 'admin_room') {
            return user.role === 'admin' || user.role === 'super_admin';
        }
        if (room.startsWith('patient_')) {
            return user.role === 'patient' && room === `patient_${user._id}`;
        }
        if (room.startsWith('doctor_')) {
            return user.role === 'doctor' && room === `doctor_${user._id}`;
        }
        if (room.startsWith('admin_')) {
            return (user.role === 'admin' || user.role === 'super_admin') && room === `admin_${user._id}`;
        }
        if (room.startsWith('chat_')) {
            const chatId = room.slice('chat_'.length);
            if (!mongoose.Types.ObjectId.isValid(chatId)) return false;
            const chat = await Chat.findById(chatId).select('patient doctor');
            if (!chat) return false;
            return user.role === 'doctor'
                ? String(chat.doctor) === user._id
                : String(chat.patient) === user._id;
        }
        return false;
    };

    const isAllowedTarget = async (user, target) => {
        if (!target || typeof target !== 'string') return false;
        // A connected socket id is allowed for direct signaling.
        if (io.sockets.sockets.has(target)) return true;
        return canAccessRoom(user, target);
    };

    io.on('connection', (socket: any) => {
        verboseLog(`[Socket] Client connected (${socket.user.role})`);

        // Auto-join personal and role rooms so real-time events always reach connected clients
        if (socket.user?.role && socket.user?._id) {
            socket.join(`${socket.user.role}_${socket.user._id}`);
            if (socket.user.role === 'admin' || socket.user.role === 'super_admin') {
                socket.join('admin');
                socket.join('admin_room');
            }
            if (socket.user.role === 'super_admin') {
                socket.join('super_admin');
            }
        }

        socket.on('joinRoom', async (room) => {
            try {
                const allowed = await canAccessRoom(socket.user, room);
                if (!allowed) {
                    socket.emit('joinRoomDenied', { room });
                    console.warn(`[Socket] Denied room join for ${socket.user.role}`);
                    return;
                }
                socket.join(room);
            } catch (error) {
                console.error('[Socket] joinRoom error:', error.message);
            }
        });

        socket.on('callUser', async (callData) => {
            try {
                if (!callData?.chatId || !mongoose.Types.ObjectId.isValid(callData.chatId)) return;
                const chat = await Chat.findById(callData.chatId).select('patient doctor paymentStatus appointment status');
                if (!chat) return;

                const isParticipant = socket.user.role === 'doctor'
                    ? String(chat.doctor) === socket.user._id
                    : String(chat.patient) === socket.user._id;
                if (!isParticipant) return;

                if (chat.status === 'ended' || !(await isChatPaid(chat))) {
                    socket.emit('paymentRequired', {
                        chatId: String(chat._id),
                        message: 'Please pay the consultation fee before starting the call.'
                    });
                    return;
                }

                verboseLog(`[Socket] Call signaling handled for chat ${callData.chatId}`);
                const incomingCallPayload = {
                    signal: callData.signalData,
                    from: callData.from,
                    name: callData.name,
                    isVideo: callData.isVideo,
                    callerModel: callData.callerModel,
                    callerId: callData.callerId,
                    chatId: callData.chatId
                };

                if (await isAllowedTarget(socket.user, callData.roomToCall)) {
                    socket.to(callData.roomToCall).emit('callUser', incomingCallPayload);
                }

                // Mirror to the recipient's personal room so calls ring outside the chat page.
                if (callData.callerModel === 'User') {
                    socket.to(`doctor_${chat.doctor}`).emit('callUser', incomingCallPayload);
                } else if (callData.callerModel === 'Doctor') {
                    socket.to(`patient_${chat.patient}`).emit('callUser', incomingCallPayload);
                }
            } catch (error) {
                console.error('[Socket] Failed to handle callUser:', error.message);
            }
        });

        socket.on('answerCall', async (answerData) => {
            if (!(await isAllowedTarget(socket.user, answerData?.to))) return;
            if (typeof answerData?.to === 'string' && answerData.to.startsWith('chat_')) {
                const targetChatId = answerData.to.slice('chat_'.length);
                if (mongoose.Types.ObjectId.isValid(targetChatId)) {
                    const chat = await Chat.findById(targetChatId).select('paymentStatus appointment status');
                    if (!chat || chat.status === 'ended' || !(await isChatPaid(chat))) {
                        socket.emit('paymentRequired', {
                            chatId: targetChatId,
                            message: 'Please pay the consultation fee before answering the call.'
                        });
                        return;
                    }
                }
            }
            socket.to(answerData.to).emit('callAccepted', answerData.signal);
            if (answerData.callerSocketId) {
                socket.to(answerData.callerSocketId).emit('callAccepted', answerData.signal);
            }
        });

        socket.on('rejectCall', async (payload) => {
            if (!(await isAllowedTarget(socket.user, payload?.to))) return;
            socket.to(payload.to).emit('callRejected');
        });

        socket.on('iceCandidate', async (payload) => {
            if (!(await isAllowedTarget(socket.user, payload?.to))) return;
            socket.to(payload.to).emit('iceCandidate', payload.candidate);
        });

        socket.on('endCall', async (payload) => {
            if (!(await isAllowedTarget(socket.user, payload?.to))) return;
            socket.to(payload.to).emit('callEnded');
        });

        socket.on('typing', async (payload) => {
            if (!payload?.chatId || !mongoose.Types.ObjectId.isValid(payload.chatId)) return;
            const room = `chat_${payload.chatId}`;
            if (!(await canAccessRoom(socket.user, room))) return;
            const chat = await Chat.findById(payload.chatId).select('paymentStatus appointment status');
            if (!chat || chat.status === 'ended' || !(await isChatPaid(chat))) return;
            socket.to(room).emit('typing', payload);
        });

        socket.on('stopTyping', async (payload) => {
            if (!payload?.chatId || !mongoose.Types.ObjectId.isValid(payload.chatId)) return;
            const room = `chat_${payload.chatId}`;
            if (!(await canAccessRoom(socket.user, room))) return;
            const chat = await Chat.findById(payload.chatId).select('paymentStatus appointment status');
            if (!chat || chat.status === 'ended' || !(await isChatPaid(chat))) return;
            socket.to(room).emit('stopTyping', payload);
        });

        socket.on('disconnect', () => {
            verboseLog(`[Socket] Client disconnected (${socket.user?.role})`);
        });
    });

    return io;
}
