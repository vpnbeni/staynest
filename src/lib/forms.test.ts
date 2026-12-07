import { describe, expect, it } from 'vitest'
import { registerBody } from '@staynest/shared'
import { ApiError } from '../api/client'
import { apiFieldErrors, safeNext, zodFieldErrors } from './forms'

describe('safeNext', () => {
  it('keeps same-site paths and refuses anything that could leave the site', () => {
    expect(safeNext('/listings/3?checkIn=2026-12-20')).toBe('/listings/3?checkIn=2026-12-20')
    for (const bad of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      expect(safeNext(bad)).toBe('/')
    }
  })
})

describe('field errors', () => {
  it('maps the shared sign-up schema to one message per field', () => {
    const result = registerBody.safeParse({ name: '', email: 'nope', password: 'short' })
    expect(result.success).toBe(false)
    const errors = zodFieldErrors(result.error!)
    expect(Object.keys(errors).sort()).toEqual(['email', 'name', 'password'])
  })

  it('reads the API validation details', () => {
    const error = new ApiError(400, 'VALIDATION_ERROR', 'Invalid', [{ in: 'body', field: 'email', message: 'Bad email' }])
    expect(apiFieldErrors(error)).toEqual({ email: 'Bad email' })
    expect(apiFieldErrors(new Error('x'))).toEqual({})
  })
})
