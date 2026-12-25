import { Redis } from 'ioredis';

const KEY_PREFIX = 'mediai:rl:';
const memory = new Map<string, { count: number; expiresAt: number }>();
let redisClient: any = null;
let redisConnecting: Promise<void> | null = null;

const getRedis = () => {
    if (!process.env.REDIS_URL) return null;
    if (!redisClient) {
        redisClient = new Redis(process.env.REDIS_URL, {
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
            lazyConnect: true,
        });
        redisClient.on('error', (err) => {
            console.error('[RateStore] Redis error:', err.message);
        });
    }
    if (redisClient.status !== 'ready' && !redisConnecting) {
        redisConnecting = redisClient.connect()
            .catch((err) => {
                console.error('[RateStore] Redis connect failed, using memory:', err.message);
            })
            .finally(() => {
                redisConnecting = null;
            });
    }
    return redisClient;
};

const INCREMENT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return count
`;

export const incrementCounter = async (key: string, windowMs: number): Promise<number> => {
    const client = getRedis();
    if (client) {
        try {
            if (redisConnecting) await redisConnecting;
            if (client.status === 'ready') {
                const count = await client.eval(INCREMENT_SCRIPT, 1, KEY_PREFIX + key, windowMs);
                return Number(count);
            }
        } catch (err) {
            console.error('[RateStore] Redis increment failed, using memory:', err.message);
        }
    }

    const now = Date.now();
    const record = memory.get(key);
    if (!record || record.expiresAt <= now) {
        memory.set(key, { count: 1, expiresAt: now + windowMs });
        return 1;
    }
    record.count += 1;
    return record.count;
};

export const getCounter = async (key: string): Promise<number> => {
    const client = getRedis();
    if (client) {
        try {
            if (redisConnecting) await redisConnecting;
            if (client.status === 'ready') {
                const value = await client.get(KEY_PREFIX + key);
                return Number(value || 0);
            }
        } catch (err) {
            console.error('[RateStore] Redis read failed, using memory:', err.message);
        }
    }
    const record = memory.get(key);
    if (!record || record.expiresAt <= Date.now()) {
        if (record) memory.delete(key);
        return 0;
    }
    return record.count;
};

export const deleteCounter = async (key: string): Promise<void> => {
    memory.delete(key);
    const client = getRedis();
    if (client) {
        try {
            if (redisConnecting) await redisConnecting;
            if (client.status === 'ready') await client.del(KEY_PREFIX + key);
        } catch (err) {
            console.error('[RateStore] Redis delete failed:', err.message);
        }
    }
};

const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of memory.entries()) {
        if (record.expiresAt <= now) memory.delete(key);
    }
}, 5 * 60 * 1000);
cleanup.unref?.();
