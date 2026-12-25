import { z } from 'zod';

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, 'Must be a valid id');
const timeHHMM = z.string().regex(/^\d{2}:\d{2}$/, 'Time must use HH:mm');
const optionalString = z.string().optional();
const nonEmpty = (label: string) => z.string().trim().min(1, `${label} is required`);

export const loginSchema = z.object({
    email: z.string().trim().email('Valid email is required'),
    password: z.string().min(1, 'Password is required'),
    role: z.enum(['patient', 'doctor', 'admin', 'super_admin']).optional(),
    adminAccessCode: z.string().optional(),
});

export const forgotPasswordSchema = z.object({
    email: z.string().trim().email('Valid email is required'),
});

export const resetPasswordSchema = z.object({
    password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const changePasswordSchema = z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(6, 'New password must be at least 6 characters'),
});

export const appointmentCreateSchema = z.object({
    doctor: objectId,
    date: z.union([z.string().min(1), z.date()]),
    time: timeHHMM,
    consultationType: z.enum(['online', 'offline', 'chat']).optional(),
    reason: z.string().optional(),
});

export const appointmentUpdateSchema = z.object({
    date: z.union([z.string().min(1), z.date()]).optional(),
    time: timeHHMM.optional(),
    consultationType: z.enum(['online', 'offline', 'chat']).optional(),
    reason: z.string().optional(),
    status: z.string().optional(),
});

export const medicineStockAddSchema = z.object({
    name: nonEmpty('Name'),
    genericName: optionalString,
    category: z.enum(['tablet', 'capsule', 'syrup', 'injection', 'cream', 'drops', 'inhaler', 'other']).optional(),
    mg: optionalString,
    price: z.coerce.number().min(0, 'Price cannot be negative'),
    quantity: z.coerce.number().int('Quantity must be a whole number').min(0, 'Quantity cannot be negative'),
    unit: z.enum(['strip', 'bottle', 'tube', 'vial', 'box', 'piece']).optional(),
    expiryDate: z.union([z.string(), z.date()]).optional(),
    lowStockThreshold: z.coerce.number().int().min(0).optional(),
    discount: z.coerce.number().min(0).max(100, 'Discount must be 0 to 100').optional(),
    description: optionalString,
    isActive: z.boolean().optional(),
});

export const medicineStockUpdateSchema = medicineStockAddSchema.partial();

export const medicineStockAdjustSchema = z.object({
    type: z.enum(['add', 'subtract', 'set']),
    adjustment: z.coerce.number().int('Adjustment must be a whole number').min(0, 'Adjustment cannot be negative'),
});

export const ambulanceCreateSchema = z.object({
    numberPlate: nonEmpty('Number plate'),
    driverName: nonEmpty('Driver name'),
    phoneNumber: nonEmpty('Phone number'),
    drivingLicense: nonEmpty('Driving license'),
    status: z.enum(['available', 'on_duty', 'maintenance']).optional(),
    shift: z.enum(['morning', 'night', 'both']).optional(),
    region: optionalString,
});

export const ambulanceUpdateSchema = ambulanceCreateSchema.partial();

export const medicineOrderCreateSchema = z.object({
    items: z.array(z.object({
        medicineId: z.string().optional(),
        medicineName: optionalString,
        quantity: z.coerce.number().int('Quantity must be a whole number').positive('Quantity must be greater than zero'),
    })).min(1, 'No items in order'),
    deliveryAddress: z.string().optional(),
    prescriptionUrl: z.string().optional(),
});

export const orderStatusSchema = z.object({
    status: z.enum(['pending', 'confirmed', 'out_for_delivery', 'delivered', 'cancelled']),
});

export const reminderCreateSchema = z.object({
    medicineName: nonEmpty('Medicine name'),
    period: z.string().trim().min(1, 'Period is required'),
    time: z.string().min(1, 'Time is required'),
    instructions: optionalString,
    doctorAdvised: z.boolean().optional(),
});

