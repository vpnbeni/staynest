import type { SessionDto } from '@staynest/shared'

/**
 * The one place the web app talks to the API.
 *
 * Calls go to the same origin (`/v1/...`): Vite proxies them to the API in development, and the host rewrites them
 * in production. Same origin matters because the refresh cookie is SameSite=Strict and scoped to /v1/auth.
 *
 * The access token lives only in memory. When it expires, the next call refreshes it once (one refresh at a time,
 * across tabs too, because the API rotates the refresh cookie on every use) and retries.
 */
const BASE = `${import.meta.env.VITE_API_URL ?? ''}/v1`

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

/** For callers that show any failure to a person. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof DOMException && error.name === 'AbortError') return ''
  return 'Something went wrong. Check your connection and try again.'
}

// ── Session state ─────────────────────────────────────────────────────────

let accessToken: string | null = null
let refreshing: Promise<SessionDto | null> | null = null
const listeners = new Set<(session: SessionDto | null) => void>()

/** The auth context subscribes so the UI hears about sessions that start or end inside a request. */
export function onSessionChange(listener: (session: SessionDto | null) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setSession(session: SessionDto | null) {
  accessToken = session?.accessToken ?? null
  for (const listener of listeners) listener(session)
}

export function hasSession() {
  return accessToken !== null
}

/**
 * Swaps the refresh cookie for a new session. Resolves null when there is no session to restore.
 * Concurrent callers share one request; a Web Lock keeps two tabs from spending the same cookie at once.
 */
export function refreshSession(): Promise<SessionDto | null> {
  refreshing ??= withRefreshLock(async () => {
    try {
      const session = await request<SessionDto>('POST', '/auth/refresh', { retryOnExpiry: false })
      setSession(session)
      return session
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSession(null)
        return null
      }
      throw error
    }
  }).finally(() => {
    refreshing = null
  })
  return refreshing
}

function withRefreshLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  return locks ? locks.request('staynest:refresh', run) : run()
}

// ── Requests ──────────────────────────────────────────────────────────────

export interface RequestOptions {
  body?: unknown
  query?: Record<string, string | number | undefined | null>
  headers?: Record<string, string>
  signal?: AbortSignal
  /** On TOKEN_EXPIRED, refresh once and retry. Default true. */
  retryOnExpiry?: boolean
}

export async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const response = await send(method, path, options)
  if (response.status === 401 && options.retryOnExpiry !== false && accessToken) {
    const body = await readJson(response)
    if (body?.error?.code === 'TOKEN_EXPIRED' && (await refreshSession())) return parse<T>(await send(method, path, options))
    throw toError(response, body)
  }
  return parse<T>(response)
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('POST', path, { ...options, body }),
  put: <T>(path: string, options?: RequestOptions) => request<T>('PUT', path, options),
  delete: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, options),
}

function send(method: string, path: string, { body, query, headers, signal }: RequestOptions): Promise<Response> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const qs = search.size ? `?${search}` : ''
  return fetch(`${BASE}${path}${qs}`, {
    method,
    signal,
    credentials: 'same-origin',
    headers: {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function parse<T>(response: Response): Promise<T> {
  const body = await readJson(response)
  if (!response.ok) throw toError(response, body)
  return body as T
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readJson(response: Response): Promise<any> {
  if (response.status === 204) return undefined
  const text = await response.text()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toError(response: Response, body: any): ApiError {
  const error = body?.error
  if (error && typeof error.code === 'string') return new ApiError(response.status, error.code, error.message ?? 'Request failed.', error.details)
  if (response.status >= 500 || response.status === 0) {
    return new ApiError(response.status, 'SERVER_UNAVAILABLE', 'The StayNest service is not responding. Try again in a moment.')
  }
  return new ApiError(response.status, 'HTTP_ERROR', `Request failed (${response.status}).`)
}
