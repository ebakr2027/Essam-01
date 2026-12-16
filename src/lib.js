export const STORAGE_KEY = 'meat-factory-erp:v1'

export const STANDARD_UNITS = [
  { id: 'كجم', name: 'كيلوجرام', type: 'weight', factorToBase: 1, baseUnit: 'كجم', allowDecimals: true },
  { id: 'جم', name: 'جرام', type: 'weight', factorToBase: 0.001, baseUnit: 'كجم', allowDecimals: true },
  { id: 'طن', name: 'طن متري', type: 'weight', factorToBase: 1000, baseUnit: 'كجم', allowDecimals: true },
  { id: 'لتر', name: 'لتر', type: 'volume', factorToBase: 1, baseUnit: 'لتر', allowDecimals: true },
  { id: 'مل', name: 'ملليلتر', type: 'volume', factorToBase: 0.001, baseUnit: 'لتر', allowDecimals: true },
  { id: 'قطعة', name: 'قطعة', type: 'count', factorToBase: 1, baseUnit: 'قطعة', allowDecimals: false },
  { id: 'عبوة', name: 'عبوة', type: 'count', factorToBase: 1, baseUnit: 'عبوة', allowDecimals: false },
  { id: 'كرتونة', name: 'كرتونة', type: 'count', factorToBase: 1, baseUnit: 'كرتونة', allowDecimals: false }
]

export function getAllUnits(customUnits = []) {
  const custom = Array.isArray(customUnits) ? customUnits : []
  const standardMap = new Map(STANDARD_UNITS.map(u => [u.id, u]))
  return [...STANDARD_UNITS, ...custom.filter(u => u && u.id && !standardMap.has(u.id))]
}

export function findUnit(unitName, customUnits = []) {
  if (!unitName) return STANDARD_UNITS[0]
  const trimmed = String(unitName).trim()
  const all = getAllUnits(customUnits)
  return all.find(u => u.id === trimmed || u.name === trimmed) || {
    id: trimmed,
    name: trimmed,
    type: 'custom',
    factorToBase: 1,
    baseUnit: trimmed,
    allowDecimals: true
  }
}

export function isCountUnit(unitName, customUnits = []) {
  if (!unitName) return false
  const def = findUnit(unitName, customUnits)
  if (def && def.type) {
    return def.type === 'count'
  }
  return ['قطعة', 'عبوة', 'كرتونة', 'صندوق'].includes(String(unitName).trim())
}

export function validateUnitQuantity(quantity, unitName, customUnits = []) {
  const num = Number(quantity)
  if (!Number.isFinite(num) || num <= 0) {
    return { valid: false, error: 'الكمية يجب أن تكون رقماً محدوداً أكبر من صفر.' }
  }
  const unitDef = findUnit(unitName, customUnits)
  if (unitDef && (unitDef.allowDecimals === false || unitDef.type === 'count')) {
    if (Math.abs(num - Math.round(num)) > 0.0000001) {
      return { valid: false, error: 'الوحدة [' + (unitDef.name || unitName) + '] وحدة عدّية ولا تقبل كسوراً؛ أدخل عدداً صحيحاً.' }
    }
  }
  return { valid: true, value: num }
}

export function groupQuantitiesByUnit(items = [], getQty = item => item.quantity, getUnit = item => item.unit || 'كجم') {
  const map = new Map()
  for (const item of items) {
    const qty = Number(getQty(item) || 0)
    const unit = (getUnit(item) || 'كجم').trim()
    map.set(unit, (map.get(unit) || 0) + qty)
  }
  return [...map.entries()].map(([unit, total]) => ({ unit, total: Number(total.toFixed(4)) }))
}

export function formatGroupedQuantities(items = [], getQty = item => item.quantity, getUnit = item => item.unit || 'كجم') {
  const grouped = groupQuantitiesByUnit(items, getQty, getUnit)
  if (!grouped.length) return '0'
  return grouped.map(g => number(g.total) + ' ' + g.unit).join(' + ')
}

