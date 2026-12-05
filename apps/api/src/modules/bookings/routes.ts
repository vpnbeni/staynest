import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import {
  bookingDto,
  bookingIdParams,
  bookingListQuery,
  bookingPage,
  cancelBookingBody,
  createBookingBody,
  errorDto,
  idempotencyHeaders,
} from '@staynest/shared'
import type { BookingsService } from './service'

const errors = { 400: errorDto, 401: errorDto, 404: errorDto, 409: errorDto, 422: errorDto, 429: errorDto }
const security = [{ bearerAuth: [] }]

/** The signed-in guest's bookings. Every route needs a bearer token and only ever sees the caller's own bookings. */
export const bookingRoutes: FastifyPluginAsyncZod<{ service: BookingsService }> = async (app, { service }) => {
  app.addHook('preHandler', app.authenticate)

  app.post(
    '/bookings',
    {
      config: { rateLimit: { max: 30, timeWindow: '10 minutes' } },
      schema: {
        tags: ['bookings'],
        summary: 'Book a stay',
        description:
          'Needs an Idempotency-Key header. Answers 201 for a new booking, or 200 with the same booking (and Idempotent-Replayed: true) when a request is retried with the same key. 409 DATES_UNAVAILABLE if someone else just took the dates.',
        security,
        headers: idempotencyHeaders,
        body: createBookingBody,
        response: { 200: bookingDto, 201: bookingDto, ...errors },
      },
    },
    async (req, reply) => {
      const { booking, replayed } = await service.create(req.user.sub, req.body, req.headers['idempotency-key'])
      if (replayed) reply.header('idempotent-replayed', 'true')
      return reply.code(replayed ? 200 : 201).send(booking)
    },
  )

  app.get(
    '/bookings',
    {
      schema: {
        tags: ['bookings'],
        summary: 'My bookings, newest first',
        security,
        querystring: bookingListQuery,
        response: { 200: bookingPage, ...errors },
      },
    },
    (req) => service.list(req.user.sub, req.query),
  )

  app.get(
    '/bookings/:id',
    {
      schema: { tags: ['bookings'], summary: 'One of my bookings', security, params: bookingIdParams, response: { 200: bookingDto, ...errors } },
    },
    (req) => service.get(req.user.sub, req.params.id),
  )

  app.post(
    '/bookings/:id/cancel',
    {
      schema: {
        tags: ['bookings'],
        summary: 'Cancel a booking',
        description: 'Frees the dates. The refund follows the cancellation policy the booking was made under.',
        security,
        params: bookingIdParams,
        body: cancelBookingBody,
        response: { 200: bookingDto, ...errors },
      },
    },
    (req) => service.cancel(req.user.sub, req.params.id, req.body?.reason),
  )
}
