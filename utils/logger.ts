export const isVerboseLogging = () => process.env.LOG_VERBOSE === 'true';

export const verboseLog = (...args: unknown[]) => {
    if (isVerboseLogging()) {
        console.log(...args);
    }
};