export function convertQuantity(arg1, arg2, arg3, arg4, arg5, arg6) {
  let quantity, fromUnit, toUnit, itemConversions, density, customUnits
  if (typeof arg1 === 'object' && arg1 !== null && ('quantity' in arg1 || 'fromUnit' in arg1)) {
    quantity = arg1.quantity
    fromUnit = arg1.fromUnit
    toUnit = arg1.toUnit
    itemConversions = arg1.itemConversions
    density = arg1.density
    customUnits = arg1.customUnits
  } else {
    quantity = arg1
    fromUnit = arg2
    toUnit = arg3
    itemConversions = arg4
    density = arg5
    customUnits = arg6
  }

  const num = Number(quantity)
  if (!Number.isFinite(num)) {
    return { success: false, error: 'الكمية المراد تحويلها غير صالحة.' }
  }

  const uFrom = (fromUnit || 'كجم').trim()
  const uTo = (toUnit || 'كجم').trim()

  if (uFrom === uTo) {
    return { success: true, quantity: num, factor: 1 }
  }

  // 1. Direct item-specific conversions list & validation
  const rawConvList = Array.isArray(itemConversions) ? itemConversions : []
  // Filter out invalid self-conversions (e.g. fromUnit === toUnit)
  const convList = rawConvList.filter(c => {
    if (!c) return false
    const fU = (c.fromUnit || c.unit || '').trim()
    const tU = (c.toUnit || c.baseUnit || '').trim()
    if (fU && tU && fU === tU) return false
    return true
  })

  // Check if any specified conversion involving fromUnit or toUnit has an invalid/non-positive factor
  for (const c of convList) {
    const fU = (c.fromUnit || c.unit || '').trim()
    const tU = (c.toUnit || c.baseUnit || '').trim()
    if (fU === uFrom || tU === uFrom || fU === uTo || tU === uTo) {
      const rawFactor = c.factor !== undefined ? c.factor : c.factorToBase
      const factorNum = Number(rawFactor)
      if (!Number.isFinite(factorNum) || factorNum <= 0) {
        return {
          success: false,
          error: 'معامل التحويل للصنف غير صالح (يجب أن يكون رقماً موجباً أكبر من صفر).'
        }
      }
    }
  }

  // Build conversion graph
  const adj = new Map()
  function addEdge(a, b, factor) {
    if (!a || !b || a === b || !Number.isFinite(factor) || factor <= 0) return
    if (!adj.has(a)) adj.set(a, [])
    if (!adj.has(b)) adj.set(b, [])
    adj.get(a).push({ to: b, factor })
    adj.get(b).push({ to: a, factor: 1 / factor })
  }

  // 1. Add item-specific conversions first (highest priority)
  for (const c of convList) {
    const fU = (c.fromUnit || c.unit || '').trim()
    const tU = (c.toUnit || c.baseUnit || '').trim()
    const rawF = c.factor !== undefined ? c.factor : c.factorToBase
    const f = Number(rawF)
    if (fU && tU && fU !== tU && Number.isFinite(f) && f > 0) {
      addEdge(fU, tU, f)
    } else if (fU && !tU && Number.isFinite(f) && f > 0) {
      addEdge(fU, '__ITEM_RATIO_BASE__', f)
    }
  }

  // 2. Add standard category conversions
  addEdge('كجم', 'جم', 1000)
  addEdge('طن', 'كجم', 1000)
  addEdge('لتر', 'مل', 1000)

  // 3. Add custom units with valid baseUnit and factorToBase
  // Custom unit with factor 1 to itself is strictly not treated as conversion to other units
  const customList = Array.isArray(customUnits) ? customUnits : []
  for (const cu of customList) {
    if (!cu || !cu.id) continue
    const cId = String(cu.id).trim()
    const bUnit = String(cu.baseUnit || '').trim()
    const factor = Number(cu.factorToBase)
    if (cId && bUnit && cId !== bUnit && Number.isFinite(factor) && factor > 0) {
      addEdge(cId, bUnit, factor)
    }
  }

  // 4. Add density bridge between weight (كجم) and volume (لتر) if provided
  const d = Number(density)
  if (Number.isFinite(d) && d > 0) {
    // 1 لتر = d كجم
    addEdge('لتر', 'كجم', d)
  }

  // BFS search for shortest conversion path
  const queue = [{ unit: uFrom, factor: 1 }]
  const visited = new Set([uFrom])
  let foundFactor = null

  while (queue.length > 0) {
    const { unit: current, factor: currentFactor } = queue.shift()
    if (current === uTo) {
      foundFactor = currentFactor
      break
    }
    const neighbors = adj.get(current) || []
    for (const edge of neighbors) {
      if (!visited.has(edge.to)) {
        visited.add(edge.to)
        queue.push({ unit: edge.to, factor: currentFactor * edge.factor })
      }
    }
  }

  if (foundFactor !== null) {
    const res = Number((num * foundFactor).toFixed(9))
    return { success: true, quantity: res, factor: foundFactor }
  }

  // Identify categories for informative rejection message
  const fromDef = findUnit(uFrom, customUnits)
  const toDef = findUnit(uTo, customUnits)
  const isWeightFrom = fromDef?.type === 'weight' || ['كجم', 'جم', 'طن'].includes(uFrom)
  const isVolumeFrom = fromDef?.type === 'volume' || ['لتر', 'مل'].includes(uFrom)
  const isWeightTo = toDef?.type === 'weight' || ['كجم', 'جم', 'طن'].includes(uTo)
  const isVolumeTo = toDef?.type === 'volume' || ['لتر', 'مل'].includes(uTo)

  if ((isWeightFrom && isVolumeTo) || (isVolumeFrom && isWeightTo)) {
    return {
      success: false,
      error: 'التحويل بين فئات مختلفة (مثل الوزن والحجم) غير مسموح دون تحديد معامل تحويل خاص بالصنف أو الكثافة.'
    }
  }

  return {
    success: false,
    error: 'لا يوجد معامل تحويل معرّف للصنف بين [' + uFrom + '] و [' + uTo + ']. يرجى إدخال معامل التحويل في بطاقة الصنف أولاً.'
  }
}

