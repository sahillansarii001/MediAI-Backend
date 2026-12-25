import MedicineReminder from '../models/MedicineReminder.js';

export const addReminder = async (req, res, next) => {
    try {
        const { medicineName, period, time, instructions, doctorAdvised } = req.body;
        const reminder = await MedicineReminder.create({
            patient: req.user._id,
            medicineName,
            period,
            time,
            instructions,
            doctorAdvised
        });

        res.status(201).json({ success: true, data: reminder });
    } catch (error) {
        next(error);
    }
};

export const getPatientReminders = async (req, res, next) => {
    try {
        const reminders = await MedicineReminder.find({ patient: req.user._id })
            .sort({ createdAt: -1 });
        res.status(200).json({ success: true, data: reminders });
    } catch (error) {
        next(error);
    }
};

export const updateReminder = async (req, res, next) => {
    try {
        const existing = await MedicineReminder.findById(req.params.id);
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Reminder not found' });
        }
        if (String(existing.patient) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: 'Not authorized to update this reminder' });
        }
        const reminder = await MedicineReminder.findByIdAndUpdate(
            req.params.id,
            req.body,
            { new: true, runValidators: true }
        );

        res.status(200).json({ success: true, data: reminder });
    } catch (error) {
        next(error);
    }
};

export const deleteReminder = async (req, res, next) => {
    try {
        const reminder = await MedicineReminder.findById(req.params.id);
        if (!reminder) {
            return res.status(404).json({ success: false, message: 'Reminder not found' });
        }
        if (String(reminder.patient) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: 'Not authorized to delete this reminder' });
        }
        await reminder.deleteOne();

        res.status(200).json({ success: true, data: {} });
    } catch (error) {
        next(error);
    }
};

export const updateReminderStatus = async (req, res, next) => {
    try {
        const { status } = req.body;
        const existing = await MedicineReminder.findById(req.params.id);
        if (!existing) {
            return res.status(404).json({ success: false, message: 'Reminder not found' });
        }
        if (String(existing.patient) !== String(req.user._id)) {
            return res.status(403).json({ success: false, message: 'Not authorized to update this reminder' });
        }
        const reminder = await MedicineReminder.findByIdAndUpdate(
            req.params.id,
            { status },
            { new: true, runValidators: true }
        );

        res.status(200).json({ success: true, data: reminder });
    } catch (error) {
        next(error);
    }
};
