import type {
  BookingDto,
  ListingDto,
  ListingPage,
  ListingSearchQuery,
  QuoteDto,
  SessionDto,
  UserDto,
  WishlistDto,
} from '@staynest/shared'
import { api } from './client'

/** Typed wrappers for every endpoint the web app uses. Shapes come from packages/shared, the API's own schemas. */

export interface ListingFacets {
  types: string[]
  cities: string[]
}
export interface BookingPage {
  items: BookingDto[]
  nextCursor: string | null
}
interface Accepted {
  message: string
}

export const listingsApi = {
  search: (query: ListingSearchQuery, signal?: AbortSignal) => api.get<ListingPage>('/listings', { query: { ...query }, signal }),
  facets: (signal?: AbortSignal) => api.get<ListingFacets>('/listings/facets', { signal }),
  get: (id: number, signal?: AbortSignal) => api.get<ListingDto>(`/listings/${id}`, { signal }),
  quote: (id: number, stay: { checkIn: string; checkOut: string; guests: number }, signal?: AbortSignal) =>
    api.get<QuoteDto>(`/listings/${id}/quote`, { query: stay, signal }),
}

export const authApi = {
  register: (body: { email: string; password: string; name: string }) => api.post<Accepted>('/auth/register', body),
  resendCode: (email: string) => api.post<Accepted>('/auth/resend-code', { email }),
  verifyEmail: (body: { email: string; code: string; password: string }) => api.post<SessionDto>('/auth/verify-email', body),
  login: (body: { email: string; password: string }) => api.post<SessionDto>('/auth/login', body),
  logout: () => api.post<void>('/auth/logout', undefined, { retryOnExpiry: false }),
  forgotPassword: (email: string) => api.post<Accepted>('/auth/forgot-password', { email }),
  resetPassword: (body: { email: string; code: string; newPassword: string }) => api.post<Accepted>('/auth/reset-password', body),
  me: () => api.get<UserDto>('/me'),
}

export const bookingsApi = {
  create: (body: { listingId: number; checkIn: string; checkOut: string; guests: number }, idempotencyKey: string) =>
    api.post<BookingDto>('/bookings', body, { headers: { 'idempotency-key': idempotencyKey } }),
  list: (cursor?: string | null, signal?: AbortSignal) => api.get<BookingPage>('/bookings', { query: { cursor, limit: 20 }, signal }),
  cancel: (id: string, reason?: string) => api.post<BookingDto>(`/bookings/${id}/cancel`, reason ? { reason } : undefined),
}

export const wishlistApi = {
  list: (signal?: AbortSignal) => api.get<WishlistDto>('/wishlist', { signal }),
  add: (listingId: number) => api.put<void>(`/wishlist/${listingId}`),
  remove: (listingId: number) => api.delete<void>(`/wishlist/${listingId}`),
  merge: (listingIds: number[]) => api.post<WishlistDto>('/wishlist/merge', { listingIds }),
}
