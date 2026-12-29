import Report from '../models/Report.js';
import cloudinary from '../config/cloudinary.js';
import upload from '../middleware/upload.middleware.js';
import Notification from '../models/Notification.js';
import { createAuditLog } from '../utils/auditLogger.js';
import fs from 'fs';

// @desc    Create a draft report (usually called by AI service at end of chat)
// @route   POST /api/reports/draft
// @access  Private (Doctor)
export const createDraftReport = async (req, res, next) => {
    try {
        const { patient, appointment, title, summary, prescription } = req.body;
        
        const report = await Report.create({
            patient,
            doctor: req.user._id,
            appointment,
            title,
            summary,
            prescription,
            status: 'Draft by AI'
        });
        
        res.status(201).json({ success: true, data: report });
    } catch (error) {
        next(error);
    }
};

// @desc    Get patient reports (only approved ones)
// @route   GET /api/reports/patient
// @access  Private (Patient)
export const getPatientReports = async (req, res, next) => {
    try {
        // Patient only sees reports that are "Sent to Patient" or "Approved"
        const reports = await Report.find({ 
            patient: req.user._id, 
            status: { $in: ['Approved', 'Sent to Patient'] } 
        }).populate('doctor', 'fullName specialization').sort({ createdAt: -1 });
        
        await createAuditLog({
            action: 'view_reports',
            req,
            target: 'Reports List',
            details: { count: reports.length }
        });

        res.status(200).json({ success: true, data: reports });
    } catch (error) {
        next(error);
    }
};

// @desc    Get doctor reports
// @route   GET /api/reports/doctor
// @access  Private (Doctor)
export const getDoctorReports = async (req, res, next) => {
    try {
        const reports = await Report.find({ doctor: req.user._id })
            .populate('patient', 'fullName')
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: reports });
    } catch (error) {
        next(error);
    }
};

// @desc    Edit report
// @route   PUT /api/reports/:id
// @access  Private (Doctor)
export const editReport = async (req, res, next) => {
    try {
        let report = await Report.findById(req.params.id);
        if (!report) return res.status(404).json({ success: false, message: 'Report not found' });
        
        if (report.doctor.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized to edit this report' });
        }
        
        const editableFields = ['title', 'summary', 'prescription', 'content', 'assessment', 'plan', 'prescriptionImage', 'reportUploads'];
        const updateData: Record<string, any> = { status: 'Edited' };
        for (const field of editableFields) {
            if (req.body[field] !== undefined) updateData[field] = req.body[field];
        }

        report = await Report.findByIdAndUpdate(
            req.params.id, 
            updateData, 
            { new: true, runValidators: true }
        );

        const io = req.app.get('io');
        if (io && report) {
            io.to(`doctor_${report.doctor}`).emit('reportUpdated', {
                reportId: report._id,
                chatId: report.chatId,
                status: report.status
            });
            if (report.status === 'Approved' || report.status === 'Sent to Patient') {
                io.to(`patient_${report.patient}`).emit('reportReady', {
                    reportId: report._id,
                    chatId: report.chatId,
                    title: report.title,
                    status: report.status
                });
            }
        }
        
        res.status(200).json({ success: true, data: report });
    } catch (error) {
        next(error);
    }
};

// @desc    Approve / Send report to patient
// @route   PUT /api/reports/:id/status
// @access  Private (Doctor)
export const updateReportStatus = async (req, res, next) => {
    try {
        const { status } = req.body; // 'Approved' or 'Sent to Patient'
        const allowedStatuses = ['Draft by AI', 'Under Doctor Review', 'Edited', 'Approved', 'Sent to Patient'];
        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid report status' });
        }

        const existing = await Report.findById(req.params.id);
        if (!existing) return res.status(404).json({ success: false, message: 'Report not found' });
        if (String(existing.doctor) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: 'Not authorized to update this report' });
        }

        existing.status = status;
        await existing.save();
        const report = existing;
        
        res.status(200).json({ success: true, data: report });

        if (status === 'Approved' || status === 'Sent to Patient') {
            await Notification.create({
                recipient: report.patient,
                recipientModel: 'User',
                title: 'Medical Report Ready',
                message: `Your medical report "${report.title}" is now available.`,
                type: 'report_ready',
                route: '/patient/reports'
            });

            const io = req.app.get('io');
            if (io) {
                const payload = {
                    reportId: report._id,
                    chatId: report.chatId,
                    title: report.title,
                    status: report.status
                };
                io.to(`patient_${report.patient}`).emit('reportReady', payload);
                io.to(`doctor_${report.doctor}`).emit('reportUpdated', payload);
                if (report.chatId) {
                    io.to(`chat_${report.chatId}`).emit('reportReady', payload);
                }
            }
        }
    } catch (error) {
        next(error);
    }
};

// @desc    Delete report
// @route   DELETE /api/reports/:id
// @access  Private (Doctor or Admin)
export const deleteReport = async (req, res, next) => {
    try {
        const report = await Report.findById(req.params.id);
        if (!report) return res.status(404).json({ success: false, message: 'Report not found' });

        const isOwnerDoctor = req.user.role === 'doctor' && String(report.doctor) === String(req.user._id);
        const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
        if (!isOwnerDoctor && !isAdmin) {
            return res.status(403).json({ success: false, message: 'Not authorized to delete this report' });
        }
        
        await report.deleteOne();
        res.status(200).json({ success: true, data: {} });
    } catch (error) {
        next(error);
    }
};

// @desc    Get report by chat ID
// @route   GET /api/reports/chat/:chatId
// @access  Private (Doctor or Patient)
export const getReportByChatId = async (req, res, next) => {
    try {
        const report = await Report.findOne({ chatId: req.params.chatId });
        if (!report) return res.status(404).json({ success: false, message: 'Report not found for this chat' });
        
        // Ensure user is authorized to view this report
        if (req.user.role === 'patient' && report.patient.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized to view this report' });
        }
        if (req.user.role === 'doctor' && report.doctor.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized to view this report' });
        }

        res.status(200).json({ success: true, data: report });
    } catch (error) {
        next(error);
    }
};

// @desc    Upload media file to a report (store in Cloudinary)
// @route   POST /api/reports/:id/upload
// @access  Private (Doctor)
export const uploadFile = async (req, res, next) => {
    try {
        const report = await Report.findById(req.params.id);
        if (!report) return res.status(404).json({ success: false, message: 'Report not found' });
        if (report.doctor.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: 'Not authorized to upload to this report' });
        }
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No file uploaded' });
        }
        let fileUrl;
        if (process.env.CLOUDINARY_CLOUD_NAME) {
            const result = await cloudinary.uploader.upload(req.file.path, { folder: 'reports' });
            try { fs.unlinkSync(req.file.path); } catch (_) {}
            fileUrl = result.secure_url;
        } else {
            fileUrl = `/uploads/${req.file.filename}`;
        }
        report.reportUploads.push(fileUrl);
        await report.save();
        res.status(200).json({ success: true, url: fileUrl });
    } catch (error) {
        next(error);
    }
};
