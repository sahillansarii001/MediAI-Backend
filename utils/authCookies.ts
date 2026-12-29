export const REFRESH_COOKIE = 'mediai_refresh';

const baseOptions = (res?) => {
    const req = res?.req;
    const host = String(req?.headers?.host || '');
    const isLocalhost = host.startsWith('localhost') || host.startsWith('127.0.0.1');
    const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
    const isHttps = Boolean(req?.secure || forwardedProto === 'https');
    const useCrossSiteCookie = isHttps || (process.env.NODE_ENV === 'production' && !isLocalhost);

    return {
        httpOnly: true,
        secure: useCrossSiteCookie,
        sameSite: (useCrossSiteCookie ? 'none' : 'lax') as 'none' | 'lax',
        path: '/api/auth',
    };
};

export const setRefreshCookie = (res, token) => {
    res.cookie(REFRESH_COOKIE, token, {
        ...baseOptions(res),
        maxAge: 30 * 24 * 60 * 60 * 1000,
    });
};

export const clearRefreshCookie = (res) => {
    const opts: Record<string, any> = { ...baseOptions(res) };
    delete opts.maxAge;
    res.clearCookie(REFRESH_COOKIE, opts);
};
