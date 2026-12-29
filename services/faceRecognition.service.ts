import * as faceapi from '@vladmandic/face-api';
import { Canvas, Image, ImageData, loadImage } from 'canvas';
import path from 'path';
import { fileURLToPath } from 'url';
import { verboseLog } from '../utils/logger.js';

faceapi.env.monkeyPatch({ Canvas, Image, ImageData } as any);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const parentDir = path.join(__dirname, '..');
const projectRoot = path.basename(parentDir) === 'dist' ? path.join(parentDir, '..') : parentDir;
const modelsPath = path.join(projectRoot, 'face-models');

let modelsLoaded = false;
let initPromise: Promise<void> | null = null;

/**
 * Initializes the face-api models (deduplicated across concurrent calls)
 */
export async function initFaceRecognition() {
    if (modelsLoaded) return;
    if (initPromise) return initPromise;

    initPromise = (async () => {
        try {
            verboseLog('Loading face recognition models...');
            await Promise.all([
                faceapi.nets.ssdMobilenetv1.loadFromDisk(modelsPath),
                faceapi.nets.faceLandmark68Net.loadFromDisk(modelsPath),
                faceapi.nets.faceRecognitionNet.loadFromDisk(modelsPath),
            ]);
            modelsLoaded = true;
            verboseLog('Face recognition models loaded successfully.');
        } catch (error) {
            console.error('Error loading face-api models:', error);
        } finally {
            initPromise = null;
        }
    })();

    return initPromise;
}

/**
 * Extracts a 128-dimensional face embedding from an image buffer
 * @param {Buffer} imageBuffer
 * @returns {Array<number>|null} The embedding array or null if no face found
 */
export async function getFaceEmbedding(imageBuffer) {
    if (!modelsLoaded) {
        await initFaceRecognition();
    }
    try {
        const img = await loadImage(imageBuffer);
        
        // Downscale large images to keep CPU inference fast.
        const MAX_DIM = 320;
        const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));

        const canvas = new Canvas(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        const detection = await faceapi
            .detectSingleFace(canvas as any, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35, maxResults: 1 }))
            .withFaceLandmarks()
            .withFaceDescriptor();

        if (!detection) return null;

        return Array.from(detection.descriptor);
    } catch (error) {
        console.error('Error processing image for face recognition:', error);
        return null;
    }
}

/**
 * Calculates cosine similarity between two vectors
 * @param {Array<number>} vecA 
 * @param {Array<number>} vecB 
 * @returns {number} similarity score (between -1 and 1, higher is better)
 */
export function cosineSimilarity(vecA, vecB) {
    if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
    
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;
    
    for (let i = 0; i < vecA.length; i++) {
        dotProduct += vecA[i] * vecB[i];
        normA += vecA[i] * vecA[i];
        normB += vecB[i] * vecB[i];
    }
    
    if (normA === 0 || normB === 0) return 0;
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}
