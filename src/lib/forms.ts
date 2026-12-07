import type { z } from 'zod'
import { ApiError } from '../api/client'

export type FieldErrors = Partial<Record<string, string>>

/** First message per top-level field from a failed Zod parse (the same schemas the API validates with). */
export function zodFieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {}
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? 'form')
    out[field] ??= issue.message
  }
  return out
}

/** Field messages from an API VALIDATION_ERROR, so a rule only the server knows still lands next to its field. */
export function apiFieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR' || !Array.isArray(error.details)) return {}
  const out: FieldErrors = {}
  for (const detail of error.details as { field?: string; message?: string }[]) {
    const field = detail.field?.split('.')[0]
    if (field && detail.message) out[field] ??= detail.message
  }
  return out
}

/** Only same-site paths: `next` comes from the URL, so it must never send the guest to another site. */
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/'
}
