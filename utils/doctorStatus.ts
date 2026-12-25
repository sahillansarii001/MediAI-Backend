import Chat from '../models/Chat.js';

export const computeDoctorStatus = async (doctor) => {
    if (!doctor) return 'available';

    const activeChat = await Chat.findOne({ doctor: doctor._id, status: 'active' });
    if (activeChat) {
        return 'busy';
    }

    if (doctor.onlineStatus === 'break' && doctor.breakExpiresAt) {
        if (new Date() > new Date(doctor.breakExpiresAt)) {
            doctor.onlineStatus = 'available';
            doctor.breakExpiresAt = undefined;
            await doctor.save({ validateBeforeSave: false });
        } else {
            return 'break';
        }
    }

    if (doctor.dailyBreak?.enabled) {
        const currentTime = new Date().toTimeString().slice(0, 5);
        const { startTime, endTime } = doctor.dailyBreak;

        if (startTime && endTime) {
            const inSameDayBreak = startTime <= endTime && currentTime >= startTime && currentTime <= endTime;
            const inOvernightBreak = startTime > endTime && (currentTime >= startTime || currentTime <= endTime);
            if (inSameDayBreak || inOvernightBreak) {
                return 'break';
            }
        }
    }

    if (doctor.onlineStatus === 'break') {
        return 'break';
    }

    return doctor.onlineStatus || 'available';
};
