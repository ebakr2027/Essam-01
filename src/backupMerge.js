import { validateUnitQuantity, findUnit, migrateRecordUnits, isValidCalendarDate } from './lib.js'
/**
 * Strict backup schema validation, merge analysis, conflict resolution,
 * numeric verification (finite numbers, boundaries), internal element integrity,
 * and referential integrity checking.
 */

export const COLLECTIONS = [
  {
    key: 'suppliers',
    label: 'الموردون',
    singularLabel: 'مورد',
    getLabel: item => item.name + (item.code ? ' (' + item.code + ')' : ''),
    fields: [
      { key: 'name', label: 'الاسم' },
      { key: 'code', label: 'الكود' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') }
    ]
  },
  {
    key: 'materials',
    label: 'الخامات',
    singularLabel: 'خامة',
    getLabel: item => item.name + (item.category ? ' [' + item.category + ']' : ''),
    fields: [
      { key: 'name', label: 'الاسم' },
      { key: 'category', label: 'التصنيف' },
      { key: 'unit', label: 'الوحدة' },
      { key: 'defaultShelfDays', label: 'الصلاحية الافتراضية' },
      { key: 'defaultStorage', label: 'التخزين' },
      { key: 'minimumStock', label: 'حد إعادة الطلب' },
      { key: 'baseUnit', label: 'وحدة المخزون الأساسية' },
      { key: 'conversions', label: 'معاملات التحويل', format: v => Array.isArray(v) ? v.length + ' معاملات' : '—' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') }
    ]
  },
  {
    key: 'distributors',
    label: 'جهات التوزيع',
    singularLabel: 'جهة توزيع',
    getLabel: item => item.name + (item.kind ? ' (' + item.kind + ')' : ''),
    fields: [
      { key: 'name', label: 'الاسم' },
      { key: 'kind', label: 'النوع' },
      { key: 'phone', label: 'الهاتف' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') }
    ]
  },
  {
    key: 'rawLots',
    label: 'تشغيلات الخام',
    singularLabel: 'تشغيلة خام',
    getLabel: item => (item.materialName || 'خام') + ' · تشغيلة ' + (item.batchNumber || item.receiptNumber || item.id),
    fields: [
      { key: 'batchNumber', label: 'رقم التشغيلة' },
      { key: 'materialName', label: 'اسم الخامة' },
      { key: 'supplierName', label: 'المورد' },
      { key: 'weight', label: 'الوزن المستلم' },
      { key: 'remaining', label: 'الرصيد المتبقي' },
      { key: 'status', label: 'حالة التشغيلة', format: v => ({ available: 'متاح', pending_qc: 'تحت الفحص', rejected: 'مرفوض', blocked: 'محجوز', consumed: 'مستهلك', expired: 'منتهي' })[v] || v },
      { key: 'qcDecision', label: 'قرار الجودة' },
      { key: 'qcInspector', label: 'مسؤول الجودة' },
      { key: 'expiryDate', label: 'تاريخ الانتهاء' },
      { key: 'unit', label: 'الوحدة' },
      { key: 'location', label: 'موقع التخزين' },
      { key: 'notes', label: 'الملاحظات' }
    ]
  },
  {
    key: 'products',
    label: 'المنتجات والوصفات',
    singularLabel: 'منتج',
    getLabel: item => item.name,
    fields: [
      { key: 'name', label: 'اسم المنتج' },
      { key: 'shelfDays', label: 'مدة الصلاحية' },
      { key: 'storageType', label: 'التخزين' },
      { key: 'baseUnit', label: 'وحدة المنتج الأساسية' },
      { key: 'weightPerUnitKg', label: 'وزن العبوة (كجم)' },
      { key: 'stages', label: 'مراحل التصنيع', format: v => Array.isArray(v) ? v.length + ' مراحل' : '—' },
      { key: 'description', label: 'الوصف' },
      { key: 'recipe', label: 'مكونات الوصفة', format: v => Array.isArray(v) ? v.length + ' خامات' : '—' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') }
    ]
  },
  {
    key: 'productionOrders',
    label: 'أوامر التصنيع',
    singularLabel: 'أمر تصنيع',
    getLabel: item => (item.code || item.id) + ' · ' + (item.productName || 'أمر'),
    fields: [
      { key: 'code', label: 'كود الأمر' },
      { key: 'productName', label: 'المنتج' },
      { key: 'quantity', label: 'الكمية' },
      { key: 'unit', label: 'الوحدة' },
      { key: 'stages', label: 'سجل المراحل', format: v => Array.isArray(v) ? v.length + ' مراحل' : '—' },
      { key: 'productionDate', label: 'تاريخ الإنتاج' },
      { key: 'status', label: 'الحالة', format: v => ({ draft: 'مسودة', active: 'قيد التنفيذ', completed: 'مكتمل', cancelled: 'ملغي' })[v] || v },
      { key: 'notes', label: 'الملاحظات' }
    ]
  },
  {
    key: 'finishedLots',
    label: 'تشغيلات المنتج النهائي',
    singularLabel: 'تشغيلة منتج نهائي',
    getLabel: item => (item.productName || 'منتج') + ' · تشغيلة ' + (item.batchNumber || item.id),
    fields: [
      { key: 'batchNumber', label: 'رقم التشغيلة' },
      { key: 'productName', label: 'المنتج' },
      { key: 'quantity', label: 'الكمية المنتجة' },
      { key: 'remaining', label: 'الرصيد المتبقي' },
      { key: 'expiryDate', label: 'تاريخ الانتهاء' },
      { key: 'status', label: 'الحالة', format: v => ({ available: 'متاح', depleted: 'نفد', expired: 'منتهي' })[v] || v },
      { key: 'unit', label: 'الوحدة' },
      { key: 'location', label: 'موقع التخزين' },
      { key: 'notes', label: 'الملاحظات' }
    ]
  },
  {
    key: 'dispatches',
    label: 'أذونات الصرف والتوزيع',
    singularLabel: 'إذن صرف',
    getLabel: item => (item.code || item.id) + ' · ' + (item.recipientName || 'توزيع') + (item.status === 'cancelled' ? ' [ملغي]' : ''),
    fields: [
      { key: 'code', label: 'رقم الإذن' },
      { key: 'recipientName', label: 'الجهة' },
      { key: 'status', label: 'الحالة', format: v => v === 'cancelled' ? 'ملغي' : 'معتمد' },
      { key: 'date', label: 'تاريخ الصرف' },
      { key: 'vehicleNumber', label: 'رقم السيارة' },
      { key: 'items', label: 'عدد التشغيلات', format: v => Array.isArray(v) ? v.length + ' أصناف' : '—' },
      { key: 'note', label: 'الملاحظات' }
    ]
  },
  {
    key: 'movements',
    label: 'سجل الحركات المخزنية',
    singularLabel: 'حركة',
    getLabel: item => (item.typeLabel || item.type || 'حركة') + ' · ' + (item.itemName || '') + ' (' + (item.batchNumber || item.reference || '') + ')',
    fields: [
      { key: 'typeLabel', label: 'نوع الحركة' },
      { key: 'itemName', label: 'الصنف' },
      { key: 'batchNumber', label: 'التشغيلة' },
      { key: 'quantity', label: 'الكمية' },
      { key: 'reference', label: 'المرجع' },
      { key: 'date', label: 'التاريخ' }
    ]
  },
  {
    key: 'returns',
    label: 'مرتجعات التوزيع',
    singularLabel: 'مرتجع توزيع',
    getLabel: item => (item.code || item.id) + ' · ' + (item.productName || 'مرتجع') + ' (' + (item.distributorName || '') + ')',
    fields: [
      { key: 'code', label: 'كود المرتجع' },
      { key: 'dispatchCode', label: 'إذن الصرف' },
      { key: 'productName', label: 'المنتج' },
      { key: 'batchNumber', label: 'التشغيلة' },
      { key: 'quantity', label: 'الكمية' },
      { key: 'status', label: 'الحالة', format: v => ({ quarantine: 'محجور / قيد الفحص', restocked: 'معاد للمخزون', rejected: 'مرفوض', disposed: 'معدم', cancelled: 'ملغي' })[v] || v },
      { key: 'qcDecision', label: 'قرار الجودة' },
      { key: 'returnDate', label: 'تاريخ المرتجع' },
      { key: 'reason', label: 'السبب' }
    ]
  },
  {
    key: 'warehouses',
    label: 'المخازن',
    singularLabel: 'مخزن',
    getLabel: item => item.name + (item.code ? ' (' + item.code + ')' : ''),
    fields: [
      { key: 'name', label: 'اسم المخزن' },
      { key: 'code', label: 'كود المخزن' },
      { key: 'type', label: 'التصنيف' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') },
      { key: 'notes', label: 'ملاحظات' }
    ]
  },
  {
    key: 'storageLocations',
    label: 'مواقع التخزين',
    singularLabel: 'موقع تخزين',
    getLabel: item => item.name + (item.code ? ' [' + item.code + ']' : ''),
    fields: [
      { key: 'name', label: 'اسم الموقع' },
      { key: 'code', label: 'كود الموقع' },
      { key: 'warehouseId', label: 'المخزن' },
      { key: 'storageType', label: 'نوع التخزين' },
      { key: 'tempMin', label: 'أدنى حرارة' },
      { key: 'tempMax', label: 'أقصى حرارة' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') },
      { key: 'notes', label: 'ملاحظات' }
    ]
  },
  {
    key: 'representatives',
    label: 'المناديب',
    singularLabel: 'مندوب',
    getLabel: item => item.name + (item.code ? ' (' + item.code + ')' : ''),
    fields: [
      { key: 'name', label: 'اسم المندوب' },
      { key: 'code', label: 'كود المندوب' },
      { key: 'phone', label: 'الهاتف' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') },
      { key: 'notes', label: 'ملاحظات' }
    ]
  },
  {
    key: 'vehicles',
    label: 'المركبات',
    singularLabel: 'مركبة',
    getLabel: item => (item.plateNumber || item.id) + (item.vehicleType ? ' [' + item.vehicleType + ']' : ''),
    fields: [
      { key: 'plateNumber', label: 'رقم اللوحة' },
      { key: 'vehicleType', label: 'نوع المركبة' },
      { key: 'capacity', label: 'السعة' },
      { key: 'isRefrigerated', label: 'مجهزة للتبريد', format: v => (v ? 'نعم' : 'لا') },
      { key: 'tempMin', label: 'أدنى حرارة' },
      { key: 'tempMax', label: 'أقصى حرارة' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') },
      { key: 'notes', label: 'ملاحظات' }
    ]
  },
  {
    key: 'roles',
    label: 'الأدوار الوظيفية',
    singularLabel: 'دور',
    getLabel: item => item.name,
    fields: [
      { key: 'name', label: 'اسم الدور' },
      { key: 'description', label: 'الوصف' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') }
    ]
  },
  {
    key: 'users',
    label: 'المستخدمون',
    singularLabel: 'مستخدم',
    getLabel: item => item.name || item.displayName,
    fields: [
      { key: 'name', label: 'اسم المستخدم' },
      { key: 'jobTitle', label: 'المسمى الوظيفي' },
      { key: 'roleId', label: 'الدور' },
      { key: 'phone', label: 'الهاتف' },
      { key: 'email', label: 'البريد الإلكتروني' },
      { key: 'active', label: 'الحالة', format: v => (v === false ? 'معطل' : 'نشط') }
    ]
  },
  {
    key: 'qualityRecords',
    label: 'سجلات الجودة التشغيلية',
    singularLabel: 'سجل جودة',
    getLabel: item => (item.formName || item.formId || 'سجل جودة') + ' · ' + (item.recordDate || item.id),
    fields: [
      { key: 'formName', label: 'النموذج' },
      { key: 'recordDate', label: 'تاريخ التسجيل' },
      { key: 'shift', label: 'الوردية' },
      { key: 'inspector', label: 'مسؤول الفحص' },
      { key: 'status', label: 'النتيجة' },
      { key: 'notes', label: 'الملاحظات' }
    ]
  }
];

export const REQUIRED_COLLECTIONS = COLLECTIONS.map(c => c.key);

/**
 * Validates a single record inside a collection.
 * Enforces Number.isFinite, strict boundaries (weight > 0, 0 <= remaining <= weight, quantity > 0),
 * non-empty strings, reservations, and rawTrace elements.
 */
export function validateRecord(collectionKey, record, index, customUnits = []) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return {
      valid: false,
      error: 'عنصر غير صالح في مجموعة [' + collectionKey + '] عند السجل رقم ' + (index + 1) + ': السجل ليس كائن بيانات صالح.'
    };
  }

  if (typeof record.id !== 'string' || record.id.trim().length === 0) {
    return {
      valid: false,
      error: 'سجل بدون معرف (id) صالح في مجموعة [' + collectionKey + '] عند السجل رقم ' + (index + 1) + '. يجب أن يمتلك كل سجل معرّفاً نصياً فريداً غير فارغ.'
    };
  }

  switch (collectionKey) {
    case 'suppliers':
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'المورد (id: ' + record.id + ') يفتقد اسم المورد.' };
      }
      break;

    case 'materials':
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'الخامة (id: ' + record.id + ') تفتقد اسم الخامة.' };
      }
      if (typeof record.unit !== 'string' || !record.unit.trim()) {
        return { valid: false, error: 'الخامة [' + record.name + '] تفتقد وحدة القياس.' };
      }
      if (record.defaultShelfDays !== undefined) {
        if (!Number.isFinite(record.defaultShelfDays) || !Number.isInteger(record.defaultShelfDays) || record.defaultShelfDays <= 0) {
          return { valid: false, error: 'الخامة [' + record.name + '] تحتوي على مدة صلاحية افتراضية غير صالحة (' + record.defaultShelfDays + ')؛ يجب أن تكون رقماً صحيحاً موجباً أكبر من صفر.' };
        }
      }
      if (record.minimumStock !== undefined) {
        if (!Number.isFinite(record.minimumStock) || record.minimumStock < 0) {
          return { valid: false, error: 'الخامة [' + record.name + '] تحتوي على حد أدنى للمخزون غير صالح (' + record.minimumStock + ')؛ يجب أن يكون رقماً محدوداً أكبر من أو يساوي صفر.' };
        }
      }
      if (record.conversions !== undefined) {
        if (!Array.isArray(record.conversions)) {
          return { valid: false, error: 'الخامة [' + record.name + '] تحتوي على مصفوفة تحويلات غير صالحة؛ يجب أن تكون مصفوفة.' };
        }
        for (let c = 0; c < record.conversions.length; c++) {
          const conv = record.conversions[c];
          if (!conv || typeof conv !== 'object' || Array.isArray(conv)) {
            return { valid: false, error: 'الخامة [' + record.name + '] تحتوي على معامل تحويل غير صالح عند السطر ' + (c + 1) + '.' };
          }
          const factor = Number(conv.factor || conv.factorToBase);
          if (!Number.isFinite(factor) || factor <= 0) {
            return { valid: false, error: 'الخامة [' + record.name + '] تحتوي على معامل تحويل غير صالح (' + factor + ')؛ يجب أن يكون رقماً محدوداً موجباً أكبر من صفر.' };
          }
        }
      }
      break;

    case 'distributors':
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'جهة التوزيع (id: ' + record.id + ') تفتقد اسم الجهة.' };
      }
      if (typeof record.kind !== 'string' || !record.kind.trim()) {
        return { valid: false, error: 'جهة التوزيع [' + record.name + '] تفتقد نوع الجهة.' };
      }
      break;

    case 'rawLots':
      if (typeof record.batchNumber !== 'string' || !record.batchNumber.trim()) {
        return { valid: false, error: 'تشغيلة الخام (id: ' + record.id + ') تفتقد رقم التشغيلة (batchNumber).' };
      }
      if (typeof record.materialId !== 'string' || !record.materialId.trim()) {
        return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تفتقد معرّف الخامة (materialId).' };
      }
      if (typeof record.supplierId !== 'string' || !record.supplierId.trim()) {
        return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تفتقد معرّف المورد (supplierId).' };
      }
      if (!Number.isFinite(record.weight) || record.weight <= 0) {
        return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على وزن مستلم غير صالح (' + record.weight + ')؛ يجب أن يكون رقماً محدوداً موجباً أكبر من صفر.' };
      }
      if (!Number.isFinite(record.remaining) || record.remaining < 0 || record.remaining > record.weight) {
        return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على رصيد متبقي غير صالح (' + record.remaining + ')؛ يجب أن يكون رقماً محدوداً بين صفر والوزن المستلم (' + record.weight + ').' };
      }
      const rawUnit = record.unit || 'كجم';
      const vWeight = validateUnitQuantity(record.weight, rawUnit, customUnits);
      if (!vWeight.valid) {
        return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على وزن غير صالح: ' + vWeight.error };
      }
      if (record.remaining > 0) {
        const vRem = validateUnitQuantity(record.remaining, rawUnit, customUnits);
        if (!vRem.valid) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على رصيد متبقي غير صالح: ' + vRem.error };
        }
      }
      if (record.shelfDays !== undefined) {
        if (!Number.isFinite(record.shelfDays) || !Number.isInteger(record.shelfDays) || record.shelfDays <= 0) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على مدة صلاحية غير صالحة (' + record.shelfDays + ').' };
        }
      }
      if (record.expiryDate !== undefined && record.expiryDate !== null && String(record.expiryDate).trim() !== '') {
        const expStr = String(record.expiryDate).trim();
        if (!isValidCalendarDate(expStr)) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على تاريخ انتهاء صريح غير صالح تقويمياً (' + record.expiryDate + ').' };
        }
      }
      if (record.prodDate !== undefined && record.prodDate !== null && String(record.prodDate).trim() !== '') {
        const prodStr = String(record.prodDate).trim();
        if (!isValidCalendarDate(prodStr)) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على تاريخ إنتاج غير صالح تقويمياً (' + record.prodDate + ').' };
        }
      }

      // Validate receivedQty and receivedUnit
      const keyRcvQtyExists = Object.prototype.hasOwnProperty.call(record, 'receivedQty');
      const keyRcvUnitExists = Object.prototype.hasOwnProperty.call(record, 'receivedUnit');

      // 1. If key exists, validate its value cannot be null or invalid
      if (keyRcvQtyExists) {
        if (record.receivedQty === null || typeof record.receivedQty !== 'number' || !Number.isFinite(record.receivedQty) || record.receivedQty <= 0) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على قيمة غير صالحة (null أو غير رقمية موجبة) في حقل كمية الاستلام (receivedQty).' };
        }
      }

      if (keyRcvUnitExists) {
        if (record.receivedUnit === null || typeof record.receivedUnit !== 'string' || !record.receivedUnit.trim()) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على قيمة غير صالحة (null أو فارغة) في حقل وحدة الاستلام (receivedUnit).' };
        }
      }

      // 2. Pair presence: if one key exists, the other must also exist
      if (keyRcvQtyExists && !keyRcvUnitExists) {
        return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على حقل كمية الاستلام (receivedQty) دون وجود حقل وحدة الاستلام (receivedUnit).' };
      }
      if (!keyRcvQtyExists && keyRcvUnitExists) {
        return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على حقل وحدة الاستلام (receivedUnit) دون وجود حقل كمية الاستلام (receivedQty).' };
      }

      // 3. When both are present, validate unit definition and fractional rules
      if (keyRcvQtyExists && keyRcvUnitExists) {
        const rcvUnitStr = record.receivedUnit.trim();
        const rcvUnitDef = findUnit(rcvUnitStr, customUnits);
        if (!rcvUnitDef) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] ترتبط بوحدة استلام غير معرّفة في النظام في حقل receivedUnit [' + rcvUnitStr + '].' };
        }
        const vRcv = validateUnitQuantity(record.receivedQty, rcvUnitStr, customUnits);
        if (!vRcv.valid) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على كمية استلام غير صالحة في حقل receivedQty (' + record.receivedQty + ' ' + rcvUnitStr + '): ' + vRcv.error };
        }
      }

      // 4. conversionFactor validation if key exists (even if null)
      const keyConvFactorExists = Object.prototype.hasOwnProperty.call(record, 'conversionFactor');
      if (keyConvFactorExists) {
        if (record.conversionFactor === null || typeof record.conversionFactor !== 'number' || !Number.isFinite(record.conversionFactor) || record.conversionFactor <= 0) {
          return { valid: false, error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على معامل تحويل غير صالح (null أو صفر أو غير محدود) في حقل conversionFactor؛ يجب أن يكون رقماً محدوداً موجباً أكبر من صفر.' };
        }
      }

      // 5. Consistency check: receivedQty * conversionFactor === weight (using app tolerance 0.001)
      if (keyRcvQtyExists && keyConvFactorExists) {
        const expectedWeight = record.receivedQty * record.conversionFactor;
        if (Math.abs(record.weight - expectedWeight) > 0.001) {
          return {
            valid: false,
            error: 'تشغيلة الخام [' + record.batchNumber + '] تحتوي على عدم اتساق بين الوزن المسجل (' + record.weight + ') وحاصل ضرب كمية الاستلام في معامل التحويل (' + record.receivedQty + ' × ' + record.conversionFactor + ' = ' + Number(expectedWeight.toFixed(3)) + ').'
          };
        }
      }
      break;

    case 'products':
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'المنتج (id: ' + record.id + ') يفتقد اسم المنتج.' };
      }
      if (!Number.isFinite(record.shelfDays) || !Number.isInteger(record.shelfDays) || record.shelfDays <= 0) {
        return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على مدة صلاحية غير صالحة (' + record.shelfDays + ')؛ يجب أن تكون رقماً صحيحاً أكبر من صفر.' };
      }
      if (record.stages !== undefined) {
        if (!Array.isArray(record.stages)) {
          return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على مصفوفة مراحل غير صالحة؛ يجب أن تكون مصفوفة.' };
        }
        for (let s = 0; s < record.stages.length; s++) {
          const stg = record.stages[s];
          if (!stg || typeof stg !== 'object' || Array.isArray(stg)) {
            return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على مرحلة تصنيع غير صالحة عند السطر ' + (s + 1) + '.' };
          }
          if (typeof stg.name !== 'string' || !stg.name.trim()) {
            return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على مرحلة تصنيع بدون اسم عند السطر ' + (s + 1) + '.' };
          }
        }
      }
      if (record.weightPerUnitKg !== undefined && record.weightPerUnitKg !== null) {
        if (!Number.isFinite(record.weightPerUnitKg) || record.weightPerUnitKg <= 0) {
          return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على وزن وحدة غير صالح (' + record.weightPerUnitKg + ')؛ يجب أن يكون رقماً محدوداً موجباً أكبر من صفر.' };
        }
      }
      if (!Array.isArray(record.recipe)) {
        return { valid: false, error: 'المنتج [' + record.name + '] يفتقد مصفوفة مكونات الوصفة (recipe).' };
      }
      for (let r = 0; r < record.recipe.length; r++) {
        const item = record.recipe[r];
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على مكون وصفة غير صالح (null أو غير كائن) عند السطر ' + (r + 1) + '.' };
        }
        if (typeof item.materialId !== 'string' || !item.materialId.trim()) {
          return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على خامة غير صالحة في الوصفة (سطر ' + (r + 1) + ').' };
        }
        if (!Number.isFinite(item.qtyPer100) || item.qtyPer100 <= 0) {
          return { valid: false, error: 'المنتج [' + record.name + '] يحتوي على كمية مكون غير صالحة (' + item.qtyPer100 + ') في الوصفة؛ يجب أن تكون رقماً محدوداً أكبر من صفر.' };
        }
      }
      break;

    case 'productionOrders': {
      const orderLabel = record.code || record.id;
      if (typeof record.code !== 'string' || !record.code.trim()) {
        return { valid: false, error: 'أمر التصنيع (id: ' + record.id + ') يفتقد كود الأمر (code).' };
      }
      if (typeof record.productId !== 'string' || !record.productId.trim()) {
        return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يفتقد معرّف المنتج (productId).' };
      }
      if (!Number.isFinite(record.quantity) || record.quantity <= 0) {
        return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على كمية إنتاج غير صالحة (' + record.quantity + ')؛ يجب أن تكون رقماً محدوداً موجباً أكبر من صفر.' };
      }
      const ordUnit = record.unit || 'كجم';
      const vOrdQty = validateUnitQuantity(record.quantity, ordUnit, customUnits);
      if (!vOrdQty.valid) {
        return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على كمية إنتاج غير صالحة: ' + vOrdQty.error };
      }
      if (typeof record.status !== 'string' || !['draft', 'active', 'completed', 'cancelled'].includes(record.status)) {
        return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على حالة تشغيلية غير صالحة (' + record.status + ').' };
      }
      if (record.productionDate !== undefined && record.productionDate !== null && String(record.productionDate).trim() !== '') {
        const prodDateStr = String(record.productionDate).trim();
        if (!isValidCalendarDate(prodDateStr)) {
          return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على تاريخ إنتاج غير صالح تقويمياً (' + record.productionDate + ').' };
        }
      }
      if (record.expiryDate !== undefined && record.expiryDate !== null && String(record.expiryDate).trim() !== '') {
        const expStr = String(record.expiryDate).trim();
        if (!isValidCalendarDate(expStr)) {
          return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على تاريخ انتهاء غير صالح تقويمياً (' + record.expiryDate + ').' };
        }
      }

      // Stages validation
      if (record.stages !== undefined) {
        if (!Array.isArray(record.stages)) {
          return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على مصفوفة مراحل غير صالحة؛ يجب أن تكون مصفوفة.' };
        }
        for (let s = 0; s < record.stages.length; s++) {
          const stg = record.stages[s];
          if (!stg || typeof stg !== 'object' || Array.isArray(stg)) {
            return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على مرحلة تصنيع غير صالحة عند السطر ' + (s + 1) + '.' };
          }
          if (typeof stg.name !== 'string' || !stg.name.trim()) {
            return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على مرحلة تصنيع بدون اسم عند السطر ' + (s + 1) + '.' };
          }
          if (stg.status !== undefined && !['pending', 'in_progress', 'completed', 'skipped'].includes(stg.status)) {
            return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على حالة مرحلة تصنيع غير صالحة (' + stg.status + ').' };
          }
          if (stg.measurements !== undefined) {
            if (!Array.isArray(stg.measurements)) {
              return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على مصفوفة قياسات غير صالحة في مرحلة [' + stg.name + '].' };
            }
            for (let m = 0; m < stg.measurements.length; m++) {
              const meas = stg.measurements[m];
              if (!meas || typeof meas !== 'object' || Array.isArray(meas)) {
                return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على عنصر قياس غير صالح في مرحلة [' + stg.name + '].' };
              }
              if (typeof meas.name !== 'string' || !meas.name.trim()) {
                return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على قياس بدون اسم في مرحلة [' + stg.name + '].' };
              }
            }
          }
        }
      }

      // Reservations validation
      if (record.reservations !== undefined) {
        if (!Array.isArray(record.reservations)) {
          return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على مصفوفة حجوزات غير صالحة؛ يجب أن تكون مصفوفة.' };
        }
        for (let i = 0; i < record.reservations.length; i++) {
          const res = record.reservations[i];
          if (!res || typeof res !== 'object' || Array.isArray(res)) {
            return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على عنصر حجز غير صالح (null أو غير كائن) عند السطر ' + (i + 1) + '.' };
          }
          if (typeof res.rawLotId !== 'string' || !res.rawLotId.trim()) {
            return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على حجز يفتقد معرّف تشغيلة الخام (rawLotId) عند السطر ' + (i + 1) + '.' };
          }
          if (typeof res.materialId !== 'string' || !res.materialId.trim()) {
            return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على حجز يفتقد معرّف الخامة (materialId) عند السطر ' + (i + 1) + '.' };
          }
          if (res.quantity === undefined || !Number.isFinite(res.quantity) || res.quantity <= 0) {
            return { valid: false, error: 'حجز أمر التصنيع [' + orderLabel + '] يحتوي على كمية حجز غير صالحة (' + res.quantity + ') عند السطر ' + (i + 1) + '؛ يجب أن تكون رقماً محدوداً موجباً أكبر من صفر.' };
          }
          const resUnit = res.unit || 'كجم';
          const vRes = validateUnitQuantity(res.quantity, resUnit, customUnits);
          if (!vRes.valid) {
            return { valid: false, error: 'حجز أمر التصنيع [' + orderLabel + '] يحتوي على كمية غير صالحة عند السطر ' + (i + 1) + ': ' + vRes.error };
          }
        }
      }

      // Active orders must have sound non-empty reservations
      if (record.status === 'active') {
        if (!Array.isArray(record.reservations) || record.reservations.length === 0) {
          return { valid: false, error: 'أمر التصنيع النشط [' + orderLabel + '] يجب أن يحتوي على مصفوفة حجوزات سليمة وغير فارغة.' };
        }
      }

      // Completed orders must be linked to a finished lot
      if (record.status === 'completed') {
        if (typeof record.finishedLotId !== 'string' || !record.finishedLotId.trim()) {
          return { valid: false, error: 'أمر التصنيع المكتمل [' + orderLabel + '] يجب أن يرتبط بتشغيلة منتج نهائي (finishedLotId).' };
        }
      }

      // Raw trace validation: undefined is accepted for legacy v1, but if present must be an array of valid non-null objects
      if (record.rawTrace !== undefined) {
        if (!Array.isArray(record.rawTrace)) {
          return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على مصفوفة تتبع خامات غير صالحة؛ يجب أن تكون مصفوفة وليس نصاً أو كائناً.' };
        }
        for (let i = 0; i < record.rawTrace.length; i++) {
          const tr = record.rawTrace[i];
          if (!tr || typeof tr !== 'object' || Array.isArray(tr)) {
            return { valid: false, error: 'أمر التصنيع [' + orderLabel + '] يحتوي على عنصر تتبع غير صالح (null أو غير كائن) عند السطر ' + (i + 1) + '.' };
          }
          if (typeof tr.rawLotId !== 'string' || !tr.rawLotId.trim()) {
            return { valid: false, error: 'تتبع أمر التصنيع [' + orderLabel + '] يحتوي على عنصر يفتقد معرّف تشغيلة الخام (rawLotId) عند السطر ' + (i + 1) + '.' };
          }
          if (typeof tr.materialId !== 'string' || !tr.materialId.trim()) {
            return { valid: false, error: 'تتبع أمر التصنيع [' + orderLabel + '] يحتوي على عنصر يفتقد معرّف الخامة (materialId) عند السطر ' + (i + 1) + '.' };
          }
          const usedQty = tr.used !== undefined ? tr.used : tr.quantity;
          if (usedQty === undefined || !Number.isFinite(usedQty) || usedQty <= 0) {
            return { valid: false, error: 'تتبع أمر التصنيع [' + orderLabel + '] يحتوي على كمية استهلاك غير صالحة (' + usedQty + ') عند السطر ' + (i + 1) + '؛ يجب أن تكون رقماً محدوداً موجباً أكبر من صفر.' };
          }
          const trUnit = tr.unit || 'كجم';
          const vTr = validateUnitQuantity(usedQty, trUnit, customUnits);
          if (!vTr.valid) {
            return { valid: false, error: 'تتبع أمر التصنيع [' + orderLabel + '] يحتوي على كمية استهلاك غير صالحة عند السطر ' + (i + 1) + ': ' + vTr.error };
          }
        }
      }
      break;
    }

    case 'finishedLots': {
      const finLabel = record.batchNumber || record.id;
      if (typeof record.batchNumber !== 'string' || !record.batchNumber.trim()) {
        return { valid: false, error: 'تشغيلة المنتج النهائي (id: ' + record.id + ') تفتقد رقم التشغيلة.' };
      }
      if (typeof record.productId !== 'string' || !record.productId.trim()) {
        return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تفتقد معرّف المنتج (productId).' };
      }
      if (!Number.isFinite(record.quantity) || record.quantity <= 0) {
        return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على كمية إنتاج غير صالحة (' + record.quantity + ')؛ يجب أن تكون رقماً محدوداً موجباً أكبر من صفر.' };
      }
      if (!Number.isFinite(record.remaining) || record.remaining < 0 || record.remaining > record.quantity) {
        return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على رصيد متبقي غير صالح (' + record.remaining + ')؛ يجب أن يكون رقماً محدوداً بين صفر وكمية الإنتاج (' + record.quantity + ').' };
      }
      const finUnit = record.unit || 'كجم';
      const vFinQty = validateUnitQuantity(record.quantity, finUnit, customUnits);
      if (!vFinQty.valid) {
        return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على كمية إنتاج غير صالحة: ' + vFinQty.error };
      }
      if (record.remaining > 0) {
        const vFinRem = validateUnitQuantity(record.remaining, finUnit, customUnits);
        if (!vFinRem.valid) {
          return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على رصيد متبقي غير صالح: ' + vFinRem.error };
        }
      }
      if (record.shelfDays !== undefined) {
        if (!Number.isFinite(record.shelfDays) || !Number.isInteger(record.shelfDays) || record.shelfDays <= 0) {
          return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على مدة صلاحية غير صالحة (' + record.shelfDays + ').' };
        }
      }
      if (record.expiryDate !== undefined && record.expiryDate !== null && String(record.expiryDate).trim() !== '') {
        const expStr = String(record.expiryDate).trim();
        if (!isValidCalendarDate(expStr)) {
          return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على تاريخ انتهاء صريح غير صالح تقويمياً (' + record.expiryDate + ').' };
        }
      }
      if (record.prodDate !== undefined && record.prodDate !== null && String(record.prodDate).trim() !== '') {
        const prodStr = String(record.prodDate).trim();
        if (!isValidCalendarDate(prodStr)) {
          return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على تاريخ إنتاج غير صالح تقويمياً (' + record.prodDate + ').' };
        }
      }

      // Raw trace validation for finished lots
      if (record.rawTrace !== undefined) {
        if (!Array.isArray(record.rawTrace)) {
          return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على مصفوفة تتبع خامات غير صالحة؛ يجب أن تكون مصفوفة وليس نصاً أو كائناً.' };
        }
        for (let i = 0; i < record.rawTrace.length; i++) {
          const tr = record.rawTrace[i];
          if (!tr || typeof tr !== 'object' || Array.isArray(tr)) {
            return { valid: false, error: 'تشغيلة المنتج النهائي [' + finLabel + '] تحتوي على عنصر تتبع غير صالح (null أو غير كائن) عند السطر ' + (i + 1) + '.' };
          }
          if (typeof tr.rawLotId !== 'string' || !tr.rawLotId.trim()) {
            return { valid: false, error: 'تتبع تشغيلة المنتج النهائي [' + finLabel + '] يحتوي على عنصر يفتقد معرّف تشغيلة الخام (rawLotId) عند السطر ' + (i + 1) + '.' };
          }
          if (typeof tr.materialId !== 'string' || !tr.materialId.trim()) {
            return { valid: false, error: 'تتبع تشغيلة المنتج النهائي [' + finLabel + '] يحتوي على عنصر يفتقد معرّف الخامة (materialId) عند السطر ' + (i + 1) + '.' };
          }
          const usedQty = tr.used !== undefined ? tr.used : tr.quantity;
          if (usedQty === undefined || !Number.isFinite(usedQty) || usedQty <= 0) {
            return { valid: false, error: 'تتبع تشغيلة المنتج النهائي [' + finLabel + '] يحتوي على كمية استهلاك غير صالحة (' + usedQty + ') عند السطر ' + (i + 1) + '؛ يجب أن تكون رقماً محدوداً موجباً أكبر من صفر.' };
          }
          const trUnit = tr.unit || 'كجم';
          const vTr = validateUnitQuantity(usedQty, trUnit, customUnits);
          if (!vTr.valid) {
            return { valid: false, error: 'تتبع تشغيلة المنتج النهائي [' + finLabel + '] يحتوي على كمية استهلاك غير صالحة عند السطر ' + (i + 1) + ': ' + vTr.error };
          }
        }
      }
      break;
    }

    case 'dispatches':
      if (typeof record.code !== 'string' || !record.code.trim()) {
        return { valid: false, error: 'إذن الصرف (id: ' + record.id + ') يفتقد كود الإذن (code).' };
      }
      if (typeof record.recipientId !== 'string' || !record.recipientId.trim()) {
        return { valid: false, error: 'إذن الصرف [' + record.code + '] يفتقد معرّف جهة التوزيع (recipientId).' };
      }
      if (record.status !== undefined && (typeof record.status !== 'string' || !['issued', 'cancelled'].includes(record.status))) {
        return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على حالة غير صالحة (' + record.status + ').' };
      }
      if (record.date !== undefined && record.date !== null && String(record.date).trim() !== '') {
        const dDateStr = String(record.date).trim();
        if (!isValidCalendarDate(dDateStr)) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على تاريخ صرف غير صالح تقويمياً (' + record.date + ').' };
        }
      }
      if (!Array.isArray(record.items)) {
        return { valid: false, error: 'إذن الصرف [' + record.code + '] يفتقد مصفوفة بنود الصرف (items).' };
      }
      for (let i = 0; i < record.items.length; i++) {
        const line = record.items[i];
        if (!line || typeof line !== 'object' || Array.isArray(line)) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على بند صرف غير صالح (null أو غير كائن) عند السطر ' + (i + 1) + '.' };
        }
        if (typeof line.finishedLotId !== 'string' || !line.finishedLotId.trim()) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على بند صرف يفتقد معرّف تشغيلة المنتج النهائي (finishedLotId) عند السطر ' + (i + 1) + '.' };
        }
        if (line.productId !== undefined && (typeof line.productId !== 'string' || !line.productId.trim())) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على بند صرف بمعرّف منتج غير صالح عند السطر ' + (i + 1) + '.' };
        }
        if (line.expiryDate !== undefined && line.expiryDate !== null && String(line.expiryDate).trim() !== '') {
          const lExpStr = String(line.expiryDate).trim();
          if (!isValidCalendarDate(lExpStr)) {
            return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على بند صرف بتاريخ انتهاء غير صالح تقويمياً (' + line.expiryDate + ').' };
          }
        }
        if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على كمية صرف غير صالحة (' + line.quantity + ') في السطر ' + (i + 1) + '؛ يجب أن تكون رقماً محدوداً أكبر من صفر.' };
        }
        const dspUnit = line.unit || 'كجم';
        const vLine = validateUnitQuantity(line.quantity, dspUnit, customUnits);
        if (!vLine.valid) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على كمية غير صالحة عند السطر ' + (i + 1) + ': ' + vLine.error };
        }

        // Validate enteredQty and enteredUnit
        const keyEntQtyExists = Object.prototype.hasOwnProperty.call(line, 'enteredQty');
        const keyEntUnitExists = Object.prototype.hasOwnProperty.call(line, 'enteredUnit');

        // 1. If key exists, validate its value cannot be null or invalid
        if (keyEntQtyExists) {
          if (line.enteredQty === null || typeof line.enteredQty !== 'number' || !Number.isFinite(line.enteredQty) || line.enteredQty <= 0) {
            return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على قيمة غير صالحة (null أو غير رقمية موجبة) في حقل الكمية المدخلة (enteredQty) عند البند رقم ' + (i + 1) + '.' };
          }
        }

        if (keyEntUnitExists) {
          if (line.enteredUnit === null || typeof line.enteredUnit !== 'string' || !line.enteredUnit.trim()) {
            return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على قيمة غير صالحة (null أو فارغة) في حقل وحدة الإدخال (enteredUnit) عند البند رقم ' + (i + 1) + '.' };
          }
        }

        // 2. Pair presence: if one key exists, the other must also exist
        if (keyEntQtyExists && !keyEntUnitExists) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي في البند رقم ' + (i + 1) + ' على حقل الكمية المدخلة (enteredQty) دون وجود حقل وحدة الإدخال (enteredUnit).' };
        }
        if (!keyEntQtyExists && keyEntUnitExists) {
          return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي في البند رقم ' + (i + 1) + ' على حقل وحدة الإدخال (enteredUnit) دون وجود حقل الكمية المدخلة (enteredQty).' };
        }

        // 3. When both are present, validate unit definition and fractional rules
        if (keyEntQtyExists && keyEntUnitExists) {
          const entUnitStr = line.enteredUnit.trim();
          const entUnitDef = findUnit(entUnitStr, customUnits);
          if (!entUnitDef) {
            return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي في البند رقم ' + (i + 1) + ' على وحدة إدخال غير معرّفة في النظام في حقل enteredUnit [' + entUnitStr + '].' };
          }
          const vEnt = validateUnitQuantity(line.enteredQty, entUnitStr, customUnits);
          if (!vEnt.valid) {
            return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على كمية مدخلة غير صالحة في حقل enteredQty عند البند رقم ' + (i + 1) + ' (' + line.enteredQty + ' ' + entUnitStr + '): ' + vEnt.error };
          }
        }

        // 4. conversionFactor validation if key exists (even if null)
        const keyDspConvFactorExists = Object.prototype.hasOwnProperty.call(line, 'conversionFactor');
        if (keyDspConvFactorExists) {
          if (line.conversionFactor === null || typeof line.conversionFactor !== 'number' || !Number.isFinite(line.conversionFactor) || line.conversionFactor <= 0) {
            return { valid: false, error: 'إذن الصرف [' + record.code + '] يحتوي على معامل تحويل غير صالح (null أو صفر أو غير محدود) في حقل conversionFactor عند البند رقم ' + (i + 1) + '؛ يجب أن يكون رقماً محدوداً موجباً أكبر من صفر.' };
          }
        }
      }
      break;

    case 'movements':
      if (typeof record.type !== 'string' || !record.type.trim()) {
        return { valid: false, error: 'حركة المخزن (id: ' + record.id + ') تفتقد نوع الحركة.' };
      }
      if (!Number.isFinite(record.quantity)) {
        return { valid: false, error: 'حركة المخزن (id: ' + record.id + ') تحتوي على كمية غير صالحة (' + record.quantity + ')؛ يجب أن تكون رقماً محدوداً.' };
      }
      const movUnit = record.unit || 'كجم';
      const unitDef = findUnit(movUnit, customUnits);
      if (unitDef && (unitDef.allowDecimals === false || unitDef.type === 'count')) {
        if (Math.abs(record.quantity - Math.round(record.quantity)) > 0.0000001) {
          return { valid: false, error: 'حركة المخزن (id: ' + record.id + ') تحتوي على كمية كسرية غير مسموحة للوحدة العدّية [' + (unitDef.name || movUnit) + '].' };
        }
      }
      break;

    case 'returns':
      if (typeof record.dispatchId !== 'string' || !record.dispatchId.trim()) {
        return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يفتقد معرّف إذن الصرف (dispatchId).' };
      }
      if (typeof record.finishedLotId !== 'string' || !record.finishedLotId.trim()) {
        return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يفتقد معرّف تشغيلة المنتج (finishedLotId).' };
      }
      if (!Number.isFinite(record.quantity) || record.quantity <= 0) {
        return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يحتوي على كمية غير صالحة (' + record.quantity + ')؛ يجب أن تكون رقماً محدوداً موجباً أكبر من صفر.' };
      }
      if (typeof record.reason !== 'string' || !record.reason.trim()) {
        return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يفتقد سبب الإرجاع.' };
      }
      {
        const performer = (record.performer || record.receivedBy || '').trim();
        if (!performer) {
          return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يفتقد اسم مسؤول الاستلام / المنفذ.' };
        }
      }
      if (record.date !== undefined && (!record.date || !isValidCalendarDate(record.date))) {
        return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يحتوي على تاريخ غير صالح تقويمياً (' + record.date + ').' };
      }
      if (record.status !== undefined && (typeof record.status !== 'string' || !['quarantine', 'restocked', 'rejected', 'disposed', 'cancelled'].includes(record.status))) {
        return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يحتوي على حالة غير صالحة (' + record.status + ').' };
      }
      if (['restocked', 'rejected', 'disposed'].includes(record.status)) {
        const inspector = (record.qcInspector || record.inspector || record.inspectedBy || '').trim();
        if (!inspector) {
          return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') بحالة [' + record.status + '] يفتقد اسم مسؤول فحص الجودة.' };
        }
        if (!record.qcDecision && !record.decision) {
          return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') بحالة [' + record.status + '] يفتقد قرار الجودة.' };
        }
      }
      {
        const retUnit = record.unit || 'كجم';
        const vRet = validateUnitQuantity(record.quantity, retUnit, customUnits);
        if (!vRet.valid) {
          return { valid: false, error: 'مرتجع المنتج النهائي (id: ' + record.id + ') يحتوي على كمية غير صالحة: ' + vRet.error };
        }
      }
      break;

    case 'warehouses':
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'المخزن (id: ' + record.id + ') يفتقد اسم المخزن.' };
      }
      if (record.code !== undefined && typeof record.code !== 'string') {
        return { valid: false, error: 'المخزن [' + record.name + '] يحتوي على كود غير نصي.' };
      }
      if (record.active !== undefined && typeof record.active !== 'boolean') {
        return { valid: false, error: 'المخزن [' + record.name + '] يحتوي على حالة نشطة غير صالحة؛ يجب أن تكون قيمة منطقية (true أو false).' };
      }
      break;

    case 'storageLocations': {
      if (typeof record.warehouseId !== 'string' || !record.warehouseId.trim()) {
        return { valid: false, error: 'موقع التخزين (id: ' + record.id + ') يفتقد معرّف المخزن (warehouseId).' };
      }
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'موقع التخزين (id: ' + record.id + ') يفتقد اسم الموقع.' };
      }
      if (record.code !== undefined && typeof record.code !== 'string') {
        return { valid: false, error: 'موقع التخزين [' + record.name + '] يحتوي على كود غير نصي.' };
      }
      const hasLocMin = record.tempMin !== undefined && record.tempMin !== null && record.tempMin !== '';
      const hasLocMax = record.tempMax !== undefined && record.tempMax !== null && record.tempMax !== '';
      if (hasLocMin && !Number.isFinite(Number(record.tempMin))) {
        return { valid: false, error: 'موقع التخزين [' + record.name + '] يحتوي على حد أدنى لدرجة الحرارة غير صالح (' + record.tempMin + ').' };
      }
      if (hasLocMax && !Number.isFinite(Number(record.tempMax))) {
        return { valid: false, error: 'موقع التخزين [' + record.name + '] يحتوي على حد أقصى لدرجة الحرارة غير صالح (' + record.tempMax + ').' };
      }
      if (hasLocMin && hasLocMax && Number(record.tempMin) > Number(record.tempMax)) {
        return { valid: false, error: 'موقع التخزين [' + record.name + '] يحتوي على حد أدنى لدرجة الحرارة (' + record.tempMin + ') يتجاوز الحد الأقصى (' + record.tempMax + ').' };
      }
      if (record.active !== undefined && typeof record.active !== 'boolean') {
        return { valid: false, error: 'موقع التخزين [' + record.name + '] يحتوي على حالة نشطة غير صالحة؛ يجب أن تكون قيمة منطقية (true أو false).' };
      }
      break;
    }

    case 'representatives':
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'المندوب (id: ' + record.id + ') يفتقد اسم المندوب.' };
      }
      if (record.code !== undefined && typeof record.code !== 'string') {
        return { valid: false, error: 'المندوب [' + record.name + '] يحتوي على كود غير نصي.' };
      }
      if (record.active !== undefined && typeof record.active !== 'boolean') {
        return { valid: false, error: 'المندوب [' + record.name + '] يحتوي على حالة نشطة غير صالحة؛ يجب أن تكون قيمة منطقية (true أو false).' };
      }
      if (record.distributorIds !== undefined && record.distributorIds !== null) {
        if (!Array.isArray(record.distributorIds)) {
          return { valid: false, error: 'المندوب [' + record.name + '] يحتوي على قائمة موزعين غير صالحة؛ يجب أن تكون مصفوفة.' };
        }
        for (const dId of record.distributorIds) {
          if (typeof dId !== 'string' || !dId.trim()) {
            return { valid: false, error: 'المندوب [' + record.name + '] يحتوي على معرّف موزع فارغ أو غير نصي.' };
          }
        }
      }
      break;

    case 'vehicles': {
      if (typeof record.plateNumber !== 'string' || !record.plateNumber.trim()) {
        return { valid: false, error: 'المركبة (id: ' + record.id + ') تفتقد رقم اللوحة / المركبة (plateNumber).' };
      }
      const hasVehMin = record.tempMin !== undefined && record.tempMin !== null && record.tempMin !== '';
      const hasVehMax = record.tempMax !== undefined && record.tempMax !== null && record.tempMax !== '';
      if (hasVehMin && !Number.isFinite(Number(record.tempMin))) {
        return { valid: false, error: 'المركبة [' + record.plateNumber + '] تحتوي على حد أدنى لدرجة الحرارة غير صالح (' + record.tempMin + ').' };
      }
      if (hasVehMax && !Number.isFinite(Number(record.tempMax))) {
        return { valid: false, error: 'المركبة [' + record.plateNumber + '] تحتوي على حد أقصى لدرجة الحرارة غير صالح (' + record.tempMax + ').' };
      }
      if (hasVehMin && hasVehMax && Number(record.tempMin) > Number(record.tempMax)) {
        return { valid: false, error: 'المركبة [' + record.plateNumber + '] تحتوي على حد أدنى لدرجة الحرارة (' + record.tempMin + ') يتجاوز الحد الأقصى (' + record.tempMax + ').' };
      }
      if (record.active !== undefined && typeof record.active !== 'boolean') {
        return { valid: false, error: 'المركبة [' + record.plateNumber + '] تحتوي على حالة نشطة غير صالحة؛ يجب أن تكون قيمة منطقية (true أو false).' };
      }
      break;
    }

    case 'roles':
      if (typeof record.name !== 'string' || !record.name.trim()) {
        return { valid: false, error: 'الدور (id: ' + record.id + ') يفتقد اسم الدور.' };
      }
      if (record.active !== undefined && typeof record.active !== 'boolean') {
        return { valid: false, error: 'الدور [' + record.name + '] يحتوي على حالة نشطة غير صالحة؛ يجب أن تكون قيمة منطقية (true أو false).' };
      }
      break;

    case 'users': {
      const uName = (record.name || record.displayName || '').trim();
      if (!uName) {
        return { valid: false, error: 'المستخدم (id: ' + record.id + ') يفتقد اسم المستخدم (name أو displayName).' };
      }
      if (record.active !== undefined && typeof record.active !== 'boolean') {
        return { valid: false, error: 'المستخدم [' + uName + '] يحتوي على حالة نشطة غير صالحة؛ يجب أن تكون قيمة منطقية (true أو false).' };
      }
      break;
    }

    case 'qualityRecords': {
      if (typeof record.formId !== 'string' || !record.formId.trim() || typeof record.formName !== 'string' || !record.formName.trim()) {
        return { valid: false, error: 'سجل الجودة (id: ' + record.id + ') يفتقد نوع النموذج أو اسمه.' };
      }
      if (typeof record.recordDate !== 'string' || !isValidCalendarDate(record.recordDate)) {
        return { valid: false, error: 'سجل الجودة [' + record.formName + '] يحتوي على تاريخ غير صالح.' };
      }
      if (typeof record.inspector !== 'string' || !record.inspector.trim()) {
        return { valid: false, error: 'سجل الجودة [' + record.formName + '] يفتقد اسم مسؤول الفحص.' };
      }
      if (!record.values || typeof record.values !== 'object' || Array.isArray(record.values)) {
        return { valid: false, error: 'سجل الجودة [' + record.formName + '] يحتوي على بيانات نموذج غير صالحة.' };
      }
      break;
    }
  }

  return { valid: true };
}

