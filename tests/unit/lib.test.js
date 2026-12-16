import { describe, it, expect } from 'vitest'
import {
  number,
  convertQuantity,
  validateUnitQuantity,
  findUnit,
  isCountUnit,
  addDays,
  todayISO,
  isValidCalendarDate,
  rawStatus,
  finishedStatus,
  daysUntil,
  reservedRawQuantities,
  availableRawQuantity,
  formatGroupedQuantities,
  migrateRecordUnits,
  emptyStore
} from '../../src/lib.js'

/**
 * Unit tests for the shared domain helpers in src/lib.js.
 * These are the pure functions every module depends on, so they are the
 * highest-value place to lock behaviour down.
 */
describe('lib — numeric formatting', () => {
  it('formats a value as an Arabic-locale number string', () => {
    const out = number(12.5)
    expect(typeof out).toBe('string')
    // Arabic-Indic digits are used by the ar-EG locale.
    expect(out).toMatch(/[٠-٩]/)
  })

  it('treats missing input as zero', () => {
    expect(number(undefined)).toBe(number(0))
    expect(number(NaN)).toBe(number(0))
  })

  it('flags a non-numeric value instead of silently showing zero', () => {
    // The helper surfaces an explicit "not a number" marker for bad input.
    expect(number('abc')).not.toBe(number(0))
    expect(typeof number('abc')).toBe('string')
  })
})

describe('lib — unit conversion', () => {
  it('converts within the same unit unchanged', () => {
    const res = convertQuantity(5, 'كجم', 'كجم')
    expect(res.success).toBe(true)
    expect(res.quantity).toBe(5)
    expect(res.factor).toBe(1)
  })

  it('reports an invalid quantity instead of throwing', () => {
    const res = validateUnitQuantity(-1, 'كجم')
    expect(res.valid).toBe(false)
    expect(res.error).toBeTruthy()
  })

  it('rejects a fractional quantity for a count unit', () => {
    expect(isCountUnit('كرتونة')).toBe(true)
    const res = validateUnitQuantity(1.5, 'كرتونة')
    expect(res.valid).toBe(false)
  })

  it('accepts a whole quantity for a count unit', () => {
    expect(validateUnitQuantity(3, 'كرتونة').valid).toBe(true)
  })

  it('finds a standard unit by name and falls back for unknown ones', () => {
    expect(findUnit('كجم')).toBeTruthy()
    // Unknown units resolve to a custom-unit descriptor rather than null.
    const custom = findUnit('وحدة-غير-موجودة')
    expect(custom.type).toBe('custom')
    expect(custom.name).toBe('وحدة-غير-موجودة')
  })
})

describe('lib — dates', () => {
  it('adds days to an ISO date', () => {
    expect(addDays('2026-01-01', 10)).toBe('2026-01-11')
  })

  it('validates calendar dates strictly', () => {
    expect(isValidCalendarDate('2026-02-28')).toBe(true)
    expect(isValidCalendarDate('2026-02-30')).toBe(false)
    expect(isValidCalendarDate('not-a-date')).toBe(false)
  })

  it('returns today as an ISO date string', () => {
    expect(todayISO()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('computes days until a future date', () => {
    const future = addDays(todayISO(), 5)
    expect(daysUntil(future)).toBe(5)
  })
})

describe('lib — lot status', () => {
  it('marks a lot with no remaining quantity as consumed', () => {
    expect(rawStatus({ weight: 10, remaining: 0, expiryDate: addDays(todayISO(), 30) })).toBe('consumed')
  })

  it('marks an expired lot as expired', () => {
    expect(rawStatus({ weight: 10, remaining: 10, expiryDate: addDays(todayISO(), -1) })).toBe('expired')
  })

  it('marks a healthy lot as available', () => {
    expect(rawStatus({ weight: 10, remaining: 10, expiryDate: addDays(todayISO(), 30) })).toBe('available')
  })

  it('derives finished-lot status the same way', () => {
    expect(finishedStatus({ quantity: 5, remaining: 5, expiryDate: addDays(todayISO(), 10) })).toBe('available')
  })
})

describe('lib — reservations', () => {
  it('sums reserved quantities per raw lot', () => {
    const orders = [
      { status: 'active', reservations: [{ rawLotId: 'L1', quantity: 3 }] },
      { status: 'active', reservations: [{ rawLotId: 'L1', quantity: 2 }, { rawLotId: 'L2', quantity: 1 }] }
    ]
    const map = reservedRawQuantities(orders)
    expect(map.get('L1')).toBe(5)
    expect(map.get('L2')).toBe(1)
  })

  it('ignores reservations of non-active orders', () => {
    const orders = [{ status: 'completed', reservations: [{ rawLotId: 'L1', quantity: 9 }] }]
    expect(reservedRawQuantities(orders).get('L1')).toBeUndefined()
  })

  it('subtracts reservations from the available quantity', () => {
    const reserved = new Map([['L1', 4]])
    const lot = { id: 'L1', remaining: 10, expiryDate: addDays(todayISO(), 30) }
    expect(availableRawQuantity(lot, reserved)).toBe(6)
  })

  it('reports zero available for a non-available lot', () => {
    const lot = { id: 'L1', remaining: 10, expiryDate: addDays(todayISO(), -1) }
    expect(availableRawQuantity(lot, new Map())).toBe(0)
  })
})

describe('lib — store shape', () => {
  it('produces an empty store with the expected collections', () => {
    const store = emptyStore()
    expect(Array.isArray(store.rawLots)).toBe(true)
    expect(Array.isArray(store.finishedLots)).toBe(true)
    expect(Array.isArray(store.productionOrders)).toBe(true)
    expect(store.settings).toBeTruthy()
  })

  it('migrates records without throwing on an empty store', () => {
    expect(() => migrateRecordUnits(emptyStore())).not.toThrow()
  })

  it('formats grouped quantities as a readable string', () => {
    const items = [
      { quantity: 2, unit: 'كجم' },
      { quantity: 3, unit: 'كجم' }
    ]
    const out = formatGroupedQuantities(items)
    expect(typeof out).toBe('string')
    expect(out).toContain('كجم')
  })
})
