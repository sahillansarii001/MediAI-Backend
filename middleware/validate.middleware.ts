import type { ZodTypeAny } from 'zod';

export const validateBody = (schema: ZodTypeAny) => (req, res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
        const issue = result.error.issues[0];
        const field = issue?.path?.length ? issue.path.join('.') : '';
        const message = issue?.message || 'Invalid request body';
        return res.status(400).json({
            success: false,
            message: field ? `${field}: ${message}` : message,
        });
    }
    req.body = result.data;
    next();
};