/**
 * Check a database object for duplicate IDs or invalid records.
 */
export function checkStoreCollections(data, contextName = 'النسخة') {
  const customUnits = Array.isArray(data.settings?.units) ? data.settings.units : [];
  const LEGACY_OPTIONAL_COLLECTIONS = new Set([
    'returns',
    'warehouses',
    'storageLocations',
    'representatives',
    'vehicles',
    'roles',
    'users',
    'qualityRecords'
  ]);

  for (const colDef of COLLECTIONS) {
    let list = data[colDef.key];
    if (!Array.isArray(list)) {
      if (LEGACY_OPTIONAL_COLLECTIONS.has(colDef.key)) {
        // Safe backward compatibility: accept missing optional/new collections in legacy backups and default to empty array
        data[colDef.key] = [];
        list = data[colDef.key];
      } else {
        return {
          valid: false,
          error: contextName + ' تفتقد مجموعة البيانات [' + colDef.label + '] أو أنها ليست مصفوفة صالحة.'
        };
      }
    }

    const seenIds = new Set();
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      const recVal = validateRecord(colDef.key, rec, i, customUnits);
      if (!recVal.valid) {
        return recVal;
      }

      const id = rec.id.trim();
      if (seenIds.has(id)) {
        return {
          valid: false,
          error: contextName + ' تحتوي على معرّف مكرر داخل مجموعة [' + colDef.label + '] (معرّف: ' + id + ') عند السجل رقم ' + (i + 1) + '. لا يُسمح بتكرار المعرفات.'
        };
      }
      seenIds.add(id);
    }
  }

  return { valid: true };
}

