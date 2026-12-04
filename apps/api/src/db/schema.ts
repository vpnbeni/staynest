import { sql } from 'drizzle-orm'
import {
  boolean,
  char,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * The whole data model, including tables the first endpoints don't use yet (auth, bookings, payments), so the
 * migrations are designed once. Money is always integer paise. Dates of a stay are plain `date`s; instants are
 * `timestamptz`.
 *
 * The rule that two stays cannot overlap is enforced by an exclusion constraint on `listing_calendar`, added in
 * a hand-written migration because Drizzle cannot express EXCLUDE.
 */

/** Case-insensitive text, so Foo@x.com and foo@x.com are one account. */
const citext = customType<{ data: string }>({ dataType: () => 'citext' })

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

// ── Enums ────────────────────────────────────────────────────────────────────

export const userRole = pgEnum('user_role', ['guest', 'host', 'admin'])
export const otpPurpose = pgEnum('otp_purpose', ['verify_email', 'reset_password'])
export const listingStatus = pgEnum('listing_status', ['draft', 'active', 'archived'])
export const calendarReason = pgEnum('calendar_reason', ['booking', 'host_block', 'imported'])
export const bookingStatus = pgEnum('booking_status', ['pending_payment', 'confirmed', 'cancelled', 'expired', 'completed'])
export const cancelledBy = pgEnum('cancelled_by', ['guest', 'host', 'system'])
export const paymentStatus = pgEnum('payment_status', ['created', 'authorized', 'captured', 'failed', 'refunded', 'partially_refunded'])
export const refundStatus = pgEnum('refund_status', ['pending', 'processed', 'failed'])

// ── Users and auth ──────────────────────────────────────────────────────────

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: citext('email').notNull().unique(),
  /** argon2id hash. Null for accounts that cannot sign in (seeded hosts). */
  passwordHash: text('password_hash'),
  name: text('name').notNull(),
  role: userRole('role').notNull().default('guest'),
  isSuperhost: boolean('is_superhost').notNull().default(false),
  /** Set once the sign-up OTP is confirmed. Unverified users can sign in but cannot book. */
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** One-time codes sent by email (SMTP). Only a hash of the code is stored. */
export const emailOtps = pgTable(
  'email_otps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    purpose: otpPurpose('purpose').notNull(),
    codeHash: text('code_hash').notNull(),
    /** Wrong guesses so far; the code is dead after the limit (enforced in code, e.g. 5). */
    attempts: smallint('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('email_otps_user_purpose_idx').on(t.userId, t.purpose, t.createdAt)],
)

/**
 * Refresh tokens. Each refresh replaces the token with a new one in the same family; presenting a token that was
 * already replaced means it was stolen, and the whole family is revoked.
 */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedById: uuid('replaced_by_id'),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('refresh_tokens_user_idx').on(t.userId), index('refresh_tokens_family_idx').on(t.familyId)],
)

// ── Cancellation policies ───────────────────────────────────────────────────

