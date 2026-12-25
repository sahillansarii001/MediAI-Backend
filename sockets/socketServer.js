import { Server } from 'socket.io';
import Chat from '../models/Chat.js';

const getAllowedOrigins = () =>
    [
        'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:3002',
        'https://medi-ai-frontend.vercel.app',
        process.env.FRONTEND_URL
    ].filter(Boolean);

export function initSocketServer(httpServer) {
    const io = new Server(httpServer, {
        cors: {
            origin: getAllowedOrigins(),
            methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
            credentials: true
        }
    });

    io.on('connection', (socket) => {
        console.log(`[Socket] Client connected: ${socket.id}`);

        socket.on('joinRoom', (room) => {
            socket.join(room);
            console.log(`[Socket] Client joined room: ${room}`);
        });

        socket.on('callUser', async (callData) => {
            console.log(`[Socket] Call from ${callData.from} to room ${callData.roomToCall}`);
            const incomingCallPayload = {
                signal: callData.signalData,
                from: callData.from,
                name: callData.name,
                isVideo: callData.isVideo,
                callerModel: callData.callerModel,
                callerId: callData.callerId,
                chatId: callData.chatId
            };
            socket.to(callData.roomToCall).emit('callUser', incomingCallPayload);

            // Mirror to the recipient's personal room so calls ring outside the chat page.
            try {
                const chat = await Chat.findById(callData.chatId);
                if (!chat) return;

                if (callData.callerModel === 'User') {
                    socket.to(`doctor_${chat.doctor}`).emit('callUser', incomingCallPayload);
                } else if (callData.callerModel === 'Doctor') {
                    socket.to(`patient_${chat.patient}`).emit('callUser', incomingCallPayload);
                }
            } catch (error) {
                console.error('[Socket] Failed to resolve chat for call routing:', error.message);
            }
        });

        socket.on('answerCall', (answerData) => {
            socket.to(answerData.to).emit('callAccepted', answerData.signal);
            if (answerData.callerSocketId) {
                socket.to(answerData.callerSocketId).emit('callAccepted', answerData.signal);
            }
        });

        socket.on('rejectCall', (payload) => {
            socket.to(payload.to).emit('callRejected');
        });

        socket.on('iceCandidate', (payload) => {
            socket.to(payload.to).emit('iceCandidate', payload.candidate);
        });

        socket.on('endCall', (payload) => {
            socket.to(payload.to).emit('callEnded');
        });

        socket.on('typing', (payload) => {
            if (payload?.chatId) {
                socket.to(`chat_${payload.chatId}`).emit('typing', payload);
            }
        });

        socket.on('stopTyping', (payload) => {
            if (payload?.chatId) {
                socket.to(`chat_${payload.chatId}`).emit('stopTyping', payload);
            }
        });

        socket.on('disconnect', () => {
            console.log(`[Socket] Client disconnected: ${socket.id}`);
        });
    });

    return io;
}
