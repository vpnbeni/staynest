import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api, errorMessage, hasSession, refreshSession, setSession } from './client'

const session = (token: string) => ({
  accessToken: token,
  expiresIn: 900,
  user: { id: '00000000-0000-4000-8000-000000000001', email: 'a@example.com', name: 'A', role: 'guest' as const, emailVerified: true, createdAt: '2026-12-01T00:00:00Z' },
})

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  setSession(null)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('api client', () => {
  it('calls /v1 on the same origin with the bearer token and query string', async () => {
    setSession(session('t1'))
    fetchMock.mockResolvedValueOnce(json(200, { items: [] }))
    await api.get('/bookings', { query: { limit: 20, cursor: null, q: '' } })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/v1/bookings?limit=20')
    expect(init.headers.authorization).toBe('Bearer t1')
    expect(init.credentials).toBe('same-origin')
  })

  it('turns the API error envelope into an ApiError', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { error: { code: 'DATES_UNAVAILABLE', message: 'Taken.' } }))
    const error = await api.post('/bookings', {}).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 409, code: 'DATES_UNAVAILABLE', message: 'Taken.' })
  })

  it('explains a dead API (the dev proxy answers 500 with no body)', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 502 }))
    const error = await api.get('/listings').catch((e: unknown) => e)
    expect(errorMessage(error)).toMatch(/not responding/)
  })

  it('refreshes once on TOKEN_EXPIRED and retries with the new token', async () => {
    setSession(session('old'))
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } }))
      .mockResolvedValueOnce(json(200, session('new')))
      .mockResolvedValueOnce(json(200, { ok: true }))
    await expect(api.get('/me')).resolves.toEqual({ ok: true })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/v1/me', '/v1/auth/refresh', '/v1/me'])
    expect(fetchMock.mock.calls[2][1].headers.authorization).toBe('Bearer new')
  })

  it('shares one refresh between concurrent callers (the cookie rotates on every use)', async () => {
    fetchMock.mockResolvedValue(json(200, session('s')))
    const [a, b] = await Promise.all([refreshSession(), refreshSession()])
    expect(a?.accessToken).toBe('s')
    expect(b).toBe(a)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ends the session when the refresh cookie is refused', async () => {
    setSession(session('old'))
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'INVALID_REFRESH_TOKEN', message: 'ended' } }))
    await expect(refreshSession()).resolves.toBeNull()
    expect(hasSession()).toBe(false)
  })

  it('does not retry other 401s', async () => {
    setSession(session('t'))
    fetchMock.mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHORIZED', message: 'Sign in.' } }))
    await expect(api.get('/me')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
