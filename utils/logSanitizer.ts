const SENSITIVE_KEYS = new Set([
    'password', 'currentpassword', 'newpassword', 'confirmpassword',
    'otp', 'adminaccesscode', 'token', 'refreshtoken', 'resettoken',
    'accesstoken', 'idtoken', 'faceembedding', 'authorization', 'cookie',
    'secret', 'apikey', 'key',
    'razorpay_signature', 'razorpay_payment_id', 'razorpay_order_id',
    'razorpaysignature', 'razorpaypaymentid', 'razorpayorderid',
    'signature', 'paymentid', 'orderid',
    'content', 'message', 'messages', 'symptoms', 'medicalhistory',
    'deliveryaddress', 'address', 'phone', 'contactnumber',
    'aadhaar', 'pan', 'cnic', 'dob', 'dateofbirth'
]);

export const maskEmail = (email: unknown): string => {
    const value = String(email || '').trim();
    if (!value) return '';
    const at = value.indexOf('@');
    if (at < 1) return '***';
    const local = value.slice(0, at);
    const domain = value.slice(at + 1);
    return `${local.slice(0, 1)}***@${domain}`;
};

export const redactPath = (url: unknown): string => {
    const pathOnly = String(url || '').split('?')[0];
    return pathOnly
        .replace(/\/[a-f\d]{24}(?=\/|$)/gi, '/:id')
        .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:id');
};

export const redactSensitive = (value: any): any => {
    if (Array.isArray(value)) return value.map(redactSensitive);
    if (!value || typeof value !== 'object') return value;
    if (value instanceof Date) return value.toISOString();

    const result: Record<string, any> = {};
    for (const [key, entry] of Object.entries(value)) {
        const normalized = key.toLowerCase();
        if (normalized === 'email') {
            result[key] = maskEmail(entry);
        } else if (SENSITIVE_KEYS.has(normalized)) {
            result[key] = '[REDACTED]';
        } else {
            result[key] = redactSensitive(entry);
        }
    }
    return result;
};
