/**
 * Web Crypto API utilities for Meat Factory ERP.
 * Standard algorithms:
 * - Encryption: AES-256-GCM (Authenticated Encryption with 128-bit authentication tag)
 * - Key Derivation: PBKDF2 with SHA-256 (250,000 iterations for balance between security and mobile/Android responsiveness)
 * - Salt: 16 bytes (crypto.getRandomValues)
 * - IV: 12 bytes (crypto.getRandomValues for AES-GCM 96-bit standard)
 * Standard browser APIs only, fully compatible with Windows and Android.
 */

export const BACKUP_FORMAT = 'meat-factory-erp-backup'
export const BACKUP_VERSION = 2
export const PBKDF2_ITERATIONS = 250000
export const MIN_ITERATIONS = 100000
export const MAX_ITERATIONS = 1000000
export const SALT_BYTES = 16
export const IV_BYTES = 12
export const MIN_PASSPHRASE_LENGTH = 10

/**
 * Check whether Web Crypto API is available in the current environment.
 */
export function isWebCryptoSupported() {
  return Boolean(
    typeof window !== 'undefined' &&
    window.crypto &&
    window.crypto.subtle &&
    typeof window.crypto.getRandomValues === 'function'
  )
}

/**
 * Validates whether a string is valid Base64.
 */
export function isValidBase64(str) {
  if (typeof str !== 'string' || !str.trim()) return false
  try {
    return btoa(atob(str)) === str.replace(/\s/g, '')
  } catch {
    return false
  }
}

/**
 * Convert Uint8Array to base64 string using chunked processing to prevent call-stack overflow.
 */
export function bytesToBase64(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    bytes = new Uint8Array(bytes)
  }
  const binString = []
  const chunkSize = 8192
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binString.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)))
  }
  return btoa(binString.join(''))
}

/**
 * Convert base64 string to Uint8Array.
 */
export function base64ToBytes(base64) {
  if (typeof base64 !== 'string') {
    throw new Error('البيانات المشفرة بترميز Base64 يجب أن تكون قيمة نصية.')
  }
  const clean = base64.replace(/\s/g, '')
  let binString
  try {
    binString = atob(clean)
  } catch {
    throw new Error('فشل فك ترميز Base64؛ البيانات تالفة أو غير صالحة.')
  }
  const bytes = new Uint8Array(binString.length)
  for (let i = 0; i < binString.length; i++) {
    bytes[i] = binString.charCodeAt(i)
  }
  return bytes
}

/**
 * Derive an AES-256-GCM key from password and salt using PBKDF2 with SHA-256.
 */
export async function deriveKey(password, saltUint8, iterations = PBKDF2_ITERATIONS) {
  const enc = new TextEncoder()
  const passwordBytes = enc.encode(password)
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    passwordBytes,
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return await window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltUint8,
      iterations,
      hash: 'SHA-256'
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256
    },
    false,
    ['encrypt', 'decrypt']
  )
}

/**
 * Encrypt arbitrary JSON-serializable data with a user-supplied password.
 * Enforces strong passphrase requirements (minimum 10 characters).
 */
export async function encryptBackup(data, password) {
  if (!isWebCryptoSupported()) {
    throw new Error('تقنية التشفير القياسية (Web Crypto API) غير متوفرة في بيئة المتصفح الحالية. يرجى فتح التطبيق عبر رابط آمن HTTPS أو localhost.')
  }
  if (!password || typeof password !== 'string' || password.trim().length === 0) {
    throw new Error('يرجى تحديد عبارة مرور لتشفير النسخة الاحتياطية.')
  }
  if (password.trim().length < MIN_PASSPHRASE_LENGTH) {
    throw new Error('عبارة مرور النسخة الاحتياطية الجديدة يجب ألا تقل عن ' + MIN_PASSPHRASE_LENGTH + ' أحرف لحماية بيانات المصنع بشكل قوي.')
  }

  const salt = window.crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const iv = window.crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const key = await deriveKey(password.trim(), salt, PBKDF2_ITERATIONS)

  const plaintext = new TextEncoder().encode(JSON.stringify(data))
  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv
    },
    key,
    plaintext
  )

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    encrypted: true,
    createdAt: new Date().toISOString(),
    crypto: {
      algorithm: 'AES-256-GCM',
      kdf: 'PBKDF2',
      hash: 'SHA-256',
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv)
    },
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer))
  }
}

/**
 * Validates the cryptographic envelope format and parameters before attempting decryption.
 */
