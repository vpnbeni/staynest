import type { FastifyReply, FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import {
  acceptedDto,
  errorDto,
  forgotPasswordBody,
  loginBody,
  registerBody,
  resendCodeBody,
  resetPasswordBody,
  sessionDto,
  userDto,
  verifyEmailBody,
} from '@staynest/shared'
import { AppError } from '../../lib/errors'
import { GENERIC_CODE_SENT, type AuthService, type IssuedSession, type RequestMeta } from './service'

export const REFRESH_COOKIE = 'sn_refresh'
/** The cookie is only ever sent to the auth routes, never with ordinary API calls. */
const REFRESH_COOKIE_PATH = '/v1/auth'

export interface AuthRouteOptions {
  service: AuthService
  cookieSecure: boolean
  allowedOrigins: string[]
}

const errors = { 400: errorDto, 401: errorDto, 403: errorDto, 429: errorDto }

/** Per-IP limits for each auth route, on top of the per-account limits inside AuthService. */
const limit = (max: number, timeWindow: string) => ({ rateLimit: { max, timeWindow } })

const meta = (req: FastifyRequest): RequestMeta => ({ ip: req.ip, userAgent: req.headers['user-agent'] })

export const authRoutes: FastifyPluginAsyncZod<AuthRouteOptions> = async (app, { service, cookieSecure, allowedOrigins }) => {
  const setRefreshCookie = (reply: FastifyReply, issued: IssuedSession) =>
    reply.setCookie(REFRESH_COOKIE, issued.refreshToken, {
      httpOnly: true, // JavaScript can't read it, so XSS can't steal it
      secure: cookieSecure,
      sameSite: 'strict', // never sent on cross-site requests, which blocks CSRF on refresh and logout
      path: REFRESH_COOKIE_PATH,
      expires: issued.refreshExpiresAt,
    })
  const clearRefreshCookie = (reply: FastifyReply) =>
    reply.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: cookieSecure, sameSite: 'strict', path: REFRESH_COOKIE_PATH })

  /** Defence in depth for the cookie routes: a browser request from a foreign origin is refused outright. */
  const sameOriginOnly = async (req: FastifyRequest) => {
    const origin = req.headers.origin
    if (origin && !allowedOrigins.includes(origin)) throw new AppError(403, 'FORBIDDEN_ORIGIN', 'This origin may not use the session cookie.')
  }

  app.post(
    '/auth/register',
    {
      config: limit(5, '1 hour'),
      schema: {
        tags: ['auth'],
        summary: 'Create an account and email a 6-digit code',
        description: 'Always 202 with the same message, whether or not the email already has an account.',
        body: registerBody,
        response: { 202: acceptedDto, ...errors },
      },
    },
    async (req, reply) => {
      await service.register(req.body)
      return reply.code(202).send({ message: GENERIC_CODE_SENT })
    },
  )

  app.post(
    '/auth/resend-code',
    {
      config: limit(5, '15 minutes'),
      schema: { tags: ['auth'], summary: 'Send a new sign-up code', body: resendCodeBody, response: { 202: acceptedDto, ...errors } },
    },
    async (req, reply) => {
      await service.resendVerification(req.body.email)
      return reply.code(202).send({ message: GENERIC_CODE_SENT })
    },
  )

  app.post(
    '/auth/verify-email',
    {
      config: limit(10, '15 minutes'),
      schema: {
        tags: ['auth'],
        summary: 'Confirm the email with the code and sign in',
        body: verifyEmailBody,
        response: { 200: sessionDto, ...errors },
      },
    },
    async (req, reply) => {
      const issued = await service.verifyEmail(req.body, meta(req))
      setRefreshCookie(reply, issued)
      return issued.session
    },
  )

  app.post(
    '/auth/login',
    {
      config: limit(20, '15 minutes'),
      schema: { tags: ['auth'], summary: 'Sign in', body: loginBody, response: { 200: sessionDto, ...errors } },
    },
    async (req, reply) => {
      const issued = await service.login(req.body, meta(req))
      setRefreshCookie(reply, issued)
      return issued.session
    },
  )

  app.post(
    '/auth/refresh',
    {
      config: limit(60, '15 minutes'),
      preHandler: sameOriginOnly,
      schema: {
        tags: ['auth'],
        summary: 'Get a new access token using the refresh cookie',
        description: 'Rotates the refresh cookie. Call it once at a time: parallel calls from one browser can sign it out.',
        response: { 200: sessionDto, ...errors },
      },
    },
    async (req, reply) => {
      try {
        const issued = await service.refresh(req.cookies[REFRESH_COOKIE], meta(req))
        setRefreshCookie(reply, issued)
        return issued.session
      } catch (error) {
        clearRefreshCookie(reply)
        throw error
      }
    },
  )

  app.post(
    '/auth/logout',
    { preHandler: sameOriginOnly, schema: { tags: ['auth'], summary: 'Sign out this browser', response: { 204: z.null(), 403: errorDto } } },
    async (req, reply) => {
      await service.logout(req.cookies[REFRESH_COOKIE])
      clearRefreshCookie(reply)
      return reply.code(204).send(null)
    },
  )

  app.post(
    '/auth/logout-all',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['auth'],
        summary: 'Sign out every device',
        security: [{ bearerAuth: [] }],
        response: { 204: z.null(), 401: errorDto },
      },
    },
    async (req, reply) => {
      await service.logoutEverywhere(req.user.sub)
      clearRefreshCookie(reply)
      return reply.code(204).send(null)
    },
  )

  app.post(
    '/auth/forgot-password',
    {
      config: limit(5, '1 hour'),
      schema: { tags: ['auth'], summary: 'Email a password reset code', body: forgotPasswordBody, response: { 202: acceptedDto, ...errors } },
    },
    async (req, reply) => {
      await service.forgotPassword(req.body.email)
      return reply.code(202).send({ message: GENERIC_CODE_SENT })
    },
  )

  app.post(
    '/auth/reset-password',
    {
      config: limit(10, '15 minutes'),
      schema: {
        tags: ['auth'],
        summary: 'Set a new password with the emailed code',
        description: 'Signs the account out everywhere; sign in again with the new password.',
        body: resetPasswordBody,
        response: { 200: acceptedDto, ...errors },
      },
    },
    async (req, reply) => {
      await service.resetPassword(req.body)
      clearRefreshCookie(reply)
      return { message: 'Your password was changed. Sign in with the new one.' }
    },
  )

  app.get(
    '/me',
    {
      preHandler: app.authenticate,
      schema: { tags: ['auth'], summary: 'The signed-in user', security: [{ bearerAuth: [] }], response: { 200: userDto, 401: errorDto } },
    },
    (req) => service.me(req.user.sub),
  )
}
