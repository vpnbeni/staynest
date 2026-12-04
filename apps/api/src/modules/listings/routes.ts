import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import {
  availabilityDto,
  availabilityQuery,
  errorDto,
  listingDto,
  listingFacets,
  listingIdParams,
  listingPage,
  listingSearchQuery,
  quoteDto,
  quoteQuery,
} from '@staynest/shared'
import type { ListingsService } from './service'

const errors = { 400: errorDto, 404: errorDto, 422: errorDto, 429: errorDto }

/** Public, read-only listing endpoints. Mounted under /v1. */
export const listingRoutes: FastifyPluginAsyncZod<{ service: ListingsService }> = async (app, { service }) => {
  app.get(
    '/listings',
    {
      schema: {
        tags: ['listings'],
        summary: 'Search listings',
        description: 'Filter, sort and page through listings. Pass `nextCursor` back as `cursor` for the next page.',
        querystring: listingSearchQuery,
        response: { 200: listingPage, ...errors },
      },
    },
    (req) => service.search(req.query),
  )

  app.get(
    '/listings/facets',
    {
      schema: {
        tags: ['listings'],
        summary: 'Values for the filter dropdowns',
        response: { 200: listingFacets, 429: errorDto },
      },
    },
    () => service.facets(),
  )

  app.get(
    '/listings/:id',
    {
      schema: {
        tags: ['listings'],
        summary: 'One listing, with the nights already taken',
        params: listingIdParams,
        response: { 200: listingDto, ...errors },
      },
    },
    (req) => service.get(req.params.id),
  )

  app.get(
    '/listings/:id/availability',
    {
      schema: {
        tags: ['listings'],
        summary: 'Taken date ranges in a window (at most 366 days)',
        params: listingIdParams,
        querystring: availabilityQuery,
        response: { 200: availabilityDto, ...errors },
      },
    },
    (req) => service.availability(req.params.id, req.query.from, req.query.to),
  )

  app.get(
    '/listings/:id/quote',
    {
      schema: {
        tags: ['listings'],
        summary: 'Price a stay and check it can be booked',
        description: 'Returns 422 with code STAY_NOT_BOOKABLE, STAY_TOO_LONG or TOO_FAR_AHEAD and a readable message when it cannot.',
        params: listingIdParams,
        querystring: quoteQuery,
        response: { 200: quoteDto, ...errors },
      },
    },
    (req) => service.quote(req.params.id, req.query),
  )
}
