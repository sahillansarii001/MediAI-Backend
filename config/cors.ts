const PRODUCTION_ORIGINS = [
    'https://medi-ai-frontend.vercel.app',
    process.env.FRONTEND_URL
].filter(Boolean) as string[];

const DEV_LOCAL_ORIGINS = [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:3002',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001',
    'http://127.0.0.1:3002'
];

const LOCALHOST_ORIGIN_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export const isAllowedOrigin = (origin?: string): boolean => {
    if (!origin) return true;
    const configuredFrontend = process.env.FRONTEND_URL;
    if (configuredFrontend && origin === configuredFrontend) return true;
    if (PRODUCTION_ORIGINS.includes(origin)) return true;
    if (process.env.NODE_ENV !== 'production') {
        if (DEV_LOCAL_ORIGINS.includes(origin) || LOCALHOST_ORIGIN_PATTERN.test(origin)) {
            return true;
        }
    }
    return false;
};

export const corsOriginHandler = (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
) => {
    if (isAllowedOrigin(origin)) {
        callback(null, true);
        return;
    }
    callback(null, false);
};
