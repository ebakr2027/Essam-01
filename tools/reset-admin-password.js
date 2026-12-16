/**
 * أداة الاستعادة والتعيين الآمن لكلمة مرور مدير النظام (Meat Factory ERP)
 * المسار: tools/reset-admin-password.js
 * 
 * الميزات الأمنية:
 * 1. تستهدف حصرياً حساب مدير النظام (sysadmin) وتتحقق من وجوده ونشاطه ودوره القيادي (role-admin).
 * 2. تمنع تمرير كلمة المرور كوسيط سطر أوامر لحمايتها من الظهور في سجل PowerShell أو قائمة العمليات.
 * 3. تطلب كلمة المرور تفاعلياً وبطريقة مخفية تماماً بدون طباعة أي أحرف (Hidden Masked Input).
 * 4. تفرض حداً أدنى 12 خانة مع التحقق المزدوج من التطابق.
 * 5. تنفذ التحديث في معاملة ذرية مع تشفير PBKDF2 (SHA-512، 100,000 تكرار، ملح عشوائي 24 بايت).
 * 6. تلغي الجلسات النشطة لمدير النظام فقط دون المساس بباقي المستخدمين.
 * 7. توثق العملية في سجل التدقيق الأمني دون تضمين كلمة المرور أو أي بيانات سرية.
 * 8. تحافظ 100% على كافة بيانات المصنع التشغيلية وخاماته ومنتجاته.
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { hashPassword } from '../server/auth.js'
import { getDbPath } from '../server/db.js'

const TARGET_USERNAME = 'sysadmin'
const REQUIRED_ROLE_ID = 'role-admin'
const MIN_PASSWORD_LENGTH = 12

let pipedReader = null

function getPipedReader() {
  if (!pipedReader) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: null,
      terminal: false
    })
    const buffer = []
    let waitingResolve = null

    rl.on('line', (line) => {
      const clean = line.replace(/[\r\n]/g, '')
      if (waitingResolve) {
        const resolve = waitingResolve
        waitingResolve = null
        resolve(clean)
      } else {
        buffer.push(clean)
      }
    })

    pipedReader = function nextPipedLine() {
      return new Promise((resolve) => {
        if (buffer.length > 0) {
          resolve(buffer.shift())
        } else {
          waitingResolve = resolve
        }
      })
    }
  }
  return pipedReader
}

/**
 * Reads a password securely without echoing characters to stdout
 */
function readSecureInput(promptText) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin
    const stdout = process.stdout

    if (!stdin.isTTY) {
      // Non-interactive / piped stream fallback
      const reader = getPipedReader()
      return reader().then(resolve).catch(reject)
    }

    stdout.write(promptText)
    let input = ''

    const onData = (chunk) => {
      const str = chunk.toString('utf8')
      for (let i = 0; i < str.length; i++) {
        const char = str[i]
        if (char === '\n' || char === '\r' || char === '\u0004') {
          stdout.write('\n')
          cleanup()
          resolve(input)
          return
        } else if (char === '\u0003') {
          // Ctrl+C
          stdout.write('\n')
          cleanup()
          process.exit(130)
        } else if (char === '\b' || char === '\x7f') {
          // Backspace
          if (input.length > 0) {
            input = input.slice(0, -1)
          }
        } else {
          input += char
        }
      }
    }

    const cleanup = () => {
      stdin.removeListener('data', onData)
      if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
        stdin.setRawMode(false)
      }
      stdin.pause()
    }

    stdin.resume()
    if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
      stdin.setRawMode(true)
    }
    stdin.on('data', onData)
  })
}

