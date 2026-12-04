import fp from 'fastify-plugin'
import jwt from '@fastify/jwt'
import type { FastifyRequest } from 'fastify'
import { AppError } from '../lib/errors'

export interface AccessClaims {
  sub: string
  role: 'guest' | 'host' | 'admin'
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AccessClaims
    user: AccessClaims
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    /** preHandler: requires a valid access token (Authorization: Bearer ...) and sets request.user. */
    authenticate: (req: FastifyRequest) => Promise<void>
  }
}

const ISSUER = 'staynest-api'
const AUDIENCE = 'staynest-web'

/**
 * Short-lived HS256 access tokens. They are not stored or revocable; that is what the 15-minute lifetime is for.
 * Revocation happens at refresh time. Moving to RS256/KMS later only changes this file.
 */
export default fp<{ secret: string; ttlSeconds: number }>(async (app, opts) => {
  await app.register(jwt, {
    secret: opts.secret,
    sign: { algorithm: 'HS256', iss: ISSUER, aud: AUDIENCE, expiresIn: `${opts.ttlSeconds}s` },
    verify: { algorithms: ['HS256'], allowedIss: ISSUER, allowedAud: AUDIENCE },
  })

  app.decorate('authenticate', async (req: FastifyRequest) => {
    try {
      await req.jwtVerify()
    } catch (error) {
      const code = (error as { code?: string }).code
      if (code === 'FST_JWT_AUTHORIZATION_TOKEN_EXPIRED') {
        throw new AppError(401, 'TOKEN_EXPIRED', 'Your session expired. Refresh it and try again.')
      }
      throw new AppError(401, 'UNAUTHORIZED', 'Sign in to continue.')
    }
  })
})
