/** A calendar date as 'YYYY-MM-DD'. ISO strings sort and compare correctly as plain strings. */
export type ISODate = string

/** A stay window. `from` is the check-in day, `to` is the check-out day (not a night that is stayed). */
export interface DateRange {
  from: ISODate
  to: ISODate
}

/** A listing after cleaning. The UI only ever sees this shape, never the raw JSON. */
export interface Listing {
  id: number
  title: string
  city: string
  type: string
  /** null when the source price is missing or unreadable. Such a listing is shown but cannot be booked. */
  pricePerNight: number | null
  maxGuests: number
  /** null means "no rating yet", not zero. */
  rating: number | null
  reviewCount: number
  amenities: string[]
  /** Only valid http(s) URLs. May be empty. */
  images: string[]
  host: { name: string; superhost: boolean }
  /** Sorted, with overlapping ranges merged. */
  bookedRanges: DateRange[]
}

export interface Booking {
  id: string
  listingId: number
  listingTitle: string
  city: string
  checkIn: ISODate
  checkOut: ISODate
  guests: number
  nights: number
  pricePerNight: number
  total: number
  createdAt: string
}