export const reminderUpdateSchema = reminderCreateSchema.partial();

export const reminderStatusSchema = z.object({
    status: z.enum(['pending', 'taken', 'skipped', 'snoozed']),
});

export const supportTicketCreateSchema = z.object({
    title: nonEmpty('Title'),
    category: nonEmpty('Category'),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    message: nonEmpty('Message'),
});

export const supportTicketUpdateSchema = z.object({
    status: z.enum(['pending', 'in-progress', 'resolved']).optional(),
    adminReply: z.string().optional(),
});

export const transactionCreateSchema = z.object({
    patient: objectId,
    doctor: z.string().optional(),
    appointment: z.string().optional(),
    medicineOrder: z.string().optional(),
    amount: z.coerce.number().min(0),
    currency: z.string().optional(),
    status: z.enum(['pending', 'completed', 'failed', 'refunded']).optional(),
    paymentMethod: z.enum(['credit_card', 'paypal', 'bank_transfer', 'insurance']).optional(),
    transactionType: z.enum(['consultation', 'lab_test', 'prescription', 'subscription', 'pharmacy']).optional(),
});

export const transactionStatusSchema = z.object({
    status: z.enum(['pending', 'completed', 'failed', 'refunded']),
});

export const reportEditSchema = z.object({
    title: z.string().optional(),
    summary: z.string().optional(),
    prescription: z.string().optional(),
    content: z.string().optional(),
    assessment: z.string().optional(),
    plan: z.string().optional(),
    prescriptionImage: z.string().optional(),
    reportUploads: z.array(z.string()).optional(),
});

export const reportStatusSchema = z.object({
    status: z.enum(['Draft by AI', 'Under Doctor Review', 'Edited', 'Approved', 'Sent to Patient']),
});

export const emergencyStatusSchema = z.object({
    status: z.enum(['pending', 'assigned', 'dispatched', 'resolved']),
});

export const emergencyCreateSchema = z.object({
    symptoms: z.string().optional(),
    riskLevel: z.string().optional(),
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    guestName: optionalString,
    guestPhone: optionalString,
});

export const emergencyVisitSchema = z.object({
    symptoms: nonEmpty('Symptoms'),
    riskLevel: z.enum(['Low', 'Medium', 'High', 'Critical']),
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    guestName: optionalString,
    guestPhone: optionalString,
});

export const vitalsSchema = z.object({
    heartRate: z.coerce.number().min(0).max(400).optional(),
    systolicBP: z.coerce.number().min(0).max(400).optional(),
    diastolicBP: z.coerce.number().min(0).max(400).optional(),
    temperature: z.coerce.number().min(0).max(200).optional(),
    oxygenLevel: z.coerce.number().min(0).max(100).optional(),
    weight: z.coerce.number().min(0).max(1000).optional(),
    bloodSugar: z.coerce.number().min(0).max(2000).optional(),
    source: z.enum(['manual', 'smartwatch', 'doctor']).optional(),
    recordedAt: z.union([z.string(), z.date()]).optional(),
});

export const adminUserSchema = z.object({
    fullName: nonEmpty('Full name'),
    email: z.string().trim().email('Valid email is required'),
    password: z.string().min(6, 'Password must be at least 6 characters').optional(),
    confirmPassword: z.string().optional(),
    phone: optionalString,
    age: z.coerce.number().int().min(0).max(130).optional(),
    sex: z.enum(['male', 'female', 'other']).optional(),
    bloodGroup: optionalString,
    allergies: z.array(z.string()).optional(),
    currentMedications: z.array(z.string()).optional(),
    previousDiseaseHistory: z.array(z.string()).optional(),
    familyDiseaseHistory: z.array(z.string()).optional(),
    emergencyContact: z.any().optional(),
    accountStatus: z.enum(['active', 'suspended']).optional(),
    mustChangePassword: z.boolean().optional(),
}).passthrough();
