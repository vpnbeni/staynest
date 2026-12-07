import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyBaseLogger, type FastifyServerOptions } from 'fastify'
import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import sensible from '@fastify/sensible'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import { jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod'
import type { Redis } from 'ioredis'
import type { Env } from './config/env'
import type { AttemptCounter } from './lib/attempts'
import type { Cache } from './lib/cache'
import type { Jobs } from './jobs/producer'
import authPlugin from './plugins/auth'
import { registerErrorHandler } from './plugins/errorHandler'
import type { AuthRepository } from './modules/auth/repository'
import type { BookingsRepository } from './modules/bookings/repository'
import { bookingRoutes } from './modules/bookings/routes'
import { BookingsService } from './modules/bookings/service'
import { authRoutes } from './modules/auth/routes'
import { AuthService } from './modules/auth/service'
import { healthRoutes, type HealthChecks } from './modules/health/routes'
import type { ListingsRepository } from './modules/listings/repository'
import { listingRoutes } from './modules/listings/routes'
import { ListingsService } from './modules/listings/service'
import type { WishlistRepository } from './modules/wishlist/repository'
import { wishlistRoutes } from './modules/wishlist/routes'
import { WishlistService } from './modules/wishlist/service'

/** Everything the app talks to. server.ts wires the real ones; tests pass fakes. */
export interface AppDeps {
  listings: ListingsRepository
  /** A cache, or a factory that gets the app's logger (so cache failures are logged with the request logs). */
  cache: Cache | ((log: FastifyBaseLogger) => Cache)
  auth: AuthRepository
  bookings: BookingsRepository
  wishlist: WishlistRepository
  /** Background work for the worker process (emails, hold expiry). */
  jobs: Jobs
  /** Per-account counters (failed logins). A factory gets the app logger. */
  attempts: AttemptCounter | ((log: FastifyBaseLogger) => AttemptCounter)
  /** Shared rate-limit counters. Without it limits are per process, which is only right for one instance. */
  rateLimitRedis?: Redis
  healthChecks?: HealthChecks
  now?: () => Date
}

type AppEnv = Pick<
  Env,
  | 'NODE_ENV'
  | 'LOG_LEVEL'
  | 'CORS_ORIGINS'
  | 'TRUST_PROXY_HOPS'
  | 'RATE_LIMIT_MAX'
  | 'RATE_LIMIT_WINDOW'
  | 'CACHE_TTL_LISTING_SECONDS'
  | 'CACHE_TTL_SEARCH_SECONDS'
  | 'JWT_ACCESS_SECRET'
  | 'ACCESS_TOKEN_TTL_SECONDS'
  | 'REFRESH_TOKEN_TTL_DAYS'
  | 'OTP_SECRET'
  | 'COOKIE_SECURE'
  | 'BOOKING_REQUIRES_PAYMENT'
  | 'BOOKING_HOLD_MINUTES'
> &
  Partial<Pick<Env, 'AUTH_SKIP_EMAIL_VERIFICATION'>>

function loggerOptions(env: AppEnv): FastifyServerOptions['logger'] {
  if (env.NODE_ENV === 'test') return false
  return {
    level: env.LOG_LEVEL,
    // Never log credentials, even by accident.
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } } } : {}),
  }
}

export async function buildApp(env: AppEnv, deps: AppDeps) {
  const app = Fastify({
    logger: loggerOptions(env),
    // Trust X-Forwarded-For only from the configured number of proxies, so clients can't spoof their IP.
    trustProxy: env.TRUST_PROXY_HOPS > 0 ? (_address: string, hop: number) => hop < env.TRUST_PROXY_HOPS : false,
    bodyLimit: 100 * 1024,
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
    routerOptions: { ignoreTrailingSlash: true },
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  registerErrorHandler(app)

  // Lets clients and logs correlate one request end to end.
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id)
  })

  await app.register(sensible)
  // The API only returns JSON, so the HTML-oriented CSP is off (it would also block the /docs page).
  await app.register(helmet, { contentSecurityPolicy: false })
  await app.register(cors, {
    origin: env.CORS_ORIGINS,
    credentials: true, // auth cookies, from Phase 3
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  })
  await app.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX,
    timeWindow: env.RATE_LIMIT_WINDOW,
    redis: deps.rateLimitRedis,
    nameSpace: 'rl:global:',
    skipOnError: true, // if Redis is down, serve traffic rather than fail every request
  })

  await app.register(cookie)
  await app.register(authPlugin, { secret: env.JWT_ACCESS_SECRET, ttlSeconds: env.ACCESS_TOKEN_TTL_SECONDS })

  if (env.NODE_ENV !== 'production') {
    await app.register(swagger, {
      openapi: {
        info: { title: 'StayNest API', version: '1.0.0' },
        components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      },
      transform: jsonSchemaTransform,
    })
    await app.register(swaggerUi, { routePrefix: '/docs' })
  }

  const cache = typeof deps.cache === 'function' ? deps.cache(app.log) : deps.cache
  const attempts = typeof deps.attempts === 'function' ? deps.attempts(app.log) : deps.attempts
  const listingsService = new ListingsService(deps.listings, cache, {
    listingTtlSeconds: env.CACHE_TTL_LISTING_SECONDS,
    searchTtlSeconds: env.CACHE_TTL_SEARCH_SECONDS,
    now: deps.now,
  })

  const authService = new AuthService(
    {
      repo: deps.auth,
      jobs: deps.jobs,
      attempts,
      signer: { sign: (claims) => app.jwt.sign(claims) },
      log: app.log,
    },
    {
      otpSecret: env.OTP_SECRET,
      accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      skipEmailVerification: env.AUTH_SKIP_EMAIL_VERIFICATION,
      now: deps.now,
    },
  )

  const bookingsService = new BookingsService(
    { repo: deps.bookings, jobs: deps.jobs, cache, attempts, log: app.log },
    { requiresPayment: env.BOOKING_REQUIRES_PAYMENT, holdMinutes: env.BOOKING_HOLD_MINUTES, now: deps.now },
  )
  const wishlistService = new WishlistService(deps.wishlist, deps.listings, deps.now)

  await app.register(healthRoutes, { checks: deps.healthChecks ?? {} })
  await app.register(
    async (v1) => {
      await v1.register(listingRoutes, { service: listingsService })
      await v1.register(authRoutes, {
        service: authService,
        // Secure cookies unless explicitly turned off (local http); always on in production.
        cookieSecure: env.NODE_ENV === 'production' || env.COOKIE_SECURE !== false,
        allowedOrigins: env.CORS_ORIGINS,
      })
      await v1.register(bookingRoutes, { service: bookingsService })
      await v1.register(wishlistRoutes, { service: wishlistService })
    },
    { prefix: '/v1' },
  )

  return app
}

export type App = Awaited<ReturnType<typeof buildApp>>
