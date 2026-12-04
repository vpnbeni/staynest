import { useState, type ReactNode } from 'react'
import type { Listing } from '../types'
import { todayISO } from '../lib/dates'
import { addDays } from '../lib/calendar'
import { Button } from '../components/ui/Button'
import { Dropdown } from '../components/ui/Dropdown'
import { Stepper } from '../components/ui/Stepper'
import { StateMessage } from '../components/ui/StateMessage'
import { GuestPicker } from '../components/GuestPicker'
import { ListingCard } from '../components/ListingCard'
import { DateRangeCalendar, type StayDates } from '../components/DateRangeCalendar'

/**
 * Living design system: every token and component, rendered with the real code.
 * If a component changes, this page changes with it, so it never goes stale.
 */

const COLORS = [
  ['--color-brand', 'Brand'],
  ['--color-brand-dark', 'Brand dark'],
  ['--color-text', 'Text'],
  ['--color-text-muted', 'Text muted'],
  ['--color-text-disabled', 'Disabled'],
  ['--color-border', 'Border'],
  ['--color-surface-alt', 'Surface alt'],
  ['--color-success', 'Success'],
  ['--color-error', 'Error'],
] as const

const TYPE_SCALE = ['2xl', 'xl', 'lg', 'md', 'sm', 'xs'] as const
const SPACES = [1, 2, 3, 4, 5, 6, 7] as const
const RADII = ['sm', 'md', 'lg', 'xl', 'pill'] as const

const SAMPLE: Listing = {
  id: 1,
  title: 'Riverside Treehouse in Coorg',
  city: 'Coorg',
  type: 'Treehouse',
  pricePerNight: 6800,
  maxGuests: 6,
  rating: 4.75,
  reviewCount: 101,
  amenities: ['wifi'],
  images: ['https://picsum.photos/seed/stay1a/600/400'],
  host: { name: 'Ravi', superhost: true },
  bookedRanges: [],
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="ds-section">
      <h2>{title}</h2>
      {note && <p className="muted">{note}</p>}
      <div className="ds-body">{children}</div>
    </section>
  )
}

export function DesignSystemPage() {
  const today = todayISO()
  const [dates, setDates] = useState<StayDates>({ checkIn: '', checkOut: '' })
  const [guests, setGuests] = useState(2)
  const [sort, setSort] = useState('recommended')
  const blocked = [{ from: addDays(today, 5), to: addDays(today, 9) }]

  return (
    <main className="page">
      <header className="ds-hero">
        <span className="ds-eyebrow">StayNest</span>
        <h1>Design system</h1>
        <p className="muted">
          Tokens live in <code>src/styles/tokens.css</code>, component styles in <code>src/styles/components.css</code>.
          Everything below is the real component, not a picture of it.
        </p>
      </header>

      <Section title="Colour" note="One warm accent on calm neutrals. The accent is saved for the one action that matters on each screen.">
        <div className="ds-swatches">
          {COLORS.map(([token, name]) => (
            <div key={token} className="ds-swatch">
              <div className="ds-swatch__chip" style={{ background: `var(${token})` }} />
              <strong>{name}</strong>
              <code>{token}</code>
            </div>
          ))}
          <div className="ds-swatch">
            <div className="ds-swatch__chip" style={{ background: 'var(--gradient-brand)' }} />
            <strong>Brand gradient</strong>
            <code>--gradient-brand</code>
          </div>
        </div>
      </Section>

      <Section title="Typography" note="System font stack, so text renders instantly with no font download.">
        {TYPE_SCALE.map((size) => (
          <div key={size} className="ds-type-row">
            <code>--font-size-{size}</code>
            <span style={{ fontSize: `var(--font-size-${size})`, fontWeight: size === '2xl' || size === 'xl' ? 600 : 400 }}>Find your next stay</span>
          </div>
        ))}
      </Section>

      <Section title="Spacing, radius and elevation" note="A 4px spacing scale. Radius grows with the size of the surface.">
        <div className="ds-row-wrap">
          {SPACES.map((n) => (
            <div key={n} className="ds-token">
              <div style={{ width: `var(--space-${n})`, height: `var(--space-${n})`, background: 'var(--color-brand)', borderRadius: 2 }} />
              <code>space-{n}</code>
            </div>
          ))}
        </div>
        <div className="ds-row-wrap">
          {RADII.map((r) => (
            <div key={r} className="ds-token">
              <div className="ds-radius" style={{ borderRadius: `var(--radius-${r})` }} />
              <code>radius-{r}</code>
            </div>
          ))}
          {(['soft', 'card', 'popover'] as const).map((s) => (
            <div key={s} className="ds-token">
              <div className="ds-radius" style={{ border: 0, boxShadow: `var(--shadow-${s})` }} />
              <code>shadow-{s}</code>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <div className="ds-row-wrap">
          <Button>Reserve</Button>
          <Button variant="secondary">Clear filters</Button>
          <Button variant="ghost">Clear dates</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section title="Dropdowns and guests" note="Custom popovers: close on outside click and Escape, keyboard focusable, aria-expanded set.">
        <div className="ds-row-wrap" style={{ alignItems: 'flex-start', minHeight: 220 }}>
          <Dropdown
            label="Sort by"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'recommended', label: 'Recommended' },
              { value: 'price-asc', label: 'Price: low to high' },
              { value: 'rating', label: 'Top rated' },
            ]}
          />
          <div className="searchbar" style={{ margin: 0, maxWidth: 420 }}>
            <Dropdown variant="segment" label="Type" value="" onChange={() => {}} options={[{ value: '', label: 'Any type' }, { value: 'Villa', label: 'Villa' }]} />
            <span className="searchbar__sep" />
            <GuestPicker value={guests} onChange={setGuests} />
          </div>
          <div className="panel" style={{ width: 320, boxShadow: 'none' }}>
            <Stepper label="Guests" hint="Ages 2 and up" value={guests} min={1} max={8} onChange={setGuests} />
          </div>
        </div>
      </Section>

      <Section title="Range calendar" note="Past days and booked nights are crossed out. While picking checkout, nights past the next booking are blocked.">
        <div className="panel" style={{ display: 'inline-block', boxShadow: 'var(--shadow-popover)', border: 0 }}>
          <DateRangeCalendar {...dates} blocked={blocked} today={today} onChange={setDates} />
        </div>
      </Section>

      <Section title="Listing card">
        <div style={{ maxWidth: 300 }}><ListingCard listing={SAMPLE} /></div>
      </Section>

      <Section title="States">
        <div className="ds-row-wrap" style={{ alignItems: 'stretch' }}>
          <div className="panel" style={{ flex: 1, boxShadow: 'none' }}><StateMessage title="No stays match your filters">Try removing a filter.</StateMessage></div>
          <div className="panel" style={{ flex: 1, boxShadow: 'none' }}><StateMessage kind="error" title="We couldn't load stays">Network error</StateMessage></div>
          <div className="panel" style={{ flex: 1, boxShadow: 'none' }}><div className="skeleton" style={{ height: 160 }} /></div>
        </div>
      </Section>
    </main>
  )
}
