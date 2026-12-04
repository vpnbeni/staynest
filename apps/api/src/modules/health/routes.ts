import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'

export type HealthChecks = Record<string, () => Promise<unknown>>

const status = z.object({ status: z.enum(['ok', 'unavailable']), checks: z.record(z.string(), z.enum(['ok', 'failed'])).optional() })

/**
 * /healthz: the process is alive (the load balancer restarts it if not).
 * /readyz: its dependencies answer (the load balancer stops sending traffic if not). Not rate limited.
 */
export const healthRoutes: FastifyPluginAsyncZod<{ checks: HealthChecks }> = async (app, { checks }) => {
  app.get('/healthz', { config: { rateLimit: false }, schema: { tags: ['ops'], response: { 200: status } } }, async () => ({
    status: 'ok' as const,
  }))

  app.get(
    '/readyz',
    { config: { rateLimit: false }, schema: { tags: ['ops'], response: { 200: status, 503: status } } },
    async (req, reply) => {
      const results = await Promise.all(
        Object.entries(checks).map(async ([name, check]) => {
          try {
            await Promise.race([check(), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000))])
            return [name, 'ok'] as const
          } catch (error) {
            req.log.warn({ err: error, check: name }, 'readiness check failed')
            return [name, 'failed'] as const
          }
        }),
      )
      const healthy = results.every(([, result]) => result === 'ok')
      return reply.code(healthy ? 200 : 503).send({ status: healthy ? 'ok' : 'unavailable', checks: Object.fromEntries(results) })
    },
  )
}