export function formatQuantityWithUnit(qty, unit = 'كجم', digits = 2) {
  return number(qty, digits) + ' ' + (unit || 'كجم')
}

export function emptyStore() {
  return {
    schemaVersion: 1,
    settings: {
      factoryName: 'مصنع البكر',
      expiryAlertDays: 7,
      units: []
    },
    suppliers: [],
    materials: [],
    distributors: [],
    warehouses: [],
    storageLocations: [],
    representatives: [],
    vehicles: [],
    roles: [],
    users: [],
    rawLots: [],
    products: [],
    productionOrders: [],
    finishedLots: [],
    dispatches: [],
    returns: [],
    qualityRecords: [],
    movements: []
  }
}

export function migrateRecordUnits(store) {
  if (!store || typeof store !== 'object') return store
  return {
    ...store,
    warehouses: Array.isArray(store.warehouses) ? store.warehouses : [],
    storageLocations: Array.isArray(store.storageLocations) ? store.storageLocations : [],
    representatives: Array.isArray(store.representatives) ? store.representatives : [],
    vehicles: Array.isArray(store.vehicles) ? store.vehicles : [],
    roles: Array.isArray(store.roles) ? store.roles : [],
    users: Array.isArray(store.users) ? store.users : [],
    materials: (store.materials || []).map(m => ({
      ...m,
      unit: m.unit || 'كجم',
      baseUnit: m.baseUnit || m.unit || 'كجم',
      conversions: Array.isArray(m.conversions) ? m.conversions : []
    })),
    products: (store.products || []).map(p => ({
      ...p,
      baseUnit: p.baseUnit || 'كجم',
      stages: Array.isArray(p.stages) ? p.stages : [],
      conversions: Array.isArray(p.conversions) ? p.conversions : [],
      recipe: (p.recipe || []).map(r => ({
        ...r,
        unit: r.unit || 'كجم'
      }))
    })),
    rawLots: (store.rawLots || []).map(r => {
      let exp = r.expiryDate
      let stat = r.status
      const hasExplicitExpiry = (r.expiryDate !== undefined && r.expiryDate !== null && String(r.expiryDate).trim() !== '')
      const trimmedExp = hasExplicitExpiry ? String(r.expiryDate).trim() : ''
      const hasValidProd = (r.prodDate !== undefined && r.prodDate !== null && typeof r.prodDate === 'string' && isValidCalendarDate(r.prodDate.trim()))
      const hasShelfDaysProp = (r.shelfDays !== undefined && r.shelfDays !== null && String(r.shelfDays).trim() !== '')
      const shelfDaysNum = Number(r.shelfDays)
      const hasValidShelf = (Number.isFinite(shelfDaysNum) && Number.isInteger(shelfDaysNum) && shelfDaysNum > 0)

      if (hasExplicitExpiry) {
        if (isValidCalendarDate(trimmedExp)) {
          exp = trimmedExp
          if (hasShelfDaysProp) {
            if (!hasValidShelf) {
              stat = 'blocked'
            } else if (hasValidProd) {
              const calc = addDays(r.prodDate.trim(), shelfDaysNum)
              if (!isValidCalendarDate(calc)) {
                stat = 'blocked'
              }
            }
          }
        } else {
          // Explicit impossible/invalid calendar date: do NOT replace with calculated date.
          // Preserve original value and isolate lot to blocked.
          exp = r.expiryDate
          stat = 'blocked'
        }
      } else if (hasValidProd && hasValidShelf) {
        // Genuinely absent expiryDate with valid production & shelfDays: calculate effective expiry date
        const calculated = addDays(r.prodDate.trim(), shelfDaysNum)
        if (isValidCalendarDate(calculated)) {
          exp = calculated
        } else {
          // Calculated date is not a valid calendar date: retain source data and isolate lot to blocked
          exp = r.expiryDate !== undefined ? r.expiryDate : ''
          stat = 'blocked'
        }
      } else {
        // Missing expiryDate and unable to derive valid date (shelfDays missing, non-integer, <= 0, or invalid prodDate):
        // Isolate from usage until reviewed without fabricating historical dates
        exp = r.expiryDate !== undefined ? r.expiryDate : ''
        stat = 'blocked'
      }

      return {
        ...r,
        expiryDate: exp,
        status: stat,
        unit: r.unit || 'كجم',
        warehouseId: r.warehouseId || '',
        locationId: r.locationId || '',
        warehouseName: r.warehouseName || '',
        locationName: r.locationName || '',
        location: r.location || ''
      }
    }),
    finishedLots: (store.finishedLots || []).map(f => {
      let exp = f.expiryDate
      let stat = f.status
      const hasExplicitExpiry = (f.expiryDate !== undefined && f.expiryDate !== null && String(f.expiryDate).trim() !== '')
      const trimmedExp = hasExplicitExpiry ? String(f.expiryDate).trim() : ''
      const hasValidProd = (f.prodDate !== undefined && f.prodDate !== null && typeof f.prodDate === 'string' && isValidCalendarDate(f.prodDate.trim()))
      const hasShelfDaysProp = (f.shelfDays !== undefined && f.shelfDays !== null && String(f.shelfDays).trim() !== '')
      const shelfDaysNum = Number(f.shelfDays)
      const hasValidShelf = (Number.isFinite(shelfDaysNum) && Number.isInteger(shelfDaysNum) && shelfDaysNum > 0)

      if (hasExplicitExpiry) {
        if (isValidCalendarDate(trimmedExp)) {
          exp = trimmedExp
          if (hasShelfDaysProp) {
            if (!hasValidShelf) {
              stat = 'blocked'
            } else if (hasValidProd) {
              const calc = addDays(f.prodDate.trim(), shelfDaysNum)
              if (!isValidCalendarDate(calc)) {
                stat = 'blocked'
              }
            }
          }
        } else {
          // Explicit impossible/invalid calendar date: do NOT replace with calculated date.
          // Preserve original value and isolate lot to blocked.
          exp = f.expiryDate
          stat = 'blocked'
        }
      } else if (hasValidProd && hasValidShelf) {
        // Genuinely absent expiryDate with valid production & shelfDays: calculate effective expiry date
        const calculated = addDays(f.prodDate.trim(), shelfDaysNum)
        if (isValidCalendarDate(calculated)) {
          exp = calculated
        } else {
          // Calculated date is not a valid calendar date: retain source data and isolate lot to blocked
          exp = f.expiryDate !== undefined ? f.expiryDate : ''
          stat = 'blocked'
        }
      } else {
        // Missing expiryDate and unable to derive valid date (shelfDays missing, non-integer, <= 0, or invalid prodDate):
        // Isolate from usage until reviewed without fabricating historical dates
        exp = f.expiryDate !== undefined ? f.expiryDate : ''
        stat = 'blocked'
      }

      return {
        ...f,
        expiryDate: exp,
        status: stat,
        unit: f.unit || 'كجم',
        warehouseId: f.warehouseId || '',
        locationId: f.locationId || '',
        warehouseName: f.warehouseName || '',
        locationName: f.locationName || '',
        location: f.location || '',
        rawTrace: Array.isArray(f.rawTrace) ? f.rawTrace.map(t => ({
          ...t,
          unit: t.unit || 'كجم'
        })) : f.rawTrace
      }
    }),
    productionOrders: (store.productionOrders || []).map(o => ({
      ...o,
      unit: o.unit || 'كجم',
      stages: Array.isArray(o.stages) ? o.stages : [],
      recipeSnapshot: Array.isArray(o.recipeSnapshot) ? o.recipeSnapshot.map(r => ({
        ...r,
        unit: r.unit || 'كجم'
      })) : o.recipeSnapshot,
      reservations: Array.isArray(o.reservations) ? o.reservations.map(res => ({
        ...res,
        unit: res.unit || 'كجم'
      })) : o.reservations,
      rawTrace: Array.isArray(o.rawTrace) ? o.rawTrace.map(t => ({
        ...t,
        unit: t.unit || 'كجم'
      })) : o.rawTrace
    })),
    dispatches: (store.dispatches || []).map(d => ({
      ...d,
      vehicleId: d.vehicleId || '',
      vehiclePlateNumber: d.vehiclePlateNumber || d.vehicleNumber || '',
      vehicleNumber: d.vehicleNumber || d.vehiclePlateNumber || '',
      representativeId: d.representativeId || '',
      representativeName: d.representativeName || '',
      items: Array.isArray(d.items) ? d.items.map(it => ({
        ...it,
        unit: it.unit || 'كجم'
      })) : d.items
    })),
    returns: (store.returns || []).map(ret => ({
      ...ret,
      unit: ret.unit || 'كجم'
    })),
    movements: (store.movements || []).map(m => ({
      ...m,
      unit: m.unit || 'كجم'
    }))
  }
}

