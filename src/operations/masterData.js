import {
  isCountUnit,
  makeId,
  todayISO
} from '../lib.js'
import {
  canModifyItemUnitOrConversions,
  validateWarehouseLocationLink
} from './shared.js'

export function checkMasterEntityDeletion(store, entityType, id) {
  let isLinked = false
  let reason = ''

  if (entityType === 'suppliers') {
    isLinked = (store.rawLots || []).some(r => r.supplierId === id)
    if (isLinked) reason = 'المورد مرتبط بتشغيلات خام مسجلة في المخزن.'
  } else if (entityType === 'materials') {
    const inLots = (store.rawLots || []).some(r => r.materialId === id)
    const inRecipes = (store.products || []).some(p => (p.recipe || []).some(item => item.materialId === id))
    isLinked = inLots || inRecipes
    if (isLinked) reason = inLots ? 'الخامة مرتبطة بتشغيلات استلام خام سابقة.' : 'الخامة مستخدمة في وصفة منتج مسجل.'
  } else if (entityType === 'distributors') {
    isLinked = (store.dispatches || []).some(d => d.recipientId === id)
    if (isLinked) reason = 'جهة التوزيع مرتبطة بأذونات صرف وتوزيع مسجلة.'
  } else if (entityType === 'products') {
    const inOrders = (store.productionOrders || []).some(o => o.productId === id)
    const inLots = (store.finishedLots || []).some(f => f.productId === id)
    const inDispatches = (store.dispatches || []).some(d => (d.items || []).some(it => it.productId === id))
    isLinked = inOrders || inLots || inDispatches
    if (isLinked) reason = 'المنتج مرتبط بأوامر تصنيع أو تشغيلات تامة أو أذونات صرف سابقة.'
  } else if (entityType === 'warehouses') {
    const inLocations = (store.storageLocations || []).some(l => l.warehouseId === id)
    const inRawLots = (store.rawLots || []).some(r => r.warehouseId === id)
    const inFinLots = (store.finishedLots || []).some(f => f.warehouseId === id)
    const inMaterials = (store.materials || []).some(m => m.defaultWarehouseId === id)
    isLinked = inLocations || inRawLots || inFinLots || inMaterials
    if (isLinked) {
      reason = inLocations ? 'المخزن يحتوي على مواقع تخزين معرفة.' : 'المخزن مرتبط بتشغيلات خام أو منتج نهائي مسجلة في النظام.'
    }
  } else if (entityType === 'storageLocations') {
    const inRawLots = (store.rawLots || []).some(r => r.locationId === id)
    const inFinLots = (store.finishedLots || []).some(f => f.locationId === id)
    const inMaterials = (store.materials || []).some(m => m.defaultStorageLocationId === id)
    isLinked = inRawLots || inFinLots || inMaterials
    if (isLinked) {
      reason = 'موقع التخزين مرتبط بتشغيلات استلام أو إنتاج أو بخامة محددة.'
    }
  } else if (entityType === 'representatives') {
    isLinked = (store.dispatches || []).some(d => d.representativeId === id)
    if (isLinked) reason = 'المندوب مرتبط بأذونات صرف وتوزيع مسجلة.'
  } else if (entityType === 'vehicles') {
    isLinked = (store.dispatches || []).some(d => d.vehicleId === id)
    if (isLinked) reason = 'المركبة مرتبطة بأذونات صرف وتوزيع مسجلة.'
  } else if (entityType === 'roles') {
    isLinked = (store.users || []).some(u => u.roleId === id)
    if (isLinked) reason = 'الدور الوظيفي مرتبط بمستخدمين مسجلين في النظام.'
  } else if (entityType === 'users') {
    isLinked = false
  }

  return { canDelete: !isLinked, isLinked, reason }
}

/**
 * Delete unreferenced master entity
 */

export function deleteMasterEntity(store, entityType, id) {
  const check = checkMasterEntityDeletion(store, entityType, id)
  if (check.isLinked) {
    return { success: false, error: 'لا يمكن الحذف النهائي: ' + check.reason + ' يرجى استخدام التعطيل بدلاً من ذلك.' }
  }

  return {
    success: true,
    store: {
      ...store,
      [entityType]: (store[entityType] || []).filter(item => item.id !== id)
    }
  }
}