export async function runPasswordReset() {
  const args = process.argv.slice(2)
  console.log('===============================================================')
  console.log('  أداة الاستعادة الآمنة لحساب مدير النظام - Meat Factory ERP   ')
  console.log('  التوقيت: ' + new Date().toLocaleString('ar-EG'))
  console.log('===============================================================\n')

  // Security guard: Reject CLI arguments containing passwords
  if (args.length > 0) {
    console.error('❌ تنبيه أمني مشدد:')
    console.error('   يُحظر تماماً تمرير كلمات المرور أو الحسابات كوسائط لسطر الأوامر (CLI Arguments).')
    console.error('   تمرير كلمة المرور كوسيط يسجلها في سجل أوامر PowerShell وقائمة العمليات.')
    console.error('   طريقة التشغيل الآمنة:')
    console.error('     node tools/reset-admin-password.js\n')
    process.exit(1)
  }

  const dbPath = getDbPath()
  if (!fs.existsSync(dbPath)) {
    console.error(`❌ خطأ: ملف قاعدة البيانات غير موجود في المسار الفعلي: ${dbPath}`)
    process.exit(1)
  }

  console.log(`1. الاتصال بقاعدة البيانات الفعلية: ${path.basename(dbPath)}`)
  const db = new Database(dbPath, { timeout: 5000 })
  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')

  // Verify entities table
  const tableCheck = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='entities'`).get()
  if (!tableCheck) {
    console.error('❌ خطأ: جدول الكيانات (entities) غير موجود في قاعدة البيانات.')
    db.close()
    process.exit(1)
  }

  console.log('2. التحقق من حساب مدير النظام المستهدف...')
  const userRow = db.prepare(`SELECT id, data FROM entities WHERE collection = 'users' AND id = 'usr-admin-initial'`).get()
    || db.prepare(`SELECT id, data FROM entities WHERE collection = 'users'`).all().find(r => {
      try {
        const d = JSON.parse(r.data)
        return (d.username || '').toLowerCase() === TARGET_USERNAME.toLowerCase()
      } catch {
        return false
      }
    })

  if (!userRow) {
    console.error(`❌ خطأ حرج: حساب مدير النظام (${TARGET_USERNAME}) غير موجود في قاعدة البيانات.`)
    console.error('   توقف فوراً: لن يتم إنشاء حساب افتراضي أو تعديل قاعدة البيانات.')
    db.close()
    process.exit(1)
  }

  let userData
  try {
    userData = JSON.parse(userRow.data)
  } catch (err) {
    console.error('❌ خطأ في فك تشفير بيانات حساب مدير النظام:', err.message)
    db.close()
    process.exit(1)
  }

  if ((userData.username || '').toLowerCase() !== TARGET_USERNAME.toLowerCase()) {
    console.error(`❌ خطأ: اسم المستخدم (${userData.username}) لا يطابق حساب المدير المستهدف (${TARGET_USERNAME}).`)
    db.close()
    process.exit(1)
  }

  if (userData.active === false) {
    console.error(`❌ خطأ: حساب مدير النظام (${TARGET_USERNAME}) معطل حالياً. يتطلب مراجعة إدارية خاصة.`)
    db.close()
    process.exit(1)
  }

  if (userData.roleId !== REQUIRED_ROLE_ID) {
    console.error(`❌ خطأ: دور الحساب (${userData.roleId}) لا يطابق دور مدير النظام (${REQUIRED_ROLE_ID}).`)
    db.close()
    process.exit(1)
  }

  console.log(`   ✓ تم التحقق بنجاح: الحساب (${userData.username}) موجود ونشط وبدور مدير النظام (${userData.roleId}).\n`)

  // Prompt for new password interactively with hidden input
  console.log(`3. إدخال كلمة المرور الجديدة (الحد الأدنى ${MIN_PASSWORD_LENGTH} خانة، بدون طباعة على الشاشة):`)
  const newPassword = await readSecureInput('   أدخل كلمة المرور الجديدة: ')

  if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
    console.error(`\n❌ خطأ: يجب ألا تقل كلمة المرور عن ${MIN_PASSWORD_LENGTH} خانة وفقاً لمعايير الأمان المعتمدة.`)
    db.close()
    process.exit(1)
  }

  const confirmPassword = await readSecureInput('   أعد إدخال كلمة المرور للتأكيد: ')

  if (newPassword !== confirmPassword) {
    console.error('\n❌ خطأ: كلمتا المرور غير متطابقتين. تم إلغاء العملية.')
    db.close()
    process.exit(1)
  }

  console.log('\n4. تشفير كلمة المرور وتحديث الحساب في معاملة ذرية...')
  const { hash, salt, iterations } = hashPassword(newPassword)
  const now = new Date().toISOString()

  const updatedUserData = {
    ...userData,
    id: userRow.id,
    passwordHash: hash,
    salt,
    iterations,
    updatedAt: now
  }

  const updateTx = db.transaction(() => {
    // 1. Update user record
    db.prepare(`
      UPDATE entities
      SET data = ?, updated_at = ?
      WHERE collection = 'users' AND id = ?
    `).run(JSON.stringify(updatedUserData), now, userRow.id)

    // 2. Invalidate active sessions for sysadmin ONLY
    const deletedSessions = db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userRow.id)

    // 3. Insert audit log record without revealing secrets
    const auditId = 'audit-pwd-reset-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex')
    db.prepare(`
      INSERT INTO audit_logs (id, timestamp, user_id, username, user_role, action, entity, entity_id, reason, details, outcome)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      auditId,
      now,
      userRow.id,
      userData.username,
      userData.roleId,
      'admin_password_recovery',
      'users',
      userRow.id,
      'استعادة وصول آمنة وتعيين كلمة مرور جديدة لمدير النظام عبر أداة CLI التفاعلية',
      JSON.stringify({
        targetUser: userData.username,
        sessionsRevoked: deletedSessions.changes,
        method: 'interactive_cli_secure_input'
      }),
      'success'
    )

    return deletedSessions.changes
  })

  const revokedCount = updateTx()
  db.close()

  console.log('===============================================================')
  console.log('✅ اكتملت استعادة وصول مدير النظام بنجاح تام!')
  console.log(`   الحساب المستهدف:   ${userData.username} (${userData.name || 'مدير النظام'})`)
  console.log(`   الدور:             ${userData.roleId}`)
  console.log(`   الجلسات الملغاة:   ${revokedCount} جلسة نشطة للمدير`)
  console.log('   سجل التدقيق:       تم توثيق العملية برقم مرجعي رسمي')
  console.log('   سلامة المصنع:      كافة بيانات التشغيل والخامات والأرصدة محفوظة 100%')
  console.log('===============================================================\n')
}

// Direct execution
if (process.argv[1] && process.argv[1].endsWith('reset-admin-password.js')) {
  runPasswordReset().catch((err) => {
    console.error('❌ خطأ أثناء تنفيذ استعادة كلمة المرور:', err.message)
    process.exit(1)
  })
}