export function loadStore() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (!saved) return emptyStore()
    const parsed = JSON.parse(saved)
    const base = emptyStore()
    const normalized = {
      ...base,
      ...parsed,
      settings: { ...base.settings, ...(parsed.settings || {}), units: Array.isArray(parsed.settings?.units) ? parsed.settings.units : [] },
      suppliers: Array.isArray(parsed.suppliers) ? parsed.suppliers : [],
      materials: Array.isArray(parsed.materials) ? parsed.materials : [],
      distributors: Array.isArray(parsed.distributors) ? parsed.distributors : [],
      warehouses: Array.isArray(parsed.warehouses) ? parsed.warehouses : [],
      storageLocations: Array.isArray(parsed.storageLocations) ? parsed.storageLocations : [],
      representatives: Array.isArray(parsed.representatives) ? parsed.representatives : [],
      vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : [],
      roles: Array.isArray(parsed.roles) ? parsed.roles : [],
      users: Array.isArray(parsed.users) ? parsed.users : [],
      rawLots: Array.isArray(parsed.rawLots) ? parsed.rawLots : [],
      products: Array.isArray(parsed.products) ? parsed.products : [],
      productionOrders: Array.isArray(parsed.productionOrders) ? parsed.productionOrders : [],
      finishedLots: Array.isArray(parsed.finishedLots) ? parsed.finishedLots : [],
      dispatches: Array.isArray(parsed.dispatches) ? parsed.dispatches : [],
      returns: Array.isArray(parsed.returns) ? parsed.returns : [],
      qualityRecords: Array.isArray(parsed.qualityRecords) ? parsed.qualityRecords : [],
      movements: Array.isArray(parsed.movements) ? parsed.movements : []
    }
    return migrateRecordUnits(normalized)
  } catch {
    return emptyStore()
  }
}

