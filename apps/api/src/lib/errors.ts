/**
 * An error the client should see. Anything else that reaches the error handler is logged and answered with a
 * generic 500, so internal details never leak.
 */
export class AppError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly details?: unknown

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} was not found.`)
export const badRequest = (code: string, message: string, details?: unknown) => new AppError(400, code, message, details)
export const unprocessable = (code: string, message: string, details?: unknown) => new AppError(422, code, message, details)
export const conflict = (code: string, message: string) => new AppError(409, code, message)