/**
 * Check if current local device store contains duplicate IDs or broken records.
 */
export function checkLocalStoreIntegrity(currentDb) {
  return checkStoreCollections(currentDb, 'بيانات الجهاز الحالية');
}

/**
 * Perform a deep equality check between two values (objects, arrays, primitives).
 */
export function isDeepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a !== typeof b) return false;

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!isDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (typeof a === 'object') {
    const keysA = Object.keys(a).filter(k => a[k] !== undefined);
    const keysB = Object.keys(b).filter(k => b[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!isDeepEqual(a[key], b[key])) return false;
    }
    return true;
  }

  return false;
}

/**
 * Validate that data conforms strictly to the ERP store schema.
 * Rejects unsupported schemaVersion, checks settings object, validates records,
 * and confirms internal referential integrity.
 */
export function validateBackupSchema(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { valid: false, error: 'محتوى النسخة الاحتياطية ليس كائن بيانات صالح.' };
  }

  // Strictly enforce schemaVersion: must be 1
  if (data.schemaVersion !== 1) {
    return {
      valid: false,
      error: 'إصدار مخطط البيانات (' + data.schemaVersion + ') غير مدعوم. الإصدار المدعوم حصراً هو 1.'
    };
  }

  // Validate settings object
  if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) {
    return {
      valid: false,
      error: 'إعدادات النظام (settings) مفقودة أو ليست كائناً صالحاً.'
    };
  }

  // Required field in current exports: factoryName (must be a non-empty string)
  if (typeof data.settings.factoryName !== 'string' || !data.settings.factoryName.trim()) {
    return {
      valid: false,
      error: 'اسم المصنع (factoryName) في الإعدادات حقل إلزامي ويجب أن يكون نصاً غير فارغ.'
    };
  }

  // expiryAlertDays: if present, must be non-negative integer. If omitted in legacy v1, accepted with default 7.
  if (data.settings.expiryAlertDays !== undefined) {
    if (!Number.isFinite(data.settings.expiryAlertDays) || !Number.isInteger(data.settings.expiryAlertDays) || data.settings.expiryAlertDays < 0) {
      return {
        valid: false,
        error: 'عدد أيام تنبيه الصلاحية في الإعدادات (' + data.settings.expiryAlertDays + ') غير صالح؛ يجب أن يكون رقماً صحيحاً محدوداً أكبر من أو يساوي صفر.'
      };
    }
  }

  // Validate settings.units if present
  if (data.settings.units !== undefined) {
    if (!Array.isArray(data.settings.units)) {
      return {
        valid: false,
        error: 'قائمة وحدات القياس (settings.units) في الإعدادات يجب أن تكون مصفوفة صالحة.'
      };
    }

    const standardUnitsMap = new Map([
      ['كجم', { type: 'weight' }],
      ['جم', { type: 'weight' }],
      ['طن', { type: 'weight' }],
      ['لتر', { type: 'volume' }],
      ['مل', { type: 'volume' }],
      ['قطعة', { type: 'count' }],
      ['عبوة', { type: 'count' }],
      ['كرتونة', { type: 'count' }]
    ]);

    const seenUnitIds = new Set();
    const customUnitsMap = new Map();

    for (let uIdx = 0; uIdx < data.settings.units.length; uIdx++) {
      const u = data.settings.units[uIdx];
      if (!u || typeof u !== 'object' || Array.isArray(u)) {
        return {
          valid: false,
          error: 'وحدة قياس غير صالحة في الإعدادات عند السطر ' + (uIdx + 1) + ': العنصر ليس كائناً صالحاً.'
        };
      }

      if (typeof u.id !== 'string' || !u.id.trim()) {
        return {
          valid: false,
          error: 'وحدة قياس في الإعدادات عند السطر ' + (uIdx + 1) + ' تفتقد المعرّف (id).'
        };
      }

      const uId = u.id.trim();

      if (standardUnitsMap.has(uId)) {
        return {
          valid: false,
          error: 'معرّف وحدة القياس [' + uId + '] محجوز كوحدة قياسية ولا يمكن تكراره كتعريف مخصص.'
        };
      }

      if (seenUnitIds.has(uId)) {
        return {
          valid: false,
          error: 'معرّف وحدة قياس مكرر في الإعدادات [' + uId + ']. يجب أن يكون معرّف كل وحدة فريداً.'
        };
      }
      seenUnitIds.add(uId);

      if (typeof u.name !== 'string' || !u.name.trim()) {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] تفتقد الاسم (name).'
        };
      }

      if (typeof u.type !== 'string' || !['weight', 'volume', 'count'].includes(u.type)) {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] تحتوي على نوع غير مسموح به (' + u.type + ')؛ الأنواع المسموحة هي: weight, volume, count.'
        };
      }

      if (u.allowDecimals !== undefined && typeof u.allowDecimals !== 'boolean') {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] تحتوي على حقل قبول الكسور (allowDecimals) غير صالح؛ يجب أن يكون قيمة منطقية (true أو false).'
        };
      }

      const factorNum = Number(u.factorToBase);
      if (!Number.isFinite(factorNum) || factorNum <= 0) {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] تحتوي على معامل أساس غير صالح (' + u.factorToBase + ')؛ يجب أن يكون رقماً محدوداً موجباً أكبر من صفر.'
        };
      }

      if (typeof u.baseUnit !== 'string' || !u.baseUnit.trim()) {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] تفتقد وحدة الأساس (baseUnit).'
        };
      }

      const bUnit = u.baseUnit.trim();

      // Prevent weight/volume self-base definitions or self-factors !== 1
      if (bUnit === uId) {
        if (factorNum !== 1) {
          return {
            valid: false,
            error: 'وحدة القياس [' + uId + '] المعرفة كمعيار أساسي لذاتها يجب أن يكون معاملها 1 تماماً (المعامل الحالي: ' + u.factorToBase + ').'
          };
        }
        if ((u.type === 'weight' || u.type === 'volume') && !standardUnitsMap.has(uId)) {
          return {
            valid: false,
            error: 'وحدة القياس [' + uId + '] ذات النوع (' + u.type + ') لا يمكن أن تكون وحدة أساس لنفسها؛ وحدات الوزن والحجم المخصصة يجب أن ترتبط بوحدات قياسية معروفة (كجم أو لتر).'
          };
        }
      }

      customUnitsMap.set(uId, { ...u, factorToBase: factorNum, baseUnit: bUnit });
    }

    // Verify baseUnit is known, type-compatible, and acyclic
    for (const [uId, uDef] of customUnitsMap) {
      const bUnit = uDef.baseUnit;
      const stdMatch = standardUnitsMap.get(bUnit);
      const customMatch = customUnitsMap.get(bUnit);

      if (!stdMatch && !customMatch && bUnit !== uId) {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] ترتبط بوحدة أساس غير معروفة [' + bUnit + '].'
        };
      }

      const targetType = stdMatch ? stdMatch.type : customMatch ? customMatch.type : uDef.type;
      if (uDef.type === 'weight' && targetType !== 'weight') {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] ذات النوع (وزن) ترتبط بوحدة أساس غير متوافقة في النوع [' + bUnit + '] ذات النوع (' + targetType + ').'
        };
      }
      if (uDef.type === 'volume' && targetType !== 'volume') {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] ذات النوع (حجم) ترتبط بوحدة أساس غير متوافقة في النوع [' + bUnit + '] ذات النوع (' + targetType + ').'
        };
      }
      if (uDef.type === 'count' && targetType !== 'count' && targetType !== 'weight') {
        return {
          valid: false,
          error: 'وحدة القياس [' + uId + '] ذات النوع (عد) ترتبط بوحدة أساس غير متوافقة في النوع [' + bUnit + '] ذات النوع (' + targetType + ').'
        };
      }

      // Check for circular reference chains
      if (bUnit !== uId) {
        const chainVisited = new Set([uId]);
        let curr = bUnit;
        while (curr && customUnitsMap.has(curr)) {
          if (chainVisited.has(curr)) {
            return {
              valid: false,
              error: 'تعريف دائري غير صالح في سلسلة وحدات القياس يبدأ أو يمر بالوحدة [' + uId + '] نحو [' + curr + ']. يمنع وجود دورات دائرية بين الوحدات.'
            };
          }
          chainVisited.add(curr);
          const nextDef = customUnitsMap.get(curr);
          if (nextDef && nextDef.baseUnit === curr) {
            // Terminated at a root/self-base unit (e.g. independent count unit)
            break;
          }
          curr = nextDef ? nextDef.baseUnit : null;
        }
      }
    }
  }

  // Check all 9 collections are arrays and have valid records without duplicate IDs
  const collectionsCheck = checkStoreCollections(data, 'النسخة الاحتياطية');
  if (!collectionsCheck.valid) {
    return collectionsCheck;
  }

  // Validate internal referential integrity of the backup file itself
  const integrity = validateReferentialIntegrity(data);
  if (!integrity.valid) {
    return {
      valid: false,
      error: 'النسخة الاحتياطية تحتوي على مراجع مفقودة أو غير صالحة:\n' + integrity.errors.slice(0, 5).join('\n')
    };
  }

  const counts = {};
  for (const key of REQUIRED_COLLECTIONS) {
    counts[key] = (data[key] || []).length;
  }

  return {
    valid: true,
    schemaVersion: 1,
    factoryName: data.settings.factoryName.trim(),
    expiryAlertDays: data.settings.expiryAlertDays ?? 7,
    exportedAt: data.exportedAt || data.createdAt || null,
    counts
  };
}

