import mongoose from 'mongoose';

const appointmentLockSchema = new mongoose.Schema({
    _id: { type: String },
    createdAt: { type: Date, default: Date.now, expires: 120 }
});

const AppointmentLock: any = mongoose.model('AppointmentLock', appointmentLockSchema);

export const acquireSlotLock = async (key: string): Promise<boolean> => {
    try {
        await AppointmentLock.create({ _id: key });
        return true;
    } catch (error: any) {
        if (error?.code === 11000) return false;
        throw error;
    }
};

export const releaseSlotLock = async (key: string): Promise<void> => {
    try {
        await AppointmentLock.deleteOne({ _id: key });
    } catch (error) {
        console.error('[AppointmentLock] release failed:', error.message);
    }
};

export default AppointmentLock;
