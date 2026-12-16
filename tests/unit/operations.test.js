import { describe, it, expect } from 'vitest'
import {
  receiveRawMaterial,
  saveSupplierEntity,
  saveMaterialEntity,
  checkMasterEntityDeletion,
  buildRawInventoryReport
} from '../../src/operations.js'
import { emptyStore, todayISO, addDays } from '../../src/lib.js'

/**
 * Domain tests for the operations layer.
 * These exercise the split modules through the public barrel, so they also
 * guard the refactor: if a module stops re-exporting something, these fail.
 */
function seedStore() {
  const store = emptyStore()
  store.suppliers = [{ id: 'sup-1', name: 'مورد اللحوم', code: 'S1', active: true }]
  store.materials = [{ id: 'mat-1', name: 'لحم بقري', code: 'M1', unit: 'كجم', baseUnit: 'كجم', active: true, defaultShelfDays: 30 }]
  store.warehouses = [{ id: 'wh-1', name: 'المخزن الرئيسي', code: 'W1', active: true }]
  store.storageLocations = [{ id: 'loc-1', warehouseId: 'wh-1', name: 'ثلاجة 1', code: 'L1', active: true }]
  return store
}

const validReceipt = (over = {}) => ({
  supplierId: 'sup-1',
  materialId: 'mat-1',
  batchNumber: 'B1',
  prodDate: todayISO(),
  quantity: 10,
  unit: 'كجم',
  warehouseId: 'wh-1',
  locationId: 'loc-1',
  ...over
})

describe('operations — raw receiving', () => {
  it('rejects a receipt with no supplier', () => {
    const res = receiveRawMaterial(seedStore(), validReceipt({ supplierId: '' }))
    expect(res.success).toBe(false)
  })

  it('rejects a receipt for an unknown material', () => {
    const res = receiveRawMaterial(seedStore(), validReceipt({ materialId: 'nope' }))
    expect(res.success).toBe(false)
  })

  it('accepts a valid receipt and creates a raw lot', () => {
    const res = receiveRawMaterial(seedStore(), validReceipt())
    expect(res.success).toBe(true)
    expect(res.store.rawLots.length).toBe(1)
    expect(res.store.rawLots[0].batchNumber).toBe('B1')
  })

  it('rejects a duplicate batch for the same supplier and material', () => {
    const first = receiveRawMaterial(seedStore(), validReceipt())
    expect(first.success).toBe(true)

    const second = receiveRawMaterial(first.store, validReceipt({ quantity: 5 }))
    expect(second.success).toBe(false)
  })

  it('rejects a zero or negative quantity', () => {
    const res = receiveRawMaterial(seedStore(), validReceipt({ quantity: 0 }))
    expect(res.success).toBe(false)
  })

  it('rejects a production date in the future', () => {
    const res = receiveRawMaterial(seedStore(), validReceipt({ prodDate: addDays(todayISO(), 3) }))
    expect(res.success).toBe(false)
  })

  it('rejects a storage location that does not belong to the warehouse', () => {
    const store = seedStore()
    store.storageLocations.push({ id: 'loc-2', warehouseId: 'wh-other', name: 'ثلاجة أخرى', code: 'L2', active: true })
    const res = receiveRawMaterial(store, validReceipt({ locationId: 'loc-2' }))
    expect(res.success).toBe(false)
  })
})

describe('operations — master data', () => {
  it('creates a supplier and rejects a duplicate code', () => {
    const store = seedStore()
    const created = saveSupplierEntity(store, { name: 'مورد جديد', code: 'S9' })
    expect(created.success).toBe(true)

    const dup = saveSupplierEntity(created.store, { name: 'مورد آخر', code: 'S9' })
    expect(dup.success).toBe(false)
  })

  it('rejects a supplier with an empty name', () => {
    expect(saveSupplierEntity(seedStore(), { name: '   ' }).success).toBe(false)
  })

  it('blocks deleting a supplier that is referenced by a raw lot', () => {
    const store = seedStore()
    store.rawLots = [{ id: 'lot-1', supplierId: 'sup-1', materialId: 'mat-1', batchNumber: 'B1', weight: 10, remaining: 10 }]
    const check = checkMasterEntityDeletion(store, 'suppliers', 'sup-1')
    expect(check.canDelete).toBe(false)
    expect(check.isLinked).toBe(true)
  })

  it('allows deleting an unreferenced supplier', () => {
    const check = checkMasterEntityDeletion(seedStore(), 'suppliers', 'sup-1')
    expect(check.canDelete).toBe(true)
  })

  it('rejects a material with a non-positive shelf life', () => {
    const res = saveMaterialEntity(seedStore(), { name: 'خامة', code: 'M9', unit: 'كجم', defaultShelfDays: 0 })
    expect(res.success).toBe(false)
  })

  it('rejects a material with a duplicate name', () => {
    const res = saveMaterialEntity(seedStore(), { name: 'لحم بقري', code: 'M9', unit: 'كجم', defaultShelfDays: 10 })
    expect(res.success).toBe(false)
  })
})

describe('operations — reports', () => {
  it('builds a raw inventory report from the store', () => {
    const store = seedStore()
    store.rawLots = [{
      id: 'lot-1', supplierId: 'sup-1', supplierName: 'مورد اللحوم',
      materialId: 'mat-1', materialName: 'لحم بقري', batchNumber: 'B1',
      weight: 10, remaining: 10, unit: 'كجم',
      receivedDate: todayISO(), expiryDate: addDays(todayISO(), 20)
    }]
    const report = buildRawInventoryReport(store, {})
    expect(Array.isArray(report)).toBe(true)
    expect(report.length).toBe(1)
  })

  it('returns an empty report for an empty store', () => {
    expect(buildRawInventoryReport(emptyStore(), {})).toEqual([])
  })
})