/**
 * Compute differences between two records with human-readable labels.
 */
export function getRecordDifferences(colDef, currentRec, importedRec) {
  const diffs = [];
  const allFieldKeys = new Set([
    ...colDef.fields.map(f => f.key),
    ...Object.keys(currentRec),
    ...Object.keys(importedRec)
  ]);

  for (const fieldKey of allFieldKeys) {
    const valCurrent = currentRec[fieldKey];
    const valImported = importedRec[fieldKey];

    if (!isDeepEqual(valCurrent, valImported)) {
      const fieldDef = colDef.fields.find(f => f.key === fieldKey);
      const fieldLabel = fieldDef?.label || fieldKey;
      const format = fieldDef?.format || (v => (v == null ? '—' : String(v)));

      diffs.push({
        key: fieldKey,
        label: fieldLabel,
        currentValue: format(valCurrent),
        importedValue: format(valImported),
        rawCurrent: valCurrent,
        rawImported: valImported
      });
    }
  }

  return diffs;
}

/**
 * Validate referential integrity and cross-record consistency across all records in the candidate database:
 * - supplierId and materialId in rawLots exist
 * - materialId in recipe exists
 * - productId in productionOrders exists
 * - finishedLotId in productionOrders exists and finishedLot.productId matches order.productId
 * - reservations.rawLotId and reservations.materialId exist and rawLot.materialId matches res.materialId
 * - rawTrace.rawLotId and rawTrace.materialId exist and rawLot.materialId matches trace.materialId
 * - completed orders link to a finishedLot
 * - productId in finishedLots exists
 * - dispatches.recipientId exists
 * - dispatches items finishedLotId and productId exist, and item.productId matches finishedLot.productId
 */
