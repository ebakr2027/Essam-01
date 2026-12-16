import { todayISO } from './lib.js'

export const TQF_QUALITY_STORES = {
  luncheon_quality_logs: 'فحوصات جودة اللانشون',
  luncheon_packing_logs: 'تعبئة وتغليف اللانشون',
  frozen_packing_logs: 'تعبئة وفحص المجمدات',
  ventilation_logs: 'النظافة والتهوية',
  monthly_hygiene_logs: 'النظافة الشهرية',
  hall_cleaning_logs: 'نظافة صالات الإنتاج',
  oven_logs: 'سجلات الأفران والطهي',
  raw_inspection_logs: 'فحص الخامات الواردة',
  meat_receiving_logs: 'استلام اللحوم والدواجن',
  meat_poultry_logs: 'فحص اللحوم والدواجن',
  metal_detector_logs: 'اختبارات كشف المعادن',
  vehicle_inspection_logs: 'فحص مركبات النقل',
  loading_inspection_logs: 'فحص تحميل المنتجات',
  product_loading_logs: 'سجلات تحميل المنتجات',
  lab01_logs: 'سجلات المعمل ١',
  lab02_logs: 'سجلات المعمل ٢',
  lab03_logs: 'سجلات المعمل ٣',
  lab04_logs: 'سجلات المعمل ٤',
  lab05_logs: 'سجلات المعمل ٥'
}

const TABLET_APP_STORES = {
  luncheon_manufacture: ['luncheon_quality_logs'],
  luncheon_packing: ['luncheon_packing_logs'],
  processed_meats: ['oven_logs', 'monthly_hygiene_logs', 'hall_cleaning_logs'],
  receiving_dock: ['raw_inspection_logs', 'meat_receiving_logs', 'meat_poultry_logs'],
  loading_dock: ['vehicle_inspection_logs', 'loading_inspection_logs', 'product_loading_logs'],
  laboratory: ['lab01_logs', 'lab02_logs', 'lab03_logs', 'lab04_logs', 'lab05_logs']
}

function hashText(value) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function normalizeDate(record, fallbackDate) {
  const candidate = record?.recordDate || record?.record_date || record?.date || record?.prod_date || record?.productionDate || record?.createdAt || record?.created_at || record?.timestamp || record?.month_key
  if (typeof candidate === 'string') {
    const match = candidate.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/)
    if (match) return { date: `${match[1]}-${match[2]}-${match[3] || '01'}`, estimated: false }
  }
  if (candidate !== undefined && candidate !== null && candidate !== '') {
    const numeric = typeof candidate === 'number' ? candidate : Number(candidate)
    const parsed = Number.isFinite(numeric) && numeric > 1000000000
      ? new Date(numeric < 100000000000 ? numeric * 1000 : numeric)
      : new Date(candidate)
    if (!Number.isNaN(parsed.getTime())) {
      return { date: `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`, estimated: false }
    }
  }
  return { date: fallbackDate || todayISO(), estimated: true }
}

function getStoreRows(payload, storeName) {
  if (Array.isArray(payload?.[storeName])) return payload[storeName]
  if (Array.isArray(payload?.stores?.[storeName])) return payload.stores[storeName]
  return []
}

function collectStores(payload) {
  const selectedStores = payload?.app && TABLET_APP_STORES[payload.app]
    ? TABLET_APP_STORES[payload.app]
    : Object.keys(TQF_QUALITY_STORES)
  const stores = {}
  for (const name of selectedStores) {
    const rows = getStoreRows(payload, name)
    if (rows.length) stores[name] = rows
  }

  // FP-25-04 kept some historical rows in localStorage in older releases.
  const localArchive = payload?.__localStorage__?.fp2504_archiveData
  if (!stores.luncheon_packing_logs && typeof localArchive === 'string') {
    try {
      const rows = JSON.parse(localArchive)
      if (Array.isArray(rows) && rows.length) stores.luncheon_packing_logs = rows
    } catch {}
  }

  if (payload?.app && Array.isArray(payload.records) && selectedStores.length === 1 && !stores[selectedStores[0]]) {
    stores[selectedStores[0]] = payload.records
  }
  return stores
}

