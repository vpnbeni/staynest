import type { BookingDto } from '@staynest/shared'

/**
 * What cancelling would refund, in words, for the confirm step. It uses the policy snapshot stored with the booking,
 * so it matches the rule the API will apply; the API works out the exact amount when the guest confirms.
 */
export function describeRefund(b: Pick<BookingDto, 'status' | 'cancellationPolicy'>): string {
  if (b.status === 'pending_payment') return 'Nothing has been paid yet, so there is nothing to refund.'
  return b.cancellationPolicy.description
}
