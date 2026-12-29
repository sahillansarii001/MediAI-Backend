import mongoose from 'mongoose';
import { verboseLog } from '../utils/logger.js';

const connectDatabase = async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI);
        verboseLog('MongoDB Connected');
    } catch (error) {
        console.error(`Error connecting to MongoDB: ${error?.name || 'ConnectionError'}`);
        process.exit(1);
    }
};

export default connectDatabase;
