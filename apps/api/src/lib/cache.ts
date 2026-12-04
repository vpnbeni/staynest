import type { Redis } from 'ioredis'
import type { FastifyBaseLogger } from 'fastify'

/**
 * A small cache interface, so services don't depend on Redis directly and tests can use the in-memory version.
 * Values are JSON. Every Redis failure is logged and treated as a miss: a cache outage slows the API, never breaks it.
 */
export interface Cache {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>
  del(...keys: string[]): Promise<void>
  /** Current value of a counter, 0 if missing. Used to version whole groups of keys. */
  version(key: string): Promise<number>
  /** Bumps a counter, which invalidates every key built from it at once. */
  bump(key: string): Promise<void>
}

export async function getOrSet<T>(cache: Cache, key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const hit = await cache.get<T>(key)
  if (hit !== undefined) return hit
  const value = await load()
  if (ttlSeconds > 0 && value !== undefined) await cache.set(key, value, ttlSeconds)
  return value
}

export class RedisCache implements Cache {
  private readonly redis: Redis
  private readonly log: FastifyBaseLogger
  private readonly prefix: string

  constructor(redis: Redis, log: FastifyBaseLogger, prefix = 'cache:') {
    this.redis = redis
    this.log = log
    this.prefix = prefix
  }

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = await this.redis.get(this.prefix + key)
      return raw === null ? undefined : (JSON.parse(raw) as T)
    } catch (error) {
      this.log.warn({ err: error, key }, 'cache get failed')
      return undefined
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(this.prefix + key, JSON.stringify(value), 'EX', ttlSeconds)
    } catch (error) {
      this.log.warn({ err: error, key }, 'cache set failed')
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (!keys.length) return
    try {
      await this.redis.del(...keys.map((k) => this.prefix + k))
    } catch (error) {
      this.log.warn({ err: error, keys }, 'cache delete failed')
    }
  }

  async version(key: string): Promise<number> {
    try {
      return Number(await this.redis.get(this.prefix + key)) || 0
    } catch (error) {
      this.log.warn({ err: error, key }, 'cache version read failed')
      return 0
    }
  }

  async bump(key: string): Promise<void> {
    try {
      await this.redis.incr(this.prefix + key)
    } catch (error) {
      this.log.warn({ err: error, key }, 'cache version bump failed')
    }
  }
}

/** For tests and for running without Redis. */
export class MemoryCache implements Cache {
  private readonly store = new Map<string, { value: string; expiresAt: number }>()

  async get<T>(key: string): Promise<T | undefined> {
    const entry = this.store.get(key)
    if (!entry || entry.expiresAt < Date.now()) return undefined
    return JSON.parse(entry.value) as T
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    this.store.set(key, { value: JSON.stringify(value), expiresAt: Date.now() + ttlSeconds * 1000 })
  }

  async del(...keys: string[]): Promise<void> {
    for (const key of keys) this.store.delete(key)
  }

  async version(key: string): Promise<number> {
    return (await this.get<number>(key)) ?? 0
  }

  async bump(key: string): Promise<void> {
    await this.set(key, (await this.version(key)) + 1, 365 * 24 * 3600)
  }
}