export function makeId(prefix = 'id') {
  const random = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 11)
  return prefix + '-' + random
}

export function todayISO() {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}

export function isValidCalendarDate(dateValue) {
  if (!dateValue || typeof dateValue !== 'string') return false
  const trimmed = dateValue.trim()
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year &&
         date.getUTCMonth() === month - 1 &&
         date.getUTCDate() === day
}

export function addDays(dateValue, dayCount) {
  if (!isValidCalendarDate(dateValue)) return ''
  const [year, month, day] = dateValue.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + Number(dayCount || 0))
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0')
  ].join('-')
}

export function daysUntil(dateValue, fromDate = todayISO()) {
  if (!isValidCalendarDate(dateValue) || !isValidCalendarDate(fromDate)) return null
  const [y1, m1, d1] = fromDate.split('-').map(Number)
  const [y2, m2, d2] = dateValue.split('-').map(Number)
  const from = Date.UTC(y1, m1 - 1, d1)
  const to = Date.UTC(y2, m2 - 1, d2)
  return Math.round((to - from) / 86400000)
}

export function formatDate(value) {
  if (!value) return '—'
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  })
}

export function number(value, digits = 2) {
  return new Intl.NumberFormat('ar-EG', { maximumFractionDigits: digits }).format(Number(value || 0))
}

