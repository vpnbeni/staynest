import type { FastifyError, FastifyInstance } from 'fastify'
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod'
import type { ErrorDto } from '@staynest/shared'
import { AppError } from '../lib/errors'

/** Every error leaves the API as { error: { code, message, details? } }. Unexpected errors are logged, never echoed. */
export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err: FastifyError | AppError, req, reply) => {
    const send = (status: number, body: ErrorDto['error']) => reply.code(status).send({ error: body })

    if (err instanceof AppError) {
      return send(err.statusCode, { code: err.code, message: err.message, details: err.details })
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return send(400, {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are missing or invalid.',
        details: err.validation.map((issue) => ({
          in: err.validationContext,
          field: issue.instancePath.replace(/^\//, '').replaceAll('/', '.'),
          message: issue.message,
        })),
      })
    }
    if (isResponseSerializationError(err)) {
      req.log.error({ err, issues: err.cause.issues }, 'response did not match its schema')
      return send(500, { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side.' })
    }

    const status = err.statusCode ?? 500
    if (status === 429) {
      return send(429, { code: 'RATE_LIMITED', message: err.message || 'Too many requests. Slow down and try again shortly.' })
    }
    if (status < 500) {
      // Fastify's own client errors: bad JSON, body too large, unsupported media type...
      return send(status, { code: err.code ?? 'BAD_REQUEST', message: err.message })
    }

    req.log.error({ err }, 'unhandled error')
    return send(500, { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side.' })
  })

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: `No route for ${req.method} ${req.url.split('?')[0]}` } }),
  )
}