export function validateCryptoEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { valid: false, error: 'هيكل ملف النسخة الاحتياطية المشفّرة غير صالح.' }
  }
  if (envelope.format !== BACKUP_FORMAT) {
    return { valid: false, error: 'صيغة الملف غير معروفة أو ليست تابعة لنظام مصنع البكر.' }
  }
  if (envelope.version !== 2) {
    return { valid: false, error: 'إصدار التشفير (' + envelope.version + ') غير مدعوم صراحة. الإصدار المدعوم هو v2.' }
  }
  if (envelope.encrypted !== true) {
    return { valid: false, error: 'الملف لا يحمل علامة التشفير المعتمدة.' }
  }
  if (!envelope.crypto || typeof envelope.crypto !== 'object') {
    return { valid: false, error: 'بيانات التشفير الوصفية (crypto) مفقودة في الملف.' }
  }

  const { algorithm, kdf, hash, iterations, salt: saltB64, iv: ivB64 } = envelope.crypto

  if (algorithm !== 'AES-256-GCM') {
    return { valid: false, error: 'خوارزمية التشفير (' + algorithm + ') غير مدعومة. الخوارزمية المقبولة حصراً هي AES-256-GCM.' }
  }
  if (kdf !== 'PBKDF2') {
    return { valid: false, error: 'دالة اشتقاق المفاتيح (' + kdf + ') غير مدعومة. الدالة المقبولة هي PBKDF2.' }
  }
  if (hash !== 'SHA-256') {
    return { valid: false, error: 'دالة التجزئة (' + hash + ') غير مدعومة. الدالة المقبولة هي SHA-256.' }
  }

  const iterCount = Number(iterations)
  if (!Number.isInteger(iterCount) || iterCount < MIN_ITERATIONS || iterCount > MAX_ITERATIONS) {
    return {
      valid: false,
      error: 'عدد تكرارات PBKDF2 غير مقبول أو خارج النطاق الآمن المسموح به (' + MIN_ITERATIONS.toLocaleString('ar-EG') + ' إلى ' + MAX_ITERATIONS.toLocaleString('ar-EG') + ').'
    }
  }

  if (!isValidBase64(saltB64)) {
    return { valid: false, error: 'قيمة الملح (salt) ليست بترميز Base64 صالح.' }
  }
  if (!isValidBase64(ivB64)) {
    return { valid: false, error: 'قيمة المتجه الأولي (IV) ليست بترميز Base64 صالح.' }
  }
  if (!isValidBase64(envelope.ciphertext)) {
    return { valid: false, error: 'النص المشفر (ciphertext) ليس بترميز Base64 صالح.' }
  }

  let saltBytes, ivBytes, cipherBytes
  try {
    saltBytes = base64ToBytes(saltB64)
    ivBytes = base64ToBytes(ivB64)
    cipherBytes = base64ToBytes(envelope.ciphertext)
  } catch (err) {
    return { valid: false, error: 'فشل فك ترميز بيانات التشفير: ' + err.message }
  }

  if (saltBytes.length < SALT_BYTES) {
    return { valid: false, error: 'طول الملح العشوائي (' + saltBytes.length + ' بايت) أقل من الحد الأدنى الآمن (16 بايت).' }
  }
  if (ivBytes.length !== IV_BYTES) {
    return { valid: false, error: 'طول المتجه الأولي IV (' + ivBytes.length + ' بايت) غير مطابق للمعيار القياسي لـ AES-GCM (12 بايت).' }
  }
  // AES-GCM tag is 16 bytes, ciphertext must have at least 1 byte payload + 16 bytes tag
  if (cipherBytes.length <= 16) {
    return { valid: false, error: 'النص المشفر قصير جداً وتالف؛ لا يحتوي على حمولة وشفرة مصادقة صالحة.' }
  }

  return {
    valid: true,
    saltBytes,
    ivBytes,
    cipherBytes,
    iterations: iterCount
  }
}

/**
 * Decrypt a backup envelope using the supplied password.
 * Verifies AES-GCM authentication tag and integrity.
 */
export async function decryptBackup(envelope, password) {
  if (!isWebCryptoSupported()) {
    throw new Error('تقنية التشفير القياسية (Web Crypto API) غير متوفرة في بيئة المتصفح الحالية.')
  }
  if (!password || typeof password !== 'string' || password.trim().length === 0) {
    throw new Error('يرجى إدخال كلمة المرور لفك تشفير النسخة الاحتياطية.')
  }

  const envelopeCheck = validateCryptoEnvelope(envelope)
  if (!envelopeCheck.valid) {
    throw new Error(envelopeCheck.error)
  }

  const { saltBytes, ivBytes, cipherBytes, iterations } = envelopeCheck
  const key = await deriveKey(password.trim(), saltBytes, iterations)

  let decryptedBuffer
  try {
    decryptedBuffer = await window.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: ivBytes
      },
      key,
      cipherBytes
    )
  } catch {
    throw new Error('فشل فك التشفير: كلمة المرور غير صحيحة، أو تم العبث بمحتوى الملف أو تلفه.')
  }

  try {
    const jsonString = new TextDecoder().decode(decryptedBuffer)
    return JSON.parse(jsonString)
  } catch {
    throw new Error('فشل قراءة محتوى الملف بعد فك التشفير؛ صيغة JSON غير صالحة.')
  }
}

/**
 * Detect whether parsed JSON content represents an encrypted v2 backup,
 * a legacy v1 unencrypted backup, or an unsupported file.
 */
export function detectBackupFormat(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { type: 'unknown', error: 'الملف لا يحتوي على كائن JSON صالح.' }
  }

  if (parsed.format === BACKUP_FORMAT && parsed.encrypted === true && parsed.crypto && parsed.ciphertext) {
    if (parsed.version === 2) {
      return { type: 'encrypted', version: 2 }
    }
    return { type: 'unsupported', error: 'إصدار النسخة المشفرة (' + parsed.version + ') غير مدعوم.' }
  }

  // Legacy backup check (schemaVersion 1 or presence of core store arrays)
  const legacyArrays = ['suppliers', 'materials', 'distributors', 'rawLots', 'products', 'productionOrders', 'finishedLots', 'dispatches', 'movements']
  const matchingArrays = legacyArrays.filter(key => Array.isArray(parsed[key]))
  if (matchingArrays.length === legacyArrays.length) {
    return { type: 'legacy_unencrypted', version: parsed.schemaVersion || 1 }
  }

  return { type: 'unsupported', error: 'صيغة الملف غير متوافقة مع نسخ النظام الاحتياطية المدعومة.' }
}
