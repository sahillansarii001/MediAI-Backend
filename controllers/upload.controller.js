import fs from 'fs';
import cloudinary from '../config/cloudinary.js';
import { createAuditLog } from '../utils/auditLogger.js';

export const uploadMedia = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }
    const filePath = req.file.path;
    let fileUrl;
    if (process.env.CLOUDINARY_CLOUD_NAME) {
      const uploadResult = await cloudinary.uploader.upload(filePath, {
        folder: 'health_app_media'
      });
      try { fs.unlinkSync(filePath); } catch (_) {}
      fileUrl = uploadResult.secure_url;
    } else {
      // Local development fallback when Cloudinary is not configured.
      fileUrl = `/uploads/${req.file.filename}`;
    }

    await createAuditLog({
      action: 'upload_media',
      req,
      target: 'Media Upload',
      details: { url: fileUrl }
    });
    return res.status(201).json({ success: true, data: { url: fileUrl } });
  } catch (error) {
    next(error);
  }
};

export const uploadSymptomImage = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image uploaded' });
    }
    const filePath = req.file.path;
    let fileUrl;
    let publicId;
    if (process.env.CLOUDINARY_CLOUD_NAME) {
      const uploadResult = await cloudinary.uploader.upload(filePath, {
        folder: 'health_app_symptom_images',
        resource_type: 'image',
        quality: 'auto',
        fetch_format: 'auto'
      });
      try { fs.unlinkSync(filePath); } catch (_) {}
      fileUrl = uploadResult.secure_url;
      publicId = uploadResult.public_id;
    } else {
      fileUrl = `/uploads/${req.file.filename}`;
      publicId = req.file.filename;
    }

    await createAuditLog({
      action: 'upload_symptom_image',
      req,
      target: 'Symptom Image',
      details: { url: fileUrl }
    });
    return res.status(201).json({
      success: true,
      data: { url: fileUrl, publicId }
    });
  } catch (error) {
    next(error);
  }
};
