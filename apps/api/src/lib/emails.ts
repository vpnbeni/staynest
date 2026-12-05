import type { Email } from './mailer'

/** Transactional email content. Plain text first (it always renders); the HTML is a light wrapper. */

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const wrap = (body: string) =>
  `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:480px">${body}<p style="color:#717171;font-size:13px">StayNest</p></div>`
const codeBlock = (code: string) => `<p style="font-size:28px;font-weight:700;letter-spacing:6px">${escape(code)}</p>`

export function verifyEmailCode(to: string, name: string, code: string, minutes: number): Email {
  return {
    to,
    subject: `${code} is your StayNest code`,
    text: `Hi ${name},\n\nYour code to confirm this email is ${code}. It expires in ${minutes} minutes.\n\nIf you didn't sign up for StayNest, ignore this email.`,
    html: wrap(`<p>Hi ${escape(name)},</p><p>Your code to confirm this email:</p>${codeBlock(code)}<p>It expires in ${minutes} minutes. If you didn't sign up for StayNest, ignore this email.</p>`),
  }
}

export function resetPasswordCode(to: string, name: string, code: string, minutes: number): Email {
  return {
    to,
    subject: `${code} is your StayNest password reset code`,
    text: `Hi ${name},\n\nYour code to reset your password is ${code}. It expires in ${minutes} minutes.\n\nIf you didn't ask to reset your password, ignore this email; your password stays the same.`,
    html: wrap(`<p>Hi ${escape(name)},</p><p>Your code to reset your password:</p>${codeBlock(code)}<p>It expires in ${minutes} minutes. If you didn't ask for this, ignore this email; your password stays the same.</p>`),
  }
}

/** Sent instead of a code when someone signs up with an email that already has an account. */
export function accountAlreadyExists(to: string, name: string): Email {
  return {
    to,
    subject: 'You already have a StayNest account',
    text: `Hi ${name},\n\nSomeone tried to sign up with this email, but you already have an account. Sign in instead, or reset your password if you forgot it.\n\nIf this wasn't you, you can ignore this email.`,
    html: wrap(`<p>Hi ${escape(name)},</p><p>Someone tried to sign up with this email, but you already have an account. Sign in instead, or reset your password if you forgot it.</p><p>If this wasn't you, you can ignore this email.</p>`),
  }
}

export function passwordChanged(to: string, name: string): Email {
  return {
    to,
    subject: 'Your StayNest password was changed',
    text: `Hi ${name},\n\nYour password was just changed and you were signed out everywhere.\n\nIf this wasn't you, reset your password now and contact support.`,
    html: wrap(`<p>Hi ${escape(name)},</p><p>Your password was just changed and you were signed out everywhere.</p><p>If this wasn't you, reset your password now and contact support.</p>`),
  }
}

// ── Bookings ──────────────────────────────────────────────────────────────

export interface BookingSummary {
  id: string
  listingTitle: string
  city: string
  checkIn: string
  checkOut: string
  nights: number
  guests: number
  total: string
}

const stayLines = (b: BookingSummary) =>
  `${b.listingTitle}, ${b.city}\n${b.checkIn} to ${b.checkOut} (${b.nights} night${b.nights === 1 ? '' : 's'}), ${b.guests} guest${b.guests === 1 ? '' : 's'}\nTotal: ${b.total}\nBooking reference: ${b.id}`
const stayHtml = (b: BookingSummary) =>
  `<p><strong>${escape(b.listingTitle)}</strong>, ${escape(b.city)}<br>${b.checkIn} to ${b.checkOut} (${b.nights} night${b.nights === 1 ? '' : 's'}), ${b.guests} guest${b.guests === 1 ? '' : 's'}<br>Total: ${escape(b.total)}</p><p style="color:#717171;font-size:13px">Booking reference: ${b.id}</p>`

export function bookingConfirmed(to: string, name: string, b: BookingSummary): Email {
  return {
    to,
    subject: `Booked: ${b.listingTitle}, ${b.checkIn}`,
    text: `Hi ${name},\n\nYour stay is booked.\n\n${stayLines(b)}`,
    html: wrap(`<p>Hi ${escape(name)},</p><p>Your stay is booked.</p>${stayHtml(b)}`),
  }
}

export function bookingCancelled(to: string, name: string, b: BookingSummary, refund: string | null): Email {
  const refundLine = refund ? `You will get ${refund} back to your original payment method.` : 'No refund is due for this booking.'
  return {
    to,
    subject: `Cancelled: ${b.listingTitle}, ${b.checkIn}`,
    text: `Hi ${name},\n\nYour booking is cancelled. ${refundLine}\n\n${stayLines(b)}`,
    html: wrap(`<p>Hi ${escape(name)},</p><p>Your booking is cancelled. ${escape(refundLine)}</p>${stayHtml(b)}`),
  }
}