export function makeCode(prefix, existingItems = []) {
  const date = todayISO().replaceAll('-', '')
  const count = existingItems.filter(item => String(item.code || item.receiptNumber || item.batchNumber || '').startsWith(prefix + '-' + date)).length + 1
  return prefix + '-' + date + '-' + String(count).padStart(3, '0')
}

/**
 * Derives valid effective expiry date, safely computing from prodDate + shelfDays if missing,
 * without fabricating historical dates when both are absent, and isolating invalid calendar dates.
 */
export function getEffectiveExpiryDate(lot) {
  if (!lot) return null

  // If shelfDays is present and non-empty, it MUST be a positive integer.
  // If shelfDays is invalid, non-integer, <= 0, or exceeds calendar bounds with prodDate,
  // do not derive or allow an effective expiry date, ensuring the lot cannot be made available.
  const hasShelfDaysProp = (lot.shelfDays !== undefined && lot.shelfDays !== null && String(lot.shelfDays).trim() !== '')
  if (hasShelfDaysProp) {
    const shelfNum = Number(lot.shelfDays)
    if (!Number.isFinite(shelfNum) || !Number.isInteger(shelfNum) || shelfNum <= 0) {
      return null
    }
    if (lot.prodDate && typeof lot.prodDate === 'string' && isValidCalendarDate(lot.prodDate.trim())) {
      const calc = addDays(lot.prodDate.trim(), shelfNum)
      if (!isValidCalendarDate(calc)) {
        return null
      }
    }
  }

  // 1. Explicit expiry date: accepted if valid calendar date
  // (If shelfDays is completely absent, legacy records with valid explicit expiryDate are accepted)
  if (lot.expiryDate && typeof lot.expiryDate === 'string') {
    const trimmed = lot.expiryDate.trim()
    if (trimmed && isValidCalendarDate(trimmed)) {
      return trimmed
    }
    // Explicit invalid calendar date (e.g. 2026-99-99, 2026-02-30) is invalid
    if (trimmed) return null
  }

  // 2. Absent expiry date: derive from valid prodDate + valid positive integer shelfDays
  if (lot.prodDate && typeof lot.prodDate === 'string') {
    const trimmedProd = lot.prodDate.trim()
    const shelfNum = Number(lot.shelfDays)
    if (isValidCalendarDate(trimmedProd) && Number.isFinite(shelfNum) && Number.isInteger(shelfNum) && shelfNum > 0) {
      const calculated = addDays(trimmedProd, shelfNum)
      if (isValidCalendarDate(calculated)) {
        return calculated
      }
    }
  }
  return null
}

export function rawStatus(lot, fromDate = todayISO()) {
  if (!lot) return 'blocked'
  if (Number(lot.remaining) <= 0) return 'consumed'
  if (lot.status === 'pending_qc' || lot.status === 'rejected' || lot.status === 'blocked') return lot.status

  const hasShelfDaysProp = (lot.shelfDays !== undefined && lot.shelfDays !== null && String(lot.shelfDays).trim() !== '')
  if (hasShelfDaysProp) {
    const shelfNum = Number(lot.shelfDays)
    if (!Number.isFinite(shelfNum) || !Number.isInteger(shelfNum) || shelfNum <= 0) {
      return 'blocked'
    }
    if (lot.prodDate && typeof lot.prodDate === 'string' && isValidCalendarDate(lot.prodDate.trim())) {
      const calc = addDays(lot.prodDate.trim(), shelfNum)
      if (!isValidCalendarDate(calc)) {
        return 'blocked'
      }
    }
  }

  const effectiveExpiry = getEffectiveExpiryDate(lot)
  if (!effectiveExpiry || !isValidCalendarDate(effectiveExpiry)) {
    // Isolate lots lacking valid expiry date from use until reviewed
    return 'blocked'
  }

  // Valid until end of expiry date day (daysUntil >= 0). Prohibited from use starting next day (daysUntil < 0).
  const days = daysUntil(effectiveExpiry, fromDate)
  if (days === null || days < 0) return 'expired'
  return 'available'
}

