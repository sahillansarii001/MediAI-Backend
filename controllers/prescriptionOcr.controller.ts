import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { getAIProviderConfig } from '../utils/aiClient.js';
import { verboseLog } from '../utils/logger.js';

export const prescriptionOcr = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'No prescription image uploaded' });
        }

        const filePath = path.join(process.cwd(), 'uploads', req.file.filename);
        const fileBuffer = fs.readFileSync(filePath);
        
        // 1. Image Quality Validation (Allow reasonable mobile photos and crops)
        const metadata = await sharp(fileBuffer).metadata();
        if ((metadata.width && metadata.width < 100) || (metadata.height && metadata.height < 100)) {
            throw new Error("QUALITY_LOW_RESOLUTION");
        }

        const stats = await sharp(fileBuffer).stats();
        const brightness = stats.channels[0]?.mean ?? 50;
        if (brightness < 10) {
            throw new Error("QUALITY_TOO_DARK");
        }

        // 2. Fast Image Preprocessing (Orientation, compact 1200px resize, gentle contrast, fast JPEG)
        const processedImageBuffer = await sharp(fileBuffer)
            .rotate() // Auto-orient based on EXIF
            .resize({ width: 1200, withoutEnlargement: true })
            .normalize()
            .jpeg({ quality: 78 })
            .toBuffer();

        const base64Image = processedImageBuffer.toString('base64');
        const mimeType = 'image/jpeg';

        let extracted;
        const SYSTEM_PROMPT = 'You are an advanced medical parsing AI. Return ONLY a valid JSON object strictly matching this structure:\n{\n  "doctor": "Extracted Doctor Name or null",\n  "medicines": [\n    {\n      "name": "Medicine Name",\n      "dosage": "Dosage (e.g., 500mg, 1 tablet)",\n      "frequency": "Frequency (e.g., Twice daily, TDS)",\n      "duration": "Duration (e.g., 5 days)",\n      "uncertain": false\n    }\n  ],\n  "confidence": 95\n}\n\nThe "uncertain" field should be a boolean set to true ONLY if you are not very sure about the extraction (due to messy handwriting, unusual spelling, or poor image quality).';

        const activeAI = getAIProviderConfig();

        const parseJsonFromResponse = (content) => {
            if (!content) return null;
            const cleaned = content.trim().replace(/^```json\s*/, '').replace(/```\s*$/, '').trim();
            return JSON.parse(cleaned);
        };

        // 3. Direct single-pass Vision AI extraction (avoids slow 4s+ Tesseract cold-start/timeout)
        const visionUserContent = [
            { type: 'text', text: 'Extract doctor and medicines from this prescription. Remember to flag uncertain items.' },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Image}` } }
        ];

        const visionMessages: any[] = [
            { role: 'system', content: SYSTEM_PROMPT + '\nYou are analyzing the actual prescription image. Pay close attention to messy handwriting. Use your vision capabilities to accurately identify printed or handwritten medicine names.' },
            { role: 'user', content: visionUserContent }
        ];

        try {
            const response = await activeAI.client.chat.completions.create(
                {
                    model: activeAI.model,
                    messages: visionMessages,
                    response_format: { type: 'json_object' },
                    max_tokens: 1024,
                    temperature: 0.1
                },
                { timeout: 15000 }
            );
            extracted = parseJsonFromResponse(response.choices[0].message.content);
        } catch (visionError) {
            console.warn(`Vision AI on primary model (${activeAI.model}) failed:`, visionError.message || visionError);
            try {
                const fallbackModel = activeAI.fallbackModel || 'gemini-3.8-flash';
                verboseLog(`Retrying Vision AI with fallback model: ${fallbackModel}...`);
                const response = await activeAI.client.chat.completions.create(
                    {
                        model: fallbackModel,
                        messages: visionMessages,
                        response_format: { type: 'json_object' },
                        max_tokens: 1024,
                        temperature: 0.1
                    },
                    { timeout: 15000 }
                );
                extracted = parseJsonFromResponse(response.choices[0].message.content);
            } catch (fallbackVisionError) {
                const alternateModel = activeAI.provider === 'Google Gemini' ? 'qwen/qwen3.8-27b' : 'gemini-3.5-flash-lite';
                const altAI = getAIProviderConfig(alternateModel);
                verboseLog(`Retrying Vision AI with alternate provider: ${altAI.provider} (${altAI.model})...`);
                const response = await altAI.client.chat.completions.create(
                    {
                        model: altAI.model,
                        messages: visionMessages,
                        response_format: { type: 'json_object' },
                        max_tokens: 1024,
                        temperature: 0.1
                    },
                    { timeout: 15000 }
                );
                extracted = parseJsonFromResponse(response.choices[0].message.content);
            }
        }

        // Clean up uploaded file
        fs.unlink(filePath, (err) => {
            if (err) console.error('Failed to delete temp OCR file:', err.message);
        });

        res.status(200).json({
            success: true,
            data: extracted
        });

    } catch (error) {
        console.error('Prescription OCR Error:', error.message || error);

        // Clean up file on error
        if (req.file) {
            const filePath = path.join(process.cwd(), 'uploads', req.file.filename);
            fs.unlink(filePath, () => {});
        }

        let errorMessage = error.message || 'Failed to process prescription image';
        if (error.message === 'QUALITY_LOW_RESOLUTION') {
            errorMessage = 'Image resolution is too low. Please upload a clearer, higher-quality image of the prescription.';
        } else if (error.message === 'QUALITY_TOO_DARK') {
            errorMessage = 'Image is too dark. Please take a photo in a well-lit environment.';
        }

        res.status(400).json({
            success: false,
            message: errorMessage
        });
    }
};
