import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const BACKUPS_DIR = path.join(ROOT_DIR, 'server', 'data', 'backups')

/**
 * Isolated Backup Restoration Tester
 * - Strictly verifies backup files in a sandbox/temp location
 * - NEVER touches, replaces, or mutates production live database
 */
export function testBackupRestoration(specificBackupPath = null) {
  console.log('===============================================================')
  console.log('  اختبار استرجاع النسخ الاحتياطية المعزول (Sandbox Restore)    ')
  console.log('  التوقيت: ' + new Date().toLocaleString('ar-EG'))
  console.log('===============================================================\n')

  let backupFile = specificBackupPath
  if (!backupFile) {
    if (!fs.existsSync(BACKUPS_DIR)) {
      throw new Error('❌ مجلد النسخ الاحتياطية غير موجود')
    }
    const dbs = fs.readdirSync(BACKUPS_DIR)
      .filter(f => f.endsWith('.db') && !f.includes('-shm') && !f.includes('-wal'))
      .sort()
      .reverse()

    if (dbs.length === 0) {
      throw new Error('❌ لم يتم العثور على أي ملفات نسخ احتياطية .db في المجلد')
    }
    backupFile = path.join(BACKUPS_DIR, dbs[0])
  }

  console.log(`1. فحص ملف النسخة الاحتياطية المستهدف: ${path.basename(backupFile)}`)
  if (!fs.existsSync(backupFile)) {
    throw new Error('❌ ملف النسخة الاحتياطية المحدد غير موجود: ' + backupFile)
  }

  // Checksum verification
  const checksumFile = `${backupFile}.sha256`
  if (fs.existsSync(checksumFile)) {
    console.log('2. التحقق من مطابقة البصمة الرقمية SHA-256...')
    const recordedLine = fs.readFileSync(checksumFile, 'utf8').trim()
    const recordedHash = recordedLine.split(/\s+/)[0]
    const currentHash = crypto.createHash('sha256').update(fs.readFileSync(backupFile)).digest('hex')
    if (recordedHash.toLowerCase() !== currentHash.toLowerCase()) {
      throw new Error(`❌ عدم تطابق البصمة الرقمية! المسجل: ${recordedHash} | الفعلي: ${currentHash}`)
    }
    console.log(`   ✓ تطابق البصمة سليم: ${currentHash.slice(0, 16)}...`)
  } else {
    console.log('2. ⚠️ ملف البصمة .sha256 غير موجود (تم تجاوز فحص البصمة).')
  }

  // Create isolated temp copy for restoration test
  const tempRestoreDir = path.join(ROOT_DIR, 'server', 'data', 'backups', 'sandbox_test_' + Date.now())
  fs.mkdirSync(tempRestoreDir, { recursive: true })
  const sandboxDbPath = path.join(tempRestoreDir, 'sandbox.db')

  try {
    console.log('3. نسخ قاعدة البيانات إلى بيئة اختبار معزولة (Sandbox)...')
    fs.copyFileSync(backupFile, sandboxDbPath)

    console.log('4. فتح قاعدة البيانات وإجراء الفحوصات الهيكلية...')
    const testDb = new Database(sandboxDbPath, { readonly: true })

    const integrity = testDb.prepare('PRAGMA integrity_check').get()
    if (integrity.integrity_check !== 'ok') {
      throw new Error('❌ فشل فحص PRAGMA integrity_check: ' + JSON.stringify(integrity))
    }
    console.log('   ✓ فحص السلامة الهيكلية: ok')

    const fkCheck = testDb.prepare('PRAGMA foreign_key_check').all()
    if (fkCheck.length > 0) {
      throw new Error('❌ وجود أخطاء في المفاتيح الأجنبية: ' + JSON.stringify(fkCheck))
    }
    console.log('   ✓ فحص المفاتيح الأجنبية والمراجع: ok')

    // Verify critical tables
    const expectedTables = ['settings', 'entities', 'audit_logs', 'sessions', 'migration_history']
    const existingTables = testDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => t.name)
    for (const tbl of expectedTables) {
      if (!existingTables.includes(tbl)) {
        throw new Error(`❌ جدول جوهري مفقود في النسخة الاحتياطية: ${tbl}`)
      }
      const count = testDb.prepare(`SELECT count(*) as c FROM ${tbl}`).get().c
      console.log(`   ✓ جدول [${tbl.padEnd(18)}]: ${count} سجل`)
    }

    testDb.close()

    console.log('\n===============================================================')
    console.log('✅ نجح اختبار الاسترجاع المعزول بنسبة 100%!')
    console.log('   النسخة الاحتياطية سليمة، متناسقة، وقابلة للاسترجاع الفوري بأمان.')
    console.log('===============================================================\n')
  } finally {
    // Strictly cleanup sandbox
    try {
      if (fs.existsSync(sandboxDbPath)) fs.unlinkSync(sandboxDbPath)
      if (fs.existsSync(tempRestoreDir)) fs.rmdirSync(tempRestoreDir)
    } catch { /* ignore cleanup error */ }
  }

  return { success: true }
}

if (process.argv[1] && process.argv[1].endsWith('restore-test.js')) {
  try {
    const customFile = process.argv[2] ? path.resolve(process.argv[2]) : null
    testBackupRestoration(customFile)
  } catch (err) {
    console.error('❌ فشل اختبار الاسترجاع:', err.message)
    process.exit(1)
  }
}
