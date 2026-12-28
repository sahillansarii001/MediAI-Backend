export const REFRESH_COOKIE = 'mediai_refresh';

const baseOptions = () => {
    const isProd = process.env.NODE_ENV === 'production';
    return {
        httpOnly: true,
        secure: isProd,
        sameSite: (isProd ? 'none' : 'lax') as 'none' | 'lax',
        path: '/api/auth',
    };
};

export const setRefreshCookie = (res, token) => {
    res.cookie(REFRESH_COOKIE, token, {
        ...baseOptions(),
        maxAge: 30 * 24 * 60 * 60 * 1000,
    });
};

export const clearRefreshCookie = (res) => {
    const opts: Record<string, any> = { ...baseOptions() };
    delete opts.maxAge;
    res.clearCookie(REFRESH_COOKIE, opts);
};
