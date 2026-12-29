export const errorHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);

    console.error('Error in middleware:', err?.name, err?.message);

    let statusCode = 500;
    let message = 'Internal server error';

    if (err?.name === 'CastError') {
        statusCode = 404;
        message = 'Resource not found';
    } else if (err?.code === 11000) {
        statusCode = 400;
        message = 'Duplicate field value entered';
    } else if (err?.name === 'ValidationError') {
        statusCode = 400;
        message = Object.values(err.errors || {}).map((val: any) => val.message).join(', ') || 'Validation failed';
    } else if (err?.name === 'MulterError') {
        statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        message = err.code === 'LIMIT_FILE_SIZE'
            ? 'File is too large. Maximum size is 10 MB.'
            : 'Invalid file upload';
    } else if (err?.type === 'entity.too.large') {
        statusCode = 413;
        message = 'Request body is too large';
    } else if (err instanceof SyntaxError && (err as any).status === 400) {
        statusCode = 400;
        message = 'Invalid JSON body';
    } else if (err?.status === 400 || err?.statusCode === 400) {
        statusCode = 400;
        message = err.message || 'Bad request';
    } else if (err?.status === 404 || err?.statusCode === 404) {
        statusCode = 404;
        message = err.message || 'Not found';
    } else if (err?.statusCode === 401 || err?.statusCode === 403 || err?.statusCode === 502 || err?.statusCode === 503) {
        statusCode = err.statusCode;
        message = err.message || 'Service unavailable';
    }

    res.status(statusCode).json({
        success: false,
        message
    });
};
