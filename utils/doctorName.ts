export const formatDoctorName = (name?: string, fallback = 'Doctor'): string => {
    const trimmed = String(name || '').trim();
    if (!trimmed || /^doctor$/i.test(trimmed)) return fallback;
    const stripped = trimmed.replace(/^dr(?:\.\s*|\s+)/i, '').trim();
    return stripped ? `Dr. ${stripped}` : fallback;
};
