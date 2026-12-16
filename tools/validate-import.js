import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')

const DB_PATH = path.join(ROOT_DIR, 'server', 'data', 'meat_factory.db')

/**
 * Robust CSV Line Parser supporting quoted strings, commas inside quotes, and escaped quotes
 */
function parseCsv(content) {
  if (!content) return { headers: [], rows: [] }
  // Strip BOM if present
  let text = content.charCodeAt(0) === 0xFEFF ? content.slice(1) : content
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = text.split('\n').filter(l => l.trim().length > 0)
  if (lines.length === 0) return { headers: [], rows: [] }

  function parseRow(line) {
    const fields = []
    let cur = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const char = line[i]
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = !inQuotes
        }
      } else if (char === ',' && !inQuotes) {
        fields.push(cur.trim())
        cur = ''
      } else {
        cur += char
      }
    }
    fields.push(cur.trim())
    return fields
  }

  const headers = parseRow(lines[0])
  const rows = []
  for (let i = 1; i < lines.length; i++) {
    const raw = parseRow(lines[i])
    if (raw.every(f => f.length === 0)) continue
    const obj = {}
    headers.forEach((h, idx) => {
      obj[h] = raw[idx] !== undefined ? raw[idx] : ''
    })
    rows.push({ _line: i + 1, data: obj })
  }
  return { headers, rows }
}

function isValidDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function validateFactoryImportData(targetDir = path.join(ROOT_DIR, 'templates')) {
  console.log('===============================================================')
  console.log('  فحص ومراجعة بيانات المصنع قبل الاستيراد (Dry-Run Preview)  ')
  console.log('  مسار المجلد: ' + targetDir)
  console.log('===============================================================\n')

  if (!fs.existsSync(targetDir)) {
    console.error('❌ المجلد المحدد غير موجود: ' + targetDir)
    return { success: false, error: 'المجلد غير موجود' }
  }

  // Load existing DB for collision check (read-only)
  let existingDbEntities = {
    suppliers: new Set(),
    materials: new Set(),
    warehouses: new Set(),
    storageLocations: new Set(),
    products: new Set(),
    distributors: new Set(),
    vehicles: new Set(),
    representatives: new Set(),
    users: new Set(),
    rawLots: new Set(),
    finishedLots: new Set()
  }

  if (fs.existsSync(DB_PATH)) {
    try {
      const db = new Database(DB_PATH, { readonly: true })
      const rows = db.prepare('SELECT collection, id, data FROM entities').all()
      for (const r of rows) {
        try {
          const parsed = JSON.parse(r.data)
          const set = existingDbEntities[r.collection]
          if (set) {
            set.add(r.id)
            if (parsed.code) set.add(parsed.code)
            if (parsed.username) set.add(parsed.username.toLowerCase())
            if (parsed.batchNumber) set.add(parsed.batchNumber)
            if (parsed.plateNumber) set.add(parsed.plateNumber)
          }
        } catch { /* ignore */ }
      }
      db.close()
    } catch (e) {
      console.warn('⚠️ تعذر قراءة قاعدة البيانات المركزية الحالية للمقارنة: ' + e.message)
    }
  }

  const report = {
    files: {},
    summary: { totalRecords: 0, newRecords: 0, duplicateCodes: 0, existingCollisions: 0, errors: 0 },
    crossReferences: {
      suppliers: new Map(),
      materials: new Map(),
      warehouses: new Map(),
      storageLocations: new Map(),
      products: new Map(),
      distributors: new Map(),
      vehicles: new Map(),
      representatives: new Map()
    }
  }

  function readTemplate(filename) {
    const fullPath = path.join(targetDir, filename)
    if (!fs.existsSync(fullPath)) return null
    return parseCsv(fs.readFileSync(fullPath, 'utf8'))
  }

  // 1. Suppliers
  const supCsv = readTemplate('01_suppliers.csv')
  if (supCsv) {
    const fileRep = { records: supCsv.rows.length, errors: [], duplicates: [], collisions: [] }
    const seen = new Set()
    for (const { _line, data } of supCsv.rows) {
      const code = data['كود المورد'] || data['code']
      const name = data['اسم المورد'] || data['name']
      if (!code) fileRep.errors.push(`سطر ${_line}: كود المورد إلزامي`)
      if (!name) fileRep.errors.push(`سطر ${_line}: اسم المورد إلزامي`)
      if (code) {
        if (seen.has(code)) fileRep.duplicates.push(`سطر ${_line}: كود مكرر [${code}]`)
        seen.add(code)
        if (existingDbEntities.suppliers.has(code)) fileRep.collisions.push(`سطر ${_line}: كود [${code}] مسجل مسبقاً في قاعدة البيانات`)
        report.crossReferences.suppliers.set(code, name)
      }
    }
    report.files['01_suppliers.csv'] = fileRep
  }

  // 2. Materials
  const matCsv = readTemplate('02_materials.csv')
  if (matCsv) {
    const fileRep = { records: matCsv.rows.length, errors: [], duplicates: [], collisions: [] }
    const seen = new Set()
    for (const { _line, data } of matCsv.rows) {
      const code = data['كود الخامة'] || data['code']
      const name = data['اسم الخامة'] || data['name']
      const unit = data['الوحدة الأساسية'] || data['unit']
      const shelfDays = Number(data['مدة الصلاحية الافتراضية بالأيام'] || data['defaultShelfDays'])
      if (!code) fileRep.errors.push(`سطر ${_line}: كود الخامة إلزامي`)
      if (!name) fileRep.errors.push(`سطر ${_line}: اسم الخامة إلزامي`)
      if (!unit) fileRep.errors.push(`سطر ${_line}: الوحدة الأساسية إلزامية`)
      if (!Number.isInteger(shelfDays) || shelfDays <= 0) fileRep.errors.push(`سطر ${_line}: مدة الصلاحية يجب أن تكون رقماً صحيحاً موجباً`)
      if (code) {
        if (seen.has(code)) fileRep.duplicates.push(`سطر ${_line}: كود مكرر [${code}]`)
        seen.add(code)
        if (existingDbEntities.materials.has(code)) fileRep.collisions.push(`سطر ${_line}: كود [${code}] مسجل مسبقاً`)
        report.crossReferences.materials.set(code, { name, unit, shelfDays })
      }
    }
    report.files['02_materials.csv'] = fileRep
  }

  // 3. Warehouses & Locations
  const whCsv = readTemplate('03_warehouses_and_locations.csv')
  if (whCsv) {
    const fileRep = { records: whCsv.rows.length, errors: [], duplicates: [], collisions: [] }
    const seenWh = new Set()
    const seenLoc = new Set()
    for (const { _line, data } of whCsv.rows) {
      const whCode = data['كود المخزن'] || data['warehouseCode']
      const whName = data['اسم المخزن'] || data['warehouseName']
      const locCode = data['كود موقع التخزين'] || data['locationCode']
      const locName = data['اسم موقع التخزين'] || data['locationName']
      if (!whCode) fileRep.errors.push(`سطر ${_line}: كود المخزن إلزامي`)
      if (!whName) fileRep.errors.push(`سطر ${_line}: اسم المخزن إلزامي`)
      if (whCode) {
        seenWh.add(whCode)
        report.crossReferences.warehouses.set(whCode, whName)
      }
      if (locCode) {
        const fullLocKey = `${whCode}:${locCode}`
        if (seenLoc.has(fullLocKey)) fileRep.duplicates.push(`سطر ${_line}: موقع تخزين مكرر [${locCode}] بالمخزن [${whCode}]`)
        seenLoc.add(fullLocKey)
        report.crossReferences.storageLocations.set(fullLocKey, locName || locCode)
      }
    }
    report.files['03_warehouses_and_locations.csv'] = fileRep
  }

  // 4. Products & Stages
  const prdCsv = readTemplate('04_products_and_stages.csv')
  if (prdCsv) {
    const fileRep = { records: prdCsv.rows.length, errors: [], duplicates: [], collisions: [] }
    const seen = new Set()
    for (const { _line, data } of prdCsv.rows) {
      const code = data['كود المنتج'] || data['productCode']
      const name = data['اسم المنتج النهائي'] || data['productName']
      const unit = data['الوحدة'] || data['unit']
      const shelfDays = Number(data['مدة الصلاحية بالأيام'] || data['defaultShelfDays'])
      if (!code) fileRep.errors.push(`سطر ${_line}: كود المنتج إلزامي`)
      if (!name) fileRep.errors.push(`سطر ${_line}: اسم المنتج إلزامي`)
      if (!unit) fileRep.errors.push(`سطر ${_line}: وحدة المنتج إلزامية`)
      if (!Number.isInteger(shelfDays) || shelfDays <= 0) fileRep.errors.push(`سطر ${_line}: مدة الصلاحية يجب أن تكون رقماً صحيحاً موجباً`)
      if (code) {
        if (seen.has(code)) fileRep.duplicates.push(`سطر ${_line}: كود منتج مكرر [${code}]`)
        seen.add(code)
        if (existingDbEntities.products.has(code)) fileRep.collisions.push(`سطر ${_line}: كود [${code}] مسجل مسبقاً`)
        report.crossReferences.products.set(code, { name, unit, shelfDays })
      }
    }
    report.files['04_products_and_stages.csv'] = fileRep
  }

  // 5. Recipes
  const rcpCsv = readTemplate('05_recipes.csv')
  if (rcpCsv) {
    const fileRep = { records: rcpCsv.rows.length, errors: [], missingRefs: [] }
    for (const { _line, data } of rcpCsv.rows) {
      const prdCode = data['كود المنتج'] || data['productCode']
      const matCode = data['كود الخامة'] || data['materialCode']
      const qty = Number(data['الكمية لكل 100 كجم'] || data['qtyPer100'])
      if (!prdCode) fileRep.errors.push(`سطر ${_line}: كود المنتج إلزامي في الوصفة`)
      if (!matCode) fileRep.errors.push(`سطر ${_line}: كود الخامة إلزامي في الوصفة`)
      if (isNaN(qty) || qty <= 0) fileRep.errors.push(`سطر ${_line}: الكمية لكل 100 كجم يجب أن تكون رقماً أكبر من صفر`)
      if (prdCode && !report.crossReferences.products.has(prdCode) && !existingDbEntities.products.has(prdCode)) {
        fileRep.missingRefs.push(`سطر ${_line}: كود المنتج [${prdCode}] غير موجود في دليل المنتجات`)
      }
      if (matCode && !report.crossReferences.materials.has(matCode) && !existingDbEntities.materials.has(matCode)) {
        fileRep.missingRefs.push(`سطر ${_line}: كود الخامة [${matCode}] غير موجود في دليل الخامات`)
      }
    }
    report.files['05_recipes.csv'] = fileRep
  }

  // 6. Distributors
  const dstCsv = readTemplate('06_distributors_and_recipients.csv')
  if (dstCsv) {
    const fileRep = { records: dstCsv.rows.length, errors: [], duplicates: [], collisions: [] }
    const seen = new Set()
    for (const { _line, data } of dstCsv.rows) {
      const code = data['كود العميل أو الموزع'] || data['code']
      const name = data['اسم الموزع أو العميل'] || data['name']
      if (!code) fileRep.errors.push(`سطر ${_line}: كود الموزع إلزامي`)
      if (!name) fileRep.errors.push(`سطر ${_line}: اسم الموزع إلزامي`)
      if (code) {
        if (seen.has(code)) fileRep.duplicates.push(`سطر ${_line}: كود مكرر [${code}]`)
        seen.add(code)
        if (existingDbEntities.distributors.has(code)) fileRep.collisions.push(`سطر ${_line}: كود [${code}] مسجل مسبقاً`)
        report.crossReferences.distributors.set(code, name)
      }
    }
    report.files['06_distributors_and_recipients.csv'] = fileRep
  }

  // 7. Fleet & Representatives
  const fltCsv = readTemplate('07_fleet_and_representatives.csv')
  if (fltCsv) {
    const fileRep = { records: fltCsv.rows.length, errors: [], duplicates: [] }
    for (const { _line, data } of fltCsv.rows) {
      const plate = data['رقم لوحة المركبة'] || data['vehiclePlate']
      const repCode = data['كود المندوب'] || data['repCode']
      const repName = data['اسم المندوب'] || data['repName']
      if (!plate) fileRep.errors.push(`سطر ${_line}: رقم اللوحة إلزامي للمركبة`)
      if (!repCode) fileRep.errors.push(`سطر ${_line}: كود المندوب إلزامي`)
      if (!repName) fileRep.errors.push(`سطر ${_line}: اسم المندوب إلزامي`)
    }
    report.files['07_fleet_and_representatives.csv'] = fileRep
  }

  // 8. Users Request
  const usrCsv = readTemplate('08_users_and_roles_request.csv')
  if (usrCsv) {
    const fileRep = { records: usrCsv.rows.length, errors: [], duplicates: [] }
    const validRoles = new Set(['role-admin', 'role-warehouse', 'role-production', 'role-quality', 'role-sales', 'role-auditor'])
    const seen = new Set()
    for (const { _line, data } of usrCsv.rows) {
      const u = (data['اسم المستخدم المقترح'] || data['username'] || '').toLowerCase().trim()
      const name = data['الاسم الثلاثي أو الرباعي'] || data['fullName']
      const role = data['كود الدور المطلوب'] || data['roleCode']
      if (!u || u.length < 3) fileRep.errors.push(`سطر ${_line}: اسم المستخدم يجب أن يكون بالإنجليزية و3 خانات على الأقل`)
      if (!name) fileRep.errors.push(`سطر ${_line}: الاسم الثلاثي للموظف إلزامي`)
      if (!validRoles.has(role)) fileRep.errors.push(`سطر ${_line}: كود الدور [${role}] غير صالح. الأدوار المتاحة: ${[...validRoles].join(', ')}`)
      if (u) {
        if (seen.has(u)) fileRep.duplicates.push(`سطر ${_line}: اسم مستخدم مكرر في الملف [${u}]`)
        seen.add(u)
        if (existingDbEntities.users.has(u)) fileRep.duplicates.push(`سطر ${_line}: اسم المستخدم [${u}] محجوز مسبقاً في النظام`)
      }
    }
    report.files['08_users_and_roles_request.csv'] = fileRep
  }

  // 9. Opening Inventory
  const invCsv = readTemplate('09_opening_inventory.csv')
  if (invCsv) {
    const fileRep = { records: invCsv.rows.length, errors: [], missingRefs: [] }
    for (const { _line, data } of invCsv.rows) {
      const type = data['نوع المخزون'] || data['type']
      const itemCode = data['كود الصنف'] || data['itemCode']
      const batch = data['رقم التشغيلة'] || data['batchNumber']
      const qty = Number(data['الكمية الفعلية'] || data['quantity'])
      const prodDate = data['تاريخ الإنتاج'] || data['prodDate']
      const expDate = data['تاريخ الانتهاء'] || data['expiryDate']
      const whCode = data['كود المخزن'] || data['warehouseCode']
      const supCode = data['كود المورد'] || data['supplierCode']

      if (!['raw', 'finished'].includes(type)) fileRep.errors.push(`سطر ${_line}: نوع المخزون يجب أن يكون raw أو finished`)
      if (!itemCode) fileRep.errors.push(`سطر ${_line}: كود الصنف إلزامي`)
      if (!batch) fileRep.errors.push(`سطر ${_line}: رقم التشغيلة إلزامي`)
      if (isNaN(qty) || qty <= 0) fileRep.errors.push(`سطر ${_line}: الكمية الفعلية يجب أن تكون رقماً أكبر من صفر`)
      if (!isValidDate(prodDate)) fileRep.errors.push(`سطر ${_line}: تاريخ الإنتاج غير صالح (المطلوب YYYY-MM-DD)`)
      if (!isValidDate(expDate)) fileRep.errors.push(`سطر ${_line}: تاريخ الانتهاء غير صالح (المطلوب YYYY-MM-DD)`)
      if (isValidDate(prodDate) && isValidDate(expDate) && expDate < prodDate) {
        fileRep.errors.push(`سطر ${_line}: تاريخ الانتهاء [${expDate}] يسبق تاريخ الإنتاج [${prodDate}]`)
      }
      if (whCode && !report.crossReferences.warehouses.has(whCode) && !existingDbEntities.warehouses.has(whCode)) {
        fileRep.missingRefs.push(`سطر ${_line}: كود المخزن [${whCode}] غير معرف في ملف المخازن`)
      }
      if (type === 'raw') {
        if (itemCode && !report.crossReferences.materials.has(itemCode) && !existingDbEntities.materials.has(itemCode)) {
          fileRep.missingRefs.push(`سطر ${_line}: كود الخامة [${itemCode}] غير مسجل في ملف الخامات`)
        }
        if (supCode && !report.crossReferences.suppliers.has(supCode) && !existingDbEntities.suppliers.has(supCode)) {
          fileRep.missingRefs.push(`سطر ${_line}: كود المورد [${supCode}] غير مسجل في ملف الموردين`)
        }
      } else if (type === 'finished') {
        if (itemCode && !report.crossReferences.products.has(itemCode) && !existingDbEntities.products.has(itemCode)) {
          fileRep.missingRefs.push(`سطر ${_line}: كود المنتج التام [${itemCode}] غير مسجل في ملف المنتجات`)
        }
      }
    }
    report.files['09_opening_inventory.csv'] = fileRep
  }

  // Aggregate totals
  for (const [filename, rep] of Object.entries(report.files)) {
    report.summary.totalRecords += rep.records || 0
    report.summary.errors += (rep.errors || []).length + (rep.missingRefs || []).length
    report.summary.duplicateCodes += (rep.duplicates || []).length
    report.summary.existingCollisions += (rep.collisions || []).length
  }

  // Print Formatted Console Report
  console.log('---------------------------------------------------------------')
  console.log('ملخص فحص الملفات المكتشفة:')
  console.log('---------------------------------------------------------------')
  for (const [file, info] of Object.entries(report.files)) {
    const errCount = (info.errors?.length || 0) + (info.missingRefs?.length || 0)
    const dupCount = (info.duplicates?.length || 0)
    const colCount = (info.collisions?.length || 0)
    const statusIcon = errCount === 0 && dupCount === 0 ? '✅' : '⚠️'
    console.log(`${statusIcon} ${file.padEnd(35)} : ${info.records} سجل | ${errCount} أخطاء | ${dupCount} تكرارات | ${colCount} تعارضات`)
    if (info.errors?.length > 0) info.errors.slice(0, 3).forEach(e => console.log('    ❌ ' + e))
    if (info.missingRefs?.length > 0) info.missingRefs.slice(0, 3).forEach(m => console.log('    🔗 ' + m))
    if (info.duplicates?.length > 0) info.duplicates.slice(0, 3).forEach(d => console.log('    ⚠️ ' + d))
    if (info.collisions?.length > 0) info.collisions.slice(0, 3).forEach(c => console.log('    ⚡ ' + c))
  }

  console.log('\n---------------------------------------------------------------')
  console.log(`إجمالي السجلات: ${report.summary.totalRecords} | الأخطاء: ${report.summary.errors} | التكرارات: ${report.summary.duplicateCodes}`)
  console.log('---------------------------------------------------------------')
  if (report.summary.totalRecords === 0) {
    console.log('ℹ️ لم يتم العثور على سجلات جديدة (الملفات قوالب فارغة وجاهزة لإدخال بيانات المصنع).')
  } else if (report.summary.errors === 0 && report.summary.duplicateCodes === 0) {
    console.log('✅ كافة السجلات صالحة ومستوفية للشروط والمراجع 100%. جاهزة للمعاينة والاعتماد.')
  } else {
    console.log('❌ يرجى تصحيح الأخطاء والمراجع الموضحة أعلاه قبل محاولة الاستيراد.')
  }
  console.log('===============================================================\n')

  return report
}

// CLI execution
if (process.argv[1] && process.argv[1].endsWith('validate-import.js')) {
  const customPath = process.argv[2] ? path.resolve(process.argv[2]) : undefined
  validateFactoryImportData(customPath)
}
