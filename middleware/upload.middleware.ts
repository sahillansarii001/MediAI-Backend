import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const uploadDir = 'uploads';
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

// Allowed upload types. Active content such as HTML, SVG and scripts is not allowed.
const ALLOWED_MIME_EXT: Record<string, string[]> = {
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/jpg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/webp': ['.webp'],
    'image/gif': ['.gif'],
    'application/pdf': ['.pdf'],
    'application/msword': ['.doc'],
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
};

const EXT_KIND: Record<string, string> = {
    '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp', '.gif': 'gif',
    '.pdf': 'pdf', '.doc': 'ole', '.docx': 'zip',
};

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const rejectType = () => {
    const err: any = new Error('File type is not allowed');
    err.status = 400;
    return err;
};

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'uploads/');
    },
    filename: function (req, file, cb) {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const safeExt = ALLOWED_MIME_EXT[file.mimetype]?.includes(ext) ? ext : '';
        const uniqueSuffix = Date.now() + '-' + crypto.randomBytes(8).toString('hex');
        cb(null, file.fieldname + '-' + uniqueSuffix + safeExt);
    }
});

const upload = multer({
    storage,
    limits: {
        fileSize: MAX_UPLOAD_BYTES,
        files: 10,
    },
    fileFilter: function (req, file, cb) {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const allowedExts = ALLOWED_MIME_EXT[file.mimetype];
        if (!allowedExts || !allowedExts.includes(ext)) {
            return cb(rejectType());
        }
        cb(null, true);
    }
});

export const detectBufferKind = (buffer: Buffer): string | null => {
    if (!buffer || buffer.length < 4) return null;
    const hex = buffer.subarray(0, 8).toString('hex');
    if (hex.startsWith('ffd8ff')) return 'jpeg';
    if (hex.startsWith('89504e47')) return 'png';
    if (hex.startsWith('47494638')) return 'gif';
    if (buffer.subarray(0, 4).toString('ascii') === '%PDF') return 'pdf';
    if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
    if (hex.startsWith('d0cf11e0')) return 'ole';
    if (hex.startsWith('504b0304')) return 'zip';
    return null;
};

export const validateBufferContent = (buffer: Buffer, filename: string, mime: string): boolean => {
    if (!ALLOWED_MIME_EXT[mime]) return false;
    const ext = path.extname(filename || '').toLowerCase();
    const expected = EXT_KIND[ext];
    if (!expected) return false;
    return detectBufferKind(buffer) === expected;
};

export const validateUploadedFiles = (req, res, next) => {
    const files: any[] = [];
    if (req.file) files.push(req.file);
    if (Array.isArray(req.files)) files.push(...req.files);
    else if (req.files && typeof req.files === 'object') {
        for (const list of Object.values(req.files) as any[]) {
            if (Array.isArray(list)) files.push(...list);
        }
    }

    for (const file of files) {
        let buffer: Buffer | null = null;
        try {
            if (file.buffer) buffer = file.buffer;
            else if (file.path) {
                const fd = fs.openSync(file.path, 'r');
                try {
                    buffer = Buffer.alloc(16);
                    fs.readSync(fd, buffer, 0, 16, 0);
                } finally {
                    fs.closeSync(fd);
                }
            }
        } catch (_) {
            buffer = null;
        }

        if (!buffer || !validateBufferContent(buffer, file.originalname, file.mimetype)) {
            for (const f of files) {
                if (f.path) {
                    try { fs.unlinkSync(f.path); } catch (_) {}
                }
            }
            return res.status(400).json({ success: false, message: 'Invalid file content or file type' });
        }
    }
    next();
};

export default upload;
