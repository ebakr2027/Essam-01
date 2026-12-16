import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')

const DB_PATH = path.join(ROOT_DIR, 'server', 'data', 'meat_factory.db')
const BACKUPS_DIR = path.join(ROOT_DIR, 'server', 'data', 'backups')

/**
 * Creates an atomic, consistent SQLite snapshot compatible with WAL mode using VACUUM INTO
 */
export function createSafeWalBackup(customBackupDir = BACKUPS_DIR) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  console.log('===============================================================')
  console.log('  بدء النسخ الاحتياطي الآمن لقاعدة البيانات (SQLite WAL Safe) ')
  console.log('  التوقيت: ' + new Date().toLocaleString('ar-EG'))
  console.log('===============================================================\n')

  if (!fs.existsSync(DB_PATH)) {
    throw new Error('❌ ملف قاعدة البيانات غير موجود في المسار: ' + DB_PATH)
  }

  if (!fs.existsSync(customBackupDir)) {
    fs.mkdirSync(customBackupDir, { recursive: true })
  }

  const backupFilename = `meat_factory_backup_${timestamp}.db`
  const targetBackupPath = path.join(customBackupDir, backupFilename)

  console.log('1. الاتصال بقاعدة البيانات الحية والتحقق من وضع WAL...')
  const db = new Database(DB_PATH)
  const journalMode = db.prepare('PRAGMA journal_mode').get().journal_mode
  console.log(`   نمط السجل المكتشف: ${journalMode.toUpperCase()}`)

  console.log('2. توليد لقطة متناسقة ذرية عبر تقنية VACUUM INTO...')
  db.prepare('VACUUM INTO ?').run(targetBackupPath)
  db.close()
  console.log(`   تم توليد ملف النسخة بنجاح: ${backupFilename}`)

  console.log('3. التحقق من السلامة الهيكلية للنسخة المولدة (Integrity Check)...')
  const backupDb = new Database(targetBackupPath, { readonly: true })
  const checkResult = backupDb.prepare('PRAGMA integrity_check').get()
  if (checkResult.integrity_check !== 'ok') {
    backupDb.close()
    fs.unlinkSync(targetBackupPath)
    throw new Error('❌ فشل فحص سلامة النسخة الاحتياطية: ' + JSON.stringify(checkResult))
  }

  // Count records for verification
  const entitiesCount = backupDb.prepare('SELECT count(*) as c FROM entities').get().c
  const auditCount = backupDb.prepare('SELECT count(*) as c FROM audit_logs').get().c
  const sessionsCount = backupDb.prepare('SELECT count(*) as c FROM sessions').get().c
  backupDb.close()

  console.log(`   ✓ فحص السلامة سليم 100% (ok)`)
  console.log(`   إحصائيات النسخة: ${entitiesCount} سجل بيانات، ${auditCount} سجل تدقيق، ${sessionsCount} جلسة`)

  console.log('4. حساب البصمة الرقمية (SHA-256 Checksum)...')
  const fileBuffer = fs.readFileSync(targetBackupPath)
  const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex')
  const checksumPath = `${targetBackupPath}.sha256`
  fs.writeFileSync(checksumPath, `${hash}  ${backupFilename}\n`, 'utf8')
  console.log(`   البصمة الرقمية: ${hash}`)

  // Save metadata
  const meta = {
    backupFilename,
    timestamp: new Date().toISOString(),
    sizeBytes: fileBuffer.length,
    sha256: hash,
    journalMode,
    integrityCheck: 'ok',
    counts: {
      entities: entitiesCount,
      auditLogs: auditCount,
      sessions: sessionsCount
    }
  }
  const metaPath = `${targetBackupPath}.meta.json`
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8')

  console.log('\n===============================================================')
  console.log('✅ اكتملت عملية النسخ الاحتياطي بنجاح تام!')
  console.log(`   الملف الرئيسي: ${targetBackupPath}`)
  console.log(`   ملف البصمة:    ${checksumPath}`)
  console.log(`   ملف الوصف:     ${metaPath}`)
  console.log('===============================================================\n')

  return meta
}

// CLI execution
if (process.argv[1] && process.argv[1].endsWith('safe-backup.js')) {
  try {
    createSafeWalBackup()
  } catch (err) {
    console.error('❌ خطأ أثناء النسخ الاحتياطي:', err.message)
    process.exit(1)
  }
}