export function prepareTqfQualityImport(payload, fileName, existingIds = []) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'محتوى الملف ليس كائن JSON صالحًا.' }
  }
  const stores = collectStores(payload)
  const names = Object.keys(stores)
  if (!names.length) {
    return { valid: false, error: 'لم أجد سجلات جودة معروفة في الملف. استخدم تصدير JSON الكامل من TQF أو ملف تابلت مدعوم.' }
  }

  const knownIds = new Set(existingIds)
  const counts = {}
  const records = []
  const exportedAt = payload.exported_at || payload.__created_at__ || ''
  const fallbackDate = normalizeDate({ date: exportedAt }, todayISO()).date

  for (const [storeName, rows] of Object.entries(stores)) {
    counts[storeName] = { available: rows.length, new: 0, duplicate: 0 }
    rows.forEach((sourceRecord, index) => {
      if (!sourceRecord || typeof sourceRecord !== 'object' || Array.isArray(sourceRecord)) return
      const sourceId = sourceRecord.id ?? sourceRecord.recordId ?? sourceRecord.serial_number ?? sourceRecord.report_serial ?? sourceRecord.uuid ?? ''
      const stablePart = sourceId !== '' ? String(sourceId) : `${hashText(JSON.stringify(sourceRecord))}-${index}`
      const cleanStore = storeName.replace(/[^a-zA-Z0-9_-]/g, '-')
      const id = `qcr-tqf-${cleanStore}-${hashText(stablePart)}`
      if (knownIds.has(id)) {
        counts[storeName].duplicate++
        return
      }
      knownIds.add(id)

      const dateInfo = normalizeDate(sourceRecord, fallbackDate)
      const sourceInspector = sourceRecord.inspector || sourceRecord.qcInspector || sourceRecord.operator || sourceRecord.technician || sourceRecord.qaInspector || sourceRecord.createdBy || sourceRecord.username || ''
      const createdAt = sourceRecord.createdAt || sourceRecord.created_at || sourceRecord.timestamp || (exportedAt || new Date().toISOString())
      records.push({
        id,
        formId: `legacy-tqf-${storeName}`,
        formName: TQF_QUALITY_STORES[storeName] || storeName,
        category: 'سجلات مستوردة من TQF',
        recordDate: dateInfo.date,
        dateEstimated: dateInfo.estimated,
        shift: sourceRecord.shift || sourceRecord.workShift || '',
        inspector: String(sourceInspector || 'غير محدد في السجل الأصلي'),
        status: 'legacy_imported',
        statusLabel: 'مستورد من TQF · يحتاج مراجعة',
        values: { legacyData: true },
        valueDisplay: { importNote: 'سجل محفوظ من TQF؛ راجع بيانات النموذج الأصلية أدناه.' },
        fieldLabels: { importNote: 'بيان الاستيراد' },
        links: {},
        notes: String(sourceRecord.notes || sourceRecord.note || ''),
        legacySource: {
          fileName: String(fileName || ''),
          store: storeName,
          recordId: String(sourceId || stablePart),
          exportedAt: String(exportedAt || ''),
          importedAt: new Date().toISOString()
        },
        legacyData: sourceRecord,
        createdAt: String(createdAt)
      })
      counts[storeName].new++
    })
  }

  return {
    valid: true,
    fileName: String(fileName || ''),
    exportedAt: String(exportedAt || ''),
    counts,
    records,
    totalAvailable: Object.values(counts).reduce((sum, item) => sum + item.available, 0),
    totalNew: records.length,
    totalDuplicate: Object.values(counts).reduce((sum, item) => sum + item.duplicate, 0)
  }
}