export function validateReferentialIntegrity(data) {
  const errors = [];

  const supplierIds = new Set((data.suppliers || []).filter(Boolean).map(s => String(s.id).trim()));
  const materialMap = new Map((data.materials || []).filter(Boolean).map(m => [String(m.id).trim(), m]));
  const productMap = new Map((data.products || []).filter(Boolean).map(p => [String(p.id).trim(), p]));
  const rawLotMap = new Map((data.rawLots || []).filter(Boolean).map(r => [String(r.id).trim(), r]));
  const finishedLotMap = new Map((data.finishedLots || []).filter(Boolean).map(f => [String(f.id).trim(), f]));
  const distributorIds = new Set((data.distributors || []).filter(Boolean).map(d => String(d.id).trim()));
  const warehouseMap = new Map((data.warehouses || []).filter(Boolean).map(w => [String(w.id).trim(), w]));
  const storageLocationMap = new Map((data.storageLocations || []).filter(Boolean).map(l => [String(l.id).trim(), l]));
  const vehicleMap = new Map((data.vehicles || []).filter(Boolean).map(v => [String(v.id).trim(), v]));
  const representativeIds = new Set((data.representatives || []).filter(Boolean).map(r => String(r.id).trim()));
  const roleIds = new Set((data.roles || []).filter(Boolean).map(ro => String(ro.id).trim()));

  // Uniqueness checks for codes and keys
  function checkUniqueCodes(list, label, codeProp = 'code', scopeProp = null) {
    const seen = new Map();
    for (const item of list || []) {
      if (!item) continue;
      const rawVal = item[codeProp];
      if (rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '') {
        const val = String(rawVal).trim().toLowerCase();
        const key = scopeProp && item[scopeProp] ? (String(item[scopeProp]).trim() + ':::' + val) : val;
        if (seen.has(key)) {
          const itemLabel = item.name || item.plateNumber || item.id || label;
          errors.push(label + ' [' + itemLabel + '] يحتوي على كود أو رمز مكرر (' + rawVal + ') مسجل لسجل آخر.');
        } else {
          seen.set(key, item.id);
        }
      }
    }
  }

  checkUniqueCodes(data.suppliers, 'المورد', 'code');
  checkUniqueCodes(data.materials, 'الخامة', 'code');
  checkUniqueCodes(data.products, 'المنتج', 'code');
  checkUniqueCodes(data.distributors, 'جهة التوزيع', 'code');
  checkUniqueCodes(data.warehouses, 'المخزن', 'code');
  checkUniqueCodes(data.storageLocations, 'موقع التخزين', 'code', 'warehouseId');
  checkUniqueCodes(data.vehicles, 'المركبة', 'plateNumber');
  checkUniqueCodes(data.representatives, 'المندوب', 'code');
  checkUniqueCodes(data.roles, 'الدور', 'name');

  // Storage locations warehouse link
  for (const loc of data.storageLocations || []) {
    if (!loc) continue;
    const locLabel = loc.name || loc.id || 'موقع تخزين';
    if (loc.warehouseId && !warehouseMap.has(String(loc.warehouseId).trim())) {
      errors.push('موقع التخزين [' + locLabel + '] يرتبط بمخزن غير معرف (معرف: ' + loc.warehouseId + ')');
    }
  }

  // Materials default warehouse & storage location link
  for (const mat of data.materials || []) {
    if (!mat) continue;
    const matLabel = mat.name || mat.id || 'خامة';
    if (mat.defaultWarehouseId && !warehouseMap.has(String(mat.defaultWarehouseId).trim())) {
      errors.push('الخامة [' + matLabel + '] ترتبط بمخزن افتراضي غير مسجل (معرف: ' + mat.defaultWarehouseId + ')');
    }
    if (mat.defaultStorageLocationId) {
      const loc = storageLocationMap.get(String(mat.defaultStorageLocationId).trim());
      if (!loc) {
        errors.push('الخامة [' + matLabel + '] ترتبط بموقع تخزين افتراضي غير مسجل (معرف: ' + mat.defaultStorageLocationId + ')');
      } else if (!mat.defaultWarehouseId) {
        errors.push('الخامة [' + matLabel + '] تحدد موقع تخزين افتراضي دون تحديد المخزن الافتراضي التابع له.');
      } else if (loc.warehouseId && String(loc.warehouseId).trim() !== String(mat.defaultWarehouseId).trim()) {
        errors.push('الخامة [' + matLabel + '] ترتبط بموقع تخزين افتراضي لا يتبع المخزن الافتراضي المحدد.');
      }
    }
  }

  // 1. Raw lots checks
  for (const raw of data.rawLots || []) {
    if (!raw) continue;
    const rawLabel = raw.batchNumber || raw.id || 'تشغيلة خام';
    if (raw.supplierId && !supplierIds.has(String(raw.supplierId).trim())) {
      errors.push('تشغيلة خام [' + rawLabel + '] ترتبط بمورد غير معرف (معرف: ' + raw.supplierId + ')');
    }
    if (raw.materialId && !materialMap.has(String(raw.materialId).trim())) {
      errors.push('تشغيلة خام [' + rawLabel + '] ترتبط بخامة غير مسجلة (معرف: ' + raw.materialId + ')');
    }
    if (raw.warehouseId && !warehouseMap.has(String(raw.warehouseId).trim())) {
      errors.push('تشغيلة خام [' + rawLabel + '] ترتبط بمخزن غير معرف (معرف: ' + raw.warehouseId + ')');
    }
    if (raw.locationId) {
      const loc = storageLocationMap.get(String(raw.locationId).trim());
      if (!loc) {
        errors.push('تشغيلة خام [' + rawLabel + '] ترتبط بموقع تخزين غير معرف (معرف: ' + raw.locationId + ')');
      } else if (!raw.warehouseId) {
        errors.push('تشغيلة خام [' + rawLabel + '] تحدد موقع تخزين دون تحديد المخزن التابع له.');
      } else if (loc.warehouseId && String(loc.warehouseId).trim() !== String(raw.warehouseId).trim()) {
        errors.push('تشغيلة خام [' + rawLabel + '] ترتبط بموقع تخزين لا يتبع المخزن المحدد للتشغيلة.');
      }
    }
  }

  // 2. Products recipes checks
  for (const prod of data.products || []) {
    if (!prod) continue;
    const prodLabel = prod.name || prod.id || 'منتج';
    for (const ing of prod.recipe || []) {
      if (ing && ing.materialId && !materialMap.has(String(ing.materialId).trim())) {
        errors.push('وصفة المنتج [' + prodLabel + '] تتضمن خامة غير مسجلة (معرف: ' + ing.materialId + ')');
      }
    }
  }

  // 3. Production orders checks
  for (const order of data.productionOrders || []) {
    if (!order) continue;
    const orderLabel = order.code || order.id || 'أمر تصنيع';

    if (order.productId && !productMap.has(String(order.productId).trim())) {
      errors.push('أمر التصنيع [' + orderLabel + '] يرتبط بمنتج غير موجود (معرف: ' + order.productId + ')');
    }

    if (order.finishedLotId) {
      const finLot = finishedLotMap.get(String(order.finishedLotId).trim());
      if (!finLot) {
        errors.push('أمر التصنيع [' + orderLabel + '] يرتبط بتشغيلة منتج نهائي غير مسجلة (معرف: ' + order.finishedLotId + ')');
      } else if (order.productId && finLot.productId && String(order.productId).trim() !== String(finLot.productId).trim()) {
        errors.push('أمر التصنيع [' + orderLabel + '] يرتبط بتشغيلة منتج نهائي [' + (finLot.batchNumber || finLot.id) + '] ذات منتج غير مطابق: منتج الأمر (' + order.productId + ') لا يطابق منتج التشغيلة (' + finLot.productId + ').');
      }
    }

    if (order.status === 'completed' && !order.finishedLotId) {
      errors.push('أمر التصنيع المكتمل [' + orderLabel + '] يجب أن يرتبط بتشغيلة منتج نهائي صالحة (finishedLotId).');
    }

    for (const res of order.reservations || []) {
      if (!res) continue;
      const rawLot = res.rawLotId ? rawLotMap.get(String(res.rawLotId).trim()) : null;
      if (res.rawLotId && !rawLot) {
        errors.push('حجز أمر التصنيع [' + orderLabel + '] يرتبط بتشغيلة خام غير موجودة (معرف: ' + res.rawLotId + ')');
      }
      if (res.materialId && !materialMap.has(String(res.materialId).trim())) {
        errors.push('حجز أمر التصنيع [' + orderLabel + '] يرتبط بخامة غير مسجلة (معرف: ' + res.materialId + ')');
      }
      if (rawLot && res.materialId && String(rawLot.materialId).trim() !== String(res.materialId).trim()) {
        errors.push('حجز أمر التصنيع [' + orderLabel + '] يحتوي على عدم تطابق في الخامة: الخامة المشار إليها (' + res.materialId + ') لا تطابق خامة تشغيلة الخام [' + (rawLot.batchNumber || rawLot.id) + '] (' + rawLot.materialId + ').');
      }
    }

    for (const trace of order.rawTrace || []) {
      if (!trace) continue;
      const rawLot = trace.rawLotId ? rawLotMap.get(String(trace.rawLotId).trim()) : null;
      if (trace.rawLotId && !rawLot) {
        errors.push('تتبع أمر التصنيع [' + orderLabel + '] يرتبط بتشغيلة خام مفقودة (معرف: ' + trace.rawLotId + ')');
      }
      if (trace.materialId && !materialMap.has(String(trace.materialId).trim())) {
        errors.push('تتبع أمر التصنيع [' + orderLabel + '] يرتبط بخامة غير مسجلة (معرف: ' + trace.materialId + ')');
      }
      if (rawLot && trace.materialId && String(rawLot.materialId).trim() !== String(trace.materialId).trim()) {
        errors.push('تتبع أمر التصنيع [' + orderLabel + '] يحتوي على عدم تطابق في الخامة: الخامة المشار إليها (' + trace.materialId + ') لا تطابق خامة تشغيلة الخام [' + (rawLot.batchNumber || rawLot.id) + '] (' + rawLot.materialId + ').');
      }
    }
  }

  // 4. Finished lots checks
  for (const fin of data.finishedLots || []) {
    if (!fin) continue;
    const finLabel = fin.batchNumber || fin.id || 'تشغيلة منتج نهائي';

    if (fin.productId && !productMap.has(String(fin.productId).trim())) {
      errors.push('تشغيلة المنتج النهائي [' + finLabel + '] ترتبط بمنتج غير معرف (معرف: ' + fin.productId + ')');
    }
    if (fin.warehouseId && !warehouseMap.has(String(fin.warehouseId).trim())) {
      errors.push('تشغيلة المنتج النهائي [' + finLabel + '] ترتبط بمخزن غير معرف (معرف: ' + fin.warehouseId + ')');
    }
    if (fin.locationId) {
      const loc = storageLocationMap.get(String(fin.locationId).trim());
      if (!loc) {
        errors.push('تشغيلة المنتج النهائي [' + finLabel + '] ترتبط بموقع تخزين غير معرف (معرف: ' + fin.locationId + ')');
      } else if (!fin.warehouseId) {
        errors.push('تشغيلة المنتج النهائي [' + finLabel + '] تحدد موقع تخزين دون تحديد المخزن التابع له.');
      } else if (loc.warehouseId && String(loc.warehouseId).trim() !== String(fin.warehouseId).trim()) {
        errors.push('تشغيلة المنتج النهائي [' + finLabel + '] ترتبط بموقع تخزين لا يتبع المخزن المحدد للتشغيلة.');
      }
    }

    for (const trace of fin.rawTrace || []) {
      if (!trace) continue;
      const rawLot = trace.rawLotId ? rawLotMap.get(String(trace.rawLotId).trim()) : null;
      if (trace.rawLotId && !rawLot) {
        errors.push('تتبع تشغيلة المنتج النهائي [' + finLabel + '] يرتبط بتشغيلة خام مفقودة (معرف: ' + trace.rawLotId + ')');
      }
      if (trace.materialId && !materialMap.has(String(trace.materialId).trim())) {
        errors.push('تتبع تشغيلة المنتج النهائي [' + finLabel + '] يرتبط بخامة غير مسجلة (معرف: ' + trace.materialId + ')');
      }
      if (rawLot && trace.materialId && String(rawLot.materialId).trim() !== String(trace.materialId).trim()) {
        errors.push('تتبع تشغيلة المنتج النهائي [' + finLabel + '] يحتوي على عدم تطابق في الخامة: الخامة المشار إليها (' + trace.materialId + ') لا تطابق خامة تشغيلة الخام [' + (rawLot.batchNumber || rawLot.id) + '] (' + rawLot.materialId + ').');
      }
    }
  }

  // 5. Dispatches checks
  for (const dsp of data.dispatches || []) {
    if (!dsp) continue;
    const dspLabel = dsp.code || dsp.id || 'إذن صرف';

    if (dsp.recipientId && !distributorIds.has(String(dsp.recipientId).trim())) {
      errors.push('إذن الصرف [' + dspLabel + '] يرتبط بجهة توزيع غير مسجلة (معرف: ' + dsp.recipientId + ')');
    }
    if (dsp.vehicleId && !vehicleMap.has(String(dsp.vehicleId).trim())) {
      errors.push('إذن الصرف [' + dspLabel + '] يرتبط بمركبة غير مسجلة (معرف: ' + dsp.vehicleId + ')');
    }
    if (dsp.representativeId && !representativeIds.has(String(dsp.representativeId).trim())) {
      errors.push('إذن الصرف [' + dspLabel + '] يرتبط بمندوب غير مسجل (معرف: ' + dsp.representativeId + ')');
    }
    for (let i = 0; i < (dsp.items || []).length; i++) {
      const item = dsp.items[i];
      if (!item) continue;
      const finLot = item.finishedLotId ? finishedLotMap.get(String(item.finishedLotId).trim()) : null;
      if (item.finishedLotId && !finLot) {
        errors.push('إذن الصرف [' + dspLabel + '] يتضمن تشغيلة منتج نهائي مفقودة (معرف: ' + item.finishedLotId + ')');
      }
      if (item.productId && !productMap.has(String(item.productId).trim())) {
        errors.push('إذن الصرف [' + dspLabel + '] يتضمن منتجاً غير معرف (معرف: ' + item.productId + ')');
      }
      if (finLot && item.productId && String(item.productId).trim() !== String(finLot.productId).trim()) {
        errors.push('إذن الصرف [' + dspLabel + '] يتضمن بند صرف لتشغيلة [' + (finLot.batchNumber || finLot.id) + '] بمنتج غير مطابق: منتج البند (' + item.productId + ') لا يطابق منتج التشغيلة (' + finLot.productId + ').');
      }
    }
  }

  // Representatives distributorIds check
  for (const rep of data.representatives || []) {
    if (!rep) continue;
    const repLabel = rep.name || rep.id || 'مندوب';
    if (Array.isArray(rep.distributorIds)) {
      for (const dId of rep.distributorIds) {
        const cleanDId = String(dId || '').trim();
        if (cleanDId && !distributorIds.has(cleanDId)) {
          errors.push('المندوب [' + repLabel + '] يرتبط بجهة توزيع غير مسجلة (معرف: ' + cleanDId + ')');
        }
      }
    }
  }

  // 6. Returns checks
  const dispatchMap = new Map((data.dispatches || []).filter(Boolean).map(d => [String(d.id).trim(), d]));
  const returnsByDispatchAndLot = new Map();

  for (const ret of data.returns || []) {
    if (!ret) continue;
    const retLabel = ret.code || ret.id || 'مرتجع';
    const dsp = ret.dispatchId ? dispatchMap.get(String(ret.dispatchId).trim()) : null;
    if (ret.dispatchId && !dsp) {
      errors.push('مرتجع المنتج النهائي [' + retLabel + '] يرتبط بإذن صرف غير مسجل (معرف: ' + ret.dispatchId + ')');
    }
    if (dsp && dsp.status === 'cancelled' && ret.status !== 'cancelled') {
      errors.push('مرتجع المنتج النهائي [' + retLabel + '] يرتبط بإذن صرف ملغي [' + (dsp.code || dsp.id) + ']؛ لا يمكن تسجيل أو استيراد مرتجع فعّال على إذن صرف ملغي لم يخرج فعلياً.');
    }
    const finLot = ret.finishedLotId ? finishedLotMap.get(String(ret.finishedLotId).trim()) : null;
    if (ret.finishedLotId && !finLot) {
      errors.push('مرتجع المنتج النهائي [' + retLabel + '] يرتبط بتشغيلة منتج نهائي غير مسجلة (معرف: ' + ret.finishedLotId + ')');
    }
    if (dsp && finLot) {
      const dspItem = (dsp.items || []).find(it => String(it.finishedLotId).trim() === String(finLot.id).trim());
      if (!dspItem) {
        errors.push('مرتجع المنتج النهائي [' + retLabel + '] يرتبط بتشغيلة [' + (finLot.batchNumber || finLot.id) + '] غير موجودة ضمن بنود إذن الصرف [' + (dsp.code || dsp.id) + ']');
      }
    }

    if (ret.status !== 'cancelled' && ret.dispatchId && ret.finishedLotId) {
      const key = String(ret.dispatchId).trim() + ':::' + String(ret.finishedLotId).trim();
      returnsByDispatchAndLot.set(key, Number(((returnsByDispatchAndLot.get(key) || 0) + Number(ret.quantity || 0)).toFixed(9)));
    }
  }

  // Check that sum of uncancelled returns does not exceed total dispatched quantity
  for (const [key, totalReturned] of returnsByDispatchAndLot.entries()) {
    const [dspId, lotId] = key.split(':::');
    const dsp = dispatchMap.get(dspId);
    if (!dsp) continue;
    const matchingItems = (dsp.items || []).filter(it => String(it.finishedLotId).trim() === lotId);
    const totalDispatched = matchingItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
    if (totalReturned > totalDispatched + 0.000000001) {
      const finLot = finishedLotMap.get(lotId);
      const lotLabel = finLot ? (finLot.batchNumber || finLot.id) : lotId;
      const dspLabel = dsp.code || dsp.id;
      errors.push('إجمالي كميات المرتجع غير الملغاة (' + totalReturned + ') يتجاوز الكمية المصروفة (' + totalDispatched + ') لإذن الصرف [' + dspLabel + '] والتشغيلة [' + lotLabel + '].');
    }
  }

  // 7. Users checks
  for (const usr of data.users || []) {
    if (!usr) continue;
    const usrLabel = usr.name || usr.displayName || usr.id || 'مستخدم';
    if (usr.roleId && !roleIds.has(String(usr.roleId).trim())) {
      errors.push('المستخدم [' + usrLabel + '] يرتبط بدور غير معرف (معرف: ' + usr.roleId + ')');
    }
  }

  // 8. Units and operational records validity check
  const standardUnitIds = new Set(['كجم', 'جم', 'طن', 'لتر', 'مل', 'قطعة', 'عبوة', 'كرتونة']);
  const customUnitIds = new Set((data.settings?.units || []).map(u => String(u?.id || '').trim()).filter(Boolean));
  function isKnownUnit(u) {
    if (u === undefined || u === null || String(u).trim() === '') return true;
    const str = String(u).trim();
    return standardUnitIds.has(str) || customUnitIds.has(str);
  }

  // Raw lots units check
  for (const raw of data.rawLots || []) {
    if (!raw) continue;
    const rawLabel = raw.batchNumber || raw.id || 'تشغيلة خام';
    if (raw.unit && !isKnownUnit(raw.unit)) {
      errors.push('تشغيلة خام [' + rawLabel + '] تستخدم وحدة قياس غير معرّفة في النظام [' + raw.unit + ']');
    }
    if (raw.receivedUnit && !isKnownUnit(raw.receivedUnit)) {
      errors.push('تشغيلة خام [' + rawLabel + '] تستخدم وحدة استلام غير معرّفة في النظام [' + raw.receivedUnit + ']');
    }
  }

  // Finished lots units check
  for (const fin of data.finishedLots || []) {
    if (!fin) continue;
    const finLabel = fin.batchNumber || fin.id || 'تشغيلة منتج نهائي';
    if (fin.unit && !isKnownUnit(fin.unit)) {
      errors.push('تشغيلة منتج نهائي [' + finLabel + '] تستخدم وحدة قياس غير معرّفة في النظام [' + fin.unit + ']');
    }
    for (const tr of fin.rawTrace || []) {
      if (tr && tr.unit && !isKnownUnit(tr.unit)) {
        errors.push('تتبع تشغيلة المنتج النهائي [' + finLabel + '] يستخدم وحدة قياس غير معرّفة في النظام [' + tr.unit + ']');
      }
    }
  }

  // Production orders units check
  for (const order of data.productionOrders || []) {
    if (!order) continue;
    const orderLabel = order.code || order.id || 'أمر تصنيع';
    if (order.unit && !isKnownUnit(order.unit)) {
      errors.push('أمر التصنيع [' + orderLabel + '] يستخدم وحدة قياس غير معرّفة في النظام [' + order.unit + ']');
    }
    for (const ing of order.recipeSnapshot || []) {
      if (ing && ing.unit && !isKnownUnit(ing.unit)) {
        errors.push('لقطة وصفة أمر التصنيع [' + orderLabel + '] تستخدم وحدة قياس غير معرّفة في النظام [' + ing.unit + ']');
      }
    }
    for (const res of order.reservations || []) {
      if (res && res.unit && !isKnownUnit(res.unit)) {
        errors.push('حجز أمر التصنيع [' + orderLabel + '] يستخدم وحدة قياس غير معرّفة في النظام [' + res.unit + ']');
      }
    }
    for (const tr of order.rawTrace || []) {
      if (tr && tr.unit && !isKnownUnit(tr.unit)) {
        errors.push('تتبع أمر التصنيع [' + orderLabel + '] يستخدم وحدة قياس غير معرّفة في النظام [' + tr.unit + ']');
      }
    }
  }

  // Dispatches items units check
  for (const dsp of data.dispatches || []) {
    if (!dsp) continue;
    const dspLabel = dsp.code || dsp.id || 'إذن صرف';
    for (let i = 0; i < (dsp.items || []).length; i++) {
      const item = dsp.items[i];
      if (!item) continue;
      if (item.unit && !isKnownUnit(item.unit)) {
        errors.push('إذن الصرف [' + dspLabel + '] يتضمن بند صرف بوحدة قياس غير معرّفة في النظام [' + item.unit + ']');
      }
      if (item.enteredUnit && !isKnownUnit(item.enteredUnit)) {
        errors.push('إذن الصرف [' + dspLabel + '] يتضمن بند صرف بوحدة مدخلة غير معرّفة في النظام [' + item.enteredUnit + ']');
      }
    }
  }

  // Movements units check
  for (const mov of data.movements || []) {
    if (!mov) continue;
    const movLabel = mov.typeLabel || mov.type || mov.id || 'حركة مخزن';
    if (mov.unit && !isKnownUnit(mov.unit)) {
      errors.push('حركة المخزن [' + movLabel + '] تستخدم وحدة قياس غير معرّفة في النظام [' + mov.unit + ']');
    }
  }

  // Materials units & conversions check
  for (const mat of data.materials || []) {
    if (!mat) continue;
    const matLabel = mat.name || mat.id || 'خامة';
    if (mat.unit && !isKnownUnit(mat.unit)) {
      errors.push('الخامة [' + matLabel + '] تستخدم وحدة قياس غير معرّفة في النظام [' + mat.unit + ']');
    }
    if (mat.baseUnit && !isKnownUnit(mat.baseUnit)) {
      errors.push('الخامة [' + matLabel + '] تستخدم وحدة أساس غير معرّفة في النظام [' + mat.baseUnit + ']');
    }
    for (const c of mat.conversions || []) {
      if (!c) continue;
      const fU = c.fromUnit || c.unit;
      const tU = c.toUnit || c.baseUnit || mat.baseUnit;
      if (fU && !isKnownUnit(fU)) {
        errors.push('معامل تحويل الخامة [' + matLabel + '] يستخدم وحدة غير معرّفة [' + fU + ']');
      }
      if (tU && !isKnownUnit(tU)) {
        errors.push('معامل تحويل الخامة [' + matLabel + '] يستخدم وحدة غير معرّفة [' + tU + ']');
      }
      if (fU && tU && String(fU).trim() === String(tU).trim()) {
        errors.push('معامل تحويل الخامة [' + matLabel + '] غير صالح (تحويل الوحدة إلى نفسها [' + fU + '])');
      }
      const factorNum = Number(c.factor !== undefined ? c.factor : c.factorToBase);
      if (!Number.isFinite(factorNum) || factorNum <= 0) {
        errors.push('معامل تحويل الخامة [' + matLabel + '] يحتوي على معامل غير صالح (' + factorNum + ')');
      }
    }
  }

  // Products units & conversions check
  for (const prod of data.products || []) {
    if (!prod) continue;
    const prodLabel = prod.name || prod.id || 'منتج';
    if (prod.baseUnit && !isKnownUnit(prod.baseUnit)) {
      errors.push('المنتج [' + prodLabel + '] يستخدم وحدة أساس غير معرّفة في النظام [' + prod.baseUnit + ']');
    }
    for (const c of prod.conversions || []) {
      if (!c) continue;
      const fU = c.fromUnit || c.unit;
      const tU = c.toUnit || c.baseUnit || prod.baseUnit;
      if (fU && !isKnownUnit(fU)) {
        errors.push('معامل تحويل المنتج [' + prodLabel + '] يستخدم وحدة غير معرّفة [' + fU + ']');
      }
      if (tU && !isKnownUnit(tU)) {
        errors.push('معامل تحويل المنتج [' + prodLabel + '] يستخدم وحدة غير معرّفة [' + tU + ']');
      }
      if (fU && tU && String(fU).trim() === String(tU).trim()) {
        errors.push('معامل تحويل المنتج [' + prodLabel + '] غير صالح (تحويل الوحدة إلى نفسها [' + fU + '])');
      }
      const factorNum = Number(c.factor !== undefined ? c.factor : c.factorToBase);
      if (!Number.isFinite(factorNum) || factorNum <= 0) {
        errors.push('معامل تحويل المنتج [' + prodLabel + '] يحتوي على معامل غير صالح (' + factorNum + ')');
      }
    }
    for (const ing of prod.recipe || []) {
      if (ing && ing.unit && !isKnownUnit(ing.unit)) {
        errors.push('مكون وصفة المنتج [' + prodLabel + '] يستخدم وحدة غير معرّفة [' + ing.unit + ']');
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    error: errors[0] || null
  };
}

/**
 * Analyze differences between current database and imported database.
 * Rejects operations if local database or imported database has duplicate IDs or schema errors.
 */

/**
 * Collect a unit ID and all custom units that transitively depend on it as their baseUnit.
 */
export function getUnitAndDependents(db, rootUnitId) {
  const ids = new Set([String(rootUnitId).trim()]);
  let added = true;
  const units = Array.isArray(db?.settings?.units) ? db.settings.units : [];
  while (added) {
    added = false;
    for (const u of units) {
      if (u && u.id && u.baseUnit && ids.has(String(u.baseUnit).trim()) && !ids.has(String(u.id).trim())) {
        ids.add(String(u.id).trim());
        added = true;
      }
    }
  }
  return ids;
}

/**
 * Check if a unit or any unit depending on it is used in actual operational records:
 * rawLots, finishedLots, productionOrders, reservations, trace, dispatches, or movements.
 */
export function isUnitUsedInOperationalRecords(db, unitId) {
  if (!db || !unitId) return false;
  const targetIds = getUnitAndDependents(db, unitId);
  const match = u => u && targetIds.has(String(u).trim());

  // Check rawLots
  for (const r of db.rawLots || []) {
    if (r && (match(r.unit) || match(r.receivedUnit))) return true;
  }
  // Check finishedLots
  for (const f of db.finishedLots || []) {
    if (f && match(f.unit)) return true;
    for (const t of f.rawTrace || []) {
      if (t && match(t.unit)) return true;
    }
  }
  // Check productionOrders
  for (const o of db.productionOrders || []) {
    if (o && match(o.unit)) return true;
    for (const rec of o.recipeSnapshot || []) {
      if (rec && match(rec.unit)) return true;
    }
    for (const res of o.reservations || []) {
      if (res && match(res.unit)) return true;
    }
    for (const t of o.rawTrace || []) {
      if (t && match(t.unit)) return true;
    }
  }
  // Check dispatches
  for (const d of db.dispatches || []) {
    for (const it of d.items || []) {
      if (it && (match(it.unit) || match(it.enteredUnit))) return true;
    }
  }
  // Check returns
  for (const ret of db.returns || []) {
    if (ret && (match(ret.unit) || match(ret.enteredUnit))) return true;
  }
  // Check movements
  for (const m of db.movements || []) {
    if (m && match(m.unit)) return true;
  }
  // Check materials and products
  for (const mat of db.materials || []) {
    if (mat && (match(mat.unit) || match(mat.baseUnit))) return true;
    for (const c of mat.conversions || []) {
      if (c && (match(c.fromUnit || c.unit) || match(c.toUnit || c.baseUnit))) return true;
    }
  }
  for (const prod of db.products || []) {
    if (prod && match(prod.baseUnit)) return true;
    for (const ing of prod.recipe || []) {
      if (ing && match(ing.unit)) return true;
    }
  }

  return false;
}

export function analyzeMerge(currentDb, importedDb) {
  // First check local device store integrity
  const localCheck = checkLocalStoreIntegrity(currentDb);
  if (!localCheck.valid) {
    throw new Error(localCheck.error);
  }

  // Validate imported schema
  const importCheck = validateBackupSchema(importedDb);
  if (!importCheck.valid) {
    throw new Error(importCheck.error);
  }

  const analysis = {
    collections: {},
    totalToAdd: 0,
    totalIdentical: 0,
    totalConflicts: 0,
    conflictsList: []
  };

  for (const colDef of COLLECTIONS) {
    const key = colDef.key;
    const currentList = Array.isArray(currentDb[key]) ? currentDb[key] : [];
    const importedList = Array.isArray(importedDb[key]) ? importedDb[key] : [];

    const currentMap = new Map();
    for (const item of currentList) {
      if (item && item.id) currentMap.set(String(item.id).trim(), item);
    }

    const toAdd = [];
    const identical = [];
    const conflicts = [];

    for (const item of importedList) {
      if (!item || !item.id) continue;
      const id = String(item.id).trim();

      if (!currentMap.has(id)) {
        toAdd.push(item);
      } else {
        const existing = currentMap.get(id);
        if (isDeepEqual(existing, item)) {
          identical.push(item);
        } else {
          const differences = getRecordDifferences(colDef, existing, item);
          const conflictEntry = {
            collectionKey: key,
            collectionLabel: colDef.label,
            singularLabel: colDef.singularLabel,
            id,
            label: colDef.getLabel(item) || colDef.getLabel(existing) || id,
            currentRecord: existing,
            importedRecord: item,
            differences,
            resolution: 'keep_current'
          };
          conflicts.push(conflictEntry);
          analysis.conflictsList.push(conflictEntry);
        }
      }
    }

    analysis.collections[key] = {
      label: colDef.label,
      currentCount: currentList.length,
      importedCount: importedList.length,
      toAdd,
      identical,
      conflicts
    };

    analysis.totalToAdd += toAdd.length;
    analysis.totalIdentical += identical.length;
    analysis.totalConflicts += conflicts.length;
  }

  // Inspect settings.units for additions, identity, and definition conflicts
  const curUnits = Array.isArray(currentDb.settings?.units) ? currentDb.settings.units : [];
  const impUnits = Array.isArray(importedDb.settings?.units) ? importedDb.settings.units : [];
  const curUnitsMap = new Map();
  for (const u of curUnits) {
    const uId = String(u?.id || u?.code || '').trim();
    if (uId) curUnitsMap.set(uId, u);
  }

  for (const impU of impUnits) {
    const uId = String(impU?.id || impU?.code || '').trim();
    if (!uId) continue;
    if (!curUnitsMap.has(uId)) {
      analysis.totalToAdd++;
    } else {
      const curU = curUnitsMap.get(uId);
      const isDiff = curU.name !== impU.name ||
                     curU.type !== impU.type ||
                     Number(curU.factorToBase || 1) !== Number(impU.factorToBase || 1) ||
                     (curU.baseUnit || '') !== (impU.baseUnit || '') ||
                     Boolean(curU.allowDecimals) !== Boolean(impU.allowDecimals);
      if (isDiff) {
        const factorDiff = Number(curU.factorToBase || 1) !== Number(impU.factorToBase || 1);
        const baseUnitDiff = (curU.baseUnit || '') !== (impU.baseUnit || '');
        const typeDiff = curU.type !== impU.type;
        const meaningDiff = factorDiff || baseUnitDiff || typeDiff;
        const hasOperationalUsage = meaningDiff && (isUnitUsedInOperationalRecords(currentDb, uId) || isUnitUsedInOperationalRecords(importedDb, uId));

        const conflictEntry = {
          collectionKey: 'settings.units',
          collectionLabel: 'وحدات القياس المخصصة',
          singularLabel: 'تعريف وحدة قياس',
          id: uId,
          label: 'وحدة قياس [' + (impU.name || uId) + ']',
          currentRecord: curU,
          importedRecord: impU,
          hasOperationalUsage,
          operationalWarning: hasOperationalUsage
            ? 'تنبيه أمان: توجد سجلات أو أرصدة تشغيلية فعلية تستخدم هذه الوحدة بمعاملات مختلفة؛ لا يمكن الدمج العادي دون تسوية مسبقة لتفادي خطر تغيير معنى الكميات واختلال الأرصدة وضياع دقة التتبع.'
            : undefined,
          differences: [
            ...(curU.name !== impU.name ? [{ label: 'الاسم', currentValue: curU.name, importedValue: impU.name }] : []),
            ...(curU.type !== impU.type ? [{ label: 'النوع', currentValue: curU.type, importedValue: impU.type }] : []),
            ...(Number(curU.factorToBase || 1) !== Number(impU.factorToBase || 1) ? [{ label: 'معامل الأساس', currentValue: String(curU.factorToBase), importedValue: String(impU.factorToBase) }] : []),
            ...((curU.baseUnit || '') !== (impU.baseUnit || '') ? [{ label: 'وحدة الأساس', currentValue: curU.baseUnit || '—', importedValue: impU.baseUnit || '—' }] : []),
            ...(Boolean(curU.allowDecimals) !== Boolean(impU.allowDecimals) ? [{ label: 'قبول الكسور', currentValue: curU.allowDecimals ? 'نعم' : 'لا', importedValue: impU.allowDecimals ? 'نعم' : 'لا' }] : [])
          ],
          resolution: 'keep_current'
        };
        analysis.conflictsList.push(conflictEntry);
        analysis.totalConflicts++;
      } else {
        analysis.totalIdentical++;
      }
    }
  }

  return analysis;
}

/**
 * Build the atomic merged database applying new records and resolved conflicts.
 * Retains existing device settings as per requirement.
 */
export function buildMergedDb(currentDb, importedDb, conflictResolutions = {}) {
  // Normalize both stores via migrateRecordUnits so imported legacy records receive valid default unit fields
  currentDb = migrateRecordUnits(currentDb);
  importedDb = migrateRecordUnits(importedDb);
  // Check local database integrity
  const localCheck = checkLocalStoreIntegrity(currentDb);
  if (!localCheck.valid) {
    throw new Error(localCheck.error);
  }

  // Check imported database schema
  const importCheck = validateBackupSchema(importedDb);
  if (!importCheck.valid) {
    throw new Error(importCheck.error);
  }

  // Merge settings.units respecting resolutions
  const curUnits = Array.isArray(currentDb.settings?.units) ? currentDb.settings.units : [];
  const impUnits = Array.isArray(importedDb.settings?.units) ? importedDb.settings.units : [];
  const mergedUnitMap = new Map();
  for (const u of curUnits) {
    const uId = String(u?.id || u?.code || '').trim();
    if (uId) mergedUnitMap.set(uId, { id: uId, ...u });
  }

  for (const impU of impUnits) {
    const uId = String(impU?.id || impU?.code || '').trim();
    if (!uId) continue;
    if (!mergedUnitMap.has(uId)) {
      mergedUnitMap.set(uId, { ...impU });
    } else {
      const curU = mergedUnitMap.get(uId);
      const isDiff = curU.name !== impU.name ||
                     curU.type !== impU.type ||
                     Number(curU.factorToBase || 1) !== Number(impU.factorToBase || 1) ||
                     (curU.baseUnit || '') !== (impU.baseUnit || '') ||
                     Boolean(curU.allowDecimals) !== Boolean(impU.allowDecimals);
      if (isDiff) {
        const factorDiff = Number(curU.factorToBase || 1) !== Number(impU.factorToBase || 1);
        const baseUnitDiff = (curU.baseUnit || '') !== (impU.baseUnit || '');
        const typeDiff = curU.type !== impU.type;
        const meaningDiff = factorDiff || baseUnitDiff || typeDiff;

        const usedInCurrent = isUnitUsedInOperationalRecords(currentDb, uId);
        const usedInImported = isUnitUsedInOperationalRecords(importedDb, uId);

        if (meaningDiff && (usedInCurrent || usedInImported)) {
          throw new Error(
            'تعارض تشغيلي حرج في وحدة القياس [' + uId + ']: يختلف تعريف ومعامل التحويل بين بيانات الجهاز (معامل: ' +
            curU.factorToBase + ' ' + (curU.baseUnit || '') + ') والملف الوارد (معامل: ' +
            impU.factorToBase + ' ' + (impU.baseUnit || '') + ')، وتوجد سجلات أو أرصدة تشغيلية فعلية تستخدم هذه الوحدة. ' +
            'لا يمكن الدمج التلقائي لأن اعتماد أي من التعريفين يؤدي إلى خطر تغيير معنى الكميات واختلال الأرصدة وضياع دقة التتبع في أحد الطرفين. ' +
            'يرجى تسوية المعاملات أو توحيد مسميات الوحدات بأمان قبل الدمج.'
          );
        }

        const res = conflictResolutions['settings.units:' + uId] || conflictResolutions[uId];
        if (res === 'use_imported') {
          mergedUnitMap.set(uId, { ...impU });
        } else if (res === 'keep_current') {
          // retain local device definition
        } else {
          throw new Error('تعارض في تعريف وحدة القياس [' + uId + '] بين هذا الجهاز وملف النسخة الاحتياطية. يرجى اختيار إما النسخة الحالية أو الواردة لحل التعارض قبل إتمام الدمج.');
        }
      }
    }
  }

  const mergedDb = {
    schemaVersion: 1,
    settings: {
      factoryName: currentDb.settings?.factoryName || 'مصنع البكر',
      expiryAlertDays: currentDb.settings?.expiryAlertDays ?? 7,
      units: Array.from(mergedUnitMap.values())
    }
  };

  const stats = {
    addedCount: 0,
    identicalCount: 0,
    conflictsResolved: {
      keptCurrent: 0,
      usedImported: 0
    },
    byCollection: {}
  };

  for (const colDef of COLLECTIONS) {
    const key = colDef.key;
    const currentList = Array.isArray(currentDb[key]) ? currentDb[key] : [];
    const importedList = Array.isArray(importedDb[key]) ? importedDb[key] : [];

    const currentMap = new Map();
    for (const item of currentList) {
      if (item && item.id) currentMap.set(String(item.id).trim(), item);
    }

    const resultMap = new Map();
    for (const [id, item] of currentMap) {
      resultMap.set(id, { ...item });
    }

    let addedCol = 0;
    let identicalCol = 0;
    let keptCurrentCol = 0;
    let usedImportedCol = 0;

    for (const item of importedList) {
      if (!item || !item.id) continue;
      const id = String(item.id).trim();

      if (!currentMap.has(id)) {
        resultMap.set(id, { ...item });
        addedCol++;
      } else {
        const existing = currentMap.get(id);
        if (isDeepEqual(existing, item)) {
          identicalCol++;
        } else {
          const resKey = key + ':' + id;
          const resolution = conflictResolutions[resKey] || 'keep_current';
          if (resolution === 'use_imported') {
            resultMap.set(id, { ...item });
            usedImportedCol++;
          } else {
            keptCurrentCol++;
          }
        }
      }
    }

    mergedDb[key] = Array.from(resultMap.values());

    stats.addedCount += addedCol;
    stats.identicalCount += identicalCol;
    stats.conflictsResolved.keptCurrent += keptCurrentCol;
    stats.conflictsResolved.usedImported += usedImportedCol;
    stats.byCollection[key] = {
      added: addedCol,
      identical: identicalCol,
      keptCurrent: keptCurrentCol,
      usedImported: usedImportedCol,
      total: mergedDb[key].length
    };
  }

  // Validate referential integrity of the combined result
  const integrity = validateReferentialIntegrity(mergedDb);
  if (!integrity.valid) {
    const errorMsg = 'تعذر تطبيق الدمج بسبب وجود مراجع مكسورة أو مفقودة بين السجلات بعد الدمج:\n' + integrity.errors.slice(0, 5).join('\n');
    const error = new Error(errorMsg);
    error.integrityErrors = integrity.errors;
    throw error;
  }

  return {
    mergedDb,
    stats
  };
}
