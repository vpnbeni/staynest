import { describe, expect, it } from 'vitest'
import { addDays, isNightBooked, lastCheckoutFor, monthGrid } from './calendar'

const blocked = [
  { from: '2026-12-10', to: '2026-12-12' },
  { from: '2026-12-20', to: '2026-12-25' },
]

describe('calendar helpers', () => {
  it('adds days across a month end', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
  it('pads December 2026 to start on Tuesday', () => {
    const grid = monthGrid(2026, 11)
    expect(grid.slice(0, 3)).toEqual([null, null, '2026-12-01'])
    expect(grid[grid.length - 1]).toBe('2026-12-31')
  })
  it('treats the check-out day as free', () => {
    expect(isNightBooked('2026-12-11', blocked)).toBe(true)
    expect(isNightBooked('2026-12-12', blocked)).toBe(false)
  })
  it('limits check-out to the next booked night', () => {
    expect(lastCheckoutFor('2026-12-13', blocked)).toBe('2026-12-20')
    expect(lastCheckoutFor('2026-12-26', blocked)).toBeNull()
  })
})
