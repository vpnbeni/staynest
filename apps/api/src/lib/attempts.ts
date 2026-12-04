import type { Redis } from 'ioredis'
import type { FastifyBaseLogger } from 'fastify'

/**
 * Counts events per key in a fixed window, e.g. failed logins per email. The route rate limits work per IP; this
 * catches one account being attacked from many IPs. Fails open (logs and allows) if Redis is unavailable.
 */
export interface AttemptCounter {
  count(key: string): Promise<number>
  /** Adds one and returns the new count. The window starts at the first event. */
  add(key: string, windowSeconds: number): Promise<number>
  reset(key: string): Promise<void>
}

export class RedisAttemptCounter implements AttemptCounter {
  private readonly redis: Redis
  private readonly log: FastifyBaseLogger

  constructor(redis: Redis, log: FastifyBaseLogger) {
    this.redis = redis
    this.log = log
  }

  async count(key: string): Promise<number> {
    try {
      return Number(await this.redis.get(`attempts:${key}`)) || 0
    } catch (error) {
      this.log.warn({ err: error }, 'attempt counter read failed')
      return 0
    }
  }

  async add(key: string, windowSeconds: number): Promise<number> {
    try {
      const [[, count]] = (await this.redis.multi().incr(`attempts:${key}`).expire(`attempts:${key}`, windowSeconds, 'NX').exec()) as [
        [Error | null, number],
      ]
      return count
    } catch (error) {
      this.log.warn({ err: error }, 'attempt counter write failed')
      return 0
    }
  }

  async reset(key: string): Promise<void> {
    try {
      await this.redis.del(`attempts:${key}`)
    } catch (error) {
      this.log.warn({ err: error }, 'attempt counter reset failed')
    }
  }
}

export class MemoryAttemptCounter implements AttemptCounter {
  private readonly store = new Map<string, { count: number; expiresAt: number }>()
  private readonly now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  async count(key: string): Promise<number> {
    const entry = this.store.get(key)
    return entry && entry.expiresAt > this.now() ? entry.count : 0
  }

  async add(key: string, windowSeconds: number): Promise<number> {
    const entry = this.store.get(key)
    const next = entry && entry.expiresAt > this.now() ? { ...entry, count: entry.count + 1 } : { count: 1, expiresAt: this.now() + windowSeconds * 1000 }
    this.store.set(key, next)
    return next.count
  }

  async reset(key: string): Promise<void> {
    this.store.delete(key)
  }
}