export function reservedRawQuantities(productionOrders = []) {
  const reserved = new Map()
  for (const order of productionOrders) {
    if (order.status !== 'active' || !Array.isArray(order.reservations)) continue
    for (const reservation of order.reservations) {
      const quantity = Number(reservation.quantity || 0)
      if (!reservation.rawLotId || quantity <= 0) continue
      reserved.set(reservation.rawLotId, (reserved.get(reservation.rawLotId) || 0) + quantity)
    }
  }
  return reserved
}

export function availableRawQuantity(lot, reserved = new Map(), fromDate = todayISO()) {
  if (rawStatus(lot, fromDate) !== 'available') return 0
  return Math.max(0, Number((Number(lot.remaining || 0) - Number(reserved.get(lot.id) || 0)).toFixed(9)))
}

export function finishedStatus(lot, fromDate = todayISO()) {
  if (!lot) return 'blocked'
  if (Number(lot.remaining) <= 0) return 'depleted'
  if (lot.status === 'blocked' || lot.status === 'quarantine' || lot.status === 'rejected') return lot.status

  const hasShelfDaysProp = (lot.shelfDays !== undefined && lot.shelfDays !== null && String(lot.shelfDays).trim() !== '')
  if (hasShelfDaysProp) {
    const shelfNum = Number(lot.shelfDays)
    if (!Number.isFinite(shelfNum) || !Number.isInteger(shelfNum) || shelfNum <= 0) {
      return 'blocked'
    }
    if (lot.prodDate && typeof lot.prodDate === 'string' && isValidCalendarDate(lot.prodDate.trim())) {
      const calc = addDays(lot.prodDate.trim(), shelfNum)
      if (!isValidCalendarDate(calc)) {
        return 'blocked'
      }
    }
  }

  const effectiveExpiry = getEffectiveExpiryDate(lot)
  if (!effectiveExpiry || !isValidCalendarDate(effectiveExpiry)) {
    return 'blocked'
  }

  // Valid until end of expiry date day. Prohibited next day.
  const days = daysUntil(effectiveExpiry, fromDate)
  if (days === null || days < 0) return 'expired'
  return 'available'
}

export function movementRow({ type, typeLabel = '', itemName, batchNumber, quantity, unit = 'كجم', reference, note = '' }) {
  return {
    id: makeId('mov'),
    type,
    typeLabel,
    itemName,
    batchNumber,
    quantity: Number(quantity || 0),
    unit: unit || 'كجم',
    reference: reference || '',
    note,
    date: new Date().toISOString()
  }
}

export function exportStore(store) {
  return JSON.stringify({ ...store, exportedAt: new Date().toISOString() }, null, 2)
}

export function saveStoreToStorage(store, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  if (!storage) {
    throw new Error('بيئة التخزين (localStorage) غير متوفرة.')
  }
  const base = emptyStore()
  const normalized = {
    ...base,
    ...store,
    schemaVersion: 1,
    settings: {
      factoryName: typeof store?.settings?.factoryName === 'string' && store.settings.factoryName.trim() ? store.settings.factoryName.trim() : base.settings.factoryName,
      expiryAlertDays: Number.isInteger(store?.settings?.expiryAlertDays) && store.settings.expiryAlertDays >= 0 ? store.settings.expiryAlertDays : base.settings.expiryAlertDays,
      units: Array.isArray(store?.settings?.units) ? store.settings.units : (base.settings.units || [])
    },
    suppliers: Array.isArray(store?.suppliers) ? store.suppliers : [],
    materials: Array.isArray(store?.materials) ? store.materials : [],
    distributors: Array.isArray(store?.distributors) ? store.distributors : [],
    rawLots: Array.isArray(store?.rawLots) ? store.rawLots : [],
    products: Array.isArray(store?.products) ? store.products : [],
    productionOrders: Array.isArray(store?.productionOrders) ? store.productionOrders : [],
    finishedLots: Array.isArray(store?.finishedLots) ? store.finishedLots : [],
    dispatches: Array.isArray(store?.dispatches) ? store.dispatches : [],
    returns: Array.isArray(store?.returns) ? store.returns : [],
    movements: Array.isArray(store?.movements) ? store.movements : []
  }
  const serialized = JSON.stringify(normalized)
  storage.setItem(STORAGE_KEY, serialized)
  return normalized
}
