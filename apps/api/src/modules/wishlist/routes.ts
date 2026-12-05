import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { errorDto, wishlistDto, wishlistListingParams, wishlistMergeBody } from '@staynest/shared'
import type { WishlistService } from './service'

const errors = { 400: errorDto, 401: errorDto, 404: errorDto, 422: errorDto, 429: errorDto }
const security = [{ bearerAuth: [] }]

export const wishlistRoutes: FastifyPluginAsyncZod<{ service: WishlistService }> = async (app, { service }) => {
  app.addHook('preHandler', app.authenticate)

  app.get('/wishlist', { schema: { tags: ['wishlist'], summary: 'My saved stays', security, response: { 200: wishlistDto, ...errors } } }, (req) =>
    service.get(req.user.sub),
  )

  app.put(
    '/wishlist/:listingId',
    { schema: { tags: ['wishlist'], summary: 'Save a stay', security, params: wishlistListingParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await service.add(req.user.sub, req.params.listingId)
      return reply.code(204).send(null)
    },
  )

  app.delete(
    '/wishlist/:listingId',
    { schema: { tags: ['wishlist'], summary: 'Remove a saved stay', security, params: wishlistListingParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await service.remove(req.user.sub, req.params.listingId)
      return reply.code(204).send(null)
    },
  )

  app.post(
    '/wishlist/merge',
    {
      schema: {
        tags: ['wishlist'],
        summary: 'Add the stays saved in this browser before sign-in',
        security,
        body: wishlistMergeBody,
        response: { 200: wishlistDto, ...errors },
      },
    },
    (req) => service.merge(req.user.sub, req.body.listingIds),
  )
}