export const cancellationPolicies = pgTable('cancellation_policies', {
  id: smallint('id').primaryKey().generatedAlwaysAsIdentity(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  createdAt: createdAt(),
})

/** Refund steps of a policy: cancel at least N hours before check-in, get P% back. The best step that applies wins. */
export const cancellationPolicyTiers = pgTable(
  'cancellation_policy_tiers',
  {
    id: smallint('id').primaryKey().generatedAlwaysAsIdentity(),
    policyId: smallint('policy_id')
      .notNull()
      .references(() => cancellationPolicies.id, { onDelete: 'cascade' }),
    minHoursBeforeCheckIn: integer('min_hours_before_check_in').notNull(),
    refundPercent: smallint('refund_percent').notNull(),
  },
  (t) => [
    uniqueIndex('cancellation_policy_tiers_policy_hours_uq').on(t.policyId, t.minHoursBeforeCheckIn),
    check('cancellation_policy_tiers_hours_ck', sql`${t.minHoursBeforeCheckIn} >= 0`),
    check('cancellation_policy_tiers_percent_ck', sql`${t.refundPercent} BETWEEN 0 AND 100`),
  ],
)

// ── Listings and availability ──────────────────────────────────────────────

export const listings = pgTable(
  'listings',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    hostId: uuid('host_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    city: text('city').notNull(),
    type: text('type').notNull(),
    /** Null means the listing has no price yet: shown, but cannot be booked. */
    pricePerNightPaise: integer('price_per_night_paise'),
    currency: char('currency', { length: 3 }).notNull().default('INR'),
    maxGuests: smallint('max_guests').notNull(),
    /** Rating × 100 (4.75 → 475), so it stays an exact integer. Null means "new", not zero. */
    ratingX100: smallint('rating_x100'),
    reviewCount: integer('review_count').notNull().default(0),
    amenities: text('amenities').array().notNull().default(sql`'{}'::text[]`),
    images: text('images').array().notNull().default(sql`'{}'::text[]`),
    /** IANA zone. "Today", check-in time and refund deadlines are all computed here. */
    timeZone: text('time_zone').notNull().default('Asia/Kolkata'),
    checkInTime: time('check_in_time').notNull().default('14:00'),
    checkOutTime: time('check_out_time').notNull().default('11:00'),
    cancellationPolicyId: smallint('cancellation_policy_id')
      .notNull()
      .references(() => cancellationPolicies.id),
    status: listingStatus('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('listings_city_idx').on(t.city),
    index('listings_type_idx').on(t.type),
    index('listings_price_idx').on(t.pricePerNightPaise, t.id),
    index('listings_rating_idx').on(t.ratingX100, t.id),
    index('listings_host_idx').on(t.hostId),
    // Trigram indexes for `q` search on title and city (ILIKE '%goa%').
    index('listings_title_trgm_idx').using('gin', sql`${t.title} gin_trgm_ops`),
    index('listings_city_trgm_idx').using('gin', sql`${t.city} gin_trgm_ops`),
    check('listings_price_ck', sql`${t.pricePerNightPaise} IS NULL OR ${t.pricePerNightPaise} > 0`),
    check('listings_max_guests_ck', sql`${t.maxGuests} > 0`),
    check('listings_rating_ck', sql`${t.ratingX100} IS NULL OR ${t.ratingX100} BETWEEN 0 AND 500`),
  ],
)

/**
 * Every night that is taken: a guest booking, a host block, or a range imported from the old data.
 * check_out is the check-out day and is free for the next guest, i.e. the range is [check_in, check_out).
 * An exclusion constraint (see migrations) makes overlapping rows for one listing impossible.
 */
export const listingCalendar = pgTable(
  'listing_calendar',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    listingId: integer('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    checkIn: date('check_in', { mode: 'string' }).notNull(),
    checkOut: date('check_out', { mode: 'string' }).notNull(),
    reason: calendarReason('reason').notNull(),
    /** Set when reason = 'booking'. Deleting the row frees the dates (cancel / expire). */
    bookingId: uuid('booking_id')
      .unique()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    check('listing_calendar_range_ck', sql`${t.checkOut} > ${t.checkIn}`),
    check('listing_calendar_booking_ck', sql`(${t.reason} = 'booking') = (${t.bookingId} IS NOT NULL)`),
  ],
)

// ── Bookings and payments ───────────────────────────────────────────────────

export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    listingId: integer('listing_id')
      .notNull()
      .references(() => listings.id),
    guestId: uuid('guest_id')
      .notNull()
      .references(() => users.id),
    checkIn: date('check_in', { mode: 'string' }).notNull(),
    checkOut: date('check_out', { mode: 'string' }).notNull(),
    guests: smallint('guests').notNull(),
    nights: smallint('nights').notNull(),
    /** Snapshot of the price when booked, so a later price change never alters this booking. */
    pricePerNightPaise: integer('price_per_night_paise').notNull(),
    totalPaise: integer('total_paise').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('INR'),
    status: bookingStatus('status').notNull().default('pending_payment'),
    /** Unpaid bookings hold the dates until this time; a BullMQ job then expires them. */
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    /** Snapshot of the policy at booking time: { code, name, tiers: [{ minHoursBeforeCheckIn, refundPercent }] }. */
    cancellationPolicySnapshot: jsonb('cancellation_policy_snapshot').notNull(),
    /** From the client's Idempotency-Key header; a retried POST returns the same booking. */
    idempotencyKey: text('idempotency_key').notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: cancelledBy('cancelled_by'),
    cancellationReason: text('cancellation_reason'),
    refundPercent: smallint('refund_percent'),
    refundPaise: integer('refund_paise'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('bookings_guest_idempotency_uq').on(t.guestId, t.idempotencyKey),
    index('bookings_guest_idx').on(t.guestId, t.createdAt),
    index('bookings_listing_idx').on(t.listingId, t.checkIn),
    index('bookings_pending_hold_idx').on(t.holdExpiresAt).where(sql`${t.status} = 'pending_payment'`),
    check('bookings_range_ck', sql`${t.checkOut} > ${t.checkIn}`),
    check('bookings_guests_ck', sql`${t.guests} > 0`),
    check('bookings_total_ck', sql`${t.totalPaise} = ${t.nights} * ${t.pricePerNightPaise}`),
    check('bookings_refund_ck', sql`${t.refundPaise} IS NULL OR ${t.refundPaise} BETWEEN 0 AND ${t.totalPaise}`),
  ],
)

/** One Razorpay order per booking attempt. Amounts in paise, as Razorpay expects. */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id),
    provider: text('provider').notNull().default('razorpay'),
    providerOrderId: text('provider_order_id').notNull().unique(),
    providerPaymentId: text('provider_payment_id').unique(),
    amountPaise: integer('amount_paise').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('INR'),
    status: paymentStatus('status').notNull().default('created'),
    failureReason: text('failure_reason'),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('payments_booking_idx').on(t.bookingId), check('payments_amount_ck', sql`${t.amountPaise} > 0`)],
)

export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    providerRefundId: text('provider_refund_id').unique(),
    amountPaise: integer('amount_paise').notNull(),
    status: refundStatus('status').notNull().default('pending'),
    reason: text('reason'),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('refunds_payment_idx').on(t.paymentId), check('refunds_amount_ck', sql`${t.amountPaise} > 0`)],
)

/** Every Razorpay webhook received. The unique event id makes a retried webhook a no-op. */
export const paymentEvents = pgTable('payment_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  provider: text('provider').notNull().default('razorpay'),
  providerEventId: text('provider_event_id').notNull().unique(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
  error: text('error'),
})

// ── Wishlist ────────────────────────────────────────────────────────────────

export const wishlistItems = pgTable(
  'wishlist_items',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    listingId: integer('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.listingId] })],
)