/**
 * Save (create or edit) product, recipe, units, and manufacturing stages definition.
 * Strictly preserves active status when editing.
 * Blocks changing baseUnit if product has operational history.
 * Blocks deleting stages if product is already used in production orders.
 */

export function saveProductEntity(store, draft = {}) {
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اكتب اسم المنتج' }

  const products = store.products || []
  if (products.some(p => p.id !== draft.id && p.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم المنتج مسجل بالفعل' }
  }

  const code = (draft.code || '').trim()
  if (code && products.some(p => p.id !== draft.id && p.code && p.code.trim().toLowerCase() === code.toLowerCase())) {
    return { success: false, error: 'كود المنتج مسجل بالفعل لمنتج آخر' }
  }

  const shelfDays = Number(draft.shelfDays)
  if (!Number.isFinite(shelfDays) || !Number.isInteger(shelfDays) || shelfDays <= 0) {
    return { success: false, error: 'مدة صلاحية المنتج يجب أن تكون رقماً صحيحاً موجباً أكبر من صفر' }
  }

  const baseUnit = (draft.baseUnit || 'كجم').trim()
  const isDiscrete = isCountUnit(baseUnit, store.settings?.units)
  let weightPerUnitKg = draft.weightPerUnitKg !== undefined && draft.weightPerUnitKg !== '' ? Number(draft.weightPerUnitKg) : null

  if (isDiscrete) {
    if (!Number.isFinite(weightPerUnitKg) || weightPerUnitKg <= 0) {
      return {
        success: false,
        error: 'المنتج النهائي الذي يُدار بالعبوة أو القطعة يحتاج إلى تحديد وزن الوحدة بالكيلوجرام لحساب الوصفة بدقة.'
      }
    }
  }

  // Validate and normalize product conversions
  const rawConversions = Array.isArray(draft.conversions) ? draft.conversions : []
  const normalizedConversions = []
  for (let i = 0; i < rawConversions.length; i++) {
    const c = rawConversions[i]
    if (!c || typeof c !== 'object') continue
    const fromUnit = (c.fromUnit || c.unit || '').trim()
    const toUnit = (c.toUnit || c.baseUnit || baseUnit).trim()
    const factor = Number(c.factor !== undefined ? c.factor : c.factorToBase)
    if (!fromUnit || !toUnit) {
      return { success: false, error: 'أدخل وحدات صالحة في سطر التحويل رقم ' + (i + 1) }
    }
    if (fromUnit === toUnit) {
      return { success: false, error: 'لا يمكن تعريف تحويل الوحدة [' + fromUnit + '] إلى نفسها.' }
    }
    if (!Number.isFinite(factor) || factor <= 0) {
      return { success: false, error: 'معامل التحويل بين [' + fromUnit + '] و [' + toUnit + '] يجب أن يكون رقماً موجباً أكبر من صفر.' }
    }
    normalizedConversions.push({
      id: c.id || makeId('cnv'),
      fromUnit,
      factor,
      toUnit
    })
  }

  // Check unit modification and existing conversion protection
  if (draft.id) {
    const unitCheck = canModifyItemUnitOrConversions(store, 'products', draft.id, baseUnit, normalizedConversions)
    if (!unitCheck.allowed) {
      return { success: false, error: unitCheck.reason }
    }
  }

  const recipe = Array.isArray(draft.recipe) ? draft.recipe : []
  if (!recipe.length || recipe.some(row => !row.materialId || !Number.isFinite(Number(row.qtyPer100)) || Number(row.qtyPer100) <= 0)) {
    return { success: false, error: 'أكمل مكونات الوصفة وكمياتها، ويجب أن تكون الكمية أكبر من صفر' }
  }

  const usedMaterials = recipe.map(r => r.materialId)
  if (new Set(usedMaterials).size !== usedMaterials.length) {
    return { success: false, error: 'لا تكرر الخامة في الوصفة؛ اجمع الكمية في سطر واحد' }
  }

  const materials = store.materials || []
  for (const matId of usedMaterials) {
    if (!materials.some(m => m.id === matId)) {
      return { success: false, error: 'الخامة المحددة في الوصفة غير مسجلة في قائمة الخامات' }
    }
  }

  const existing = draft.id ? products.find(p => p.id === draft.id) : null

  // Stages validation & deletion protection
  const stagesDraft = Array.isArray(draft.stages) ? draft.stages : []
  for (let i = 0; i < stagesDraft.length; i++) {
    const stg = stagesDraft[i]
    if (!stg || typeof stg !== 'object' || !stg.name || !stg.name.trim()) {
      return { success: false, error: 'اسم مرحلة التصنيع لا يمكن أن يكون فارغاً (مرحلة رقم ' + (i + 1) + ').' }
    }
  }

  if (existing) {
    const isUsedInOrders = (store.productionOrders || []).some(o => o.productId === draft.id)
    if (isUsedInOrders) {
      const existingStageIds = (existing.stages || []).map(s => s.id)
      const newStageIds = new Set(stagesDraft.map(s => s.id))
      const hasDeletedStages = existingStageIds.some(id => !newStageIds.has(id))
      if (hasDeletedStages) {
        return {
          success: false,
          error: 'لا يمكن حذف مراحل تصنيع لمنتج تم استخدامه بالفعل في أوامر تصنيع للحفاظ على اتساق السجلات والتتبع.'
        }
      }
    }
  }

  const normalizedStages = stagesDraft.map((stg, idx) => ({
    id: stg.id || makeId('stg'),
    name: stg.name.trim(),
    order: Number(stg.order || idx + 1),
    isMandatory: stg.isMandatory !== false,
    description: (stg.description || '').trim()
  })).sort((a, b) => a.order - b.order)

  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const product = {
    ...draft,
    id: draft.id || makeId('prd'),
    name,
    code,
    shelfDays,
    baseUnit,
    weightPerUnitKg: isDiscrete ? Number(weightPerUnitKg.toFixed(4)) : null,
    storageType: draft.storageType || 'تجميد -18',
    description: (draft.description || '').trim(),
    active,
    stages: normalizedStages,
    conversions: normalizedConversions,
    recipe: recipe.map(row => ({
      materialId: row.materialId,
      qtyPer100: Number(Number(row.qtyPer100).toFixed(3)),
      unit: row.unit || materials.find(m => m.id === row.materialId)?.baseUnit || 'كجم'
    }))
  }

  const updatedProducts = existing
    ? products.map(p => p.id === draft.id ? product : p)
    : [product, ...products]

  return {
    success: true,
    store: {
      ...store,
      products: updatedProducts
    },
    product
  }
}

/**
 * Copy manufacturing stages from another product
 */
/**
 * Copy manufacturing stages from source product.
 * Supports both signatures:
 * 1. copyProductStages(store, sourceProductId) -> { success: true, stages }
 * 2. copyProductStages(sourceProduct, targetProduct) -> targetProductWithCopiedStages
 */

export function copyProductStages(arg1, arg2) {
  if (arg1 && Array.isArray(arg1.products) && typeof arg2 === 'string') {
    const sourceProduct = (arg1.products || []).find(p => p.id === arg2)
    if (!sourceProduct) {
      return { success: false, error: 'المنتج المصدر غير موجود' }
    }
    const stages = Array.isArray(sourceProduct.stages) ? sourceProduct.stages : []
    if (!stages.length) {
      return { success: false, error: 'المنتج المختار لا يحتوي على مراحل تصنيع لنسخها.' }
    }
    const copiedStages = stages.map((s, idx) => ({
      id: makeId('stg'),
      name: s.name,
      order: s.order !== undefined ? s.order : idx + 1,
      isMandatory: s.isMandatory !== false,
      description: s.description || ''
    }))
    return {
      success: true,
      stages: copiedStages
    }
  }

  const sourceProduct = arg1 || {}
  const targetProduct = arg2 || {}
  const sourceStages = Array.isArray(sourceProduct.stages) ? sourceProduct.stages : []
  const clonedStages = sourceStages.map((stage, idx) => ({
    id: makeId('stg'),
    name: stage.name || '',
    order: stage.order !== undefined ? stage.order : idx + 1,
    isMandatory: stage.isMandatory !== false,
    description: stage.description || ''
  }))

  return {
    ...targetProduct,
    stages: clonedStages
  }
}

/**
 * Toggle active status of a master entity (products, suppliers, materials, distributors).
 */

export function toggleMasterEntityActive(store, entityType, id, targetActive = null) {
  const list = store[entityType] || []
  const item = list.find(x => x.id === id)
  if (!item) {
    return { success: false, error: 'السجل المحدد غير موجود' }
  }

  const currentActive = item.active !== false
  const nextActive = targetActive !== null ? Boolean(targetActive) : !currentActive

  return {
    success: true,
    store: {
      ...store,
      [entityType]: list.map(x => x.id === id ? { ...x, active: nextActive } : x)
    },
    item: { ...item, active: nextActive },
    wasActive: currentActive,
    nowActive: nextActive
  }
}

/**
 * Toggle or explicitly set product active status
 */

export function toggleProductActive(store, productId, targetActive = null) {
  const res = toggleMasterEntityActive(store, 'products', productId, targetActive)
  if (!res.success) return res
  return {
    ...res,
    product: res.item
  }
}

/**
 * Backward compatibility alias: deactivate or set active status
 */

export function deactivateMasterEntity(store, entityType, id, targetActive = null) {
  return toggleMasterEntityActive(store, entityType, id, targetActive !== null ? targetActive : false)
}


/**
 * Save material entity (add new or update existing) with comprehensive validation:
 * - Validates non-empty name and uniqueness
 * - Validates positive shelfDays
 * - Validates baseUnit
 * - Validates minimumStock (must be integer for count units)
 * - Validates conversions (fromUnit !== toUnit, factor > 0, no duplicate pairs)
 * - Enforces lock on operational history via canModifyItemUnitOrConversions
 * - Updates rawLots.materialName when name is modified
 */

export function saveMaterialEntity(store, draft = {}) {
  const materials = store.materials || []
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم الخامة لا يمكن أن يكون فارغاً' }

  const defaultShelfDays = Number(draft.defaultShelfDays)
  if (!Number.isFinite(defaultShelfDays) || defaultShelfDays <= 0) {
    return { success: false, error: 'مدة الصلاحية الافتراضية يجب أن تكون أكبر من صفر' }
  }

  // Name uniqueness
  if (materials.some(m => m.id !== draft.id && m.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم الخامة مسجل بالفعل لخامة أخرى' }
  }

  const code = (draft.code || '').trim()
  if (code && materials.some(m => m.id !== draft.id && m.code && m.code.trim().toLowerCase() === code.toLowerCase())) {
    return { success: false, error: 'كود الخامة مسجل بالفعل لخامة أخرى' }
  }

  const defaultWarehouseId = (draft.defaultWarehouseId || '').trim()
  const defaultStorageLocationId = (draft.defaultStorageLocationId || '').trim()
  const linkCheck = validateWarehouseLocationLink(store, defaultWarehouseId, defaultStorageLocationId)
  if (!linkCheck.valid) {
    return { success: false, error: linkCheck.error }
  }

  const baseUnit = (draft.baseUnit || draft.unit || 'كجم').trim()
  const customUnits = store.settings?.units || []
  const isCount = isCountUnit(baseUnit, customUnits)

  const minimumStock = Number(draft.minimumStock || 0)
  if (!Number.isFinite(minimumStock) || minimumStock < 0) {
    return { success: false, error: 'حد إعادة الطلب لا يمكن أن يكون سالباً' }
  }
  if (isCount && !Number.isInteger(minimumStock)) {
    return { success: false, error: 'حد إعادة الطلب للوحدات العدّية يجب أن يكون عدداً صحيحاً' }
  }

  // Conversions normalization & validation
  const rawConversions = Array.isArray(draft.conversions) ? draft.conversions : []
  const normalizedConversions = []
  const seenPairs = new Set()

  for (let i = 0; i < rawConversions.length; i++) {
    const c = rawConversions[i]
    if (!c) continue
    const fromUnit = (c.fromUnit || c.unit || '').trim()
    const toUnit = (c.toUnit || c.baseUnit || baseUnit).trim()
    const factorNum = Number(c.factor !== undefined ? c.factor : c.factorToBase)

    if (!fromUnit || !toUnit) {
      return { success: false, error: 'يجب تحديد وحدتي التحويل لكل معامل تحويل' }
    }
    if (fromUnit === toUnit) {
      return { success: false, error: 'لا يمكن حفظ معامل تحويل للوحدة إلى نفسها (' + fromUnit + ')' }
    }
    if (!Number.isFinite(factorNum) || factorNum <= 0) {
      return { success: false, error: 'معامل التحويل من [' + fromUnit + '] إلى [' + toUnit + '] يجب أن يكون رقماً موجباً أكبر من صفر' }
    }

    const pairKey = fromUnit + '->' + toUnit
    if (seenPairs.has(pairKey)) {
      return { success: false, error: 'معامل التحويل مكرر لنفس الوحدتين (' + fromUnit + ' إلى ' + toUnit + ')' }
    }
    seenPairs.add(pairKey)

    normalizedConversions.push({
      id: c.id || makeId('cnv'),
      fromUnit,
      factor: factorNum,
      toUnit
    })
  }

  // Check locks if editing an existing material
  if (draft.id) {
    const unitCheck = canModifyItemUnitOrConversions(store, 'materials', draft.id, baseUnit, normalizedConversions)
    if (!unitCheck.allowed) {
      return { success: false, error: unitCheck.reason }
    }
  }

  const materialId = draft.id || makeId('mat')
  const updatedMaterial = {
    ...draft,
    id: materialId,
    name,
    code,
    category: (draft.category || '').trim(),
    unit: baseUnit,
    baseUnit,
    density: draft.density ? Number(draft.density) : null,
    defaultShelfDays,
    defaultStorage: draft.defaultStorage || 'تجميد -18',
    defaultWarehouseId,
    defaultStorageLocationId,
    minimumStock,
    conversions: normalizedConversions,
    active: draft.active !== false
  }

  const nextMaterials = draft.id
    ? materials.map(m => m.id === draft.id ? updatedMaterial : m)
    : [...materials, updatedMaterial]

  // Update rawLots materialName if name changed
  const nextRawLots = (store.rawLots || []).map(r => r.materialId === materialId ? { ...r, materialName: name } : r)

  return {
    success: true,
    store: {
      ...store,
      materials: nextMaterials,
      rawLots: nextRawLots
    },
    material: updatedMaterial
  }
}

/**
 * Create a new production order draft with mandatory stages verification:
 * - Requires active product with recipe
 * - Requires productionDate <= todayISO()
 * - Requires discrete unit weight if count unit
 * - Strictly requires product to have at least one manufacturing stage defined
 * - Freezes frozen snapshot of product stages into order.stages
 * - Sets hasStageWorkflow: true, workflowVersion: 2
 */

export function saveSupplierEntity(store, draft = {}) {
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم المورد إلزامي ولا يمكن تركه فارغاً' }

  const suppliers = store.suppliers || []
  if (suppliers.some(s => s.id !== draft.id && s.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم المورد مسجل بالفعل لمورد آخر' }
  }

  const code = (draft.code || '').trim()
  if (code && suppliers.some(s => s.id !== draft.id && s.code && s.code.trim().toLowerCase() === code.toLowerCase())) {
    return { success: false, error: 'كود المورد مسجل بالفعل لمورد آخر' }
  }

  const existing = draft.id ? suppliers.find(s => s.id === draft.id) : null
  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const supplier = {
    ...draft,
    id: draft.id || makeId('sup'),
    name,
    code,
    contactPerson: (draft.contactPerson || '').trim(),
    phone: (draft.phone || '').trim(),
    email: (draft.email || '').trim(),
    address: (draft.address || '').trim(),
    taxNumber: (draft.taxNumber || '').trim(),
    notes: (draft.notes || '').trim(),
    active
  }

  const nextSuppliers = draft.id
    ? suppliers.map(s => s.id === draft.id ? supplier : s)
    : [...suppliers, supplier]

  return {
    success: true,
    store: {
      ...store,
      suppliers: nextSuppliers
    },
    supplier
  }
}

/**
 * Save distributor entity (add new or update existing)
 */

export function saveDistributorEntity(store, draft = {}) {
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم جهة التوزيع إلزامي ولا يمكن تركه فارغاً' }

  const distributors = store.distributors || []
  if (distributors.some(d => d.id !== draft.id && d.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم جهة التوزيع مسجل بالفعل' }
  }

  const code = (draft.code || '').trim()
  if (code && distributors.some(d => d.id !== draft.id && d.code && d.code.trim().toLowerCase() === code.toLowerCase())) {
    return { success: false, error: 'كود جهة التوزيع مسجل بالفعل لجهة أخرى' }
  }

  const existing = draft.id ? distributors.find(d => d.id === draft.id) : null
  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const distributor = {
    ...draft,
    id: draft.id || makeId('dst'),
    name,
    code,
    kind: (draft.kind || 'موزع').trim(),
    contactPerson: (draft.contactPerson || '').trim(),
    phone: (draft.phone || '').trim(),
    address: (draft.address || '').trim(),
    notes: (draft.notes || '').trim(),
    active
  }

  const nextDistributors = draft.id
    ? distributors.map(d => d.id === draft.id ? distributor : d)
    : [...distributors, distributor]

  return {
    success: true,
    store: {
      ...store,
      distributors: nextDistributors
    },
    distributor
  }
}

/**
 * Save warehouse entity (add new or update existing)
 */

export function saveWarehouseEntity(store, draft = {}) {
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم المخزن إلزامي ولا يمكن تركه فارغاً' }

  const warehouses = store.warehouses || []
  if (warehouses.some(w => w.id !== draft.id && w.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم المخزن مسجل بالفعل' }
  }

  const code = (draft.code || '').trim()
  if (code && warehouses.some(w => w.id !== draft.id && w.code && w.code.trim().toLowerCase() === code.toLowerCase())) {
    return { success: false, error: 'كود المخزن مسجل بالفعل لمخزن آخر' }
  }

  const existing = draft.id ? warehouses.find(w => w.id === draft.id) : null
  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const warehouse = {
    ...draft,
    id: draft.id || makeId('wh'),
    name,
    code,
    category: (draft.category || 'عام').trim(),
    notes: (draft.notes || '').trim(),
    active
  }

  const nextWarehouses = draft.id
    ? warehouses.map(w => w.id === draft.id ? warehouse : w)
    : [...warehouses, warehouse]

  return {
    success: true,
    store: {
      ...store,
      warehouses: nextWarehouses
    },
    warehouse
  }
}

/**
 * Save storage location entity (add new or update existing)
 */

export function saveStorageLocationEntity(store, draft = {}) {
  const warehouseId = (draft.warehouseId || '').trim()
  if (!warehouseId) return { success: false, error: 'المخزن التابع له الموقع إلزامي' }

  const warehouses = store.warehouses || []
  const warehouse = warehouses.find(w => w.id === warehouseId)
  if (!warehouse) return { success: false, error: 'المخزن المحدد غير موجود' }

  const storageLocations = store.storageLocations || []
  const existing = draft.id ? storageLocations.find(l => l.id === draft.id) : null

  // Prevent changing parent warehouse if linked to lots or master data
  if (existing && existing.warehouseId && existing.warehouseId !== warehouseId) {
    const check = checkMasterEntityDeletion(store, 'storageLocations', existing.id)
    if (check.isLinked) {
      return {
        success: false,
        error: 'لا يمكن نقل موقع التخزين إلى مخزن آخر: ' + check.reason + ' يرجى إنشاء موقع جديد في المخزن المستهدف بدلاً من كسر السجل التاريخي للموقع الحالي.'
      }
    }
  }

  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم موقع التخزين إلزامي' }

  if (storageLocations.some(l => l.id !== draft.id && l.warehouseId === warehouseId && l.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم الموقع مسجل بالفعل داخل هذا المخزن' }
  }

  const code = (draft.code || '').trim()
  if (code && storageLocations.some(l => l.id !== draft.id && l.warehouseId === warehouseId && l.code && l.code.trim().toLowerCase() === code.toLowerCase())) {
    return { success: false, error: 'كود الموقع مسجل بالفعل داخل هذا المخزن' }
  }

  let tempMin = draft.tempMin !== undefined && draft.tempMin !== '' && draft.tempMin !== null ? Number(draft.tempMin) : null
  let tempMax = draft.tempMax !== undefined && draft.tempMax !== '' && draft.tempMax !== null ? Number(draft.tempMax) : null

  if (tempMin !== null && !Number.isFinite(tempMin)) {
    return { success: false, error: 'الحد الأدنى لدرجة الحرارة يجب أن يكون رقماً صالحاً' }
  }
  if (tempMax !== null && !Number.isFinite(tempMax)) {
    return { success: false, error: 'الحد الأقصى لدرجة الحرارة يجب أن يكون رقماً صالحاً' }
  }
  if (tempMin !== null && tempMax !== null && tempMin > tempMax) {
    return { success: false, error: 'الحد الأدنى لدرجة الحرارة لا يمكن أن يتجاوز الحد الأقصى' }
  }

  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const storageLocation = {
    ...draft,
    id: draft.id || makeId('loc'),
    warehouseId,
    warehouseName: warehouse.name,
    name,
    code,
    storageType: (draft.storageType || 'مبرد').trim(),
    tempMin,
    tempMax,
    notes: (draft.notes || '').trim(),
    active
  }

  const nextLocations = draft.id
    ? storageLocations.map(l => l.id === draft.id ? storageLocation : l)
    : [...storageLocations, storageLocation]

  return {
    success: true,
    store: {
      ...store,
      storageLocations: nextLocations
    },
    storageLocation
  }
}

/**
 * Save representative entity (add new or update existing)
 */

export function saveRepresentativeEntity(store, draft = {}) {
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم المندوب إلزامي ولا يمكن تركه فارغاً' }

  const reps = store.representatives || []
  if (reps.some(r => r.id !== draft.id && r.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم المندوب مسجل بالفعل' }
  }

  const code = (draft.code || '').trim()
  if (code && reps.some(r => r.id !== draft.id && r.code && r.code.trim().toLowerCase() === code.toLowerCase())) {
    return { success: false, error: 'كود المندوب مسجل بالفعل لمندوب آخر' }
  }

  // Validate distributorIds
  let distributorIds = []
  if (draft.distributorIds !== undefined && draft.distributorIds !== null) {
    if (!Array.isArray(draft.distributorIds)) {
      return { success: false, error: 'قائمة جهات التوزيع يجب أن تكون مصفوفة' }
    }
    const knownDistributors = new Set((store.distributors || []).map(d => String(d.id).trim()))
    for (const dId of draft.distributorIds) {
      if (typeof dId !== 'string' || !dId.trim()) {
        return { success: false, error: 'معرّف جهة التوزيع يجب أن يكون نصاً غير فارغ' }
      }
      const cleanId = dId.trim()
      if (!knownDistributors.has(cleanId)) {
        return { success: false, error: 'جهة التوزيع المشار إليها (' + cleanId + ') غير موجودة في سجلات النظام' }
      }
      if (!distributorIds.includes(cleanId)) {
        distributorIds.push(cleanId)
      }
    }
  }

  const existing = draft.id ? reps.find(r => r.id === draft.id) : null
  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const representative = {
    ...draft,
    id: draft.id || makeId('rep'),
    name,
    code,
    phone: (draft.phone || '').trim(),
    distributorIds,
    notes: (draft.notes || '').trim(),
    active
  }

  const nextReps = draft.id
    ? reps.map(r => r.id === draft.id ? representative : r)
    : [...reps, representative]

  return {
    success: true,
    store: {
      ...store,
      representatives: nextReps
    },
    representative
  }
}

/**
 * Save vehicle entity (add new or update existing)
 */

export function saveVehicleEntity(store, draft = {}) {
  const plateNumber = (draft.plateNumber || '').trim()
  if (!plateNumber) return { success: false, error: 'رقم اللوحة / المركبة إلزامي ولا يمكن تركه فارغاً' }

  const vehicles = store.vehicles || []
  if (vehicles.some(v => v.id !== draft.id && v.plateNumber.trim().toLowerCase() === plateNumber.toLowerCase())) {
    return { success: false, error: 'رقم اللوحة / المركبة مسجل بالفعل لمركبة أخرى' }
  }

  let tempMin = draft.tempMin !== undefined && draft.tempMin !== '' && draft.tempMin !== null ? Number(draft.tempMin) : null
  let tempMax = draft.tempMax !== undefined && draft.tempMax !== '' && draft.tempMax !== null ? Number(draft.tempMax) : null

  if (tempMin !== null && !Number.isFinite(tempMin)) {
    return { success: false, error: 'الحد الأدنى لدرجة الحرارة يجب أن يكون رقماً صالحاً' }
  }
  if (tempMax !== null && !Number.isFinite(tempMax)) {
    return { success: false, error: 'الحد الأقصى لدرجة الحرارة يجب أن يكون رقماً صالحاً' }
  }
  if (tempMin !== null && tempMax !== null && tempMin > tempMax) {
    return { success: false, error: 'الحد الأدنى لدرجة الحرارة لا يمكن أن يتجاوز الحد الأقصى' }
  }

  const existing = draft.id ? vehicles.find(v => v.id === draft.id) : null
  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const vehicle = {
    ...draft,
    id: draft.id || makeId('veh'),
    plateNumber,
    type: (draft.type || 'شاحنة نقل').trim(),
    capacity: String(draft.capacity !== undefined && draft.capacity !== null ? draft.capacity : '').trim(),
    isRefrigerated: draft.isRefrigerated === true,
    tempMin,
    tempMax,
    notes: (draft.notes || '').trim(),
    active
  }

  const nextVehicles = draft.id
    ? vehicles.map(v => v.id === draft.id ? vehicle : v)
    : [...vehicles, vehicle]

  return {
    success: true,
    store: {
      ...store,
      vehicles: nextVehicles
    },
    vehicle
  }
}

/**
 * Save role entity (master data only, no permission enforcement)
 */

export function saveRoleEntity(store, draft = {}) {
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم الدور الوظيفي إلزامي' }

  const roles = store.roles || []
  if (roles.some(r => r.id !== draft.id && r.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم الدور الوظيفي مسجل بالفعل' }
  }

  const existing = draft.id ? roles.find(r => r.id === draft.id) : null
  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const role = {
    ...draft,
    id: draft.id || makeId('rol'),
    name,
    description: (draft.description || '').trim(),
    active
  }

  const nextRoles = draft.id
    ? roles.map(r => r.id === draft.id ? role : r)
    : [...roles, role]

  return {
    success: true,
    store: {
      ...store,
      roles: nextRoles
    },
    role
  }
}

/**
 * Save user entity (master data only, no password, no auth claim)
 */

export function saveUserEntity(store, draft = {}) {
  const name = (draft.name || '').trim()
  if (!name) return { success: false, error: 'اسم العرض للمستخدم إلزامي' }

  const users = store.users || []
  if (users.some(u => u.id !== draft.id && u.name.trim().toLowerCase() === name.toLowerCase())) {
    return { success: false, error: 'اسم المستخدم مسجل بالفعل' }
  }

  const roleId = (draft.roleId || '').trim()
  if (roleId) {
    const roleExists = (store.roles || []).some(r => r.id === roleId)
    if (!roleExists) return { success: false, error: 'الدور الوظيفي المحدد غير موجود' }
  }

  const existing = draft.id ? users.find(u => u.id === draft.id) : null
  const active = existing ? (existing.active !== undefined ? existing.active : true) : (draft.active !== undefined ? draft.active : true)

  const user = {
    ...draft,
    id: draft.id || makeId('usr'),
    name,
    title: (draft.title || '').trim(),
    contact: (draft.contact || draft.phone || '').trim(),
    roleId,
    notes: (draft.notes || '').trim(),
    active
  }

  const nextUsers = draft.id
    ? users.map(u => u.id === draft.id ? user : u)
    : [...users, user]

  return {
    success: true,
    store: {
      ...store,
      users: nextUsers
    },
    user
  }
}

/**
 * Edit location and notes of a finished lot safely without corrupting past movements
 */
