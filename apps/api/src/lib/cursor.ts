import { z } from 'zod'
import type { SortKey } from '@staynest/shared'
import { badRequest } from './errors'

/**
 * Keyset pagination cursor: the sort value and id of the last row returned. Unlike OFFSET, the next page costs the
 * same however deep you go, and rows inserted meanwhile don't shift pages. Opaque to clients (base64url JSON).
 */
export interface Cursor {
  sort: SortKey
  /** The last row's sort column (price in paise or rating × 100); null when that row had no value. Unused for 'recommended'. */
  value: number | null
  id: number
}

const cursorSchema = z.object({
  sort: z.enum(['recommended', 'price-asc', 'price-desc', 'rating']),
  value: z.number().int().nullable(),
  id: z.number().int().positive(),
})

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url')
}

export function decodeCursor(raw: string, sort: SortKey): Cursor {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    throw badRequest('INVALID_CURSOR', 'The cursor is not valid. Start again from the first page.')
  }
  const result = cursorSchema.safeParse(parsed)
  if (!result.success) throw badRequest('INVALID_CURSOR', 'The cursor is not valid. Start again from the first page.')
  if (result.data.sort !== sort) throw badRequest('INVALID_CURSOR', 'The cursor belongs to a different sort order.')
  return result.data
}
