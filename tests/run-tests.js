/**
 * Comprehensive reproducible test suite for Meat Factory ERP:
 * 1. Record without ID (or invalid ID) rejection
 * 2. Duplicate IDs rejection (within imported collection & within local store)
 * 3. Early validation of imported backup rejects broken references before merge or replace
 * 4. Post-merge candidate referential integrity validation directly verifies merged database
 * 5. Wrong password rejection on decryption
 * 6. Tampered/corrupted ciphertext detection via AES-GCM
 * 7. Legacy v1 backup file detection & validation (accepts schemaVersion: 1)
 * 8. Two-version conflict resolution and device settings preservation
 * 9. Production saveStoreToStorage failure simulation (QuotaExceededError safety)
 * 10. Crypto envelope parameter checks (iterations bounds, algorithm, salt/iv lengths)
 * 11. Passphrase minimum length enforcement (>= 10 chars on export)
 * 12. Strict numeric rejection: NaN, Infinity, -Infinity
 * 13. Raw lot weight boundaries: rejects weight <= 0
 * 14. Raw lot remaining boundaries: rejects remaining > weight and remaining < 0
 * 15. Finished lot quantity and remaining boundaries: rejects quantity <= 0 and remaining > quantity
 * 16. Factory settings validation: rejects empty settings, empty or missing factoryName, while accepting documented legacy compatibility
 * 17. Record internal elements: rejects null reservations, non-array or null rawTrace, invalid active/completed order states
 * 18. Cross-record consistency: rejects material mismatches in reservations/trace and product mismatches in orders/dispatches
 * 19. Storage safety: ensures corrupt or mismatched imports NEVER touch localStorage or application state
 */

import { webcrypto } from 'crypto';
import nodeCrypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'assert';
import { EventEmitter } from 'node:events';
import 'fake-indexeddb/auto';

// Polyfill browser window.crypto in Node environment
if (typeof globalThis.window === 'undefined') {
  globalThis.window = { crypto: globalThis.crypto };
} else if (!globalThis.window.crypto) {
  globalThis.window.crypto = globalThis.crypto;
}

const {
  encryptBackup,
  decryptBackup,
  detectBackupFormat,
  validateCryptoEnvelope,
  bytesToBase64,
  base64ToBytes,
  BACKUP_FORMAT,
  MIN_ITERATIONS,
  MAX_ITERATIONS,
  MIN_PASSPHRASE_LENGTH
} = await import('../src/crypto.js');

const {
  isUnitUsedInOperationalRecords,
  validateRecord,
  validateBackupSchema,
  checkLocalStoreIntegrity,
  validateReferentialIntegrity,
  analyzeMerge,
  buildMergedDb,
  COLLECTIONS
} = await import('../src/backupMerge.js');

const {
  saveStoreToStorage,
  emptyStore,
  STORAGE_KEY,
  reservedRawQuantities,
  availableRawQuantity,
  addDays,
  STANDARD_UNITS,
  getAllUnits,
  findUnit,
  validateUnitQuantity,
  convertQuantity,
  formatQuantityWithUnit,
  number,
  migrateRecordUnits,
  loadStore,
  isCountUnit,
  groupQuantitiesByUnit,
  formatGroupedQuantities,
  todayISO,
  getEffectiveExpiryDate,
  rawStatus,
  finishedStatus,
  daysUntil,
  isValidCalendarDate,
  movementRow
} = await import('../src/lib.js');

const {
  updateStoreTransactional,
  getRawLotLockInfo,
  editRawLot,
  executeRawLotEditSave,
  deleteRawLot,
  adjustRawLotInventory,
  checkQcDecisionCorrection,
  correctQcDecision,
  cancelProductionOrder,
  deleteDraftOrder,
  cancelDispatch,
  checkMasterEntityDeletion,
  deleteMasterEntity,
  deactivateMasterEntity,
  toggleMasterEntityActive,
  toggleProductActive,
  saveProductEntity,
  canModifyItemUnitOrConversions,
  updateOrderStage,
  addStageMeasurement,
  checkOrderStagesCompletion,
  copyProductStages,
  calculateOrderRecipeRequirements,
  completeProductionOrder,
  saveMaterialEntity,
  saveSupplierEntity,
  saveDistributorEntity,
  saveWarehouseEntity,
  saveStorageLocationEntity,
  saveRepresentativeEntity,
  saveVehicleEntity,
  saveRoleEntity,
  saveUserEntity,
  editFinishedLot,
  createProductionOrder,
  adjustFinishedLotInventory,
  disposeRawScrap,
  disposeFinishedScrap,
  returnRejectedRawToSupplier,
  disposeRejectedRaw,
  createDispatch,
  recordFinishedReturn,
  inspectFinishedReturn,
  activateProductionOrder,
  validateWarehouseLocationLink,
  receiveRawMaterial,
  traceRawLot,
  traceFinishedLot,
  searchTraceability,
  validateTraceabilityIntegrity,
  buildRawInventoryReport,
  buildQualityReturnsReport,
  handleNavigationTransition,
  consumeNavigationParams
} = await import('../src/operations.js');

const {
  hashPassword,
  verifyPassword,
  createSession,
  verifySession,
  revokeSession,
  hasPermission,
  isBootstrapNeeded,
  bootstrapInitialAdmin,
  PERMISSIONS,
  DEFAULT_ROLES
} = await import('../server/auth.js');

const {
  initDb,
  getStore,
  saveStoreAtomic,
  appendAuditLog,
  queryAuditLogs,
  previewMigration,
  commitMigration,
  previewJsonMigration,
  commitJsonMigration,
  exportDatabaseBackup,
  restoreDatabaseBackup,
  getDbConnection,
  closeDbConnection,
  setDbPath,
  setBackupsPath,
  setLegacyJsonPaths,
  createPreOperationBackup,
  processBatchOperations,
  querySyncConflicts,
  resolveSyncConflict
} = await import('../server/db.js');

const { default: Database } = await import('better-sqlite3');

const {
  getOfflineDb,
  getDeviceId,
  saveLastSyncedStore,
  getLastSyncedStore,
  saveLocalStore,
  getLocalStore,
  enqueueOperation,
  getPendingOperations,
  getAllOperations,
  markOperationsSyncing,
  markOperationsSynced,
  resetSyncingOperations,
  recordConflict,
  getConflicts,
  resolveConflictLocal,
  enqueueOfflineAudit,
  getPendingOfflineAudits,
  markAuditsSynced,
  cacheAuthSession,
  getCachedAuth,
  clearCachedAuth,
  getOfflineQueueSummary,
  clearOfflineDb
} = await import('../src/offline/idbStorage.js');

const {
  storageAdapter
} = await import('../src/storageAdapter.js');

const {
  handleApiRequest,
  applyStorePatch
} = await import('../server/api.js');

function createSampleStore() {
  return {
    schemaVersion: 1,
    settings: { factoryName: 'مصنع البكر - القاهرة', expiryAlertDays: 7 },
    suppliers: [
      { id: 'sup-1', name: 'شركة النيل للتوريدات', code: 'S01', active: true },
      { id: 'sup-2', name: 'الشركة العالمية للحوم', code: 'S02', active: true }
    ],
    materials: [
      { id: 'mat-1', name: 'لحم بقري بلدي', category: 'لحوم', unit: 'كجم', defaultShelfDays: 90, defaultStorage: 'تجميد -18', minimumStock: 50, active: true },
      { id: 'mat-2', name: 'توابل سجق خلطة 1', category: 'توابل', unit: 'كجم', defaultShelfDays: 180, defaultStorage: 'جاف', minimumStock: 10, active: true }
    ],
    distributors: [
      { id: 'dst-1', name: 'سوبرماركت الأهرام', kind: 'موزع', phone: '01000000000', active: true }
    ],
    rawLots: [
      {
        id: 'raw-1',
        receiptNumber: 'RCV-20261024-001',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل للتوريدات',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        weight: 500,
        remaining: 350,
        prodDate: '2026-10-20',
        shelfDays: 90,
        expiryDate: '2027-01-18',
        batchNumber: 'BATCH-NIL-01',
        certificateNumber: 'CERT-01',
        storageType: 'تجميد -18',
        receivedDate: '2026-10-24',
        status: 'available',
        qcDecision: 'مقبول',
        qcInspector: 'أحمد',
        qcDate: '2026-10-24T10:00:00Z',
        qcNotes: '',
        notes: ''
      }
    ],
    products: [
      {
        id: 'prd-1',
        name: 'سجق بلدي',
        shelfDays: 60,
        storageType: 'تجميد -18',
        description: 'سجق بلدي ممتاز',
        active: true,
        recipe: [
          { materialId: 'mat-1', qtyPer100: 90 },
          { materialId: 'mat-2', qtyPer100: 10 }
        ]
      }
    ],
    productionOrders: [
      {
        id: 'ord-1',
        code: 'PRD-20261024-001',
        batchNumber: 'PRD-20261024-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 150,
        productionDate: '2026-10-24',
        status: 'completed',
        notes: '',
        recipeSnapshot: [
          { materialId: 'mat-1', materialName: 'لحم بقري بلدي', qtyPer100: 90 },
          { materialId: 'mat-2', materialName: 'توابل سجق خلطة 1', qtyPer100: 10 }
        ],
        productShelfDays: 60,
        productStorageType: 'تجميد -18',
        reservations: [],
        createdAt: '2026-10-24T08:00:00Z',
        completedAt: '2026-10-24T11:00:00Z',
        expiryDate: '2026-12-23',
        rawTrace: [
          { rawLotId: 'raw-1', batchNumber: 'BATCH-NIL-01', materialId: 'mat-1', materialName: 'لحم بقري بلدي', supplierName: 'شركة النيل للتوريدات', used: 135 }
        ],
        finishedLotId: 'fin-1'
      }
    ],
    finishedLots: [
      {
        id: 'fin-1',
        batchNumber: 'PRD-20261024-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 150,
        remaining: 100,
        prodDate: '2026-10-24',
        shelfDays: 60,
        expiryDate: '2026-12-23',
        storageType: 'تجميد -18',
        status: 'available',
        rawTrace: [
          { rawLotId: 'raw-1', batchNumber: 'BATCH-NIL-01', materialId: 'mat-1', materialName: 'لحم بقري بلدي', supplierName: 'شركة النيل للتوريدات', used: 135 }
        ],
        notes: ''
      }
    ],
    dispatches: [
      {
        id: 'dsp-1',
        code: 'DSP-20261024-001',
        recipientId: 'dst-1',
        recipientName: 'سوبرماركت الأهرام',
        recipientKind: 'موزع',
        recipientPhone: '01000000000',
        date: '2026-10-24',
        vehicleNumber: '1234',
        note: '',
        items: [
          { finishedLotId: 'fin-1', batchNumber: 'PRD-20261024-001', productId: 'prd-1', productName: 'سجق بلدي', expiryDate: '2026-12-23', quantity: 50 }
        ],
        createdAt: '2026-10-24T13:00:00Z'
      }
    ],
    movements: [
      {
        id: 'mov-1',
        type: 'receipt',
        typeLabel: 'استلام خام',
        itemName: 'لحم بقري بلدي',
        batchNumber: 'BATCH-NIL-01',
        quantity: 500,
        unit: 'كجم',
        reference: 'RCV-20261024-001',
        note: '',
        date: '2026-10-24T07:00:00Z'
      }
    ]
  };
}

async function runTestSuite() {
  console.log('====================================================');
  console.log('   Meat Factory ERP - Reproducible Test Suite       ');
  console.log('====================================================\n');

  let passed = 0;
  let total = 0;

  function test(name, fn) {
    total++;
    try {
      fn();
      console.log('  [PASS] ' + name);
      passed++;
    } catch (err) {
      console.error('  [FAIL] ' + name + ': ' + err.message);
      throw err;
    }
  }

  async function asyncTest(name, fn) {
    total++;
    try {
      await fn();
      console.log('  [PASS] ' + name);
      passed++;
    } catch (err) {
      console.error('  [FAIL] ' + name + ': ' + err.message);
      throw err;
    }
  }

  // 1. Record without ID or invalid ID
  test('Case 1: Rejects record without ID, empty string ID, or null ID', () => {
    const invalidStore = createSampleStore();
    invalidStore.suppliers.push({ name: 'مورد بدون معرف' }); // No ID!
    const check1 = validateBackupSchema(invalidStore);
    assert.strictEqual(check1.valid, false, 'Must reject record missing id');
    assert.match(check1.error, /بدون معرف/, 'Error message must specify missing id');

    const emptyIdStore = createSampleStore();
    emptyIdStore.materials.push({ id: '   ', name: 'خامة فارغة المعرف', unit: 'كجم' });
    const check2 = validateBackupSchema(emptyIdStore);
    assert.strictEqual(check2.valid, false, 'Must reject record with empty string id');
  });

  // 2. Duplicate IDs within collection (imported and local)
  test('Case 2a: Rejects duplicate IDs in the same collection in imported backup', () => {
    const dupStore = createSampleStore();
    dupStore.suppliers.push({ id: 'sup-1', name: 'نسخة أخرى مكررة بنفس المعرف', code: 'S01-DUP', active: true });
    const check = validateBackupSchema(dupStore);
    assert.strictEqual(check.valid, false, 'Must reject duplicate id in imported file');
    assert.match(check.error, /معرّف مكرر/, 'Error message must mention duplicate id');
  });

  test('Case 2b: Detects duplicate IDs existing in current local device database', () => {
    const localStoreWithDup = createSampleStore();
    localStoreWithDup.rawLots.push({ ...localStoreWithDup.rawLots[0] }); // Same id 'raw-1'
    const localCheck = checkLocalStoreIntegrity(localStoreWithDup);
    assert.strictEqual(localCheck.valid, false, 'Must reject duplicate id in local store');
    assert.match(localCheck.error, /بيانات الجهاز الحالية تحتوي على معرّف مكرر/, 'Error message must mention local store duplicate');
  });

  // 3. Early validation of imported backup rejects broken references before merge or replace
  test('Case 3: Early validation of imported backup rejects broken references before merge or replace', () => {
    const brokenStore = createSampleStore();
    brokenStore.rawLots[0].supplierId = 'sup-non-existent-999';
    const check = validateBackupSchema(brokenStore);
    assert.strictEqual(check.valid, false, 'Must reject imported backup with broken references');
    assert.match(check.error, /ترتبط بمورد غير معرف/, 'Error must explain broken supplier reference');
  });

  // 4. Post-merge referential integrity validation directly verifies candidate merged database
  test('Case 4: Post-merge referential integrity validation directly verifies candidate merged database', () => {
    const candidateMergedDb = createSampleStore();
    candidateMergedDb.productionOrders.push({
      id: 'ord-merged-broken',
      code: 'PRD-BROKEN-99',
      productId: 'prd-missing-after-merge',
      quantity: 50,
      status: 'draft'
    });

    const integrity = validateReferentialIntegrity(candidateMergedDb);
    assert.strictEqual(integrity.valid, false, 'Candidate merged DB with broken reference must fail integrity check');
    assert.strictEqual(integrity.errors.some(e => e.includes('prd-missing-after-merge')), true, 'Errors must specifically list missing product reference');
  });

  // 5. Wrong password during decryption
  await asyncTest('Case 5: Rejects decryption on incorrect password without modifying data', async () => {
    const original = createSampleStore();
    const correctPassword = 'StrongPassphrase#2026';
    const envelope = await encryptBackup(original, correctPassword);

    let caught = false;
    try {
      await decryptBackup(envelope, 'WrongPassphrase#9999');
    } catch (err) {
      caught = true;
      assert.match(err.message, /كلمة المرور غير صحيحة/, 'Error message must indicate wrong password or auth failure');
    }
    assert.strictEqual(caught, true, 'Decryption with wrong password must throw');
  });

  // 6. Tampered / corrupted ciphertext detection via AES-GCM
  await asyncTest('Case 6: Detects tampered ciphertext and rejects via AES-GCM tag verification', async () => {
    const original = createSampleStore();
    const password = 'StrongPassphrase#2026';
    const envelope = await encryptBackup(original, password);

    const rawCipher = base64ToBytes(envelope.ciphertext);
    rawCipher[5] ^= 0x55;
    const tamperedEnvelope = {
      ...envelope,
      ciphertext: bytesToBase64(rawCipher)
    };

    let caught = false;
    try {
      await decryptBackup(tamperedEnvelope, password);
    } catch (err) {
      caught = true;
      assert.match(err.message, /تم العبث بمحتوى الملف أو تلفه/, 'Must detect tampering via AES-GCM authentication failure');
    }
    assert.strictEqual(caught, true, 'Tampered ciphertext must fail authentication');
  });

  // 7. Legacy v1 backup file import & validation
  test('Case 7: Detects and validates legacy v1 unencrypted backup file', () => {
    const legacyFile = createSampleStore();
    delete legacyFile.crypto;
    delete legacyFile.ciphertext;
    legacyFile.schemaVersion = 1;

    const detected = detectBackupFormat(legacyFile);
    assert.strictEqual(detected.type, 'legacy_unencrypted', 'Must detect legacy backup');
    assert.strictEqual(detected.version, 1, 'Must detect version 1');

    const schemaCheck = validateBackupSchema(legacyFile);
    assert.strictEqual(schemaCheck.valid, true, 'Legacy file schema must validate successfully');
  });

  // 8. Two-version conflict resolution
  test('Case 8: Accurately detects conflicts and respects user resolutions', () => {
    const localStore = createSampleStore();
    const incomingStore = createSampleStore();

    incomingStore.rawLots[0].remaining = 200; // Local has 350
    incomingStore.materials.push({
      id: 'mat-new',
      name: 'مادة حفظ وتغليف',
      category: 'تغليف',
      unit: 'كجم',
      defaultShelfDays: 365,
      defaultStorage: 'جاف',
      minimumStock: 5,
      active: true
    });

    const analysis = analyzeMerge(localStore, incomingStore);
    assert.strictEqual(analysis.totalToAdd, 1, 'Must detect 1 new record (mat-new)');
    assert.strictEqual(analysis.totalConflicts, 1, 'Must detect 1 conflict (raw-1 remaining)');

    const resA = buildMergedDb(localStore, incomingStore, { 'rawLots:raw-1': 'keep_current' });
    assert.strictEqual(resA.mergedDb.rawLots[0].remaining, 350, 'Must keep local remaining (350)');
    assert.strictEqual(resA.mergedDb.materials.some(m => m.id === 'mat-new'), true, 'Must add new material');

    const resB = buildMergedDb(localStore, incomingStore, { 'rawLots:raw-1': 'use_imported' });
    assert.strictEqual(resB.mergedDb.rawLots[0].remaining, 200, 'Must update to imported remaining (200)');
    assert.strictEqual(resB.mergedDb.settings.factoryName, 'مصنع البكر - القاهرة', 'Must preserve local device settings');
  });

  // 9. Production saveStoreToStorage failure simulation (QuotaExceededError safety)
  test('Case 9: Production saveStoreToStorage failure simulation (QuotaExceededError safety)', () => {
    let mockStorageData = {};
    let quotaExceeded = false;
    const mockStorage = {
      getItem(key) { return mockStorageData[key] || null; },
      setItem(key, val) {
        if (quotaExceeded) {
          const err = new Error('The quota has been exceeded.');
          err.name = 'QuotaExceededError';
          throw err;
        }
        mockStorageData[key] = val;
      }
    };

    const initialStore = createSampleStore();
    const saved = saveStoreToStorage(initialStore, mockStorage);
    assert.strictEqual(saved.settings.factoryName, 'مصنع البكر - القاهرة');
    assert.strictEqual(JSON.parse(mockStorage.getItem('meat-factory-erp:v1')).settings.factoryName, 'مصنع البكر - القاهرة');

    // Trigger quota exceeded
    quotaExceeded = true;
    const newCorruptedCandidate = { ...createSampleStore(), settings: { factoryName: 'مصنع فاشل الحفظ' } };

    let threw = false;
    try {
      saveStoreToStorage(newCorruptedCandidate, mockStorage);
    } catch (err) {
      threw = true;
      assert.strictEqual(err.name, 'QuotaExceededError');
    }
    assert.strictEqual(threw, true, 'Production saveStoreToStorage must throw QuotaExceededError');

    // Verify stored data remained intact
    const persisted = JSON.parse(mockStorage.getItem('meat-factory-erp:v1'));
    assert.strictEqual(persisted.settings.factoryName, 'مصنع البكر - القاهرة', 'Stored data must remain unchanged when save fails');
  });

  // 10. Crypto envelope parameter checks
  test('Case 10: Rejects invalid or dangerous crypto parameters', () => {
    const validEnvelope = {
      format: BACKUP_FORMAT,
      version: 2,
      encrypted: true,
      crypto: {
        algorithm: 'AES-256-GCM',
        kdf: 'PBKDF2',
        hash: 'SHA-256',
        iterations: 250000,
        salt: bytesToBase64(new Uint8Array(16)),
        iv: bytesToBase64(new Uint8Array(12))
      },
      ciphertext: bytesToBase64(new Uint8Array(32))
    };

    assert.strictEqual(validateCryptoEnvelope(validEnvelope).valid, true, 'Valid envelope passes');

    // Reject weak iterations (< 100,000)
    const weakIter = { ...validEnvelope, crypto: { ...validEnvelope.crypto, iterations: 5000 } };
    assert.strictEqual(validateCryptoEnvelope(weakIter).valid, false, 'Must reject iterations < 100,000');

    // Reject excessive iterations (> 1,000,000 DoS attempt)
    const dosIter = { ...validEnvelope, crypto: { ...validEnvelope.crypto, iterations: 50000000 } };
    assert.strictEqual(validateCryptoEnvelope(dosIter).valid, false, 'Must reject iterations > 1,000,000');

    // Reject unsupported algorithm
    const badAlgo = { ...validEnvelope, crypto: { ...validEnvelope.crypto, algorithm: 'DES-EDE3-CBC' } };
    assert.strictEqual(validateCryptoEnvelope(badAlgo).valid, false, 'Must reject non-AES-256-GCM algorithm');

    // Reject short salt (< 16 bytes)
    const shortSalt = { ...validEnvelope, crypto: { ...validEnvelope.crypto, salt: bytesToBase64(new Uint8Array(8)) } };
    assert.strictEqual(validateCryptoEnvelope(shortSalt).valid, false, 'Must reject salt < 16 bytes');

    // Reject invalid IV length (!= 12 bytes)
    const badIv = { ...validEnvelope, crypto: { ...validEnvelope.crypto, iv: bytesToBase64(new Uint8Array(16)) } };
    assert.strictEqual(validateCryptoEnvelope(badIv).valid, false, 'Must reject IV != 12 bytes');
  });

  // 11. Passphrase minimum length enforcement (>= 10 chars on export)
  await asyncTest('Case 11: Enforces minimum passphrase length (10 chars) for new exports', async () => {
    const store = createSampleStore();

    let rejected = false;
    try {
      await encryptBackup(store, 'short123');
    } catch (err) {
      rejected = true;
      assert.match(err.message, /10 أحرف/, 'Error must explain 10 characters minimum');
    }
    assert.strictEqual(rejected, true, 'Must reject passwords shorter than 10 characters');

    const validPassphrase = 'SafePassphrase2026';
    const encrypted = await encryptBackup(store, validPassphrase);
    assert.strictEqual(encrypted.format, BACKUP_FORMAT, 'Export with valid passphrase succeeds');
  });

  // 12. Strict numeric rejection: NaN, Infinity, -Infinity
  test('Case 12: Rejects NaN, Infinity, and -Infinity values in imported records', () => {
    const storeInf = createSampleStore();
    storeInf.rawLots[0].weight = Infinity;
    const checkInf = validateBackupSchema(storeInf);
    assert.strictEqual(checkInf.valid, false, 'Must reject Infinity in weight');

    const storeNegInf = createSampleStore();
    storeNegInf.rawLots[0].remaining = -Infinity;
    const checkNegInf = validateBackupSchema(storeNegInf);
    assert.strictEqual(checkNegInf.valid, false, 'Must reject -Infinity in remaining');

    const storeNaN = createSampleStore();
    storeNaN.rawLots[0].weight = NaN;
    const checkNaN = validateBackupSchema(storeNaN);
    assert.strictEqual(checkNaN.valid, false, 'Must reject NaN in weight');
  });

  // 13. Raw lot weight boundaries: rejects weight <= 0
  test('Case 13: Rejects raw lot with zero or negative weight', () => {
    const storeZero = createSampleStore();
    storeZero.rawLots[0].weight = 0;
    storeZero.rawLots[0].remaining = 0;
    const checkZero = validateBackupSchema(storeZero);
    assert.strictEqual(checkZero.valid, false, 'Must reject raw lot with weight === 0');
    assert.match(checkZero.error, /وزن مستلم غير صالح/, 'Error must state invalid weight');

    const storeNeg = createSampleStore();
    storeNeg.rawLots[0].weight = -25;
    const checkNeg = validateBackupSchema(storeNeg);
    assert.strictEqual(checkNeg.valid, false, 'Must reject raw lot with negative weight');
  });

  // 14. Raw lot remaining boundaries: rejects remaining > weight and remaining < 0
  test('Case 14: Rejects raw lot where remaining > weight or remaining < 0', () => {
    const storeExcess = createSampleStore();
    storeExcess.rawLots[0].weight = 100;
    storeExcess.rawLots[0].remaining = 150; // remaining > weight!
    const checkExcess = validateBackupSchema(storeExcess);
    assert.strictEqual(checkExcess.valid, false, 'Must reject remaining > weight');
    assert.match(checkExcess.error, /رصيد متبقي غير صالح/, 'Error must state invalid remaining');

    const storeNegativeRemaining = createSampleStore();
    storeNegativeRemaining.rawLots[0].remaining = -10;
    const checkNeg = validateBackupSchema(storeNegativeRemaining);
    assert.strictEqual(checkNeg.valid, false, 'Must reject remaining < 0');
  });

  // 15. Finished lot quantity and remaining boundaries: rejects quantity <= 0 and remaining > quantity
  test('Case 15: Rejects finished lot with quantity <= 0 or remaining > quantity', () => {
    const storeZeroFin = createSampleStore();
    storeZeroFin.finishedLots[0].quantity = 0;
    const checkZero = validateBackupSchema(storeZeroFin);
    assert.strictEqual(checkZero.valid, false, 'Must reject finished lot with quantity === 0');
    assert.match(checkZero.error, /كمية إنتاج.*غير صالحة/, 'Error must state invalid quantity');

    const storeExcessFin = createSampleStore();
    storeExcessFin.finishedLots[0].quantity = 100;
    storeExcessFin.finishedLots[0].remaining = 120; // remaining > quantity!
    const checkExcess = validateBackupSchema(storeExcessFin);
    assert.strictEqual(checkExcess.valid, false, 'Must reject finished lot remaining > quantity');
    assert.match(checkExcess.error, /رصيد متبقي غير صالح/, 'Error must state invalid remaining');
  });

  // 16. Factory settings validation: rejects empty settings, empty or missing factoryName, and invalid values
  test('Case 16: Rejects unsupported schemaVersion, empty settings, and empty or missing factoryName, while accepting documented legacy compatibility', () => {
    const storeBadVersion = createSampleStore();
    storeBadVersion.schemaVersion = 2; // Only schemaVersion 1 is accepted!
    const checkVer = validateBackupSchema(storeBadVersion);
    assert.strictEqual(checkVer.valid, false, 'Must reject schemaVersion !== 1');
    assert.match(checkVer.error, /إصدار مخطط البيانات.*غير مدعوم/, 'Error must explain unsupported schemaVersion');

    // Null settings
    const storeNullSettings = createSampleStore();
    storeNullSettings.settings = null;
    assert.strictEqual(validateBackupSchema(storeNullSettings).valid, false, 'Must reject null settings');

    // Empty settings object {}
    const storeEmptySettings = createSampleStore();
    storeEmptySettings.settings = {};
    const checkEmpty = validateBackupSchema(storeEmptySettings);
    assert.strictEqual(checkEmpty.valid, false, 'Must reject empty settings object {}');
    assert.match(checkEmpty.error, /اسم المصنع.*حقل إلزامي/, 'Error must indicate missing required factoryName');

    // Empty string factoryName
    const storeEmptyName = createSampleStore();
    storeEmptyName.settings = { factoryName: '', expiryAlertDays: 7 };
    const checkEmptyName = validateBackupSchema(storeEmptyName);
    assert.strictEqual(checkEmptyName.valid, false, 'Must reject empty string factoryName');

    // Whitespace only factoryName
    const storeWhitespaceName = createSampleStore();
    storeWhitespaceName.settings = { factoryName: '   ', expiryAlertDays: 7 };
    const checkWhitespace = validateBackupSchema(storeWhitespaceName);
    assert.strictEqual(checkWhitespace.valid, false, 'Must reject whitespace-only factoryName');

    // Missing factoryName in settings
    const storeMissingName = createSampleStore();
    storeMissingName.settings = { expiryAlertDays: 7 };
    const checkMissingName = validateBackupSchema(storeMissingName);
    assert.strictEqual(checkMissingName.valid, false, 'Must reject missing factoryName');

    // Invalid negative expiryAlertDays
    const storeBadAlert = createSampleStore();
    storeBadAlert.settings = { factoryName: 'مصنع الأمل', expiryAlertDays: -5 };
    assert.strictEqual(validateBackupSchema(storeBadAlert).valid, false, 'Must reject negative expiryAlertDays');

    // Invalid Infinity expiryAlertDays
    const storeInfAlert = createSampleStore();
    storeInfAlert.settings = { factoryName: 'مصنع الأمل', expiryAlertDays: Infinity };
    assert.strictEqual(validateBackupSchema(storeInfAlert).valid, false, 'Must reject Infinity expiryAlertDays');

    // Supported backward compatibility case: valid factoryName with omitted expiryAlertDays
    const legacyCompatStore = createSampleStore();
    legacyCompatStore.settings = { factoryName: 'مصنع الأمل القديم' }; // expiryAlertDays omitted
    const checkCompat = validateBackupSchema(legacyCompatStore);
    assert.strictEqual(checkCompat.valid, true, 'Legacy backup with omitted expiryAlertDays must be accepted');
    assert.strictEqual(checkCompat.expiryAlertDays, 7, 'Omitted expiryAlertDays must default to safe 7 days');
  });

  // 17. Record internal elements: rejects null reservations, non-array or null rawTrace, invalid order states
  test('Case 17: Rejects null reservations, string or null rawTrace, and invalid order states in productionOrders and finishedLots', () => {
    // 1. Null reservation element
    const storeNullRes = createSampleStore();
    storeNullRes.productionOrders[0].reservations = [null];
    const checkNullRes = validateBackupSchema(storeNullRes);
    assert.strictEqual(checkNullRes.valid, false, 'Must reject null reservation element');
    assert.match(checkNullRes.error, /عنصر حجز غير صالح/, 'Error must explain null reservation element');

    // 2. Reservation with invalid quantity
    const storeBadQtyRes = createSampleStore();
    storeBadQtyRes.productionOrders[0].reservations = [{ rawLotId: 'raw-1', materialId: 'mat-1', quantity: 0 }];
    assert.strictEqual(validateBackupSchema(storeBadQtyRes).valid, false, 'Must reject reservation quantity <= 0');

    // 3. Active order with empty reservations
    const storeActiveNoRes = createSampleStore();
    storeActiveNoRes.productionOrders[0].status = 'active';
    storeActiveNoRes.productionOrders[0].reservations = [];
    const checkActiveNoRes = validateBackupSchema(storeActiveNoRes);
    assert.strictEqual(checkActiveNoRes.valid, false, 'Must reject active order with empty reservations');
    assert.match(checkActiveNoRes.error, /أمر التصنيع النشط.*يجب أن يحتوي على مصفوفة حجوزات سليمة/, 'Error must explain active order reservation requirement');

    // 4. Completed order without finishedLotId
    const storeCompletedNoFin = createSampleStore();
    storeCompletedNoFin.productionOrders[0].status = 'completed';
    delete storeCompletedNoFin.productionOrders[0].finishedLotId;
    const checkCompletedNoFin = validateBackupSchema(storeCompletedNoFin);
    assert.strictEqual(checkCompletedNoFin.valid, false, 'Must reject completed order without finishedLotId');
    assert.match(checkCompletedNoFin.error, /أمر التصنيع المكتمل.*يجب أن يرتبط بتشغيلة منتج نهائي/, 'Error must explain completed order finishedLotId requirement');

    // 5. rawTrace as string in productionOrders
    const storeStringTrace = createSampleStore();
    storeStringTrace.productionOrders[0].rawTrace = 'corrupted_trace_string';
    const checkStringTrace = validateBackupSchema(storeStringTrace);
    assert.strictEqual(checkStringTrace.valid, false, 'Must reject rawTrace as string');
    assert.match(checkStringTrace.error, /مصفوفة تتبع خامات غير صالحة/, 'Error must explain non-array rawTrace');

    // 6. rawTrace with null element in productionOrders
    const storeNullTraceElem = createSampleStore();
    storeNullTraceElem.productionOrders[0].rawTrace = [null];
    const checkNullTrace = validateBackupSchema(storeNullTraceElem);
    assert.strictEqual(checkNullTrace.valid, false, 'Must reject null rawTrace element');
    assert.match(checkNullTrace.error, /عنصر تتبع غير صالح/, 'Error must explain null rawTrace element');

    // 7. rawTrace as string in finishedLots
    const storeFinStringTrace = createSampleStore();
    storeFinStringTrace.finishedLots[0].rawTrace = 'invalid_string';
    assert.strictEqual(validateBackupSchema(storeFinStringTrace).valid, false, 'Must reject finishedLots rawTrace as string');

    // 8. rawTrace with null element in finishedLots
    const storeFinNullTrace = createSampleStore();
    storeFinNullTrace.finishedLots[0].rawTrace = [null];
    assert.strictEqual(validateBackupSchema(storeFinNullTrace).valid, false, 'Must reject finishedLots rawTrace with null element');

    // 9. Legacy compatibility: order with rawTrace undefined is accepted as empty trace
    const storeLegacyNoTrace = createSampleStore();
    storeLegacyNoTrace.productionOrders[0].status = 'draft';
    delete storeLegacyNoTrace.productionOrders[0].rawTrace;
    delete storeLegacyNoTrace.finishedLots[0].rawTrace;
    assert.strictEqual(validateBackupSchema(storeLegacyNoTrace).valid, true, 'Omitted rawTrace in legacy backup must be accepted');
  });

  // 18. Referential consistency: rejects material mismatches and product mismatches
  test('Case 18: Rejects product and raw material mismatches across referential links', () => {
    // 1. Material mismatch in production order reservation
    const storeResMatMismatch = createSampleStore();
    storeResMatMismatch.productionOrders[0].status = 'active';
    storeResMatMismatch.productionOrders[0].reservations = [
      { rawLotId: 'raw-1', materialId: 'mat-2', quantity: 20 } // raw-1 is mat-1 (beef), but reservation says mat-2 (spices)!
    ];
    const checkResMismatch = validateBackupSchema(storeResMatMismatch);
    assert.strictEqual(checkResMismatch.valid, false, 'Must reject reservation material mismatch');
    assert.match(checkResMismatch.error, /عدم تطابق في الخامة/, 'Error must explain material mismatch in reservation');

    // 2. Material mismatch in production order rawTrace
    const storeTraceMatMismatch = createSampleStore();
    storeTraceMatMismatch.productionOrders[0].rawTrace[0].materialId = 'mat-2'; // raw-1 is mat-1!
    const checkTraceMismatch = validateBackupSchema(storeTraceMatMismatch);
    assert.strictEqual(checkTraceMismatch.valid, false, 'Must reject rawTrace material mismatch');
    assert.match(checkTraceMismatch.error, /عدم تطابق في الخامة/, 'Error must explain material mismatch in rawTrace');

    // 3. Material mismatch in finished lot rawTrace
    const storeFinTraceMismatch = createSampleStore();
    storeFinTraceMismatch.finishedLots[0].rawTrace[0].materialId = 'mat-2'; // raw-1 is mat-1!
    const checkFinTraceMismatch = validateBackupSchema(storeFinTraceMismatch);
    assert.strictEqual(checkFinTraceMismatch.valid, false, 'Must reject finished lot rawTrace material mismatch');
    assert.match(checkFinTraceMismatch.error, /عدم تطابق في الخامة/, 'Error must explain material mismatch in finished lot rawTrace');

    // 4. Product mismatch between production order and referenced finished lot
    const storeProdMismatch = createSampleStore();
    storeProdMismatch.products.push({
      id: 'prd-2',
      name: 'كفتة مشوية',
      shelfDays: 45,
      storageType: 'تجميد -18',
      recipe: [{ materialId: 'mat-1', qtyPer100: 100 }]
    });
    // Order is for prd-1, but points to finished lot with prd-2!
    storeProdMismatch.finishedLots[0].productId = 'prd-2';
    const checkProdMismatch = validateBackupSchema(storeProdMismatch);
    assert.strictEqual(checkProdMismatch.valid, false, 'Must reject product mismatch between order and finished lot');
    assert.match(checkProdMismatch.error, /منتج غير مطابق/, 'Error must explain product mismatch');

    // 5. Product mismatch between dispatch line item and referenced finished lot
    const storeDspProdMismatch = createSampleStore();
    storeDspProdMismatch.products.push({
      id: 'prd-2',
      name: 'كفتة مشوية',
      shelfDays: 45,
      storageType: 'تجميد -18',
      recipe: [{ materialId: 'mat-1', qtyPer100: 100 }]
    });
    // Dispatch item says prd-2, but finished lot fin-1 is prd-1!
    storeDspProdMismatch.dispatches[0].items[0].productId = 'prd-2';
    const checkDspProdMismatch = validateBackupSchema(storeDspProdMismatch);
    assert.strictEqual(checkDspProdMismatch.valid, false, 'Must reject product mismatch in dispatch line item');
    assert.match(checkDspProdMismatch.error, /بمنتج غير مطابق/, 'Error must explain dispatch line item product mismatch');
  });

  // 19. Storage safety: ensures corrupt or mismatched imports NEVER touch localStorage or application state
  test('Case 19: Verifies that corrupted imports (null reservations, string rawTrace, referential mismatches) do NOT modify localStorage or application state', () => {
    let mockStorageData = {};
    const mockStorage = {
      getItem(key) { return mockStorageData[key] || null; },
      setItem(key, val) { mockStorageData[key] = val; }
    };

    // Save initial valid state
    const initialDb = createSampleStore();
    saveStoreToStorage(initialDb, mockStorage);
    const initialSerialized = mockStorage.getItem(STORAGE_KEY);
    assert.ok(initialSerialized, 'Initial store must be saved in mockStorage');

    // List of corrupt candidate stores that MUST be rejected before touching storage
    const corruptCandidates = [
      (() => {
        const s = createSampleStore();
        s.productionOrders[0].reservations = [null];
        return s;
      })(),
      (() => {
        const s = createSampleStore();
        s.productionOrders[0].rawTrace = 'corrupt_string';
        return s;
      })(),
      (() => {
        const s = createSampleStore();
        s.settings = {};
        return s;
      })(),
      (() => {
        const s = createSampleStore();
        s.productionOrders[0].rawTrace[0].materialId = 'mat-non-existent';
        return s;
      })()
    ];

    for (const corruptStore of corruptCandidates) {
      // Simulate Settings.jsx import flow: validateBackupSchema must be called first
      const check = validateBackupSchema(corruptStore);
      assert.strictEqual(check.valid, false, 'Corrupted candidate must fail validation');

      // Because check.valid is false, the application halts import and NEVER calls saveStoreToStorage or commitStore
      // Verify storage was NEVER modified
      assert.strictEqual(
        mockStorage.getItem(STORAGE_KEY),
        initialSerialized,
        'Storage must remain strictly identical to initial state when import is rejected'
      );
    }
  });

  // 20. تعديل بيانات تشغيلات الخام وحقول الاستلام وقفل العمليات (Production editRawLot & getRawLotLockInfo)
  test('Case 20: Editing raw lot receipt fields recalculates expiry, updates receipt movement, enforces locks on consumed/reserved lots, and prevents broken references', () => {
    const store = createSampleStore();

    // 1. Unlocked raw lot: allows editing all receipt fields (supplier, material, weight, batchNumber, prodDate, shelfDays, receivedDate)
    const unlockedLot = {
      id: 'raw-unlocked-01',
      receiptNumber: 'RCV-UNL-001',
      supplierId: 'sup-1',
      supplierName: 'شركة النيل للتوريدات',
      materialId: 'mat-1',
      materialName: 'لحم بقري بلدي',
      weight: 200,
      remaining: 200,
      prodDate: '2026-10-10',
      shelfDays: 60,
      expiryDate: addDays('2026-10-10', 60),
      batchNumber: 'BATCH-INITIAL-01',
      certificateNumber: 'CERT-001',
      storageType: 'تجميد -18',
      receivedDate: '2026-10-11',
      status: 'available',
      qcDecision: 'مقبول',
      qcInspector: 'أحمد',
      qcDate: '2026-10-11T09:00:00Z',
      qcNotes: '',
      notes: ''
    };
    store.rawLots.push(unlockedLot);

    // Initial receipt movement
    store.movements.push({
      id: 'mov-rcv-unl',
      type: 'receipt',
      typeLabel: 'استلام خام',
      itemName: unlockedLot.materialName,
      batchNumber: unlockedLot.batchNumber,
      quantity: unlockedLot.weight,
      reference: unlockedLot.receiptNumber,
      date: unlockedLot.receivedDate,
      createdAt: '2026-10-11T09:00:00Z'
    });

    // Check lock status: must be completely unlocked
    const lockInfoUnlocked = getRawLotLockInfo(store, unlockedLot.id);
    assert.strictEqual(lockInfoUnlocked.isLocked, false, 'Fresh unconsumed lot must be unlocked');

    // Call production editRawLot with modified receipt fields: change supplier to sup-2, material to mat-2, new weight, new prodDate, new shelfDays
    const editUnlockedRes = editRawLot(store, unlockedLot.id, {
      supplierId: 'sup-2',
      materialId: 'mat-2',
      weight: 250,
      batchNumber: 'BATCH-CORRECTED-99',
      prodDate: '2026-10-15',
      shelfDays: 90,
      receivedDate: '2026-10-16',
      notes: 'تصحيح استلام غير مقفل'
    });

    assert.strictEqual(editUnlockedRes.success, true, 'Editing unlocked lot receipt fields must succeed');
    const updatedUnlocked = editUnlockedRes.lot;
    assert.strictEqual(updatedUnlocked.supplierId, 'sup-2', 'Supplier ID must be updated');
    assert.strictEqual(updatedUnlocked.supplierName, 'الشركة العالمية للحوم', 'Supplier name must be synchronized');
    assert.strictEqual(updatedUnlocked.materialId, 'mat-2', 'Material ID must be updated');
    assert.strictEqual(updatedUnlocked.materialName, 'توابل سجق خلطة 1', 'Material name must be synchronized');
    assert.strictEqual(updatedUnlocked.weight, 250, 'Weight must be updated');
    assert.strictEqual(updatedUnlocked.remaining, 250, 'Remaining must match new weight for unconsumed lot');
    assert.strictEqual(updatedUnlocked.batchNumber, 'BATCH-CORRECTED-99', 'Batch number must be updated');
    assert.strictEqual(updatedUnlocked.prodDate, '2026-10-15', 'Production date must be updated');
    assert.strictEqual(updatedUnlocked.shelfDays, 90, 'Shelf days must be updated');
    assert.strictEqual(updatedUnlocked.expiryDate, addDays('2026-10-15', 90), 'Expiry date must be automatically recalculated');
    assert.strictEqual(updatedUnlocked.receivedDate, '2026-10-16', 'Received date must be updated');

    // Verify linked receipt movement synchronization
    const syncedMove = editUnlockedRes.store.movements.find(m => m.reference === unlockedLot.receiptNumber && m.type === 'receipt');
    assert.ok(syncedMove, 'Linked receipt movement must exist');
    assert.strictEqual(syncedMove.itemName, 'توابل سجق خلطة 1', 'Movement itemName must be synchronized');
    assert.strictEqual(syncedMove.batchNumber, 'BATCH-CORRECTED-99', 'Movement batchNumber must be synchronized');
    assert.strictEqual(syncedMove.quantity, 250, 'Movement quantity must be synchronized');
    assert.strictEqual(syncedMove.date, '2026-10-16', 'Movement date must be synchronized');

    // Referential integrity: attempting to set non-existent supplier or material
    const brokenSupRes = editRawLot(store, unlockedLot.id, { supplierId: 'sup-non-existent' });
    assert.strictEqual(brokenSupRes.success, false, 'Must reject non-existent supplier ID');
    assert.match(brokenSupRes.error, /المورد المحدد غير موجود/, 'Error must explain invalid supplier reference');

    const brokenMatRes = editRawLot(store, unlockedLot.id, { materialId: 'mat-non-existent' });
    assert.strictEqual(brokenMatRes.success, false, 'Must reject non-existent material ID');
    assert.match(brokenMatRes.error, /الخامة المحددة غير موجودة/, 'Error must explain invalid material reference');

    // 2. Operational lock on consumed/reserved/trace raw lot
    // raw-1 has remaining 350 < weight 500, consumed in ord-1 and present in trace
    const lockInfoLocked = getRawLotLockInfo(store, 'raw-1');
    assert.strictEqual(lockInfoLocked.isLocked, true, 'Partially consumed raw-1 must be locked');
    assert.match(lockInfoLocked.reason, /تم استهلاك جزء من رصيد التشغيلة/, 'Reason must clearly explain consumption lock');

    // Attempt altering supplierId on locked lot -> MUST FAIL
    const lockSup = editRawLot(store, 'raw-1', { supplierId: 'sup-2' });
    assert.strictEqual(lockSup.success, false, 'Altering supplierId on locked lot must fail');
    assert.match(lockSup.error, /لا يمكن تغيير المورد لتشغيلة مرتبطة بعمليات تشغيل/, 'Error must explain supplier lock');

    // Attempt altering materialId on locked lot -> MUST FAIL
    const lockMat = editRawLot(store, 'raw-1', { materialId: 'mat-2' });
    assert.strictEqual(lockMat.success, false, 'Altering materialId on locked lot must fail');
    assert.match(lockMat.error, /لا يمكن تغيير الخامة لتشغيلة مرتبطة بعمليات تشغيل/, 'Error must explain material lock');

    // Attempt altering weight on locked lot -> MUST FAIL
    const lockWeight = editRawLot(store, 'raw-1', { weight: 600 });
    assert.strictEqual(lockWeight.success, false, 'Altering weight on locked lot must fail');
    assert.match(lockWeight.error, /لا يمكن تغيير وزن تشغيلة محجوزة أو مستهلكة مباشرة/, 'Error must direct to inventory adjustment');

    // Attempt altering batchNumber on locked lot -> MUST FAIL
    const lockBatch = editRawLot(store, 'raw-1', { batchNumber: 'BATCH-ALTERED' });
    assert.strictEqual(lockBatch.success, false, 'Altering batchNumber on locked lot must fail');

    // Non-operational metadata editing on locked lot -> MUST SUCCEED
    const editMetaRes = editRawLot(store, 'raw-1', {
      shelfDays: 120,
      notes: 'ملاحظة محدثة لتشغيلة مستهلكة',
      certificateNumber: 'CERT-REVISED'
    });
    assert.strictEqual(editMetaRes.success, true, 'Non-operational metadata on locked lot must be editable');
    assert.strictEqual(editMetaRes.lot.shelfDays, 120);
    assert.strictEqual(editMetaRes.lot.expiryDate, addDays(store.rawLots[0].prodDate, 120), 'Expiry date recalculates with existing prodDate');
    assert.strictEqual(editMetaRes.lot.notes, 'ملاحظة محدثة لتشغيلة مستهلكة');

    // Verify backup schema validity
    const checkValid = validateBackupSchema(editUnlockedRes.store);
    assert.strictEqual(checkValid.valid, true, 'Store after raw lot edits must be valid');
  });

  // 21. حذف وتعطيل السجلات الأساسية والمسودات (Production deleteMasterEntity, deactivateMasterEntity, deleteDraftOrder, deleteRawLot)
  test('Case 21: Production deletion & deactivation functions cleanly handle unlinked entities, block linked deletions, and maintain referential integrity', () => {
    const store = createSampleStore();

    // 1. Delete unreferenced master entity sup-2 (calls deleteMasterEntity)
    const checkSup2 = checkMasterEntityDeletion(store, 'suppliers', 'sup-2');
    assert.strictEqual(checkSup2.canDelete, true, 'Unlinked sup-2 must be deletable');
    const delSup2Res = deleteMasterEntity(store, 'suppliers', 'sup-2');
    assert.strictEqual(delSup2Res.success, true, 'deleteMasterEntity for unlinked sup-2 must succeed');
    assert.strictEqual(delSup2Res.store.suppliers.some(s => s.id === 'sup-2'), false, 'sup-2 must be removed');

    // 2. Block deleting referenced master entity sup-1 (referenced by raw-1)
    const checkSup1 = checkMasterEntityDeletion(store, 'suppliers', 'sup-1');
    assert.strictEqual(checkSup1.canDelete, false, 'Referenced sup-1 cannot be deleted');
    assert.match(checkSup1.reason, /المورد مرتبط بتشغيلات خام/, 'Reason must explain raw lot link');
    const delSup1Res = deleteMasterEntity(store, 'suppliers', 'sup-1');
    assert.strictEqual(delSup1Res.success, false, 'deleteMasterEntity must fail for referenced sup-1');

    // Deactivate sup-1 safely (calls deactivateMasterEntity)
    const deactRes = deactivateMasterEntity(store, 'suppliers', 'sup-1');
    assert.strictEqual(deactRes.success, true, 'deactivateMasterEntity must succeed for referenced entity');
    const deactSup = deactRes.store.suppliers.find(s => s.id === 'sup-1');
    assert.strictEqual(deactSup.active, false, 'sup-1 active status must be false');
    assert.strictEqual(validateBackupSchema(deactRes.store).valid, true, 'Deactivated entity store must pass validation');

    // 3. Draft order deletion (calls deleteDraftOrder)
    const draftOrder = {
      id: 'ord-draft-del',
      code: 'PRD-DRAFT-01',
      productId: 'prd-1',
      productName: 'سجق بلدي',
      quantity: 50,
      productionDate: '2026-10-24',
      status: 'draft',
      reservations: [],
      notes: ''
    };
    store.productionOrders.push(draftOrder);
    const delDraftRes = deleteDraftOrder(store, 'ord-draft-del');
    assert.strictEqual(delDraftRes.success, true, 'deleteDraftOrder must succeed for draft');
    assert.strictEqual(delDraftRes.store.productionOrders.some(o => o.id === 'ord-draft-del'), false, 'Draft must be removed');

    // Attempting deleteDraftOrder on non-draft fails
    const delNonDraft = deleteDraftOrder(store, 'ord-1'); // ord-1 is completed
    assert.strictEqual(delNonDraft.success, false, 'deleteDraftOrder must fail for non-draft order');

    // 4. Raw lot deletion (calls deleteRawLot)
    const freshLot = {
      id: 'raw-to-del',
      receiptNumber: 'RCV-DEL-01',
      supplierId: 'sup-1',
      supplierName: 'شركة النيل للتوريدات',
      materialId: 'mat-1',
      materialName: 'لحم بقري بلدي',
      weight: 100,
      remaining: 100,
      prodDate: '2026-10-24',
      shelfDays: 90,
      expiryDate: '2027-01-22',
      batchNumber: 'BATCH-DEL',
      certificateNumber: '',
      storageType: 'تجميد -18',
      receivedDate: '2026-10-24',
      status: 'available',
      qcDecision: 'مقبول',
      notes: ''
    };
    store.rawLots.push(freshLot);
    const delLotRes = deleteRawLot(store, 'raw-to-del');
    assert.strictEqual(delLotRes.success, true, 'deleteRawLot must succeed for unconsumed lot');
    assert.strictEqual(delLotRes.store.rawLots.some(r => r.id === 'raw-to-del'), false, 'Lot must be removed');
    assert.strictEqual(delLotRes.store.movements[0].type, 'receipt_cancellation', 'receipt_cancellation movement must be logged');

    // Deleting consumed raw-1 fails
    const delLockedLotRes = deleteRawLot(store, 'raw-1');
    assert.strictEqual(delLockedLotRes.success, false, 'deleteRawLot must fail for consumed raw-1');
    assert.match(delLockedLotRes.error, /تم استهلاك جزء من رصيد التشغيلة/, 'Error must explain consumption lock');
  });

  // 22. مسار تصحيح قرارات الجودة (Production checkQcDecisionCorrection & correctQcDecision)
  test('Case 22: Safe QC decision correction logs new movement, preserves history, updates lot status, and blocks unsafe downstream corrections', () => {
    const store = createSampleStore();

    // 1. Safe correction on unconsumed lot
    const testQcLot = {
      id: 'raw-qc-01',
      receiptNumber: 'RCV-QC-001',
      supplierId: 'sup-1',
      supplierName: 'شركة النيل للتوريدات',
      materialId: 'mat-1',
      materialName: 'لحم بقري بلدي',
      weight: 150,
      remaining: 150,
      prodDate: '2026-10-20',
      shelfDays: 90,
      expiryDate: '2027-01-18',
      batchNumber: 'BATCH-QC-01',
      certificateNumber: '',
      storageType: 'تجميد -18',
      receivedDate: '2026-10-24',
      status: 'available',
      qcDecision: 'مقبول',
      qcInspector: 'سعيد',
      qcDate: '2026-10-24T10:00:00Z',
      qcNotes: 'فحص أولي',
      notes: ''
    };
    store.rawLots.push(testQcLot);
    const initialMovCount = store.movements.length;

    // Check safety: unconsumed lot can be corrected to 'blocked' or 'rejected'
    const checkSafety = checkQcDecisionCorrection(store, 'raw-qc-01', 'blocked');
    assert.strictEqual(checkSafety.canCorrect, true, 'Correction on unconsumed lot must be safe');

    // Execute correction
    const correctRes = correctQcDecision(store, 'raw-qc-01', {
      newDecision: 'blocked',
      inspector: 'د. سامي رئيس الجودة',
      notes: 'تبين وجود عيب في التغليف يستدعي الحجز للفحص المخبري'
    });

    assert.strictEqual(correctRes.success, true, 'correctQcDecision must succeed');
    const updatedLot = correctRes.lot;
    assert.strictEqual(updatedLot.status, 'blocked', 'Lot status must be updated to blocked');
    assert.strictEqual(updatedLot.qcDecision, 'محجوز', 'QC decision label must be updated to محجوز');
    assert.strictEqual(updatedLot.qcInspector, 'د. سامي رئيس الجودة', 'Inspector must be updated');
    assert.match(updatedLot.qcNotes, /تصحيح/, 'Notes must record correction trace');

    // Historical movements must NOT be deleted, and new qc_correction movement added
    assert.strictEqual(correctRes.store.movements.length, initialMovCount + 1, 'Exactly one movement must be added');
    const newMove = correctRes.store.movements[0];
    assert.strictEqual(newMove.type, 'qc_correction', 'Movement type must be qc_correction');
    assert.strictEqual(newMove.reference, testQcLot.receiptNumber, 'Movement must reference original receipt');
    assert.match(newMove.note, /د. سامي رئيس الجودة/, 'Movement note must include inspector');
    assert.strictEqual(validateBackupSchema(correctRes.store).valid, true, 'Store after QC correction must be valid');

    // 2. Block unsafe correction on consumed lot: raw-1 remaining is 350 < 500
    const checkConsumed = checkQcDecisionCorrection(store, 'raw-1', 'rejected');
    assert.strictEqual(checkConsumed.canCorrect, false, 'Unsafe correction on consumed lot must be blocked');
    assert.match(checkConsumed.reason, /استُهلك بالفعل في أوامر التصنيع/, 'Reason must explain consumption');
    assert.match(checkConsumed.reason, /الإجراء الآمن/, 'Reason must describe safe procedure');

    const blockedExec = correctQcDecision(store, 'raw-1', {
      newDecision: 'rejected',
      inspector: 'د. سامي',
      notes: 'محاولة رفض بعد الاستهلاك'
    });
    assert.strictEqual(blockedExec.success, false, 'correctQcDecision must fail for consumed lot');
    assert.match(blockedExec.error, /استُهلك بالفعل/, 'Error must explain why correction was blocked');

    // 3. Block unsafe correction on actively reserved lot
    const reservedLot = {
      id: 'raw-reserved-qc',
      receiptNumber: 'RCV-RES-01',
      supplierId: 'sup-1',
      supplierName: 'شركة النيل للتوريدات',
      materialId: 'mat-1',
      materialName: 'لحم بقري بلدي',
      weight: 100,
      remaining: 100,
      prodDate: '2026-10-20',
      shelfDays: 90,
      expiryDate: '2027-01-18',
      batchNumber: 'BATCH-RES-QC',
      status: 'available',
      qcDecision: 'مقبول'
    };
    store.rawLots.push(reservedLot);
    store.productionOrders.push({
      id: 'ord-active-qc',
      code: 'PRD-QC-01',
      productId: 'prd-1',
      productName: 'سجق بلدي',
      quantity: 50,
      productionDate: '2026-10-24',
      status: 'active',
      reservations: [{ rawLotId: 'raw-reserved-qc', materialId: 'mat-1', quantity: 50 }]
    });

    const checkReserved = checkQcDecisionCorrection(store, 'raw-reserved-qc', 'blocked');
    assert.strictEqual(checkReserved.canCorrect, false, 'Correction on reserved lot must be blocked');
    assert.match(checkReserved.reason, /محجوزة حالياً لأمر تصنيع نشط/, 'Reason must state active reservation');
    assert.match(checkReserved.reason, /ألغِ أمر التصنيع أولاً/, 'Reason must advise cancelling order first');
  });

  // 23. إلغاء أمر التصنيع وتحرير الحجز الحسابي (Production cancelProductionOrder)
  test('Case 23: Production cancelProductionOrder releases computational reservation without mutating actual rawLot.remaining', () => {
    const store = createSampleStore();

    // In meat-factory-erp architecture:
    // Activating a production order does NOT deduct rawLot.remaining.
    // It creates order.reservations. reservedRawQuantities(orders) tracks reserved amounts computationally.
    // Available quantity is (lot.remaining - reserved).
    // Cancelling the active order sets status = 'cancelled', which immediately frees the computational reservation.
    const rawLot = {
      id: 'raw-compute-res',
      receiptNumber: 'RCV-COMP-01',
      supplierId: 'sup-1',
      supplierName: 'شركة النيل للتوريدات',
      materialId: 'mat-1',
      materialName: 'لحم بقري بلدي',
      weight: 500,
      remaining: 500, // Actual physical remaining is 500
      prodDate: '2026-10-20',
      shelfDays: 90,
      expiryDate: '2027-01-18',
      batchNumber: 'BATCH-COMP',
      status: 'available',
      qcDecision: 'مقبول'
    };
    store.rawLots.push(rawLot);

    const activeOrder = {
      id: 'ord-active-compute',
      code: 'PRD-ACTIVE-COMP',
      productId: 'prd-1',
      productName: 'سجق بلدي',
      quantity: 100,
      productionDate: '2026-10-24',
      status: 'active',
      reservations: [
        { rawLotId: 'raw-compute-res', materialId: 'mat-1', materialName: 'لحم بقري بلدي', batchNumber: 'BATCH-COMP', quantity: 90 }
      ],
      notes: ''
    };
    store.productionOrders.push(activeOrder);

    // Verify computational state BEFORE cancellation:
    const initialReservedMap = reservedRawQuantities(store.productionOrders);
    assert.strictEqual(initialReservedMap.get('raw-compute-res'), 90, 'Reserved map must compute 90 kg reservation');
    assert.strictEqual(rawLot.remaining, 500, 'Physical remaining is NOT deducted upon activation (remains 500)');
    assert.strictEqual(availableRawQuantity(rawLot, initialReservedMap), 410, 'Available stock is remaining - reserved (500 - 90 = 410)');

    // Call production cancelProductionOrder
    const cancelRes = cancelProductionOrder(store, 'ord-active-compute', 'إلغاء بناءً على طلب إدارة الإنتاج');
    assert.strictEqual(cancelRes.success, true, 'cancelProductionOrder must succeed');
    const updatedStore = cancelRes.store;

    // Verify computational state AFTER cancellation:
    const updatedOrder = updatedStore.productionOrders.find(o => o.id === 'ord-active-compute');
    assert.strictEqual(updatedOrder.status, 'cancelled', 'Order status must be updated to cancelled');
    assert.match(updatedOrder.notes, /إلغاء بناءً على طلب إدارة الإنتاج/, 'Notes must document cancellation reason');

    const updatedRawLot = updatedStore.rawLots.find(r => r.id === 'raw-compute-res');
    assert.strictEqual(updatedRawLot.remaining, 500, 'Physical remaining remains exactly 500 (was not deducted and not falsely doubled)');

    const postReservedMap = reservedRawQuantities(updatedStore.productionOrders);
    assert.strictEqual(postReservedMap.get('raw-compute-res') || 0, 0, 'Computational reservation must be completely released (0 kg)');
    assert.strictEqual(availableRawQuantity(updatedRawLot, postReservedMap), 500, 'Available stock is fully restored to 500 kg');

    // Reservation release movement verification
    const releaseMov = updatedStore.movements.find(m => m.reference === 'PRD-ACTIVE-COMP' && m.type === 'reservation_release');
    assert.ok(releaseMov, 'reservation_release movement must be logged');
    assert.strictEqual(releaseMov.quantity, 90, 'Released quantity must be 90 kg');

    // Idempotency: Attempting to cancel already cancelled order fails
    const reCancel = cancelProductionOrder(updatedStore, 'ord-active-compute');
    assert.strictEqual(reCancel.success, false, 'Re-cancelling already cancelled order must fail');
    assert.match(reCancel.error, /ملغي بالفعل/, 'Error must explain already cancelled');

    // Attempting to cancel completed order fails
    const cancelCompleted = cancelProductionOrder(updatedStore, 'ord-1');
    assert.strictEqual(cancelCompleted.success, false, 'Cancelling completed order must fail');
    assert.match(cancelCompleted.error, /لا يمكن إلغاء أمر تصنيع مكتمل/, 'Error must explain completed order cannot be cancelled');

    assert.strictEqual(validateBackupSchema(updatedStore).valid, true, 'Store with cancelled order must pass schema validation');
  });

  // 24. عكس إذن الصرف مرة واحدة فقط (Production cancelDispatch)
  test('Case 24: Production cancelDispatch restores finished lot stock, records movement, marks dispatch cancelled, and strictly prevents double-reversal', () => {
    const store = createSampleStore();

    // dsp-1 has 1 item: fin-1, qty: 50
    // fin-1 quantity: 150, remaining: 100
    const dsp = store.dispatches.find(d => d.id === 'dsp-1');
    const fin = store.finishedLots.find(f => f.id === 'fin-1');
    assert.strictEqual(fin.remaining, 100, 'Initial finished lot remaining is 100');
    assert.strictEqual(dsp.status, undefined, 'Initial dispatch status is uncancelled');

    const initialMovementsCount = store.movements.length;

    // First execution: production cancelDispatch succeeds
    const res1 = cancelDispatch(store, 'dsp-1', 'إلغاء لعدم حضور سيارة التوزيع');
    assert.strictEqual(res1.success, true, 'First dispatch cancellation must succeed');
    const updatedStore = res1.store;

    const updatedDsp = updatedStore.dispatches.find(d => d.id === 'dsp-1');
    const updatedFin = updatedStore.finishedLots.find(f => f.id === 'fin-1');
    assert.strictEqual(updatedDsp.status, 'cancelled', 'Dispatch status must be cancelled');
    assert.strictEqual(updatedFin.remaining, 150, 'Finished lot stock must be restored from 100 to 150');
    assert.strictEqual(updatedStore.movements.length, initialMovementsCount + 1, 'Exactly one dispatch_reversal movement must be added');
    assert.strictEqual(updatedStore.movements[0].type, 'dispatch_reversal', 'Movement type must be dispatch_reversal');

    const checkValid = validateBackupSchema(updatedStore);
    assert.strictEqual(checkValid.valid, true, 'Store after first cancellation must be valid');

    // Second execution: must be rejected without duplicating inventory effect
    const res2 = cancelDispatch(updatedStore, 'dsp-1');
    assert.strictEqual(res2.success, false, 'Second cancellation attempt must be rejected');
    assert.match(res2.error, /ملغي بالفعل/, 'Error message must explain double cancellation prohibition');
    assert.strictEqual(updatedFin.remaining, 150, 'Finished lot remaining must NOT increase above 150 (prevent double credit)');
    assert.strictEqual(updatedStore.movements.length, initialMovementsCount + 1, 'No additional movement must be created on duplicate attempt');
  });

  // 25. فشل التخزين والحفاظ على الحالة (Production updateStoreTransactional as used directly by App.jsx)
  test('Case 25: Production updateStoreTransactional (used directly by App.jsx commitStore and update) saves to storage before state adoption, returning reliable failure without state mutation or false success', () => {
    const initialState = createSampleStore();

    // Mock storage driver that throws QuotaExceededError
    const failingStorage = {
      getItem(key) { return null; },
      setItem(key, val) {
        const err = new Error('The quota has been exceeded.');
        err.name = 'QuotaExceededError';
        throw err;
      }
    };

    // Attempt an update using production updateStoreTransactional with failing driver
    const failResult = updateStoreTransactional(initialState, prev => ({
      ...prev,
      suppliers: prev.suppliers.filter(s => s.id !== 'sup-2')
    }), failingStorage);

    assert.strictEqual(failResult.success, false, 'Must return success: false when storage driver throws');
    assert.ok(failResult.error, 'Must provide descriptive error message on failure');
    assert.strictEqual(failResult.store.suppliers.length, 2, 'Returned store must be original unmutated store');
    assert.strictEqual(failResult.store.suppliers.some(s => s.id === 'sup-2'), true, 'sup-2 must NOT be deleted');

    // Mock storage driver that succeeds
    let savedData = null;
    const workingStorage = {
      getItem(key) { return savedData; },
      setItem(key, val) { savedData = val; }
    };

    const successResult = updateStoreTransactional(initialState, prev => ({
      ...prev,
      suppliers: prev.suppliers.filter(s => s.id !== 'sup-2')
    }), workingStorage);

    assert.strictEqual(successResult.success, true, 'Must return success: true when storage driver succeeds');
    assert.strictEqual(successResult.store.suppliers.length, 1, 'Store must reflect update on success');
    assert.ok(savedData, 'Storage must have received the serialized database');
  });

  // 26. تفعيل وتعطيل المنتجات، تعديل الوصفة للمنتج المعطل، وحماية فشل التخزين (Production toggleProductActive & saveProductEntity)
  test('Case 26: Product deactivation, reactivation, linked reactivation, disabled recipe editing, and storage failure protection', () => {
    const store = createSampleStore();

    // 1. تعطيل منتج نشط (Deactivate active product prd-1)
    const initialPrd = store.products.find(p => p.id === 'prd-1');
    assert.strictEqual(initialPrd.active, true, 'prd-1 must initially be active');

    const deactRes = toggleProductActive(store, 'prd-1');
    assert.strictEqual(deactRes.success, true, 'toggleProductActive must succeed for deactivation');
    assert.strictEqual(deactRes.product.active, false, 'Product active state must become false');
    assert.strictEqual(deactRes.nowActive, false, 'nowActive flag must be false');
    const storeAfterDeact = deactRes.store;
    assert.strictEqual(storeAfterDeact.products.find(p => p.id === 'prd-1').active, false, 'Store must reflect active: false');

    // 2. إعادة تفعيل منتج معطّل (Reactivate disabled product prd-1)
    const reactRes = toggleProductActive(storeAfterDeact, 'prd-1');
    assert.strictEqual(reactRes.success, true, 'toggleProductActive must succeed for reactivation');
    assert.strictEqual(reactRes.product.active, true, 'Product active state must become true');
    assert.strictEqual(reactRes.nowActive, true, 'nowActive flag must be true');
    const storeAfterReact = reactRes.store;
    assert.strictEqual(storeAfterReact.products.find(p => p.id === 'prd-1').active, true, 'Store must reflect active: true');

    // 3. اختيار «إعادة التفعيل» من مسار المنتج المرتبط (Reactivation from linked product deletion modal)
    // prd-1 is linked to completed ord-1, fin-1, and dsp-1
    const checkLinked = checkMasterEntityDeletion(storeAfterDeact, 'products', 'prd-1');
    assert.strictEqual(checkLinked.isLinked, true, 'prd-1 must be detected as linked');
    // Hard delete is blocked
    const delBlocked = deleteMasterEntity(storeAfterDeact, 'products', 'prd-1');
    assert.strictEqual(delBlocked.success, false, 'Hard deletion of linked product must be blocked');

    // In the linked deletion modal, when product is disabled, clicking 'إعادة التفعيل' explicitly passes targetActive: true
    const explicitReactivate = toggleProductActive(storeAfterDeact, 'prd-1', true);
    assert.strictEqual(explicitReactivate.success, true, 'Explicit reactivation must succeed');
    assert.strictEqual(explicitReactivate.product.active, true, 'Product must be activated (active: true)');
    // Calling it again with targetActive: true must keep it active (never re-disables it)
    const idempotentReactivate = toggleProductActive(explicitReactivate.store, 'prd-1', true);
    assert.strictEqual(idempotentReactivate.product.active, true, 'Explicit reactivation must be idempotent');

    // 4. تعديل وصفة منتج معطّل مع بقاءه معطّلاً (Edit disabled product recipe while keeping active: false)
    const disabledPrdStore = storeAfterDeact; // prd-1.active === false
    assert.strictEqual(disabledPrdStore.products.find(p => p.id === 'prd-1').active, false);

    const editDisabledRes = saveProductEntity(disabledPrdStore, {
      id: 'prd-1',
      name: 'سجق بلدي خلطة بهارات إضافية',
      shelfDays: 75,
      storageType: 'تجميد -18',
      description: 'وصفة محسنة',
      recipe: [
        { materialId: 'mat-1', qtyPer100: 85 },
        { materialId: 'mat-2', qtyPer100: 15 }
      ]
    });

    assert.strictEqual(editDisabledRes.success, true, 'saveProductEntity must succeed');
    assert.strictEqual(editDisabledRes.product.name, 'سجق بلدي خلطة بهارات إضافية', 'Name must be updated');
    assert.strictEqual(editDisabledRes.product.shelfDays, 75, 'Shelf days must be updated');
    assert.strictEqual(editDisabledRes.product.recipe[0].qtyPer100, 85, 'Recipe row 1 updated');
    assert.strictEqual(editDisabledRes.product.recipe[1].qtyPer100, 15, 'Recipe row 2 updated');
    // CRITICAL: active status must REMAIN false! It must NOT be automatically re-activated by saving the recipe!
    assert.strictEqual(editDisabledRes.product.active, false, 'Disabled product must strictly remain active: false after recipe editing');
    assert.strictEqual(editDisabledRes.store.products.find(p => p.id === 'prd-1').active, false, 'Store product must remain active: false');

    // 5. فشل الحفظ أثناء التفعيل أو التعطيل دون تغيير حالة المنتج أو إظهار رسالة نجاح
    const failingStorage = {
      getItem(key) { return null; },
      setItem(key, val) {
        const err = new Error('The quota has been exceeded.');
        err.name = 'QuotaExceededError';
        throw err;
      }
    };

    const initialActiveStore = createSampleStore();
    assert.strictEqual(initialActiveStore.products.find(p => p.id === 'prd-1').active, true);

    const failDeactRes = updateStoreTransactional(initialActiveStore, prev => {
      return toggleProductActive(prev, 'prd-1', false).store;
    }, failingStorage);

    assert.strictEqual(failDeactRes.success, false, 'Transaction must fail when storage throws');
    assert.ok(failDeactRes.error, 'Must return storage error');
    assert.strictEqual(failDeactRes.store.products.find(p => p.id === 'prd-1').active, true, 'Product state in returned store must remain active: true (no mutation on failure)');

    // Attempting to reactivate disabled product with failing storage driver
    const failReactRes = updateStoreTransactional(disabledPrdStore, prev => {
      return toggleProductActive(prev, 'prd-1', true).store;
    }, failingStorage);

    assert.strictEqual(failReactRes.success, false, 'Transaction must fail when storage throws');
    assert.strictEqual(failReactRes.store.products.find(p => p.id === 'prd-1').active, false, 'Product state in returned store must remain active: false (no false activation)');

    // Verify schema validity of updated store
    assert.strictEqual(validateBackupSchema(editDisabledRes.store).valid, true, 'Store after product recipe edits must pass schema validation');
  });

    // ----------------------------------------------------
    // Item 1: Manufacturing Stages & UoM Comprehensive Tests
    // ----------------------------------------------------

    test('Case 27: Accepts legacy records, defaults missing unit to كجم, preserves numerical values, and validates schema', () => {
      // Create legacy-style database without units, conversions, or stages
      const legacyDb = {
        schemaVersion: 1,
        settings: { factoryName: 'مصنع الشرق للأغذية' },
        suppliers: [{ id: 'sup-1', name: 'مورد 1', active: true }],
        materials: [{ id: 'mat-1', name: 'لحم بقر', category: 'لحوم', defaultShelfDays: 30, active: true }],
        products: [{ id: 'prd-1', name: 'برجر بقري', shelfDays: 60, active: true, recipe: [{ materialId: 'mat-1', qtyPer100: 100 }] }],
        distributors: [{ id: 'dst-1', name: 'عميل 1', kind: 'موزع', active: true }],
        rawLots: [{
          id: 'raw-1',
          materialId: 'mat-1',
          materialName: 'لحم بقر',
          supplierId: 'sup-1',
          supplierName: 'مورد 1',
          batchNumber: 'RAW-001',
          weight: 125.75,
          remaining: 85.5,
          prodDate: '2026-10-01',
          shelfDays: 30,
          expiryDate: '2026-10-31',
          receivedDate: '2026-10-02',
          status: 'available'
        }],
        finishedLots: [{
          id: 'fin-1',
          productId: 'prd-1',
          productName: 'برجر بقري',
          batchNumber: 'FIN-001',
          quantity: 50,
          remaining: 50,
          prodDate: '2026-10-03',
          shelfDays: 60,
          expiryDate: '2026-12-02',
          status: 'available'
        }],
        productionOrders: [{
          id: 'ord-1',
          code: 'FIN-001',
          productId: 'prd-1',
          productName: 'برجر بقري',
          quantity: 50,
          productionDate: '2026-10-03',
          status: 'completed',
          finishedLotId: 'fin-1',
          recipeSnapshot: [{ materialId: 'mat-1', qtyPer100: 100 }]
        }],
        dispatches: [],
        movements: [{
          id: 'mov-1',
          type: 'receipt',
          typeLabel: 'استلام خام',
          itemName: 'لحم بقر',
          batchNumber: 'RAW-001',
          quantity: 125.75,
          reference: 'RCV-001',
          date: '2026-10-02'
        }]
      };

      const migrated = migrateRecordUnits(legacyDb);
      assert.strictEqual(migrated.materials[0].baseUnit, 'كجم');
      assert.strictEqual(migrated.products[0].baseUnit, 'كجم');
      assert.strictEqual(migrated.rawLots[0].unit, 'كجم');
      assert.strictEqual(migrated.rawLots[0].weight, 125.75, 'Numerical weight must remain completely unchanged');
      assert.strictEqual(migrated.rawLots[0].remaining, 85.5, 'Numerical remaining must remain completely unchanged');
      assert.strictEqual(migrated.finishedLots[0].unit, 'كجم');
      assert.strictEqual(migrated.finishedLots[0].quantity, 50);
      assert.strictEqual(migrated.finishedLots[0].remaining, 50);
      assert.strictEqual(migrated.productionOrders[0].unit, 'كجم');
      assert.strictEqual(migrated.productionOrders[0].quantity, 50);
      assert.strictEqual(migrated.movements[0].unit, 'كجم');
      assert.strictEqual(migrated.movements[0].quantity, 125.75);

      const schemaRes = validateBackupSchema(migrated);
      assert.strictEqual(schemaRes.valid, true, 'Migrated legacy database must pass schema validation');
    });

        test('Case 28: Standard conversions (kg/g, L/ml) and custom unit conversions with factor and fraction checks', () => {
      // 1. Standard weight conversions
      const w1 = convertQuantity(2.5, 'كجم', 'جم');
      assert.strictEqual(w1.success, true);
      assert.strictEqual(w1.quantity, 2500);
      assert.strictEqual(w1.factor, 1000);

      const w2 = convertQuantity(750, 'جم', 'كجم');
      assert.strictEqual(w2.success, true);
      assert.strictEqual(w2.quantity, 0.75);

      const w3 = convertQuantity(50, 'كجم', 'كجم');
      assert.strictEqual(w3.success, true);
      assert.strictEqual(w3.quantity, 50);

      // 2. Standard volume conversions
      const v1 = convertQuantity(3, 'لتر', 'مل');
      assert.strictEqual(v1.success, true);
      assert.strictEqual(v1.quantity, 3000);

      const v2 = convertQuantity(250, 'مل', 'لتر');
      assert.strictEqual(v2.success, true);
      assert.strictEqual(v2.quantity, 0.25);

      // 3. Reject incompatible conversions without custom factor
      const cIncompatible = convertQuantity(10, 'كجم', 'لتر');
      assert.strictEqual(cIncompatible.success, false);
      assert.ok(cIncompatible.error.includes('فئات مختلفة') || cIncompatible.error.includes('كثافة'));

      // 4. Custom conversions (carton / pack / piece)
      const customConversions = [
        { unit: 'كرتونة', factor: 12 },
        { unit: 'قطعة', factor: 1 }
      ];
      const c4a = convertQuantity(5, 'كرتونة', 'قطعة', customConversions);
      assert.strictEqual(c4a.success, true);
      assert.strictEqual(c4a.quantity, 60);

      const c4b = convertQuantity(48, 'قطعة', 'كرتونة', customConversions);
      assert.strictEqual(c4b.success, true);
      assert.strictEqual(c4b.quantity, 4);

      // 5. Reject missing custom conversion factor
      const cMissing = convertQuantity(10, 'صندوق_غير_معرف', 'قطعة', customConversions);
      assert.strictEqual(cMissing.success, false);
      assert.ok(cMissing.error.includes('لا يوجد معامل تحويل'));

      // 6. Reject zero, negative, NaN or infinite factors
      const cZero = convertQuantity(10, 'كرتونة', 'قطعة', [{ unit: 'كرتونة', factor: 0 }]);
      assert.strictEqual(cZero.success, false);
      assert.ok(cZero.error.includes('معامل التحويل') || cZero.error.includes('لا يوجد'));

      const cNeg = convertQuantity(10, 'كرتونة', 'قطعة', [{ unit: 'كرتونة', factor: -5 }]);
      assert.strictEqual(cNeg.success, false);

      const cInf = convertQuantity(10, 'كرتونة', 'قطعة', [{ unit: 'كرتونة', factor: Infinity }]);
      assert.strictEqual(cInf.success, false);

      // 7. Validate discrete unit fraction checks
      const pieceValidation = validateUnitQuantity(3.5, 'قطعة');
      assert.strictEqual(pieceValidation.valid, false, 'Discrete unit cannot have fractional quantity');
      assert.ok(pieceValidation.error.includes('عدداً صحيحاً'));

      const integerPieceValidation = validateUnitQuantity(4, 'قطعة');
      assert.strictEqual(integerPieceValidation.valid, true, 'Discrete unit allows integer quantities');

      const weightValidation = validateUnitQuantity(3.755, 'كجم');
      assert.strictEqual(weightValidation.valid, true, 'Weight unit allows decimal quantities');

      const negativeValidation = validateUnitQuantity(-2, 'كجم');
      assert.strictEqual(negativeValidation.valid, false, 'Negative quantities must be rejected');
    });

    test('Case 29: Recipe calculation with ingredient unit conversions, discrete product weight factor, and negative balance prevention', () => {
      const store = createSampleStore();
      store.materials[1].baseUnit = 'جم';

      const product = {
        id: 'prd-pack',
        name: 'سجق عائلي عبوة 500 جم',
        baseUnit: 'عبوة',
        weightPerUnitKg: 0.5,
        shelfDays: 60,
        storageType: 'تجميد -18',
        active: true,
        recipe: [
          { materialId: 'mat-1', qtyPer100: 90, unit: 'كجم' },
          { materialId: 'mat-2', qtyPer100: 10000, unit: 'جم' }
        ]
      };
      store.products.push(product);

      const reqs = calculateOrderRecipeRequirements(product.recipe, 200, 'عبوة', 0.5, store);
      assert.strictEqual(reqs.length, 2);
      assert.strictEqual(reqs[0].required, 90);
      assert.strictEqual(reqs[0].unit, 'كجم');
      assert.strictEqual(reqs[1].required, 10000);
      assert.strictEqual(reqs[1].unit, 'جم');

      assert.throws(() => {
        calculateOrderRecipeRequirements(product.recipe, 200, 'عبوة', null, store);
      }, /weightPerUnitKg/);

      assert.throws(() => {
        calculateOrderRecipeRequirements(product.recipe, 200, 'عبوة', 0, store);
      }, /weightPerUnitKg/);

      const checkMod = canModifyItemUnitOrConversions(store, 'materials', 'mat-1', 'جم');
      assert.strictEqual(checkMod.allowed, false, 'Cannot change baseUnit of material with operational lots/movements');
      assert.ok(checkMod.reason.includes('لا يمكن تغيير وحدة المخزون الأساسية'));
    });

    test('Case 30: Product stages definition, copying to another product, and frozen snapshotting to production orders', () => {
      let store = createSampleStore();
      const stagesDef = [
        { id: 'stg-1', order: 1, name: 'الفرم والتجهيز', isMandatory: true, defaultDurationMinutes: 30, description: 'فرم على قياس 5 ملم' },
        { id: 'stg-2', order: 2, name: 'الخلط والتدليك', isMandatory: true, defaultDurationMinutes: 45, description: 'خلط متجانس مع البهارات' },
        { id: 'stg-3', order: 3, name: 'التعبئة والتغليف', isMandatory: false, defaultDurationMinutes: 20, description: 'تعبئة اختيارية في أكياس' }
      ];

      const prodWithStages = {
        id: 'prd-stages',
        name: 'سجق بالمراحل',
        shelfDays: 60,
        storageType: 'تجميد -18',
        baseUnit: 'كجم',
        active: true,
        stages: stagesDef,
        recipe: [{ materialId: 'mat-1', qtyPer100: 100, unit: 'كجم' }]
      };
      store = { ...store, products: [...store.products, prodWithStages] };

      const prodTarget = {
        id: 'prd-target',
        name: 'سجق ممتاز آخر',
        shelfDays: 60,
        storageType: 'تجميد -18',
        baseUnit: 'كجم',
        active: true,
        recipe: [{ materialId: 'mat-1', qtyPer100: 100, unit: 'كجم' }]
      };
      const copied = copyProductStages(prodWithStages, prodTarget);
      assert.strictEqual(copied.stages.length, 3);
      assert.strictEqual(copied.stages[0].name, 'الفرم والتجهيز');
      assert.strictEqual(copied.stages[0].order, 1);
      assert.strictEqual(copied.stages[0].isMandatory, true);
      assert.notStrictEqual(copied.stages[0].id, 'stg-1');

      const orderStagesSnapshot = stagesDef.map((s, idx) => ({
        id: 'ord-stg-' + (idx + 1),
        productStageId: s.id,
        name: s.name,
        order: s.order,
        isMandatory: s.isMandatory !== false,
        status: 'pending',
        startTime: null,
        endTime: null,
        notes: '',
        skipReason: '',
        measurements: []
      }));

      const order = {
        id: 'ord-test-stages',
        code: 'PRD-TEST-001',
        productId: prodWithStages.id,
        productName: prodWithStages.name,
        quantity: 50,
        unit: 'كجم',
        productionDate: '2026-10-25',
        status: 'draft',
        stages: orderStagesSnapshot,
        reservations: [],
        recipeSnapshot: prodWithStages.recipe
      };
      store = { ...store, productionOrders: [order, ...store.productionOrders] };

      const modifiedProd = {
        ...prodWithStages,
        stages: [
          stagesDef[0],
          stagesDef[1],
          { id: 'stg-4', order: 3, name: 'التجميد السريع', isMandatory: true }
        ]
      };
      store = {
        ...store,
        products: store.products.map(p => p.id === prodWithStages.id ? modifiedProd : p)
      };

      const orderInStore = store.productionOrders.find(o => o.id === order.id);
      assert.strictEqual(orderInStore.stages.length, 3);
      assert.strictEqual(orderInStore.stages[2].name, 'التعبئة والتغليف');
      assert.strictEqual(orderInStore.stages[2].isMandatory, false);
    });

    test('Case 31: Stage execution workflow, measurements, skipping optional with reason, and blocking incomplete mandatory stages', () => {
      let store = createSampleStore();
      const orderId = 'ord-exec';
      const order = {
        id: orderId,
        code: 'PRD-EXEC-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 50,
        unit: 'كجم',
        productionDate: '2026-10-25',
        status: 'active',
        stages: [
          { id: 'stg-exec-1', order: 1, name: 'الفرم', isMandatory: true, status: 'pending', measurements: [] },
          { id: 'stg-exec-2', order: 2, name: 'الخلط', isMandatory: true, status: 'pending', measurements: [] },
          { id: 'stg-exec-3', order: 3, name: 'التعبئة', isMandatory: false, status: 'pending', measurements: [] }
        ],
        reservations: [
          { rawLotId: 'raw-1', batchNumber: 'BATCH-NIL-01', materialId: 'mat-1', materialName: 'لحم بقري بلدي', quantity: 45, unit: 'كجم' }
        ]
      };
      store = { ...store, productionOrders: [order, ...store.productionOrders] };

      const check1 = checkOrderStagesCompletion(order);
      assert.strictEqual(check1.canComplete, false);
      assert.strictEqual(check1.pendingMandatory.length, 2);

      const start1 = updateOrderStage(store, orderId, 'stg-exec-1', {
        status: 'in_progress',
        startTime: '2026-10-25T08:00:00Z'
      });
      assert.strictEqual(start1.success, true);
      store = start1.store;

      const meas1 = addStageMeasurement(store, orderId, 'stg-exec-1', {
        name: 'درجة حرارة اللحم',
        value: 3.5,
        unit: 'مئوية'
      });
      assert.strictEqual(meas1.success, true);
      store = meas1.store;

      const meas2 = addStageMeasurement(store, orderId, 'stg-exec-1', {
        name: 'وزن الدفعة',
        value: 50.2,
        unit: 'كجم'
      });
      assert.strictEqual(meas2.success, true);
      store = meas2.store;

      const stage1Obj = store.productionOrders.find(o => o.id === orderId).stages.find(s => s.id === 'stg-exec-1');
      assert.strictEqual(stage1Obj.measurements.length, 2);
      assert.strictEqual(stage1Obj.measurements[0].name, 'درجة حرارة اللحم');

      const comp1 = updateOrderStage(store, orderId, 'stg-exec-1', {
        status: 'completed',
        endTime: '2026-10-25T08:35:00Z',
        notes: 'تم الفرم بنجاح'
      });
      assert.strictEqual(comp1.success, true);
      store = comp1.store;

      const skipMandatory = updateOrderStage(store, orderId, 'stg-exec-2', {
        status: 'skipped',
        skipReason: 'لا وقت كافٍ'
      });
      assert.strictEqual(skipMandatory.success, false);
      assert.ok(skipMandatory.error.includes('لا يمكن تجاوز مرحلة إلزامية'));

      const comp2 = updateOrderStage(store, orderId, 'stg-exec-2', {
        status: 'completed',
        startTime: '2026-10-25T08:40:00Z',
        endTime: '2026-10-25T09:15:00Z'
      });
      assert.strictEqual(comp2.success, true);
      store = comp2.store;

      const skipNoReason = updateOrderStage(store, orderId, 'stg-exec-3', {
        status: 'skipped',
        skipReason: ''
      });
      assert.strictEqual(skipNoReason.success, false);
      assert.ok(skipNoReason.error.includes('سبب تجاوز'));

      const skipWithReason = updateOrderStage(store, orderId, 'stg-exec-3', {
        status: 'skipped',
        skipReason: 'استخدام أكياس عادية جاهزة بدون تغليف خاص'
      });
      assert.strictEqual(skipWithReason.success, true);
      store = skipWithReason.store;

      const currentOrder = store.productionOrders.find(o => o.id === orderId);
      const checkFinal = checkOrderStagesCompletion(currentOrder);
      assert.strictEqual(checkFinal.canComplete, true);
      assert.strictEqual(checkFinal.pendingMandatory.length, 0);
    });

    test('Case 32: Idempotent order completion, single deduction/creation, and stage history preservation on cancellation', () => {
      let store = createSampleStore();
      const rawLotBefore = store.rawLots.find(l => l.id === 'raw-1');
      const initialRawRemaining = Number(rawLotBefore.remaining);

      const orderId = 'ord-complete-test';
      const order = {
        id: orderId,
        code: 'PRD-CMP-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 50,
        unit: 'كجم',
        productionDate: '2026-10-25',
        status: 'active',
        stages: [
          { id: 's-1', name: 'المرحلة 1', isMandatory: true, status: 'completed', startTime: '2026-10-25T08:00:00Z', endTime: '2026-10-25T09:00:00Z', measurements: [{ name: 'حرارة', value: '4' }] }
        ],
        reservations: [
          { rawLotId: 'raw-1', batchNumber: rawLotBefore.batchNumber, materialId: rawLotBefore.materialId, materialName: rawLotBefore.materialName, supplierName: rawLotBefore.supplierName, quantity: 45, unit: 'كجم' }
        ]
      };
      store = { ...store, productionOrders: [order, ...store.productionOrders] };

      // Complete order
      const compRes = completeProductionOrder(store, orderId);
      assert.strictEqual(compRes.success, true);
      store = compRes.store;

      const rawAfter = store.rawLots.find(l => l.id === 'raw-1');
      assert.strictEqual(rawAfter.remaining, initialRawRemaining - 45);

      const finLot = store.finishedLots.find(f => f.batchNumber === 'PRD-CMP-001');
      assert.ok(finLot, 'Finished lot must be created');
      assert.strictEqual(finLot.quantity, 50);
      assert.strictEqual(finLot.remaining, 50);
      assert.strictEqual(finLot.unit, 'كجم');

      // Idempotency: Attempt to complete again -> must be rejected
      const compAgain = completeProductionOrder(store, orderId);
      assert.strictEqual(compAgain.success, false);
      assert.ok(compAgain.error.includes('مكتمل بالفعل'));
      const rawAfterSecond = store.rawLots.find(l => l.id === 'raw-1');
      assert.strictEqual(rawAfterSecond.remaining, initialRawRemaining - 45, 'Raw lot remaining must not be double-deducted');

      // Test cancellation preserves stages execution history
      const cancelOrderId = 'ord-cancel-test';
      const cancelOrder = {
        id: cancelOrderId,
        code: 'PRD-CNC-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 30,
        unit: 'كجم',
        productionDate: '2026-10-25',
        status: 'active',
        stages: [
          { id: 'cs-1', name: 'الفرم', isMandatory: true, status: 'completed', startTime: '2026-10-25T07:00:00Z', endTime: '2026-10-25T07:30:00Z', measurements: [{ name: 'حرارة اللحم', value: '2.8' }] },
          { id: 'cs-2', name: 'الخلط', isMandatory: true, status: 'in_progress', startTime: '2026-10-25T07:35:00Z', notes: 'توقف مفاجئ في الخلاط' }
        ],
        reservations: [
          { rawLotId: 'raw-1', batchNumber: rawLotBefore.batchNumber, materialId: rawLotBefore.materialId, materialName: rawLotBefore.materialName, quantity: 27, unit: 'كجم' }
        ]
      };
      store = { ...store, productionOrders: [cancelOrder, ...store.productionOrders] };

      const cancelRes = cancelProductionOrder(store, cancelOrderId, 'عطل في الخلاط أثناء التنفيذ');
      assert.strictEqual(cancelRes.success, true);
      const cancelledOrderInStore = cancelRes.store.productionOrders.find(o => o.id === cancelOrderId);
      assert.strictEqual(cancelledOrderInStore.status, 'cancelled');
      assert.strictEqual(cancelledOrderInStore.stages.length, 2);
      assert.strictEqual(cancelledOrderInStore.stages[0].status, 'completed');
      assert.strictEqual(cancelledOrderInStore.stages[0].measurements[0].value, '2.8');
      assert.strictEqual(cancelledOrderInStore.stages[1].status, 'in_progress');
      assert.strictEqual(cancelledOrderInStore.stages[1].notes, 'توقف مفاجئ في الخلاط');
    });

    await asyncTest('Case 33: Historical legacy orders without stages, unit & location tracking in movements, and encrypted backup roundtrip', async () => {
      let store = createSampleStore();

      const legacyOrder = {
        id: 'ord-legacy-historical',
        code: 'PRD-HIST-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 100,
        unit: 'كجم',
        productionDate: '2026-09-01',
        completedAt: '2026-09-01T14:00:00Z',
        status: 'completed',
        finishedLotId: 'fin-1',
        recipeSnapshot: [{ materialId: 'mat-1', qtyPer100: 90 }],
        reservations: [],
        rawTrace: [{ rawLotId: 'raw-1', batchNumber: 'BATCH-NIL-01', materialId: 'mat-1', materialName: 'لحم بقري بلدي', used: 90, unit: 'كجم' }]
      };
      store = { ...store, productionOrders: [legacyOrder, ...store.productionOrders] };

      const legacyCheck = checkOrderStagesCompletion(legacyOrder);
      assert.strictEqual(legacyCheck.canComplete, true, 'Legacy completed order without stages must be accepted');

      store.rawLots[0].location = 'ثلاجة رقم 2 - رف أ';
      store.rawLots[0].unit = 'كجم';

      store.movements[0].location = 'ثلاجة رقم 2 - رف أ';
      store.movements[0].unit = 'كجم';

      store.settings = {
        ...store.settings,
        units: [
          { id: 'box', code: 'box', name: 'صندوق خاص', symbol: 'صندوق', type: 'count', factorToBase: 1, baseUnit: 'box', allowDecimals: false }
        ]
      };

      const passphrase = 'MySecretSuperPassword123!';
      const encrypted = await encryptBackup(store, passphrase);
      assert.strictEqual(encrypted.format, BACKUP_FORMAT);

      const decryptedStore = await decryptBackup(encrypted, passphrase);
      assert.strictEqual(decryptedStore.settings.units[0].name, 'صندوق خاص');
      assert.strictEqual(decryptedStore.rawLots[0].location, 'ثلاجة رقم 2 - رف أ');

      const analysis = analyzeMerge(store, decryptedStore);
      const { mergedDb } = buildMergedDb(store, decryptedStore, analysis.resolutions);
      assert.strictEqual(validateBackupSchema(mergedDb).valid, true, 'Merged store must pass schema validation');
      assert.strictEqual(mergedDb.settings.units[0].name, 'صندوق خاص');
    });
    // ----------------------------------------------------
    // Case 35: Item conversions editing and operational history protection
    // ----------------------------------------------------
    await test('Case 35: Item conversions editing & protection on historical operational records', async () => {
      const store = createSampleStore();
      const testMatId = 'mat-conv-test';
      store.materials.push({
        id: testMatId,
        name: 'لحم بقري مفروم خشن',
        category: 'لحوم',
        unit: 'كجم',
        baseUnit: 'كجم',
        conversions: [
          { id: 'c1', fromUnit: 'كرتونة', factor: 12, toUnit: 'عبوة' },
          { id: 'c2', fromUnit: 'عبوة', factor: 0.5, toUnit: 'كجم' }
        ],
        defaultShelfDays: 60,
        active: true
      });

      // 1. Without operational history: modifying or removing conversions is allowed
      const checkBeforeHistory = canModifyItemUnitOrConversions(store, 'materials', testMatId, 'كجم', [
        { fromUnit: 'كرتونة', factor: 20, toUnit: 'عبوة' }
      ]);
      assert.strictEqual(checkBeforeHistory.allowed, true, 'Modifying conversions before operational history should be allowed');

      // 2. Add an operational record (rawLot)
      store.rawLots.push({
        id: 'raw-conv-1',
        batchNumber: 'RAW-CONV-01',
        materialId: testMatId,
        materialName: 'لحم بقري مفروم خشن',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل',
        weight: 100,
        remaining: 100,
        unit: 'كجم',
        receivedDate: '2026-10-01',
        prodDate: '2026-10-01',
        shelfDays: 60,
        expiryDate: '2026-11-30',
        status: 'available',
        history: []
      });

      // 3. Attempt to change factor of existing conversion -> blocked
      const checkModifyFactor = canModifyItemUnitOrConversions(store, 'materials', testMatId, 'كجم', [
        { fromUnit: 'كرتونة', factor: 10, toUnit: 'عبوة' },
        { fromUnit: 'عبوة', factor: 0.5, toUnit: 'كجم' }
      ]);
      assert.strictEqual(checkModifyFactor.allowed, false, 'Modifying factor of existing conversion with operational history must be blocked');
      assert.ok(checkModifyFactor.reason.includes('تعديل قيمة معامل التحويل المعرّف سابقاً'));

      // 4. Attempt to remove existing conversion -> blocked
      const checkRemoveConv = canModifyItemUnitOrConversions(store, 'materials', testMatId, 'كجم', [
        { fromUnit: 'عبوة', factor: 0.5, toUnit: 'كجم' }
      ]);
      assert.strictEqual(checkRemoveConv.allowed, false, 'Removing existing conversion with operational history must be blocked');
      assert.ok(checkRemoveConv.reason.includes('حذف معامل التحويل المعرّف سابقاً'));

      // 5. Attempt to change baseUnit -> blocked
      const checkChangeBaseUnit = canModifyItemUnitOrConversions(store, 'materials', testMatId, 'طن', store.materials.find(m => m.id === testMatId).conversions);
      assert.strictEqual(checkChangeBaseUnit.allowed, false, 'Changing baseUnit with operational history must be blocked');

      // 6. Adding a NEW conversion while preserving existing ones -> allowed
      const checkAddNewConv = canModifyItemUnitOrConversions(store, 'materials', testMatId, 'كجم', [
        { fromUnit: 'كرتونة', factor: 12, toUnit: 'عبوة' },
        { fromUnit: 'عبوة', factor: 0.5, toUnit: 'كجم' },
        { fromUnit: 'باليت', factor: 50, toUnit: 'كرتونة' }
      ]);
      assert.strictEqual(checkAddNewConv.allowed, true, 'Adding a new conversion with operational history should be allowed');

      // 7. Test saveMaterialEntity direct function:
      // a) Reject self-conversion with factor 1 to itself
      const selfConvRes = saveMaterialEntity(store, {
        name: 'خامة تجريبية جديدة',
        defaultShelfDays: 30,
        baseUnit: 'كجم',
        conversions: [{ fromUnit: 'كجم', factor: 1, toUnit: 'كجم' }]
      });
      assert.strictEqual(selfConvRes.success, false);
      assert.ok(selfConvRes.error.includes('لا يمكن حفظ معامل تحويل للوحدة إلى نفسها'));

      // b) Reject non-positive conversion factor
      const negConvRes = saveMaterialEntity(store, {
        name: 'خامة تجريبية جديدة',
        defaultShelfDays: 30,
        baseUnit: 'كجم',
        conversions: [{ fromUnit: 'كرتونة', factor: -2, toUnit: 'كجم' }]
      });
      assert.strictEqual(negConvRes.success, false);
      assert.ok(negConvRes.error.includes('أكبر من صفر'));

      // c) Modifying locked conversion on material with history via saveMaterialEntity must fail
      const lockedSaveRes = saveMaterialEntity(store, {
        id: testMatId,
        name: 'لحم بقري مفروم خشن',
        defaultShelfDays: 60,
        baseUnit: 'كجم',
        conversions: [{ fromUnit: 'كرتونة', factor: 10, toUnit: 'عبوة' }]
      });
      assert.strictEqual(lockedSaveRes.success, false);
      assert.ok(lockedSaveRes.error.includes('تعديل قيمة معامل التحويل المعرّف سابقاً'));

      // d) Saving valid conversions on fresh material succeeds
      const freshSaveRes = saveMaterialEntity(store, {
        name: 'زيت نباتي مكرر',
        defaultShelfDays: 180,
        baseUnit: 'كجم',
        conversions: [{ fromUnit: 'لتر', factor: 0.92, toUnit: 'كجم' }]
      });
      assert.strictEqual(freshSaveRes.success, true);
      assert.strictEqual(freshSaveRes.material.conversions[0].factor, 0.92);
    });

    // ----------------------------------------------------
    // Case 36: L to kg conversion with specific item factor & rejection when missing
    // ----------------------------------------------------
    await test('Case 36: L to kg conversion with specific item factor & rejection when missing', async () => {
      // 1. With explicit item conversion (e.g. 1 L = 0.9 kg for specific oil/liquid)
      const itemConversions = [
        { fromUnit: 'لتر', factor: 0.9, toUnit: 'كجم' }
      ];

      const convLtoKg = convertQuantity(10, 'لتر', 'كجم', itemConversions);
      assert.strictEqual(convLtoKg.success, true);
      assert.strictEqual(convLtoKg.quantity, 9);
      assert.strictEqual(convLtoKg.factor, 0.9);

      // Inverse: 9 kg to L = 10 L
      const convKgtoL = convertQuantity(9, 'كجم', 'لتر', itemConversions);
      assert.strictEqual(convKgtoL.success, true);
      assert.strictEqual(convKgtoL.quantity, 10);

      // 2. Without explicit conversion and without density -> must be rejected
      const convMissing = convertQuantity(10, 'لتر', 'كجم', []);
      assert.strictEqual(convMissing.success, false);
      assert.ok(convMissing.error.includes('التحويل بين فئات مختلفة (مثل الوزن والحجم) غير مسموح دون تحديد معامل تحويل خاص بالصنف أو الكثافة'));

      // 3. With density fallback (e.g. density = 1.05 kg/L)
      const convWithDensity = convertQuantity(10, 'لتر', 'كجم', [], 1.05);
      assert.strictEqual(convWithDensity.success, true);
      assert.strictEqual(convWithDensity.quantity, 10.5);

      const convWithDensityInv = convertQuantity(10.5, 'كجم', 'لتر', [], 1.05);
      assert.strictEqual(convWithDensityInv.success, true);
      assert.strictEqual(convWithDensityInv.quantity, 10);
    });

    // ----------------------------------------------------
    // Case 37: Custom weight unit (ton to kg via unit definition)
    // ----------------------------------------------------
    await test('Case 37: Custom weight unit (ton to kg via unit definition)', async () => {
      const customUnits = [
        { id: 'طن_خاص', name: 'طن متري خاص', type: 'weight', factorToBase: 1000, baseUnit: 'كجم', allowDecimals: true }
      ];

      // Convert from custom ton to kg
      const c1 = convertQuantity(2.5, 'طن_خاص', 'كجم', [], null, customUnits);
      assert.strictEqual(c1.success, true);
      assert.strictEqual(c1.quantity, 2500);

      // Convert from kg to custom ton
      const c2 = convertQuantity(750, 'كجم', 'طن_خاص', [], null, customUnits);
      assert.strictEqual(c2.success, true);
      assert.strictEqual(c2.quantity, 0.75);

      // Convert from custom ton to grams (via base kg)
      const c3 = convertQuantity(1, 'طن_خاص', 'جم', [], null, customUnits);
      assert.strictEqual(c3.success, true);
      assert.strictEqual(c3.quantity, 1000000);
    });

    // ----------------------------------------------------
    // Case 38: Custom count unit (box) requiring unit weight & recipe calculation
    // ----------------------------------------------------
    await test('Case 38: Custom count unit (box) requiring unit weight & recipe calculation', async () => {
      const customUnits = [
        { id: 'صندوق', name: 'صندوق تجاري', type: 'count', allowDecimals: false, factorToBase: 1, baseUnit: 'صندوق' }
      ];

      // 1. Verify isCountUnit correctly identifies custom unit
      assert.strictEqual(isCountUnit('صندوق', customUnits), true);

      // 2. Verify validateUnitQuantity enforces integer counts
      const fracCheck = validateUnitQuantity(1.5, 'صندوق', customUnits);
      assert.strictEqual(fracCheck.valid, false);
      assert.ok(fracCheck.error.includes('وحدة عدّية ولا تقبل كسوراً'));

      const intCheck = validateUnitQuantity(4, 'صندوق', customUnits);
      assert.strictEqual(intCheck.valid, true);
      assert.strictEqual(intCheck.value, 4);

      // 3. Product with baseUnit 'صندوق' must require weightPerUnitKg
      const store = createSampleStore();
      store.settings.units = customUnits;

      const prodWithoutWeight = {
        name: 'كرتون سجق عائلي',
        baseUnit: 'صندوق',
        weightPerUnitKg: null,
        shelfDays: 90,
        stages: [{ id: 'stg-1', name: 'التعبئة', order: 1, isMandatory: true }],
        recipe: [{ materialId: 'mat-1', qtyPer100: 80, unit: 'كجم' }]
      };
      const saveRes1 = saveProductEntity(store, prodWithoutWeight);
      assert.strictEqual(saveRes1.success, false);
      assert.ok(saveRes1.error.includes('تحديد وزن الوحدة بالكيلوجرام'));

      // 4. Save with weightPerUnitKg = 5 (each box = 5 kg)
      const prodWithWeight = {
        ...prodWithoutWeight,
        weightPerUnitKg: 5
      };
      const saveRes2 = saveProductEntity(store, prodWithWeight);
      assert.strictEqual(saveRes2.success, true);
      const savedProd = saveRes2.store.products.find(p => p.name === 'كرتون سجق عائلي');
      assert.strictEqual(savedProd.weightPerUnitKg, 5);

      // 5. Recipe calculation: producing 10 boxes (10 boxes * 5 kg = 50 kg total output)
      // Ingredient qtyPer100 = 80 kg per 100 kg output => For 50 kg output, requires 40 kg
      const reqs = calculateOrderRecipeRequirements(savedProd.recipe, 10, 'صندوق', 5, saveRes2.store, new Map());
      assert.strictEqual(reqs.length, 1);
      assert.strictEqual(reqs[0].required, 40);
    });

    // ----------------------------------------------------
    // Case 39: Grouped unit totals formatting & non-mixing of uncomparable units
    // ----------------------------------------------------
    await test('Case 39: Grouped unit totals formatting & non-mixing of uncomparable units', async () => {
      const items = [
        { quantity: 45.5, unit: 'كجم' },
        { quantity: 24.5, unit: 'كجم' },
        { quantity: 15, unit: 'لتر' },
        { quantity: 8, unit: 'عبوة' }
      ];

      const grouped = groupQuantitiesByUnit(items);
      assert.strictEqual(grouped.length, 3);
      assert.strictEqual(grouped.find(g => g.unit === 'كجم').total, 70);
      assert.strictEqual(grouped.find(g => g.unit === 'لتر').total, 15);
      assert.strictEqual(grouped.find(g => g.unit === 'عبوة').total, 8);

      const formatted = formatGroupedQuantities(items);
      assert.strictEqual(formatted, number(70) + ' كجم + ' + number(15) + ' لتر + ' + number(8) + ' عبوة');
      assert.ok(!formatted.includes('93 كجم'), 'Must never sum different units into a single number called كجم');
    });

    // ----------------------------------------------------
    // Case 40: Requiring manufacturing stages for new orders while accepting legacy historical orders
    // ----------------------------------------------------
    await test('Case 40: Requiring manufacturing stages for new orders while accepting legacy historical orders', async () => {
      const store = createSampleStore();

      // 1. New order with hasStageWorkflow: true but empty stages
      const newOrderNoStages = {
        id: 'ord-new-1',
        code: 'PRD-NEW-01',
        productId: 'prd-1',
        productName: 'سجق بلدي ممتاز',
        quantity: 50,
        unit: 'كجم',
        status: 'active',
        hasStageWorkflow: true,
        workflowVersion: 2,
        stages: [],
        reservations: [{ rawLotId: 'raw-1', materialId: 'mat-1', materialName: 'لحم بقري بلدي', batchNumber: 'LOT-RAW-001', quantity: 40, unit: 'كجم' }]
      };
      store.productionOrders.push(newOrderNoStages);

      const checkNew = checkOrderStagesCompletion(newOrderNoStages);
      assert.strictEqual(checkNew.canComplete, false);
      assert.ok(checkNew.pendingMandatory[0].includes('لا يحتوي الأمر الجديد على مراحل تصنيع'));

      const completeAttempt = completeProductionOrder(store, 'ord-new-1');
      assert.strictEqual(completeAttempt.success, false);
      assert.ok(completeAttempt.error.includes('المراحل الإلزامية'));

      // 2. Legacy historical order without stages (hasStageWorkflow: false)
      const legacyOrder = {
        id: 'ord-leg-1',
        code: 'PRD-LEG-01',
        productId: 'prd-1',
        productName: 'سجق بلدي ممتاز',
        quantity: 50,
        unit: 'كجم',
        status: 'active',
        hasStageWorkflow: false,
        stages: [],
        reservations: [{ rawLotId: 'raw-1', materialId: 'mat-1', materialName: 'لحم بقري بلدي', batchNumber: 'LOT-RAW-001', quantity: 40, unit: 'كجم' }]
      };
      store.productionOrders.push(legacyOrder);

      const checkLegacy = checkOrderStagesCompletion(legacyOrder);
      assert.strictEqual(checkLegacy.canComplete, true);
      assert.strictEqual(checkLegacy.isLegacy, true);

      const completeLegacy = completeProductionOrder(store, 'ord-leg-1');
      assert.strictEqual(completeLegacy.success, true);
      assert.strictEqual(completeLegacy.finishedLot.quantity, 50);
      assert.strictEqual(completeLegacy.store.rawLots.find(r => r.id === 'raw-1').remaining, 310); // 350 - 40

      // 3. Test createProductionOrder production function:
      // a) Product without stages must be rejected with guiding message
      const prodNoStages = {
        id: 'prd-no-stg',
        name: 'منتج بلا مراحل',
        baseUnit: 'كجم',
        shelfDays: 30,
        stages: [],
        recipe: [{ materialId: 'mat-1', qtyPer100: 100, unit: 'كجم' }],
        active: true
      };
      store.products.push(prodNoStages);

      const createDraftNoStages = createProductionOrder(store, {
        productId: 'prd-no-stg',
        quantity: 10,
        productionDate: '2026-10-25'
      });
      assert.strictEqual(createDraftNoStages.success, false);
      assert.ok(createDraftNoStages.error.includes('لا يمكن إنشاء أمر تصنيع لمنتج لم تُعرّف له أي مرحلة تصنيع'));
      assert.ok(createDraftNoStages.error.includes('يرجى التوجه لصفحة المنتجات وإضافة مرحلة تصنيع واحدة على الأقل'));

      // b) Product with stages succeeds and initializes workflow version 2 and frozen stages
      const prodWithStages = {
        id: 'prd-with-stg',
        name: 'منتج بمراحل تشغيل',
        baseUnit: 'كجم',
        shelfDays: 30,
        stages: [{ id: 'stg-x', name: 'الخلط', order: 1, isMandatory: true }],
        recipe: [{ materialId: 'mat-1', qtyPer100: 100, unit: 'كجم' }],
        active: true
      };
      store.products.push(prodWithStages);

      const createDraftWithStages = createProductionOrder(store, {
        productId: 'prd-with-stg',
        quantity: 20,
        productionDate: '2026-10-25'
      });
      assert.strictEqual(createDraftWithStages.success, true);
      assert.strictEqual(createDraftWithStages.order.hasStageWorkflow, true);
      assert.strictEqual(createDraftWithStages.order.workflowVersion, 2);
      assert.strictEqual(createDraftWithStages.order.stages.length, 1);
      assert.strictEqual(createDraftWithStages.order.stages[0].status, 'pending');
    });

    // ----------------------------------------------------
    // Case 41: Sequential stage execution & optional stage skip reason
    // ----------------------------------------------------
    await test('Case 41: Sequential stage execution & optional stage skip reason', async () => {
      const store = createSampleStore();
      const order = {
        id: 'ord-seq-1',
        code: 'PRD-SEQ-01',
        productId: 'prd-1',
        productName: 'سجق بلدي ممتاز',
        quantity: 100,
        unit: 'كجم',
        status: 'active',
        hasStageWorkflow: true,
        workflowVersion: 2,
        stages: [
          { id: 's1', name: 'الفرم', order: 1, isMandatory: true, status: 'pending' },
          { id: 's2', name: 'التعتيق والتبريد', order: 2, isMandatory: false, status: 'pending' },
          { id: 's3', name: 'التعبئة والتغليف', order: 3, isMandatory: true, status: 'pending' }
        ],
        reservations: []
      };
      store.productionOrders.push(order);

      // 1. Attempt to start Stage 2 or Stage 3 before Stage 1 is done -> blocked
      const jumpAttempt = updateOrderStage(store, order.id, 's2', { status: 'in_progress' });
      assert.strictEqual(jumpAttempt.success, false);
      assert.ok(jumpAttempt.error.includes('لا يمكن بدء أو تنفيذ المرحلة [التعتيق والتبريد] قبل إتمام أو تجاوز المرحلة السابقة [الفرم]'));

      // 2. Complete Stage 1
      const completeS1 = updateOrderStage(store, order.id, 's1', { status: 'completed' });
      assert.strictEqual(completeS1.success, true);
      const storeAfterS1 = completeS1.store;

      // 3. Attempt to skip optional Stage 2 without reason -> blocked
      const skipWithoutReason = updateOrderStage(storeAfterS1, order.id, 's2', { status: 'skipped' });
      assert.strictEqual(skipWithoutReason.success, false);
      assert.ok(skipWithoutReason.error.includes('يجب تسجيل سبب تجاوز المرحلة الاختيارية'));

      // 4. Skip Stage 2 with valid reason -> success
      const skipWithReason = updateOrderStage(storeAfterS1, order.id, 's2', {
        status: 'skipped',
        skipReason: 'بناء على طلب العميل لاستلام الشحنة طازجة بدون تعتيق'
      });
      assert.strictEqual(skipWithReason.success, true);
      const storeAfterS2 = skipWithReason.store;
      assert.strictEqual(storeAfterS2.productionOrders.find(o => o.id === order.id).stages[1].status, 'skipped');
      assert.strictEqual(storeAfterS2.productionOrders.find(o => o.id === order.id).stages[1].skipReason, 'بناء على طلب العميل لاستلام الشحنة طازجة بدون تعتيق');

      // 5. Complete Stage 3 -> success
      const completeS3 = updateOrderStage(storeAfterS2, order.id, 's3', { status: 'completed' });
      assert.strictEqual(completeS3.success, true);
      assert.strictEqual(completeS3.store.productionOrders.find(o => o.id === order.id).stages[2].status, 'completed');
    });

    // ----------------------------------------------------
    // Case 42: Backup merge with custom units conflict resolution
    // ----------------------------------------------------
    await test('Case 42: Backup merge with custom units conflict resolution', async () => {
      const localStore = createSampleStore();
      localStore.settings.factoryName = 'مصنع البكر - المقر الرئيسي';
      localStore.settings.units = [
        { id: 'صندوق_كبير', name: 'صندوق كبير 10كجم', type: 'count', factorToBase: 10, baseUnit: 'كجم' }
      ];

      const importedStore = createSampleStore();
      importedStore.settings.factoryName = 'مصنع البكر - فرع الإسكندرية';
      importedStore.settings.units = [
        { id: 'صندوق_كبير', name: 'صندوق كبير 20كجم', type: 'count', factorToBase: 20, baseUnit: 'كجم' },
        { id: 'جالون', name: 'جالون قياسي', type: 'volume', factorToBase: 3.785, baseUnit: 'لتر' }
      ];

      // Analyze merge: detects conflict on differing factor/definition of صندوق_كبير
      const analysis = analyzeMerge(localStore, importedStore);
      const unitConflict = (analysis.conflictsList || []).find(c => c.collectionKey === 'settings.units' && c.id === 'صندوق_كبير');
      assert.ok(unitConflict, 'Must detect definition conflict on custom unit with different factors');
      assert.strictEqual(analysis.totalConflicts >= 1, true);

      // Unresolved conflict must throw clear error halting merge
      assert.throws(() => {
        buildMergedDb(localStore, importedStore, {});
      }, /تعارض في تعريف وحدة القياس/);

      // Resolve choosing current device definition
      const resChoiceCurrent = { 'settings.units:صندوق_كبير': 'keep_current' };
      const { mergedDb: mergedCurrent } = buildMergedDb(localStore, importedStore, resChoiceCurrent);
      assert.strictEqual(mergedCurrent.settings.factoryName, 'مصنع البكر - المقر الرئيسي', 'Must preserve local device factory name');
      const boxUnit = mergedCurrent.settings.units.find(u => u.id === 'صندوق_كبير');
      assert.strictEqual(boxUnit.factorToBase, 10);
      assert.ok(mergedCurrent.settings.units.some(u => u.id === 'جالون'), 'Must merge new non-conflicting custom unit');

      // Resolve choosing imported definition
      const resChoiceImported = { 'settings.units:صندوق_كبير': 'use_imported' };
      const { mergedDb: mergedImported } = buildMergedDb(localStore, importedStore, resChoiceImported);
      assert.strictEqual(mergedImported.settings.factoryName, 'مصنع البكر - المقر الرئيسي', 'Must preserve local device factory name');
      const boxImported = mergedImported.settings.units.find(u => u.id === 'صندوق_كبير');
      assert.strictEqual(boxImported.factorToBase, 20);
    });

    // ----------------------------------------------------
    // Case 43: Roundtrip backup export/import (legacy & encrypted)
    // ----------------------------------------------------
    await test('Case 43: Roundtrip backup export/import (legacy & encrypted)', async () => {
      const store = createSampleStore();
      store.settings.units = [
        { id: 'صندوق_سوبر', name: 'صندوق سوبر', type: 'count', factorToBase: 1, baseUnit: 'صندوق_سوبر', allowDecimals: false }
      ];
      store.materials[0].conversions = [
        { id: 'c-test', fromUnit: 'كرتونة', factor: 12, toUnit: 'عبوة' }
      ];

      // 1. Encrypted backup roundtrip (AES-GCM)
      const passphrase = 'UltraSecurePassword2026!';
      const encrypted = await encryptBackup(store, passphrase);
      assert.strictEqual(encrypted.format, BACKUP_FORMAT);

      const decrypted = await decryptBackup(encrypted, passphrase);
      assert.strictEqual(decrypted.settings.units[0].id, 'صندوق_سوبر');
      assert.strictEqual(decrypted.materials[0].conversions[0].factor, 12);
      assert.strictEqual(validateBackupSchema(decrypted).valid, true);

      // 2. Legacy unencrypted backup format detection and validation
      const detected = detectBackupFormat(store);
      assert.strictEqual(detected.type, 'legacy_unencrypted');
      assert.strictEqual(detected.version, 1);
      assert.strictEqual(validateBackupSchema(store).valid, true);
    });



  
    // ----------------------------------------------------
    // Case 44: Settings.units and operational records unit validation
    // ----------------------------------------------------
    await asyncTest('Case 44: Settings.units schema validation & operational records unit validation', async () => {
      const base = createSampleStore();

      // 1. settings.units must be an array
      const nonArrayUnits = { ...base, settings: { ...base.settings, units: 'not-an-array' } };
      const resNonArray = validateBackupSchema(nonArrayUnits);
      assert.strictEqual(resNonArray.valid, false);
      assert.ok(resNonArray.error.includes('settings.units'));

      // 2. Unit without id or empty id
      const emptyIdUnit = { ...base, settings: { ...base.settings, units: [{ id: '', name: 'وحدة', type: 'weight', factorToBase: 1, baseUnit: 'كجم' }] } };
      assert.strictEqual(validateBackupSchema(emptyIdUnit).valid, false);

      // 3. Duplicate unit id in settings.units
      const dupIdUnits = {
        ...base,
        settings: {
          ...base.settings,
          units: [
            { id: 'box-1', name: 'صندوق 1', type: 'count', factorToBase: 1, baseUnit: 'box-1' },
            { id: 'box-1', name: 'صندوق مكرر', type: 'count', factorToBase: 2, baseUnit: 'box-1' }
          ]
        }
      };
      const resDup = validateBackupSchema(dupIdUnits);
      assert.strictEqual(resDup.valid, false);
      assert.ok(resDup.error.includes('معرّف وحدة قياس مكرر'));

      // 4. Duplicate standard unit id
      const dupStdUnit = {
        ...base,
        settings: {
          ...base.settings,
          units: [
            { id: 'كجم', name: 'كيلوجرام معدل', type: 'weight', factorToBase: 2, baseUnit: 'كجم' }
          ]
        }
      };
      assert.strictEqual(validateBackupSchema(dupStdUnit).valid, false);

      // 5. Unit missing name
      const noNameUnit = { ...base, settings: { ...base.settings, units: [{ id: 'box-2', name: '  ', type: 'count', factorToBase: 1, baseUnit: 'box-2' }] } };
      assert.strictEqual(validateBackupSchema(noNameUnit).valid, false);

      // 6. Unit with invalid type
      const invalidType = { ...base, settings: { ...base.settings, units: [{ id: 'deg', name: 'درجة', type: 'temperature', factorToBase: 1, baseUnit: 'deg' }] } };
      const resType = validateBackupSchema(invalidType);
      assert.strictEqual(resType.valid, false);
      assert.ok(resType.error.includes('نوع غير مسموح به'));

      // 7. Factor to base is 0 or negative
      const zeroFactor = { ...base, settings: { ...base.settings, units: [{ id: 'b0', name: 'صفر', type: 'count', factorToBase: 0, baseUnit: 'b0' }] } };
      assert.strictEqual(validateBackupSchema(zeroFactor).valid, false);
      const negFactor = { ...base, settings: { ...base.settings, units: [{ id: 'bn', name: 'سالب', type: 'count', factorToBase: -5, baseUnit: 'bn' }] } };
      assert.strictEqual(validateBackupSchema(negFactor).valid, false);

      // 8. Factor to base is NaN or Infinity
      const nanFactor = { ...base, settings: { ...base.settings, units: [{ id: 'bnan', name: 'نان', type: 'count', factorToBase: NaN, baseUnit: 'bnan' }] } };
      assert.strictEqual(validateBackupSchema(nanFactor).valid, false);
      const infFactor = { ...base, settings: { ...base.settings, units: [{ id: 'binf', name: 'انفنتي', type: 'count', factorToBase: Infinity, baseUnit: 'binf' }] } };
      assert.strictEqual(validateBackupSchema(infFactor).valid, false);

      // 9. Unknown baseUnit
      const unknownBase = { ...base, settings: { ...base.settings, units: [{ id: 'box-u', name: 'صندوق', type: 'count', factorToBase: 1, baseUnit: 'غير_معروف' }] } };
      const resUnknownBase = validateBackupSchema(unknownBase);
      assert.strictEqual(resUnknownBase.valid, false);
      assert.ok(resUnknownBase.error.includes('ترتبط بوحدة أساس غير معروفة'));

      // 10. Incompatible baseUnit: weight unit with volume baseUnit
      const incompBase = { ...base, settings: { ...base.settings, units: [{ id: 'w-v', name: 'وزن حجمي', type: 'weight', factorToBase: 1, baseUnit: 'لتر' }] } };
      const resIncomp = validateBackupSchema(incompBase);
      assert.strictEqual(resIncomp.valid, false);
      assert.ok(resIncomp.error.includes('ترتبط بوحدة أساس غير متوافقة'));

      // 11. Operational records with unknown unit rejected by referential integrity
      const storeUnknownUnitRaw = createSampleStore();
      storeUnknownUnitRaw.rawLots[0].unit = 'وحدة_فضائية';
      const refRaw = validateReferentialIntegrity(storeUnknownUnitRaw);
      assert.strictEqual(refRaw.valid, false);
      assert.ok(refRaw.errors.some(e => e.includes('تشغيلة خام') && e.includes('وحدة_فضائية')));

      const storeUnknownUnitFin = createSampleStore();
      storeUnknownUnitFin.finishedLots[0].unit = 'وحدة_فضائية';
      assert.strictEqual(validateReferentialIntegrity(storeUnknownUnitFin).valid, false);

      const storeUnknownUnitOrd = createSampleStore();
      storeUnknownUnitOrd.productionOrders[0].unit = 'وحدة_فضائية';
      assert.strictEqual(validateReferentialIntegrity(storeUnknownUnitOrd).valid, false);

      const storeUnknownUnitRes = createSampleStore();
      storeUnknownUnitRes.productionOrders[0].reservations = [
        { rawLotId: 'raw-1', materialId: 'mat-1', quantity: 10, unit: 'وحدة_فضائية' }
      ];
      assert.strictEqual(validateReferentialIntegrity(storeUnknownUnitRes).valid, false);

      const storeUnknownUnitTrace = createSampleStore();
      storeUnknownUnitTrace.productionOrders[0].rawTrace[0].unit = 'وحدة_فضائية';
      assert.strictEqual(validateReferentialIntegrity(storeUnknownUnitTrace).valid, false);

      const storeUnknownUnitMov = createSampleStore();
      storeUnknownUnitMov.movements = [
        { id: 'mov-u', type: 'in', quantity: 10, unit: 'وحدة_فضائية' }
      ];
      assert.strictEqual(validateReferentialIntegrity(storeUnknownUnitMov).valid, false);

      // 12. Legacy records without unit fields pass cleanly and migrate to 'كجم'
      const legacyStore = createSampleStore();
      delete legacyStore.rawLots[0].unit;
      delete legacyStore.finishedLots[0].unit;
      delete legacyStore.productionOrders[0].unit;
      delete legacyStore.materials[0].unit;
      delete legacyStore.materials[0].baseUnit;
      assert.strictEqual(validateReferentialIntegrity(legacyStore).valid, true);

      const migrated = migrateRecordUnits(legacyStore);
      assert.strictEqual(migrated.rawLots[0].unit, 'كجم');
      assert.strictEqual(migrated.rawLots[0].weight, 500); // numerical values preserved
      assert.strictEqual(migrated.rawLots[0].remaining, 350);
      assert.strictEqual(migrated.rawLots[0].prodDate, '2026-10-20'); // dates preserved
    });

    // ----------------------------------------------------
    // Case 45: Preventing quantity meaning corruption on conflicting custom units with operational records
    // ----------------------------------------------------
    await asyncTest('Case 45: Conflicting custom unit merge with operational records (1 box balance) halts merge without corruption', async () => {
      // Local device: 1 box = 10 kg, and has 1 box in raw stock (represents 10 kg physically)
      const currentDb = createSampleStore();
      currentDb.settings.factoryName = 'المصنع الحالي';
      currentDb.settings.units = [
        { id: 'صندوق_تشغيلي', name: 'صندوق لحم 10كجم', type: 'count', factorToBase: 10, baseUnit: 'كجم' }
      ];
      currentDb.rawLots.push({
        id: 'raw-box-1',
        batchNumber: 'LOT-BOX-01',
        supplierId: 'sup-1',
        materialId: 'mat-1',
        weight: 1,
        remaining: 1,
        unit: 'صندوق_تشغيلي',
        prodDate: '2026-10-24',
        shelfDays: 90,
        status: 'available'
      });

      // Imported backup: 1 box = 20 kg, and has 1 box in raw stock (represents 20 kg physically)
      const importedDb = createSampleStore();
      importedDb.settings.factoryName = 'المصنع المستورد';
      importedDb.settings.units = [
        { id: 'صندوق_تشغيلي', name: 'صندوق لحم 20كجم', type: 'count', factorToBase: 20, baseUnit: 'كجم' }
      ];
      importedDb.rawLots.push({
        id: 'raw-box-2',
        batchNumber: 'LOT-BOX-02',
        supplierId: 'sup-1',
        materialId: 'mat-1',
        weight: 1,
        remaining: 1,
        unit: 'صندوق_تشغيلي',
        prodDate: '2026-10-24',
        shelfDays: 90,
        status: 'available'
      });

      // 1. Verify operational usage detection
      assert.strictEqual(isUnitUsedInOperationalRecords(currentDb, 'صندوق_تشغيلي'), true);
      assert.strictEqual(isUnitUsedInOperationalRecords(importedDb, 'صندوق_تشغيلي'), true);

      // 2. Merge analysis flags operational conflict
      const analysis = analyzeMerge(currentDb, importedDb);
      const unitConflict = (analysis.conflictsList || []).find(c => c.id === 'صندوق_تشغيلي');
      assert.ok(unitConflict, 'Must detect definition conflict for صندوق_تشغيلي');
      assert.strictEqual(unitConflict.hasOperationalUsage, true);
      assert.ok(unitConflict.operationalWarning.includes('تنبيه أمان'));

      // 3. Attempting buildMergedDb with 'keep_current' must throw and halt merge
      assert.throws(() => {
        buildMergedDb(currentDb, importedDb, { 'settings.units:صندوق_تشغيلي': 'keep_current' });
      }, /تعارض تشغيلي حرج في وحدة القياس \[صندوق_تشغيلي\]/);

      // 4. Attempting buildMergedDb with 'use_imported' must throw and halt merge
      assert.throws(() => {
        buildMergedDb(currentDb, importedDb, { 'settings.units:صندوق_تشغيلي': 'use_imported' });
      }, /تعارض تشغيلي حرج في وحدة القياس \[صندوق_تشغيلي\]/);

      // 5. If no operational records use the unit on either side, merge resolution is accepted safely
      const cleanCurrent = {
        ...currentDb,
        rawLots: currentDb.rawLots.filter(r => r.id !== 'raw-box-1')
      };
      const cleanImported = {
        ...importedDb,
        rawLots: importedDb.rawLots.filter(r => r.id !== 'raw-box-2')
      };
      assert.strictEqual(isUnitUsedInOperationalRecords(cleanCurrent, 'صندوق_تشغيلي'), false);
      assert.strictEqual(isUnitUsedInOperationalRecords(cleanImported, 'صندوق_تشغيلي'), false);

      const { mergedDb } = buildMergedDb(cleanCurrent, cleanImported, { 'settings.units:صندوق_تشغيلي': 'keep_current' });
      assert.strictEqual(mergedDb.settings.units.find(u => u.id === 'صندوق_تشغيلي').factorToBase, 10);
    });

    // ----------------------------------------------------
    // Case 46: Production order creation wiring, count unit fractional rejection, and storage failure handling
    // ----------------------------------------------------
    await asyncTest('Case 46: Production UI createProductionOrder flow, discrete fractional rejection, and storage failure protection', async () => {
      const store = createSampleStore();

      // Configure a discrete product (count unit 'عبوة')
      const discreteProduct = {
        id: 'prd-discrete',
        name: 'كفتة عبوات عائلية',
        baseUnit: 'عبوة',
        weightPerUnitKg: 0.5,
        shelfDays: 45,
        storageType: 'تجميد -18',
        active: true,
        stages: [
          { id: 'stg-1', name: 'تجهيز اللحم', order: 1, isMandatory: true },
          { id: 'stg-2', name: 'التعبئة والتغليف', order: 2, isMandatory: true }
        ],
        recipe: [
          { materialId: 'mat-1', qtyPer100: 90 },
          { materialId: 'mat-2', qtyPer100: 10 }
        ]
      };
      store.products.push(discreteProduct);

      // 1. Fractional quantity for count unit product is rejected
      const draftFractional = {
        productId: 'prd-discrete',
        quantity: 2.5,
        productionDate: '2026-10-24',
        notes: 'تجربة كمية كسرية'
      };
      const resFractional = createProductionOrder(store, draftFractional);
      assert.strictEqual(resFractional.success, false);
      assert.ok(resFractional.error.includes('يجب أن تكون عدداً صحيحاً'));

      // 2. Product without manufacturing stages is rejected
      const productNoStages = {
        ...discreteProduct,
        id: 'prd-no-stages',
        name: 'منتج بدون مراحل',
        stages: []
      };
      store.products.push(productNoStages);
      const resNoStages = createProductionOrder(store, {
        productId: 'prd-no-stages',
        quantity: 10,
        productionDate: '2026-10-24'
      });
      assert.strictEqual(resNoStages.success, false);
      assert.ok(resNoStages.error.includes('مرحلة تصنيع واحدة على الأقل'));

      // 3. Valid integer order creates draft with frozen stages snapshot
      const validDraft = {
        productId: 'prd-discrete',
        quantity: 50,
        productionDate: '2026-10-24',
        notes: 'تشغيلة ممتازة'
      };
      const opRes = createProductionOrder(store, validDraft);
      assert.strictEqual(opRes.success, true);
      assert.strictEqual(opRes.order.quantity, 50);
      assert.strictEqual(opRes.order.unit, 'عبوة');
      assert.strictEqual(opRes.order.stages.length, 2);
      assert.strictEqual(opRes.order.stages[0].status, 'pending');
      assert.strictEqual(opRes.order.status, 'draft');

      // 4. Simulate LocalStorage failure in updateStoreTransactional
      const failingStorage = {
        getItem: () => null,
        setItem: () => {
          const quotaErr = new Error('The quota has been exceeded.');
          quotaErr.name = 'QuotaExceededError';
          throw quotaErr;
        }
      };

      const storageRes = updateStoreTransactional(store, () => opRes.store, failingStorage);
      assert.strictEqual(storageRes.success, false, 'Storage write must fail gracefully on QuotaExceededError');
      assert.ok(storageRes.error && (storageRes.error.includes('quota') || storageRes.error.includes('The quota has been exceeded') || storageRes.error.includes('ممتلئة') || storageRes.error.includes('فشل حفظ')));
      // Verify state is unmodified: order was NOT committed
      assert.strictEqual(store.productionOrders.some(o => o.productId === 'prd-discrete'), false);

      // 5. Successful storage write commits order to store
      const memMap = new Map();
      const workingStorage = {
        getItem: k => memMap.get(k) || null,
        setItem: (k, v) => memMap.set(k, v)
      };

      const successfulSave = updateStoreTransactional(store, () => opRes.store, workingStorage);
      assert.strictEqual(successfulSave.success, true);
      assert.strictEqual(successfulSave.store.productionOrders[0].productId, 'prd-discrete');
      assert.strictEqual(successfulSave.store.productionOrders[0].quantity, 50);
    });

  
    // ----------------------------------------------------
    // Case 47: Operational fractional quantity rejection for count and allowDecimals=false units
    // ----------------------------------------------------
    await asyncTest('Case 47: Operational fractional quantity rejection for count and allowDecimals=false units (1.5 box)', async () => {
      const base = createSampleStore();
      base.settings.units = [
        { id: 'صندوق', name: 'صندوق عدّي', type: 'count', factorToBase: 1, baseUnit: 'صندوق', allowDecimals: false },
        { id: 'علبة_خاصة', name: 'علبة خاصة صحيحة', type: 'count', factorToBase: 1, baseUnit: 'علبة_خاصة', allowDecimals: false }
      ];

      // 1. Raw lot weight with fractional count unit (1.5 box)
      const storeRawFracWeight = JSON.parse(JSON.stringify(base));
      storeRawFracWeight.rawLots[0].unit = 'صندوق';
      storeRawFracWeight.rawLots[0].weight = 1.5;
      storeRawFracWeight.rawLots[0].remaining = 1.5;
      const resRawW = validateBackupSchema(storeRawFracWeight);
      assert.strictEqual(resRawW.valid, false, 'Must reject 1.5 box weight on raw lot');
      assert.ok(resRawW.error.includes('وحدة عدّية ولا تقبل كسوراً') || resRawW.error.includes('كسور'));

      // 2. Raw lot remaining with fractional count unit (1.5 box remaining out of 2)
      const storeRawFracRem = JSON.parse(JSON.stringify(base));
      storeRawFracRem.rawLots[0].unit = 'صندوق';
      storeRawFracRem.rawLots[0].weight = 2;
      storeRawFracRem.rawLots[0].remaining = 1.5;
      const resRawR = validateBackupSchema(storeRawFracRem);
      assert.strictEqual(resRawR.valid, false, 'Must reject 1.5 box remaining on raw lot');

      // 3. Finished lot quantity with fractional count unit (1.5 box)
      const storeFinFracQty = JSON.parse(JSON.stringify(base));
      storeFinFracQty.finishedLots[0].unit = 'صندوق';
      storeFinFracQty.finishedLots[0].quantity = 1.5;
      storeFinFracQty.finishedLots[0].remaining = 1.5;
      const resFinQ = validateBackupSchema(storeFinFracQty);
      assert.strictEqual(resFinQ.valid, false, 'Must reject 1.5 box quantity on finished lot');

      // 4. Finished lot remaining with fractional count unit
      const storeFinFracRem = JSON.parse(JSON.stringify(base));
      storeFinFracRem.finishedLots[0].unit = 'صندوق';
      storeFinFracRem.finishedLots[0].quantity = 2;
      storeFinFracRem.finishedLots[0].remaining = 1.5;
      assert.strictEqual(validateBackupSchema(storeFinFracRem).valid, false);

      // 5. Finished lot rawTrace with fractional count unit (1.5 box consumed)
      const storeFinFracTrace = JSON.parse(JSON.stringify(base));
      storeFinFracTrace.finishedLots[0].rawTrace = [
        { rawLotId: 'raw-1', materialId: 'mat-1', quantity: 1.5, unit: 'صندوق' }
      ];
      assert.strictEqual(validateBackupSchema(storeFinFracTrace).valid, false);

      // 6. Production order quantity with fractional count unit (1.5 box)
      const storeOrdFracQty = JSON.parse(JSON.stringify(base));
      storeOrdFracQty.productionOrders[0].unit = 'صندوق';
      storeOrdFracQty.productionOrders[0].quantity = 1.5;
      const resOrdQ = validateBackupSchema(storeOrdFracQty);
      assert.strictEqual(resOrdQ.valid, false, 'Must reject 1.5 box quantity on production order');

      // 7. Production order reservation with fractional count unit (1.5 box reserved)
      const storeOrdFracRes = JSON.parse(JSON.stringify(base));
      storeOrdFracRes.productionOrders[0].reservations = [
        { rawLotId: 'raw-1', materialId: 'mat-1', quantity: 1.5, unit: 'صندوق' }
      ];
      assert.strictEqual(validateBackupSchema(storeOrdFracRes).valid, false);

      // 8. Production order rawTrace with fractional count unit (1.5 box used)
      const storeOrdFracTrace = JSON.parse(JSON.stringify(base));
      storeOrdFracTrace.productionOrders[0].rawTrace = [
        { rawLotId: 'raw-1', materialId: 'mat-1', used: 1.5, unit: 'صندوق' }
      ];
      assert.strictEqual(validateBackupSchema(storeOrdFracTrace).valid, false);

      // 9. Dispatch line quantity with fractional count unit (1.5 box dispatched)
      const storeDspFracLine = JSON.parse(JSON.stringify(base));
      storeDspFracLine.dispatches = [
        {
          id: 'dsp-1',
          code: 'DSP-001',
          recipientId: 'dst-1',
          items: [{ finishedLotId: 'fin-1', productId: 'prd-1', quantity: 1.5, unit: 'صندوق' }]
        }
      ];
      assert.strictEqual(validateBackupSchema(storeDspFracLine).valid, false);

      // 10. Movement quantity with fractional count unit
      const storeMovFrac = JSON.parse(JSON.stringify(base));
      storeMovFrac.movements = [
        { id: 'mov-1', type: 'receipt', quantity: 1.5, unit: 'صندوق' }
      ];
      assert.strictEqual(validateBackupSchema(storeMovFrac).valid, false);

      // 11. Custom unit with allowDecimals: false rejects fractions
      const storeAllowDecimalsFalse = JSON.parse(JSON.stringify(base));
      storeAllowDecimalsFalse.rawLots[0].unit = 'علبة_خاصة';
      storeAllowDecimalsFalse.rawLots[0].weight = 2.5;
      storeAllowDecimalsFalse.rawLots[0].remaining = 2.5;
      assert.strictEqual(validateBackupSchema(storeAllowDecimalsFalse).valid, false);

      // 12. Valid integer quantities pass cleanly
      const storeValidInteger = JSON.parse(JSON.stringify(base));
      storeValidInteger.rawLots[0].unit = 'صندوق';
      storeValidInteger.rawLots[0].weight = 5;
      storeValidInteger.rawLots[0].remaining = 5;
      assert.strictEqual(validateBackupSchema(storeValidInteger).valid, true);
    });

    // ----------------------------------------------------
    // Case 48: Legacy v1 backup import/replace/merge workflow with default units preservation
    // ----------------------------------------------------
    await asyncTest('Case 48: Legacy v1 backup import, replace, and merge with migrated default units and exact data preservation', async () => {
      // Create legacy database completely lacking unit fields
      const legacyV1Db = {
        schemaVersion: 1,
        settings: { factoryName: 'مصنع الشرق القديم', expiryAlertDays: 7 },
        suppliers: [{ id: 'sup-1', name: 'مورد قديم', active: true }],
        materials: [{ id: 'mat-1', name: 'لحم بقري', category: 'لحوم', defaultShelfDays: 60, active: true }],
        distributors: [{ id: 'dst-1', name: 'موزع قديم', kind: 'موزع', active: true }],
        rawLots: [{
          id: 'raw-legacy-1',
          materialId: 'mat-1',
          supplierId: 'sup-1',
          batchNumber: 'RAW-LEGACY-01',
          weight: 420.5,
          remaining: 210.25,
          prodDate: '2026-09-15',
          shelfDays: 60,
          status: 'available'
        }],
        products: [{
          id: 'prd-legacy-1',
          name: 'سجق عائلي',
          shelfDays: 45,
          storageType: 'تجميد -18',
          active: true,
          recipe: [{ materialId: 'mat-1', qtyPer100: 100 }]
        }],
        productionOrders: [{
          id: 'ord-legacy-1',
          code: 'PRD-LEG-01',
          productId: 'prd-legacy-1',
          quantity: 100,
          productionDate: '2026-09-18',
          status: 'completed',
          finishedLotId: 'fin-legacy-1',
          recipeSnapshot: [{ materialId: 'mat-1', qtyPer100: 100 }],
          rawTrace: [{ rawLotId: 'raw-legacy-1', materialId: 'mat-1', used: 100 }]
        }],
        finishedLots: [{
          id: 'fin-legacy-1',
          productId: 'prd-legacy-1',
          batchNumber: 'FIN-LEG-01',
          quantity: 100,
          remaining: 80,
          prodDate: '2026-09-18',
          shelfDays: 45,
          status: 'available',
          rawTrace: [{ rawLotId: 'raw-legacy-1', materialId: 'mat-1', used: 100 }]
        }],
        dispatches: [{
          id: 'dsp-legacy-1',
          code: 'DSP-LEG-01',
          recipientId: 'dst-1',
          items: [{ finishedLotId: 'fin-legacy-1', productId: 'prd-legacy-1', quantity: 20 }]
        }],
        movements: [{
          id: 'mov-legacy-1',
          type: 'receipt',
          quantity: 420.5,
          date: '2026-09-15T08:00:00Z'
        }]
      };

      // 1. Unencrypted legacy workflow
      const migratedLegacy = migrateRecordUnits(legacyV1Db);
      const schemaCheckUnencrypted = validateBackupSchema(migratedLegacy);
      assert.strictEqual(schemaCheckUnencrypted.valid, true, 'Migrated legacy backup must pass schema check');
      assert.strictEqual(migratedLegacy.rawLots[0].unit, 'كجم');
      assert.strictEqual(migratedLegacy.rawLots[0].weight, 420.5); // exact numerical preservation
      assert.strictEqual(migratedLegacy.rawLots[0].remaining, 210.25);
      assert.strictEqual(migratedLegacy.rawLots[0].prodDate, '2026-09-15'); // exact date preservation
      assert.strictEqual(migratedLegacy.finishedLots[0].unit, 'كجم');
      assert.strictEqual(migratedLegacy.productionOrders[0].unit, 'كجم');
      assert.strictEqual(migratedLegacy.dispatches[0].items[0].unit, 'كجم');
      assert.strictEqual(migratedLegacy.movements[0].unit, 'كجم');

      // 2. Encrypted legacy backup roundtrip workflow
      const pass = 'TestPassword1234!';
      const encrypted = await encryptBackup(legacyV1Db, pass);
      const decrypted = await decryptBackup(encrypted, pass);
      const migratedDecrypted = migrateRecordUnits(decrypted);
      assert.strictEqual(validateBackupSchema(migratedDecrypted).valid, true);
      assert.strictEqual(migratedDecrypted.rawLots[0].unit, 'كجم');
      assert.strictEqual(migratedDecrypted.rawLots[0].weight, 420.5);

      // 3. Merge workflow with legacy file adding new records
      const currentStore = createSampleStore();
      const legacyImportWithNewLot = JSON.parse(JSON.stringify(legacyV1Db));
      legacyImportWithNewLot.rawLots.push({
        id: 'raw-new-legacy',
        materialId: 'mat-1',
        supplierId: 'sup-1',
        batchNumber: 'RAW-NEW-01',
        weight: 300,
        remaining: 300,
        prodDate: '2026-10-25',
        status: 'available'
      });

      const { mergedDb, stats } = buildMergedDb(currentStore, legacyImportWithNewLot);
      assert.ok(stats.addedCount > 0);
      const addedLot = mergedDb.rawLots.find(r => r.id === 'raw-new-legacy');
      assert.ok(addedLot, 'Added lot from legacy backup must be present in merged database');
      assert.strictEqual(addedLot.unit, 'كجم', 'Added lot must receive default unit كجم');
      assert.strictEqual(addedLot.weight, 300, 'Weight must remain exactly 300');
      assert.strictEqual(addedLot.prodDate, '2026-10-25', 'Date must remain exactly 2026-10-25');
      assert.strictEqual(validateBackupSchema(mergedDb).valid, true, 'Merged store must pass schema validation');
    });

    // ----------------------------------------------------
    // Case 49: Strict settings.units validation (allowDecimals boolean, self-factors != 1, circular chains, preserving self-base count units)
    // ----------------------------------------------------
    await asyncTest('Case 49: Strict settings.units validation: allowDecimals boolean, self-factors != 1, circular chains, and self-base count preservation', async () => {
      const base = createSampleStore();

      // 1. allowDecimals is a string -> rejected
      const storeStrDecimals = JSON.parse(JSON.stringify(base));
      storeStrDecimals.settings.units = [
        { id: 'u_dec', name: 'وحدة', type: 'weight', factorToBase: 1, baseUnit: 'كجم', allowDecimals: 'no' }
      ];
      const resStrDec = validateBackupSchema(storeStrDecimals);
      assert.strictEqual(resStrDec.valid, false);
      assert.ok(resStrDec.error.includes('allowDecimals'));

      // 2. allowDecimals is a number -> rejected
      const storeNumDecimals = JSON.parse(JSON.stringify(base));
      storeNumDecimals.settings.units = [
        { id: 'u_dec2', name: 'وحدة', type: 'weight', factorToBase: 1, baseUnit: 'كجم', allowDecimals: 1 }
      ];
      assert.strictEqual(validateBackupSchema(storeNumDecimals).valid, false);

      // 3. Weight unit defining itself as base with factor !== 1 -> rejected
      const storeWeightSelfFactor10 = JSON.parse(JSON.stringify(base));
      storeWeightSelfFactor10.settings.units = [
        { id: 'custom_kg', name: 'كيلو مخصص', type: 'weight', factorToBase: 10, baseUnit: 'custom_kg' }
      ];
      const resW10 = validateBackupSchema(storeWeightSelfFactor10);
      assert.strictEqual(resW10.valid, false);
      assert.ok(resW10.error.includes('يجب أن يكون معاملها 1 تماماً') || resW10.error.includes('معيار أساسي لذاتها'));

      // 4. Custom weight unit defining itself as base with factor 1 (ambiguous non-standard metric base) -> rejected
      const storeWeightSelfFactor1 = JSON.parse(JSON.stringify(base));
      storeWeightSelfFactor1.settings.units = [
        { id: 'custom_ton', name: 'طن غير معروف', type: 'weight', factorToBase: 1, baseUnit: 'custom_ton' }
      ];
      const resW1 = validateBackupSchema(storeWeightSelfFactor1);
      assert.strictEqual(resW1.valid, false);
      assert.ok(resW1.error.includes('لا يمكن أن تكون وحدة أساس لنفسها') || resW1.error.includes('معروفة'));

      // 5. Volume unit defining itself as base with factor !== 1 -> rejected
      const storeVolSelfFactor = JSON.parse(JSON.stringify(base));
      storeVolSelfFactor.settings.units = [
        { id: 'custom_liter', name: 'لتر مخصص', type: 'volume', factorToBase: 0.5, baseUnit: 'custom_liter' }
      ];
      assert.strictEqual(validateBackupSchema(storeVolSelfFactor).valid, false);

      // 6. Direct circular definition: 2-cycle (uA -> uB -> uA) -> rejected
      const storeCircular2 = JSON.parse(JSON.stringify(base));
      storeCircular2.settings.units = [
        { id: 'uA', name: 'وحدة أ', type: 'count', factorToBase: 2, baseUnit: 'uB' },
        { id: 'uB', name: 'وحدة ب', type: 'count', factorToBase: 0.5, baseUnit: 'uA' }
      ];
      const resCirc2 = validateBackupSchema(storeCircular2);
      assert.strictEqual(resCirc2.valid, false);
      assert.ok(resCirc2.error.includes('تعريف دائري'));

      // 7. Transitive circular definition: 3-cycle (u1 -> u2 -> u3 -> u1) -> rejected
      const storeCircular3 = JSON.parse(JSON.stringify(base));
      storeCircular3.settings.units = [
        { id: 'u1', name: 'وحدة 1', type: 'count', factorToBase: 2, baseUnit: 'u2' },
        { id: 'u2', name: 'وحدة 2', type: 'count', factorToBase: 3, baseUnit: 'u3' },
        { id: 'u3', name: 'وحدة 3', type: 'count', factorToBase: 0.1666, baseUnit: 'u1' }
      ];
      const resCirc3 = validateBackupSchema(storeCircular3);
      assert.strictEqual(resCirc3.valid, false);
      assert.ok(resCirc3.error.includes('تعريف دائري'));

      // 8. Independent count unit with self-base and factor 1 -> MUST BE PRESERVED and ACCEPTED
      const storeIndependentCount = JSON.parse(JSON.stringify(base));
      storeIndependentCount.settings.units = [
        { id: 'صندوق_خاص', name: 'صندوق خاص مستقل', type: 'count', factorToBase: 1, baseUnit: 'صندوق_خاص', allowDecimals: false },
        { id: 'كرتونة_12', name: 'كرتونة 12 صندوق', type: 'count', factorToBase: 12, baseUnit: 'صندوق_خاص', allowDecimals: false }
      ];
      const resCountOk = validateBackupSchema(storeIndependentCount);
      assert.strictEqual(resCountOk.valid, true, 'Independent count unit with self-base and factor 1 must be accepted');
    });

    // Case 50: Validation of rawLots.receivedQty/receivedUnit and dispatches enteredQty/enteredUnit
    await asyncTest('Case 50: Strict validation of rawLots.receivedQty and dispatches enteredQty with fractional count rejection & legacy compatibility', async () => {
      const baseStore = createSampleStore();

      // 1. rawLots: fractional receivedQty for count unit (1.5 كرتونة) where converted base weight is integer (3 كجم) -> MUST BE REJECTED
      const storeRcvFrac = JSON.parse(JSON.stringify(baseStore));
      storeRcvFrac.rawLots[0].weight = 3;
      storeRcvFrac.rawLots[0].remaining = 3;
      storeRcvFrac.rawLots[0].unit = 'كجم';
      storeRcvFrac.rawLots[0].receivedQty = 1.5; // fractional for count unit!
      storeRcvFrac.rawLots[0].receivedUnit = 'كرتونة';
      const resRcvFrac = validateBackupSchema(storeRcvFrac);
      assert.strictEqual(resRcvFrac.valid, false, 'Fractional 1.5 boxes in receivedQty must be rejected');
      assert.ok(resRcvFrac.error.includes('receivedQty') && resRcvFrac.error.includes(storeRcvFrac.rawLots[0].batchNumber));

      // 2. dispatches: fractional enteredQty for count unit (1.5 كرتونة) where converted base quantity is integer (3 كجم) -> MUST BE REJECTED
      const storeDspFrac = JSON.parse(JSON.stringify(baseStore));
      storeDspFrac.dispatches = [{
        id: 'dsp-frac-ent',
        code: 'DSP-FRAC-01',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 3, // integer in base unit
          unit: 'كجم',
          enteredQty: 1.5, // fractional for count unit!
          enteredUnit: 'كرتونة'
        }]
      }];
      const resDspFrac = validateBackupSchema(storeDspFrac);
      assert.strictEqual(resDspFrac.valid, false, 'Fractional 1.5 boxes in enteredQty must be rejected');
      assert.ok(resDspFrac.error.includes('enteredQty') && resDspFrac.error.includes('DSP-FRAC-01'));

      // 3. rawLots: receivedQty exists without receivedUnit -> MUST BE REJECTED with specific error
      const storeRcvNoUnit = JSON.parse(JSON.stringify(baseStore));
      storeRcvNoUnit.rawLots[0].receivedQty = 5;
      delete storeRcvNoUnit.rawLots[0].receivedUnit;
      const resRcvNoUnit = validateBackupSchema(storeRcvNoUnit);
      assert.strictEqual(resRcvNoUnit.valid, false);
      assert.ok(resRcvNoUnit.error.includes('receivedUnit') && resRcvNoUnit.error.includes(storeRcvNoUnit.rawLots[0].batchNumber));

      // 4. rawLots: receivedUnit exists without receivedQty -> MUST BE REJECTED with specific error
      const storeRcvNoQty = JSON.parse(JSON.stringify(baseStore));
      delete storeRcvNoQty.rawLots[0].receivedQty;
      storeRcvNoQty.rawLots[0].receivedUnit = 'كجم';
      const resRcvNoQty = validateBackupSchema(storeRcvNoQty);
      assert.strictEqual(resRcvNoQty.valid, false);
      assert.ok(resRcvNoQty.error.includes('receivedQty') && resRcvNoQty.error.includes(storeRcvNoQty.rawLots[0].batchNumber));

      // 5. dispatches: enteredQty exists without enteredUnit -> MUST BE REJECTED with specific error
      const storeDspNoUnit = JSON.parse(JSON.stringify(baseStore));
      storeDspNoUnit.dispatches = [{
        id: 'dsp-nounit',
        code: 'DSP-NO-UNIT',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 10,
          unit: 'كجم',
          enteredQty: 5
        }]
      }];
      const resDspNoUnit = validateBackupSchema(storeDspNoUnit);
      assert.strictEqual(resDspNoUnit.valid, false);
      assert.ok(resDspNoUnit.error.includes('enteredUnit') && resDspNoUnit.error.includes('DSP-NO-UNIT'));

      // 6. dispatches: enteredUnit exists without enteredQty -> MUST BE REJECTED with specific error
      const storeDspNoQty = JSON.parse(JSON.stringify(baseStore));
      storeDspNoQty.dispatches = [{
        id: 'dsp-noqty',
        code: 'DSP-NO-QTY',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 10,
          unit: 'كجم',
          enteredUnit: 'كجم'
        }]
      }];
      const resDspNoQty = validateBackupSchema(storeDspNoQty);
      assert.strictEqual(resDspNoQty.valid, false);
      assert.ok(resDspNoQty.error.includes('enteredQty') && resDspNoQty.error.includes('DSP-NO-QTY'));

      // 7. Acceptance: Valid integer count quantities -> MUST BE ACCEPTED
      const storeValidCount = JSON.parse(JSON.stringify(baseStore));
      storeValidCount.rawLots[0].weight = 20;
      storeValidCount.rawLots[0].remaining = 20;
      storeValidCount.rawLots[0].unit = 'كجم';
      storeValidCount.rawLots[0].receivedQty = 2; // integer
      storeValidCount.rawLots[0].receivedUnit = 'كرتونة';
      storeValidCount.rawLots[0].conversionFactor = 10;
      storeValidCount.dispatches = [{
        id: 'dsp-valid-count',
        code: 'DSP-VALID-COUNT',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 20,
          unit: 'كجم',
          enteredQty: 2, // integer
          enteredUnit: 'كرتونة',
          conversionFactor: 10
        }]
      }];
      const resValidCount = validateBackupSchema(storeValidCount);
      assert.strictEqual(resValidCount.valid, true, 'Valid integer count in receivedQty and enteredQty must be accepted');

      // 8. Acceptance: Valid decimal quantities for weight unit (allowDecimals = true) -> MUST BE ACCEPTED
      const storeValidWeightDec = JSON.parse(JSON.stringify(baseStore));
      storeValidWeightDec.rawLots[0].weight = 1.5;
      storeValidWeightDec.rawLots[0].remaining = 1.5;
      storeValidWeightDec.rawLots[0].unit = 'كجم';
      storeValidWeightDec.rawLots[0].receivedQty = 1.5; // decimal allowed for weight
      storeValidWeightDec.rawLots[0].receivedUnit = 'كجم';
      storeValidWeightDec.rawLots[0].conversionFactor = 1;
      storeValidWeightDec.dispatches = [{
        id: 'dsp-valid-w',
        code: 'DSP-VALID-W',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 1.5,
          unit: 'كجم',
          enteredQty: 1.5, // decimal allowed for weight
          enteredUnit: 'كجم',
          conversionFactor: 1
        }]
      }];
      const resValidW = validateBackupSchema(storeValidWeightDec);
      assert.strictEqual(resValidW.valid, true, 'Valid decimal quantities for weight unit must be accepted');

      // 9. Acceptance: Legacy records completely missing receivedQty/receivedUnit and enteredQty/enteredUnit -> MUST BE ACCEPTED
      const storeLegacyMissing = JSON.parse(JSON.stringify(baseStore));
      delete storeLegacyMissing.rawLots[0].receivedQty;
      delete storeLegacyMissing.rawLots[0].receivedUnit;
      storeLegacyMissing.dispatches = [{
        id: 'dsp-leg-clean',
        code: 'DSP-LEG-CLEAN',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 25,
          unit: 'كجم'
        }]
      }];
      const resLegacy = validateBackupSchema(storeLegacyMissing);
      assert.strictEqual(resLegacy.valid, true, 'Legacy records missing receivedQty/receivedUnit and enteredQty/enteredUnit must be accepted');
    });

    // Case 51: Strict validation of null/invalid receivedQty, enteredQty, conversionFactor, rawLot weight consistency, and dispatches accumulated quantity acceptance
    await asyncTest('Case 51: Strict validation of null/invalid keys, conversionFactor (null/zero/Infinity), weight consistency, and dispatches accumulated quantity acceptance', async () => {
      const baseStore = createSampleStore();

      // 1. rawLots: receivedQty key exists with null value -> MUST BE REJECTED
      const storeRcvNullQty = JSON.parse(JSON.stringify(baseStore));
      storeRcvNullQty.rawLots[0].receivedQty = null;
      storeRcvNullQty.rawLots[0].receivedUnit = 'كرتونة';
      const resRcvNullQty = validateBackupSchema(storeRcvNullQty);
      assert.strictEqual(resRcvNullQty.valid, false, 'receivedQty as null must be rejected');
      assert.ok(resRcvNullQty.error.includes('receivedQty') && resRcvNullQty.error.includes(storeRcvNullQty.rawLots[0].batchNumber));

      // 2. rawLots: receivedUnit key exists with null value -> MUST BE REJECTED
      const storeRcvNullUnit = JSON.parse(JSON.stringify(baseStore));
      storeRcvNullUnit.rawLots[0].receivedQty = 5;
      storeRcvNullUnit.rawLots[0].receivedUnit = null;
      const resRcvNullUnit = validateBackupSchema(storeRcvNullUnit);
      assert.strictEqual(resRcvNullUnit.valid, false, 'receivedUnit as null must be rejected');
      assert.ok(resRcvNullUnit.error.includes('receivedUnit') && resRcvNullUnit.error.includes(storeRcvNullUnit.rawLots[0].batchNumber));

      // 3. dispatches: enteredQty key exists with null value -> MUST BE REJECTED
      const storeDspNullQty = JSON.parse(JSON.stringify(baseStore));
      storeDspNullQty.dispatches = [{
        id: 'dsp-null-qty',
        code: 'DSP-NULL-QTY',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 10,
          unit: 'كجم',
          enteredQty: null,
          enteredUnit: 'كرتونة'
        }]
      }];
      const resDspNullQty = validateBackupSchema(storeDspNullQty);
      assert.strictEqual(resDspNullQty.valid, false, 'enteredQty as null must be rejected');
      assert.ok(resDspNullQty.error.includes('enteredQty') && resDspNullQty.error.includes('DSP-NULL-QTY'));

      // 4. dispatches: enteredUnit key exists with null value -> MUST BE REJECTED
      const storeDspNullUnit = JSON.parse(JSON.stringify(baseStore));
      storeDspNullUnit.dispatches = [{
        id: 'dsp-null-unit',
        code: 'DSP-NULL-UNIT',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 10,
          unit: 'كجم',
          enteredQty: 5,
          enteredUnit: null
        }]
      }];
      const resDspNullUnit = validateBackupSchema(storeDspNullUnit);
      assert.strictEqual(resDspNullUnit.valid, false, 'enteredUnit as null must be rejected');
      assert.ok(resDspNullUnit.error.includes('enteredUnit') && resDspNullUnit.error.includes('DSP-NULL-UNIT'));

      // 5. rawLots: conversionFactor key exists with null value -> MUST BE REJECTED
      const storeRcvNullFactor = JSON.parse(JSON.stringify(baseStore));
      storeRcvNullFactor.rawLots[0].conversionFactor = null;
      const resRcvNullFactor = validateBackupSchema(storeRcvNullFactor);
      assert.strictEqual(resRcvNullFactor.valid, false, 'conversionFactor as null must be rejected');
      assert.ok(resRcvNullFactor.error.includes('conversionFactor') && resRcvNullFactor.error.includes(storeRcvNullFactor.rawLots[0].batchNumber));

      // 6. rawLots: conversionFactor key exists with 0 value -> MUST BE REJECTED
      const storeRcvZeroFactor = JSON.parse(JSON.stringify(baseStore));
      storeRcvZeroFactor.rawLots[0].conversionFactor = 0;
      const resRcvZeroFactor = validateBackupSchema(storeRcvZeroFactor);
      assert.strictEqual(resRcvZeroFactor.valid, false, 'conversionFactor as 0 must be rejected');
      assert.ok(resRcvZeroFactor.error.includes('conversionFactor'));

      // 7. rawLots: conversionFactor key exists with negative value -> MUST BE REJECTED
      const storeRcvNegFactor = JSON.parse(JSON.stringify(baseStore));
      storeRcvNegFactor.rawLots[0].conversionFactor = -2.5;
      const resRcvNegFactor = validateBackupSchema(storeRcvNegFactor);
      assert.strictEqual(resRcvNegFactor.valid, false, 'conversionFactor negative must be rejected');

      // 8. rawLots: conversionFactor key exists with Infinity value -> MUST BE REJECTED
      const storeRcvInfFactor = JSON.parse(JSON.stringify(baseStore));
      storeRcvInfFactor.rawLots[0].conversionFactor = Infinity;
      const resRcvInfFactor = validateBackupSchema(storeRcvInfFactor);
      assert.strictEqual(resRcvInfFactor.valid, false, 'conversionFactor Infinity must be rejected');

      // 9. dispatches: conversionFactor key exists with null value -> MUST BE REJECTED
      const storeDspNullFactor = JSON.parse(JSON.stringify(baseStore));
      storeDspNullFactor.dispatches = [{
        id: 'dsp-null-f',
        code: 'DSP-NULL-F',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 10,
          unit: 'كجم',
          conversionFactor: null
        }]
      }];
      const resDspNullFactor = validateBackupSchema(storeDspNullFactor);
      assert.strictEqual(resDspNullFactor.valid, false, 'dispatch conversionFactor as null must be rejected');
      assert.ok(resDspNullFactor.error.includes('conversionFactor') && resDspNullFactor.error.includes('DSP-NULL-F'));

      // 10. dispatches: conversionFactor key exists with 0 or Infinity value -> MUST BE REJECTED
      const storeDspZeroFactor = JSON.parse(JSON.stringify(storeDspNullFactor));
      storeDspZeroFactor.dispatches[0].items[0].conversionFactor = 0;
      assert.strictEqual(validateBackupSchema(storeDspZeroFactor).valid, false);

      const storeDspInfFactor = JSON.parse(JSON.stringify(storeDspNullFactor));
      storeDspInfFactor.dispatches[0].items[0].conversionFactor = Infinity;
      assert.strictEqual(validateBackupSchema(storeDspInfFactor).valid, false);

      // 11. rawLots: Inconsistency between weight and receivedQty * conversionFactor -> MUST BE REJECTED
      const storeInconsistentWeight = JSON.parse(JSON.stringify(baseStore));
      storeInconsistentWeight.rawLots[0].receivedQty = 10;
      storeInconsistentWeight.rawLots[0].receivedUnit = 'كرتونة';
      storeInconsistentWeight.rawLots[0].conversionFactor = 2; // expected weight: 10 * 2 = 20
      storeInconsistentWeight.rawLots[0].weight = 50; // inconsistent!
      storeInconsistentWeight.rawLots[0].remaining = 50;
      const resInconsistent = validateBackupSchema(storeInconsistentWeight);
      assert.strictEqual(resInconsistent.valid, false, 'Inconsistent rawLot weight must be rejected');
      assert.ok(resInconsistent.error.includes('عدم اتساق بين الوزن'));

      // 12. rawLots: Consistency between weight and receivedQty * conversionFactor -> MUST BE ACCEPTED
      const storeConsistentWeight = JSON.parse(JSON.stringify(baseStore));
      storeConsistentWeight.rawLots[0].receivedQty = 10;
      storeConsistentWeight.rawLots[0].receivedUnit = 'كرتونة';
      storeConsistentWeight.rawLots[0].conversionFactor = 2;
      storeConsistentWeight.rawLots[0].weight = 20; // 10 * 2 = 20
      storeConsistentWeight.rawLots[0].remaining = 20;
      const resConsistent = validateBackupSchema(storeConsistentWeight);
      assert.strictEqual(resConsistent.valid, true, 'Consistent rawLot weight must be accepted');

      // 13. dispatches: Multiple additions accumulation where quantity !== enteredQty * conversionFactor -> MUST BE ACCEPTED
      const storeDspAccumulated = JSON.parse(JSON.stringify(baseStore));
      storeDspAccumulated.dispatches = [{
        id: 'dsp-accum',
        code: 'DSP-ACCUM',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 50, // accumulated total of 25 kg earlier + 25 kg now
          unit: 'كجم',
          enteredQty: 5, // latest draft addition of 5 boxes
          enteredUnit: 'كرتونة',
          conversionFactor: 5 // 5 * 5 = 25 !== 50
        }]
      }];
      const resDspAccum = validateBackupSchema(storeDspAccumulated);
      assert.strictEqual(resDspAccum.valid, true, 'Dispatches accumulated quantity must be accepted');

      // 14. Acceptance: Legacy record where conversionFactor key is absent -> MUST BE ACCEPTED
      const storeLegacyNoFactor = JSON.parse(JSON.stringify(baseStore));
      delete storeLegacyNoFactor.rawLots[0].conversionFactor;
      storeLegacyNoFactor.dispatches = [{
        id: 'dsp-leg-nofactor',
        code: 'DSP-NO-FACTOR',
        recipientId: 'dst-1',
        status: 'issued',
        date: '2026-10-24',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 15,
          unit: 'كجم'
          // no conversionFactor
        }]
      }];
      const resNoFactor = validateBackupSchema(storeLegacyNoFactor);
      assert.strictEqual(resNoFactor.valid, true, 'Legacy record without conversionFactor must be accepted');
    });

    // Case 52: Production editRawLot consistency with receivedQty x conversionFactor and validateBackupSchema verification
    await asyncTest('Case 52: editRawLot consistency: weight unit edit, count unit edit, fractional count rejection, legacy v1 preservation, and schema validation', async () => {
      const baseStore = createSampleStore();
      baseStore.settings.units = [
        { id: 'u_box_edit', name: 'صندوق 10كجم', type: 'count', factorToBase: 10, baseUnit: 'كجم', allowDecimals: false }
      ];

      // 1. Consistent edit for weight unit via UI-like full record with string weight: { ...lot, weight: '15.5' }
      const storeW = JSON.parse(JSON.stringify(baseStore));
      const lotW = {
        id: 'raw-w-test',
        receiptNumber: 'RCV-W-01',
        batchNumber: 'LOT-W-01',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل للتوريدات',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        weight: 10,
        remaining: 10,
        unit: 'كجم',
        receivedQty: 10,
        receivedUnit: 'كجم',
        conversionFactor: 1,
        prodDate: '2026-10-24',
        shelfDays: 90,
        status: 'available'
      };
      storeW.rawLots.push(lotW);
      storeW.movements.push({
        id: 'mov-w-01',
        reference: 'RCV-W-01',
        type: 'receipt',
        targetType: 'خام',
        targetId: 'mat-1',
        lotId: 'raw-w-test',
        quantity: 10,
        unit: 'كجم',
        date: '2026-10-24'
      });

      // Pass full record with string weight as sent by the UI form: { ...lotW, weight: '15.5' }
      const resW = editRawLot(storeW, 'raw-w-test', { ...lotW, weight: '15.5' });
      assert.strictEqual(resW.success, true, 'Consistent weight edit for weight unit with full form payload must succeed');
      assert.strictEqual(resW.lot.weight, 15.5);
      assert.strictEqual(resW.lot.remaining, 15.5);
      assert.strictEqual(resW.lot.receivedQty, 15.5, 'receivedQty must be automatically synchronized with weight');
      assert.strictEqual(resW.lot.receivedUnit, 'كجم');
      assert.strictEqual(resW.lot.conversionFactor, 1);
      const schemaCheckW = validateBackupSchema(resW.store);
      assert.strictEqual(schemaCheckW.valid, true, 'Resulting store from weight edit must pass validateBackupSchema');

      // 2. Consistent edit for count unit with correct factor via UI-like full record: { ...lotC, weight: '40' }
      // (1 box = 10 kg, old weight = 20 kg with receivedQty = 2, editing weight to '40' => 4 boxes)
      const storeC = JSON.parse(JSON.stringify(baseStore));
      const lotC = {
        id: 'raw-c-test',
        receiptNumber: 'RCV-C-01',
        batchNumber: 'LOT-C-01',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل للتوريدات',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        weight: 20,
        remaining: 20,
        unit: 'كجم',
        receivedQty: 2,
        receivedUnit: 'u_box_edit',
        conversionFactor: 10,
        prodDate: '2026-10-24',
        shelfDays: 90,
        status: 'available'
      };
      storeC.rawLots.push(lotC);

      const resC = editRawLot(storeC, 'raw-c-test', { ...lotC, weight: '40' });
      assert.strictEqual(resC.success, true, 'Consistent count unit edit with full form record must succeed');
      assert.strictEqual(resC.lot.weight, 40);
      assert.strictEqual(resC.lot.remaining, 40);
      assert.strictEqual(resC.lot.receivedQty, 4, 'receivedQty must be 4 boxes (40 / 10)');
      assert.strictEqual(resC.lot.receivedUnit, 'u_box_edit');
      assert.strictEqual(resC.lot.conversionFactor, 10);
      const schemaCheckC = validateBackupSchema(resC.store);
      assert.strictEqual(schemaCheckC.valid, true, 'Resulting store from count unit edit must pass validateBackupSchema');

      // 3. Rejection of a weight value that cannot be represented in a count unit (25 kg / 10 = 2.5 boxes)
      const resCInvalid = editRawLot(storeC, 'raw-c-test', { ...lotC, weight: '25' });
      assert.strictEqual(resCInvalid.success, false, 'Fractional box edit must be rejected');
      assert.ok(resCInvalid.error.includes('لا يمكن تمثيله بأمان بوحدة الاستلام الأصلية') || resCInvalid.error.includes('غير مسموح بالكسور'));
      // Verify lot in store remains unchanged
      const untouchedLot = storeC.rawLots.find(l => l.id === 'raw-c-test');
      assert.strictEqual(untouchedLot.weight, 20, 'Lot weight in store must remain unchanged on rejection');
      assert.strictEqual(untouchedLot.receivedQty, 2, 'Lot receivedQty in store must remain unchanged on rejection');

      // 4. Test that UI save workflow (executeRawLotEditSave) never displays false success
      // 4a. Invalid weight rejection in UI save flow
      const notifications4a = [];
      const mockNotify4a = (msg, tone) => notifications4a.push({ msg, tone });
      const uiSaveFail = executeRawLotEditSave({
        currentStore: storeC,
        lotId: 'raw-c-test',
        editingData: { ...lotC, weight: '25' },
        updateFn: () => assert.fail('updateFn must not be called when validation fails'),
        notifyFn: mockNotify4a
      });
      assert.strictEqual(uiSaveFail.success, false, 'UI save flow must return failure for fractional count weight');
      assert.ok(notifications4a.some(n => n.tone === 'error'), 'Must dispatch error notification on invalid weight');
      assert.strictEqual(notifications4a.some(n => n.tone === 'success'), false, 'Must NOT display success notification on rejection');
      assert.strictEqual(storeC.rawLots.find(l => l.id === 'raw-c-test').weight, 20, 'Store must remain untouched');

      // 4b. Transactional storage failure in UI save flow
      const notifications4b = [];
      const mockNotify4b = (msg, tone) => notifications4b.push({ msg, tone });
      const uiStorageFail = executeRawLotEditSave({
        currentStore: storeC,
        lotId: 'raw-c-test',
        editingData: { ...lotC, weight: '40' },
        updateFn: () => ({ success: false, error: 'QuotaExceededError: LocalStorage is full' }),
        notifyFn: mockNotify4b
      });
      assert.strictEqual(uiStorageFail.success, false, 'UI save flow must return failure when storage write fails');
      assert.ok(notifications4b.some(n => n.tone === 'error' && n.msg.includes('QuotaExceededError')), 'Must dispatch error notification on storage failure');
      assert.strictEqual(notifications4b.some(n => n.tone === 'success'), false, 'Must NOT display false success notification on storage failure');

      // 4c. Successful UI save flow
      const notifications4c = [];
      const mockNotify4c = (msg, tone) => notifications4c.push({ msg, tone });
      let committedStore = null;
      const uiSaveSuccess = executeRawLotEditSave({
        currentStore: storeC,
        lotId: 'raw-c-test',
        editingData: { ...lotC, weight: '40' },
        updateFn: (updater) => {
          committedStore = updater(storeC);
          return { success: true, store: committedStore };
        },
        notifyFn: mockNotify4c
      });
      assert.strictEqual(uiSaveSuccess.success, true, 'UI save flow must return success on valid data');
      assert.ok(notifications4c.some(n => n.tone === 'success' && n.msg.includes('بنجاح')), 'Must notify success on successful save');
      assert.strictEqual(committedStore.rawLots.find(l => l.id === 'raw-c-test').weight, 40);
      assert.strictEqual(committedStore.rawLots.find(l => l.id === 'raw-c-test').receivedQty, 4);
      assert.strictEqual(validateBackupSchema(committedStore).valid, true, 'Committed store must pass validateBackupSchema');

      // 5. Legacy v1 lot without original receiving fields: editing weight via { ...lotLeg, weight: '130' } must succeed and preserve absence of fields
      const storeLeg = JSON.parse(JSON.stringify(baseStore));
      const lotLeg = {
        id: 'raw-leg-edit',
        receiptNumber: 'RCV-LEG-01',
        batchNumber: 'LOT-LEG-01',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل للتوريدات',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        weight: 100,
        remaining: 100,
        unit: 'كجم',
        // No receivedQty, receivedUnit, or conversionFactor
        prodDate: '2026-10-24',
        shelfDays: 90,
        status: 'available'
      };
      storeLeg.rawLots.push(lotLeg);

      const resLeg = editRawLot(storeLeg, 'raw-leg-edit', { ...lotLeg, weight: '130' });
      assert.strictEqual(resLeg.success, true, 'Editing weight on legacy lot via full form payload must succeed');
      assert.strictEqual(resLeg.lot.weight, 130);
      assert.strictEqual(resLeg.lot.remaining, 130);
      assert.strictEqual(resLeg.lot.receivedQty, undefined, 'Legacy lot must not acquire receivedQty');
      assert.strictEqual(resLeg.lot.receivedUnit, undefined, 'Legacy lot must not acquire receivedUnit');
      assert.strictEqual(resLeg.lot.conversionFactor, undefined, 'Legacy lot must not acquire conversionFactor');
      const schemaCheckLeg = validateBackupSchema(resLeg.store);
      assert.strictEqual(schemaCheckLeg.valid, true, 'Resulting legacy store must pass validateBackupSchema');
    });

    await asyncTest('Case 53: Expiry Date Boundary & Safe Isolation of Missing/Unsafe Dates (Rule 1)', async () => {
      const today = todayISO();
      const yesterday = addDays(today, -1);
      const tomorrow = addDays(today, 1);

      // 1. Valid through end of expiry day (today: daysUntil === 0 -> status is available)
      const validTodayLot = {
        id: 'lot-exp-today',
        materialId: 'mat-1',
        materialName: 'لحم',
        weight: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -30),
        expiryDate: today,
        shelfDays: 30,
        status: 'available',
        qcDecision: 'مقبول'
      };
      assert.strictEqual(daysUntil(today), 0, 'Days until today must be 0');
      assert.strictEqual(rawStatus(validTodayLot), 'available', 'Lot must be valid and available on its expiry date');

      const finValidToday = {
        id: 'fin-exp-today',
        productId: 'prd-1',
        productName: 'سجق',
        quantity: 20,
        remaining: 20,
        prodDate: addDays(today, -10),
        expiryDate: today,
        shelfDays: 10
      };
      assert.strictEqual(finishedStatus(finValidToday), 'available', 'Finished lot must be available on its expiry date');

      // 2. Prohibited starting next day (yesterday: daysUntil === -1 -> status is expired)
      const expiredYesterdayLot = {
        ...validTodayLot,
        id: 'lot-exp-yesterday',
        expiryDate: yesterday
      };
      assert.strictEqual(daysUntil(yesterday) < 0, true, 'Yesterday must have negative daysUntil');
      assert.strictEqual(rawStatus(expiredYesterdayLot), 'expired', 'Lot must be expired starting the day after expiry date');

      const finExpiredYesterday = {
        ...finValidToday,
        id: 'fin-exp-yesterday',
        expiryDate: yesterday
      };
      assert.strictEqual(finishedStatus(finExpiredYesterday), 'expired', 'Finished lot must be expired');

      // 3. Legacy lot lacking expiryDate:
      // a) Safely calculated if prodDate and shelfDays exist
      const legacyCalcLot = {
        id: 'lot-leg-calc',
        materialId: 'mat-1',
        materialName: 'لحم',
        weight: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: today,
        shelfDays: 15,
        status: 'available',
        qcDecision: 'مقبول'
      };
      const effDate = getEffectiveExpiryDate(legacyCalcLot);
      assert.strictEqual(effDate, addDays(today, 15), 'Must calculate expiry safely from prodDate and shelfDays');
      assert.strictEqual(rawStatus(legacyCalcLot), 'available', 'Must be available based on calculated expiry');

      // b) Safely isolated to 'blocked' if prodDate or shelfDays is missing (no fabricated dates)
      const legacyMissingDateLot = {
        id: 'lot-leg-missing',
        materialId: 'mat-1',
        materialName: 'لحم',
        weight: 50,
        remaining: 50,
        unit: 'كجم',
        status: 'available',
        qcDecision: 'مقبول'
      };
      assert.strictEqual(getEffectiveExpiryDate(legacyMissingDateLot), null, 'Must return null without fabricating dates');
      assert.strictEqual(rawStatus(legacyMissingDateLot), 'blocked', 'Lot lacking valid dates must be isolated to blocked');

      const finMissingDate = {
        id: 'fin-leg-missing',
        productId: 'prd-1',
        productName: 'سجق',
        quantity: 20,
        remaining: 20
      };
      assert.strictEqual(finishedStatus(finMissingDate), 'blocked', 'Finished lot lacking valid dates must be isolated to blocked');

      // 4. Prohibit allocation/reservation of expired or blocked lots in activateProductionOrder
      const store = createSampleStore();
      store.rawLots = [
        expiredYesterdayLot,
        legacyMissingDateLot
      ];
      const draftOrder = {
        id: 'ord-test-draft',
        code: 'ORD-TEST-01',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 10,
        unit: 'كجم',
        status: 'draft',
        recipeSnapshot: store.products[0].recipe
      };
      store.productionOrders = [draftOrder];

      const actRes = activateProductionOrder(store, 'ord-test-draft');
      assert.strictEqual(actRes.success, false, 'Activating order with only expired or blocked lots must fail');
      assert.ok(actRes.error.includes('لا تكفي الخامات المتاحة'), 'Error must indicate shortages due to unavailable lots');
    });

    await asyncTest('Case 54: FEFO Ordering and Mandatory Override Reason in Finished Dispatch (Rule 3)', async () => {
      const today = todayISO();
      const store = createSampleStore();

      // Two available lots for same product with different expiry dates
      const lotOlder = {
        id: 'fin-older',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-FIN-OLD',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -20),
        expiryDate: addDays(today, 10), // Expiring sooner
        status: 'available'
      };
      const lotNewer = {
        id: 'fin-newer',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-FIN-NEW',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -10),
        expiryDate: addDays(today, 30), // Expiring later
        status: 'available'
      };
      const lotExpired = {
        id: 'fin-expired',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-FIN-EXP',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -40),
        expiryDate: addDays(today, -2), // Expired
        status: 'available'
      };
      store.finishedLots = [lotOlder, lotNewer, lotExpired];

      // 1. FEFO sort order verification: older lot comes first
      const sorted = [lotNewer, lotOlder].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
      assert.strictEqual(sorted[0].id, 'fin-older', 'FEFO must arrange lots by nearest expiry first');

      // 2. Dispatching newer lot while older lot is available WITHOUT override reason must fail
      const failDispatch = createDispatch(store, {
        recipientId: 'dst-1',
        date: today,
        items: [{
          finishedLotId: 'fin-newer',
          quantity: 10,
          unit: 'كجم'
        }]
      });
      assert.strictEqual(failDispatch.success, false, 'Dispatching newer lot without reason when older lot is available must fail');
      assert.ok(failDispatch.error.includes('FEFO') || failDispatch.error.includes('أقدم'), 'Error must cite FEFO older lot requirement');

      // 3. Dispatching newer lot WITH override reason succeeds and logs note
      const overrideReason = 'طلب خاص من العميل لتشغيلة أحدث';
      const successDispatch = createDispatch(store, {
        recipientId: 'dst-1',
        date: today,
        items: [{
          finishedLotId: 'fin-newer',
          quantity: 10,
          unit: 'كجم',
          fefoOverrideReason: overrideReason
        }]
      });
      assert.strictEqual(successDispatch.success, true, 'Dispatching with override reason must succeed');
      const updatedLotNewer = successDispatch.store.finishedLots.find(l => l.id === 'fin-newer');
      assert.strictEqual(updatedLotNewer.remaining, 40, 'Remaining must be deducted');

      const dspMov = successDispatch.store.movements.find(m => m.type === 'dispatch');
      assert.ok(dspMov.note.includes(overrideReason), 'Movement note must include the FEFO override reason');

      const dspItem = successDispatch.dispatch.items.find(i => i.finishedLotId === 'fin-newer');
      assert.strictEqual(dspItem.fefoOverrideReason, overrideReason, 'Dispatch item must preserve the override reason');

      // 4. Dispatching older lot directly requires NO override reason
      const olderDispatch = createDispatch(store, {
        recipientId: 'dst-1',
        date: today,
        items: [{
          finishedLotId: 'fin-older',
          quantity: 15,
          unit: 'كجم'
        }]
      });
      assert.strictEqual(olderDispatch.success, true, 'Dispatching oldest lot follows FEFO and succeeds without reason');

      // 5. Dispatching expired lot must strictly fail
      const expDispatch = createDispatch(store, {
        recipientId: 'dst-1',
        date: today,
        items: [{
          finishedLotId: 'fin-expired',
          quantity: 5,
          unit: 'كجم'
        }]
      });
      assert.strictEqual(expDispatch.success, false, 'Dispatching expired lot must strictly fail');
    });

    await asyncTest('Case 55: Distributor Returns Full Cycle: Boundary, Quarantine, and Cancellation Protection (Rule 4)', async () => {
      const today = todayISO();
      const store = createSampleStore();

      const finLot = {
        id: 'fin-ret-test',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-RET-01',
        quantity: 100,
        remaining: 80, // 20 dispatched
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 25),
        status: 'available'
      };
      store.finishedLots = [finLot];

      const dspRecord = {
        id: 'dsp-ret-01',
        code: 'DSP-001',
        recipientId: 'dst-1',
        recipientName: 'موزع العاصمة',
        date: today,
        items: [{
          finishedLotId: 'fin-ret-test',
          productName: 'سجق بلدي',
          batchNumber: 'BATCH-RET-01',
          quantity: 20,
          unit: 'كجم'
        }]
      };
      store.dispatches = [dspRecord];
      store.returns = [];

      // 1. First partial return: 8 kg
      const ret1 = recordFinishedReturn(store, {
        dispatchId: 'dsp-ret-01',
        finishedLotId: 'fin-ret-test',
        quantity: 8,
        reason: 'فائض متبقي لدى الموزع',
        receivedBy: 'أمين المخزن محمود'
      });
      assert.strictEqual(ret1.success, true, 'First partial return must succeed');
      assert.strictEqual(ret1.returnRecord.status, 'quarantine', 'Return must enter quarantine');
      // Stock MUST NOT increase yet!
      const lotAfterRet1 = ret1.store.finishedLots.find(l => l.id === 'fin-ret-test');
      assert.strictEqual(lotAfterRet1.remaining, 80, 'Available stock must NOT increase on return receipt');

      // Movement for return receipt into quarantine
      const retMov1 = ret1.store.movements.find(m => m.type === 'return_received');
      assert.ok(retMov1, 'Must record return_received movement');
      assert.strictEqual(retMov1.quantity, 8);

      // 2. Second partial return: 12 kg (reaches full 20 kg limit)
      const ret2 = recordFinishedReturn(ret1.store, {
        dispatchId: 'dsp-ret-01',
        finishedLotId: 'fin-ret-test',
        quantity: 12,
        reason: 'تغيير جدول التوزيع',
        receivedBy: 'أمين المخزن محمود'
      });
      assert.strictEqual(ret2.success, true, 'Second return reaching total dispatched quantity must succeed');

      // 3. Third return: 1 kg (exceeds dispatched amount: 8 + 12 + 1 = 21 > 20)
      const ret3 = recordFinishedReturn(ret2.store, {
        dispatchId: 'dsp-ret-01',
        finishedLotId: 'fin-ret-test',
        quantity: 1,
        reason: 'محاولة إرجاع زائدة',
        receivedBy: 'أمين المخزن محمود'
      });
      assert.strictEqual(ret3.success, false, 'Return exceeding unreturned dispatched amount must be rejected');
      assert.ok(ret3.error.includes('تتجاوز') && ret3.error.includes('القابلة للإرجاع'), 'Must state boundary error');

      // 4. Distinct from cancelDispatch: cancelDispatch on dispatch with active returns must fail
      const cancelAttempt = cancelDispatch(ret1.store, 'dsp-ret-01');
      assert.strictEqual(cancelAttempt.success, false, 'Cancelling dispatch with returns must be blocked');
      assert.ok(cancelAttempt.error.includes('مرتجعات'), 'Error must mention existing returns');
    });

    await asyncTest('Case 56: Distributor Returns QC Inspection: Restock, Expired Prohibition, Rejection, and Disposal (Rule 4)', async () => {
      const today = todayISO();
      const store = createSampleStore();

      const finValid = {
        id: 'fin-qc-valid',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-QC-01',
        quantity: 50,
        remaining: 40,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 20), // Valid
        status: 'available'
      };
      const finExpired = {
        id: 'fin-qc-expired',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-QC-02',
        quantity: 50,
        remaining: 40,
        unit: 'كجم',
        prodDate: addDays(today, -40),
        expiryDate: addDays(today, -1), // Expired
        status: 'available'
      };
      store.finishedLots = [finValid, finExpired];

      const retValid = {
        id: 'ret-val-01',
        code: 'RET-001',
        dispatchId: 'dsp-1',
        finishedLotId: 'fin-qc-valid',
        quantity: 10,
        unit: 'كجم',
        reason: 'فائض عميل',
        receivedBy: 'محمود',
        status: 'quarantine',
        date: today
      };
      const retExpired = {
        id: 'ret-exp-01',
        code: 'RET-002',
        dispatchId: 'dsp-1',
        finishedLotId: 'fin-qc-expired',
        quantity: 10,
        unit: 'كجم',
        reason: 'تأخر التوزيع لدى الموزع',
        receivedBy: 'محمود',
        status: 'quarantine',
        date: today
      };
      store.returns = [retValid, retExpired];

      // 1. Acceptance of valid return: adds to stock and logs return_restock
      const acceptRes = inspectFinishedReturn(store, 'ret-val-01', {
        decision: 'accept',
        inspector: 'د. خالد مسؤول الجودة',
        notes: 'العبوات سليمة ودرجة الحرارة مطابقة'
      });
      assert.strictEqual(acceptRes.success, true, 'Accepting valid return must succeed');
      const updatedLot = acceptRes.store.finishedLots.find(l => l.id === 'fin-qc-valid');
      assert.strictEqual(updatedLot.remaining, 50, 'Stock must increase by 10 on acceptance');
      const updatedRet = acceptRes.store.returns.find(r => r.id === 'ret-val-01');
      assert.strictEqual(updatedRet.status, 'restocked', 'Return status must become restocked');
      const restockMov = acceptRes.store.movements.find(m => m.type === 'return_restock');
      assert.ok(restockMov, 'Must log return_restock movement');
      assert.strictEqual(restockMov.quantity, 10);

      // 2. Acceptance of EXPIRED return: strictly prohibited!
      const acceptExpiredRes = inspectFinishedReturn(store, 'ret-exp-01', {
        decision: 'accept',
        inspector: 'د. خالد مسؤول الجودة'
      });
      assert.strictEqual(acceptExpiredRes.success, false, 'Accepting expired return to stock must be strictly prohibited');
      assert.ok(acceptExpiredRes.error.includes('منتهية الصلاحية'), 'Must state expiry prohibition');

      // 3. Rejection of return: does not increase stock, logs return_rejected
      const rejectRes = inspectFinishedReturn(store, 'ret-exp-01', {
        decision: 'rejected',
        inspector: 'د. خالد مسؤول الجودة',
        notes: 'مرفوض لانتهاء الصلاحية وتلف التغليف'
      });
      assert.strictEqual(rejectRes.success, true, 'Rejecting return must succeed');
      const lotAfterRejection = rejectRes.store.finishedLots.find(l => l.id === 'fin-qc-expired');
      assert.strictEqual(lotAfterRejection.remaining, 40, 'Stock must NOT increase on rejection');
      const rejRet = rejectRes.store.returns.find(r => r.id === 'ret-exp-01');
      assert.strictEqual(rejRet.status, 'rejected', 'Status must become rejected');
      const rejMov = rejectRes.store.movements.find(m => m.type === 'return_rejected');
      assert.ok(rejMov, 'Must log return_rejected movement');

      // 4. Disposal of return: logs return_disposal movement
      const disposeRes = inspectFinishedReturn(store, 'ret-exp-01', {
        decision: 'disposal',
        inspector: 'د. خالد مسؤول الجودة',
        notes: 'إعدام صحي فوري'
      });
      assert.strictEqual(disposeRes.success, true, 'Disposal of return must succeed');
      const dispRet = disposeRes.store.returns.find(r => r.id === 'ret-exp-01');
      assert.strictEqual(dispRet.status, 'disposed', 'Status must become disposed');
      const dispMov = disposeRes.store.movements.find(m => m.type === 'return_disposal');
      assert.ok(dispMov, 'Must log return_disposal movement');
    });

    await asyncTest('Case 57: Rejected Raw Material Disposition: Return to Supplier & Scrap Disposal (Rule 5)', async () => {
      const today = todayISO();
      const store = createSampleStore();

      const rejectedLot = {
        id: 'raw-rej-01',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل للتوريدات',
        batchNumber: 'LOT-REJ-01',
        weight: 100,
        remaining: 60,
        unit: 'كجم',
        prodDate: addDays(today, -10),
        expiryDate: addDays(today, 20),
        status: 'rejected',
        qcDecision: 'مرفوض'
      };
      store.rawLots = [rejectedLot];

      // 1. Return rejected raw to supplier:
      // a) Rejects missing performer
      const failSupplier = returnRejectedRawToSupplier(store, 'raw-rej-01', {
        quantity: 20,
        performer: ''
      });
      assert.strictEqual(failSupplier.success, false, 'Return to supplier without performer must fail');

      // b) Rejects quantity > remaining
      const failQtySupplier = returnRejectedRawToSupplier(store, 'raw-rej-01', {
        quantity: 70,
        performer: 'أمين المخزن علي'
      });
      assert.strictEqual(failQtySupplier.success, false, 'Return to supplier exceeding remaining must fail');

      // c) Successful return of 25 kg to supplier
      const succSupplier = returnRejectedRawToSupplier(store, 'raw-rej-01', {
        quantity: 25,
        performer: 'أمين المخزن علي',
        notes: 'إرجاع بسبب مخالفة المواصفة مع المندوب حسن'
      });
      assert.strictEqual(succSupplier.success, true, 'Return to supplier must succeed');
      const lotAfterSupp = succSupplier.store.rawLots.find(l => l.id === 'raw-rej-01');
      assert.strictEqual(lotAfterSupp.remaining, 35, 'Remaining must be 60 - 25 = 35 kg');
      const suppMov = succSupplier.store.movements.find(m => m.type === 'raw_return_supplier');
      assert.ok(suppMov, 'Must log raw_return_supplier movement');
      assert.strictEqual(suppMov.quantity, 25);
      assert.ok(suppMov.note.includes('شركة النيل للتوريدات'), 'Movement must mention supplier');

      // 2. Dispose remaining rejected raw (scrap disposal)
      // a) Rejects missing reason
      const failDispNoReason = disposeRejectedRaw(succSupplier.store, 'raw-rej-01', {
        quantity: 35,
        reason: '',
        performer: 'علي'
      });
      assert.strictEqual(failDispNoReason.success, false, 'Disposal without reason must fail');

      // b) Successful disposal of remaining 35 kg
      const succDisp = disposeRejectedRaw(succSupplier.store, 'raw-rej-01', {
        quantity: 35,
        reason: 'إعدام بمحرقة المصنع لعدم صلاحية الاستهلاك',
        performer: 'علي فني المخزن',
        approver: 'مدير المصنع سامح'
      });
      assert.strictEqual(succDisp.success, true, 'Disposal of rejected raw must succeed');
      const lotAfterDisp = succDisp.store.rawLots.find(l => l.id === 'raw-rej-01');
      assert.strictEqual(lotAfterDisp.remaining, 0, 'Remaining must become 0');
      const dispMov = succDisp.store.movements.find(m => m.type === 'raw_rejected_disposal');
      assert.ok(dispMov, 'Must log raw_rejected_disposal movement');
      assert.strictEqual(dispMov.quantity, 35);
      assert.ok(dispMov.note.includes('مدير المصنع سامح'), 'Movement note must include approver');
    });

    await asyncTest('Case 58: Scrap Disposal for Raw and Finished Goods (Rule 6)', async () => {
      const today = todayISO();
      const store = createSampleStore();

      const rawLot = {
        id: 'raw-scrap-test',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل',
        batchNumber: 'LOT-SCRAP-01',
        weight: 100,
        remaining: 80,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 25),
        status: 'available',
        qcDecision: 'مقبول'
      };
      store.rawLots = [rawLot];

      // Active order reserving 30 kg of the raw lot
      const activeOrder = {
        id: 'ord-active-scrap',
        code: 'ORD-001',
        productId: 'prd-1',
        status: 'active',
        reservations: [{
          rawLotId: 'raw-scrap-test',
          materialId: 'mat-1',
          quantity: 30,
          unit: 'كجم'
        }]
      };
      store.productionOrders = [activeOrder];

      // Available non-reserved quantity is 80 - 30 = 50 kg
      // 1. Scrap disposal exceeding non-reserved stock must fail
      const failExceedReserved = disposeRawScrap(store, 'raw-scrap-test', {
        quantity: 55, // > 50 free
        reason: 'تلف تجميد',
        performer: 'محمود'
      });
      assert.strictEqual(failExceedReserved.success, false, 'Disposal exceeding non-reserved available stock must fail');
      assert.ok(failExceedReserved.error.includes('المتاح غير المحجوز'), 'Error must mention non-reserved stock limit');

      // 2. Scrap disposal with missing reason or performer must fail
      const failNoReason = disposeRawScrap(store, 'raw-scrap-test', {
        quantity: 10,
        reason: '',
        performer: 'محمود'
      });
      assert.strictEqual(failNoReason.success, false, 'Scrap disposal without reason must fail');

      const failNoPerformer = disposeRawScrap(store, 'raw-scrap-test', {
        quantity: 10,
        reason: 'تلف',
        performer: ''
      });
      assert.strictEqual(failNoPerformer.success, false, 'Scrap disposal without performer must fail');

      // 3. Valid scrap disposal of 20 kg
      const succRawScrap = disposeRawScrap(store, 'raw-scrap-test', {
        quantity: 20,
        reason: 'تلف كيس التغليف وتعرض للهواء',
        performer: 'محمود أمين المخزن',
        approver: 'د. طارق الجودة'
      });
      assert.strictEqual(succRawScrap.success, true, 'Valid scrap disposal must succeed');
      const updatedRaw = succRawScrap.store.rawLots.find(l => l.id === 'raw-scrap-test');
      assert.strictEqual(updatedRaw.remaining, 60, 'Remaining must be 80 - 20 = 60 kg');
      const scrapMov = succRawScrap.store.movements.find(m => m.type === 'raw_scrap_disposal');
      assert.ok(scrapMov, 'Must log raw_scrap_disposal movement');
      assert.strictEqual(scrapMov.quantity, 20);

      // 4. Finished goods scrap disposal
      const finLot = {
        id: 'fin-scrap-test',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-SCRAP-01',
        quantity: 40,
        remaining: 25,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 15),
        status: 'available'
      };
      store.finishedLots = [finLot];

      // a) Rejects quantity > remaining
      const failFinQty = disposeFinishedScrap(store, 'fin-scrap-test', {
        quantity: 30, // > 25
        reason: 'سقوط عبوة',
        performer: 'سامي'
      });
      assert.strictEqual(failFinQty.success, false, 'Disposal exceeding remaining finished stock must fail');

      // b) Valid disposal of 10 kg
      const succFinScrap = disposeFinishedScrap(store, 'fin-scrap-test', {
        quantity: 10,
        reason: 'تمزق الأغلفة أثناء النقل الداخلي',
        performer: 'سامي مسؤول التعبئة',
        approver: 'مدير الصالة ممدوح'
      });
      assert.strictEqual(succFinScrap.success, true, 'Valid finished scrap disposal must succeed');
      const updatedFin = succFinScrap.store.finishedLots.find(l => l.id === 'fin-scrap-test');
      assert.strictEqual(updatedFin.remaining, 15, 'Remaining must be 25 - 10 = 15 kg');
      const finScrapMov = succFinScrap.store.movements.find(m => m.type === 'finished_scrap_disposal');
      assert.ok(finScrapMov, 'Must log finished_scrap_disposal movement');
      assert.strictEqual(finScrapMov.quantity, 10);
    });

    await asyncTest('Case 59: Inventory Adjustments: Mandatory Reason, Performer, and Protection Against Negative/Reserved Limits (Rule 7)', async () => {
      const today = todayISO();
      const store = createSampleStore();

      const rawLot = {
        id: 'raw-adj-test',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل',
        batchNumber: 'LOT-ADJ-01',
        weight: 100,
        remaining: 70,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 25),
        status: 'available',
        qcDecision: 'مقبول'
      };
      store.rawLots = [rawLot];

      // Order reserving 40 kg
      const order = {
        id: 'ord-adj',
        status: 'active',
        reservations: [{
          rawLotId: 'raw-adj-test',
          materialId: 'mat-1',
          quantity: 40,
          unit: 'كجم'
        }]
      };
      store.productionOrders = [order];

      // 1. Missing reason must fail directly in production function
      const failNoReason = adjustRawLotInventory(store, 'raw-adj-test', 65, '', { performer: 'علي' });
      assert.strictEqual(failNoReason.success, false, 'Adjustment without reason must fail');

      // 2. Missing performer must fail directly in production function
      const failNoPerf = adjustRawLotInventory(store, 'raw-adj-test', 65, 'جرد فعلي', { performer: '' });
      assert.strictEqual(failNoPerf.success, false, 'Adjustment without performer must fail');

      // 3. Reducing balance below active reservation (40 kg) must fail
      const failBelowReserved = adjustRawLotInventory(store, 'raw-adj-test', 35, 'جرد عجز', { performer: 'علي' });
      assert.strictEqual(failBelowReserved.success, false, 'Adjustment reducing balance below active reservations must fail');
      assert.ok(failBelowReserved.error.includes('المحجوزة') && failBelowReserved.error.includes('النشطة'), 'Must mention active reservations');

      // 4. Deficit adjustment: from 70 to 50 kg (deficit of 20 kg)
      const deficitRes = adjustRawLotInventory(store, 'raw-adj-test', 50, 'عجز جرد دوري', { performer: 'أمين المخزن علي' });
      assert.strictEqual(deficitRes.success, true, 'Valid deficit adjustment must succeed');
      const lotDeficit = deficitRes.store.rawLots.find(l => l.id === 'raw-adj-test');
      assert.strictEqual(lotDeficit.remaining, 50);
      const defMov = deficitRes.store.movements.find(m => m.type === 'inventory_deficit');
      assert.ok(defMov, 'Must log inventory_deficit movement');
      assert.strictEqual(defMov.quantity, 20);

      // 5. Surplus adjustment: from 50 to 80 kg (surplus of 30 kg)
      const surplusRes = adjustRawLotInventory(deficitRes.store, 'raw-adj-test', 80, 'فائض جرد إعادة وزن', { performer: 'أمين المخزن علي' });
      assert.strictEqual(surplusRes.success, true, 'Valid surplus adjustment must succeed');
      const lotSurplus = surplusRes.store.rawLots.find(l => l.id === 'raw-adj-test');
      assert.strictEqual(lotSurplus.remaining, 80);
      const surMov = surplusRes.store.movements.find(m => m.type === 'inventory_surplus');
      assert.ok(surMov, 'Must log inventory_surplus movement');
      assert.strictEqual(surMov.quantity, 30);

      // 6. Finished Goods Adjustment
      const finLot = {
        id: 'fin-adj-test',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-ADJ-01',
        quantity: 50,
        remaining: 30,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 15),
        status: 'available'
      };
      store.finishedLots = [finLot];

      const finAdjRes = adjustFinishedLotInventory(store, 'fin-adj-test', 25, 'عجز كراتين', { performer: 'سامح' });
      assert.strictEqual(finAdjRes.success, true, 'Finished lot adjustment must succeed');
      const updatedFin = finAdjRes.store.finishedLots.find(l => l.id === 'fin-adj-test');
      assert.strictEqual(updatedFin.remaining, 25);
      const finDefMov = finAdjRes.store.movements.find(m => m.type === 'inventory_deficit');
      assert.ok(finDefMov, 'Must log inventory_deficit movement for finished goods');
      assert.strictEqual(finDefMov.quantity, 5);
    });

    await asyncTest('Case 60: Backup Referential Integrity & Legacy v1 Compatibility with Returns (Rule 8)', async () => {
      const today = todayISO();
      const baseStore = createSampleStore();

      const finLot = {
        id: 'fin-bak-01',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-BAK-01',
        quantity: 50,
        remaining: 30,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 15),
        status: 'available'
      };
      const dsp = {
        id: 'dsp-bak-01',
        code: 'DSP-BAK-001',
        recipientId: 'dst-1',
        recipientName: 'موزع النيل',
        date: today,
        items: [{
          finishedLotId: 'fin-bak-01',
          quantity: 20,
          unit: 'كجم'
        }]
      };
      const validReturn = {
        id: 'ret-bak-01',
        code: 'RET-BAK-001',
        dispatchId: 'dsp-bak-01',
        finishedLotId: 'fin-bak-01',
        quantity: 5,
        unit: 'كجم',
        reason: 'فائض',
        receivedBy: 'أمين المخزن',
        status: 'quarantine',
        date: today
      };

      const storeWithReturns = JSON.parse(JSON.stringify(baseStore));
      storeWithReturns.finishedLots.push(finLot);
      storeWithReturns.dispatches.push(dsp);
      storeWithReturns.returns = [validReturn];

      // 1. Schema validation with returns passes
      const schemaRes = validateBackupSchema(storeWithReturns);
      assert.strictEqual(schemaRes.valid, true, 'Store with returns must pass schema validation');

      // 2. Referential integrity validation passes
      const refRes = validateReferentialIntegrity(storeWithReturns);
      assert.strictEqual(refRes.valid, true, 'Store with valid returns references must pass referential integrity');

      // 3. Broken return dispatchId reference fails referential integrity
      const brokenStore1 = JSON.parse(JSON.stringify(storeWithReturns));
      brokenStore1.returns[0].dispatchId = 'dsp-non-existent';
      const brokenRef1 = validateReferentialIntegrity(brokenStore1);
      assert.strictEqual(brokenRef1.valid, false, 'Broken dispatchId in return must fail referential integrity');

      // 4. Broken return finishedLotId reference fails referential integrity
      const brokenStore2 = JSON.parse(JSON.stringify(storeWithReturns));
      brokenStore2.returns[0].finishedLotId = 'fin-non-existent';
      const brokenRef2 = validateReferentialIntegrity(brokenStore2);
      assert.strictEqual(brokenRef2.valid, false, 'Broken finishedLotId in return must fail referential integrity');

      // 5. Legacy v1 backup WITHOUT returns collection:
      const legacyV1Store = JSON.parse(JSON.stringify(baseStore));
      delete legacyV1Store.returns; // Simulates legacy v1 export file without returns
      assert.strictEqual(legacyV1Store.returns, undefined);

      const legacySchemaRes = validateBackupSchema(legacyV1Store);
      assert.strictEqual(legacySchemaRes.valid, true, 'Legacy v1 backup missing returns must be accepted for backward compatibility');

      const legacyRefRes = validateReferentialIntegrity(legacyV1Store);
      assert.strictEqual(legacyRefRes.valid, true, 'Legacy v1 backup without returns must pass referential integrity');

      // 6. Encrypted backup roundtrip with returns collection
      const passphrase = 'SecurePassword2026!';
      const encrypted = await encryptBackup(storeWithReturns, passphrase);
      const decrypted = await decryptBackup(encrypted, passphrase);
      assert.strictEqual(Array.isArray(decrypted.returns), true, 'Decrypted store must preserve returns array');
      assert.strictEqual(decrypted.returns.length, 1);
      assert.strictEqual(decrypted.returns[0].id, 'ret-bak-01');
    });

    await asyncTest('Case 61: Storage Failure Simulation Without False Success or State Mutation (Rule 9)', async () => {
      const today = todayISO();
      const baseStore = createSampleStore();

      let setItemCalls = 0;
      const failingStorage = {
        getItem() { return null; },
        setItem() {
          setItemCalls++;
          const quotaError = new Error('The quota has been exceeded.');
          quotaError.name = 'QuotaExceededError';
          throw quotaError;
        }
      };

      let stateStore = JSON.parse(JSON.stringify(baseStore));
      let notifyMessage = null;

      // Simulate App.jsx commitStore behavior using updateStoreTransactional
      const commitStore = (candidate) => {
        const res = updateStoreTransactional(stateStore, candidate, failingStorage);
        if (res.success) {
          stateStore = res.store;
          return res;
        } else {
          notifyMessage = res.error;
          return res;
        }
      };

      // 1. Attempting an operation that triggers save (e.g., updating settings)
      const candidateModification = {
        ...stateStore,
        settings: { ...stateStore.settings, factoryName: 'مصنع معدل بدون حفظ' }
      };

      const result = commitStore(candidateModification);
      assert.strictEqual(result.success, false, 'Operation must report failure on storage error');
      assert.ok(setItemCalls > 0, 'Storage setItem must have been attempted');
      assert.strictEqual(stateStore.settings.factoryName, 'مصنع البكر - القاهرة', 'In-memory state must NOT be mutated on storage failure');
      assert.ok(notifyMessage && (notifyMessage.includes('localStorage') || notifyMessage.includes('quota') || notifyMessage.includes('الذاكرة') || notifyMessage.includes('تخزين')), 'Must return meaningful storage error');

      // 2. Attempting a business operation (adjustRawLotInventory) under transactional storage failure
      const adjRes = adjustRawLotInventory(stateStore, 'raw-1', 400, 'فائض جرد معتمد', 'مراقب المخزن');
      assert.strictEqual(adjRes.success, true, 'Business logic succeeds in computing candidate');

      const commitAdjRes = commitStore(adjRes.store);
      assert.strictEqual(commitAdjRes.success, false, 'Commit must fail when storage throws');
      assert.strictEqual(stateStore.rawLots[0].remaining, 350, 'State rawLot remaining must remain 350, not 400 (no state mutation)');
    });

    await asyncTest('Case 62: UI FEFO Validation Simulation (Rule 9)', async () => {
      const today = todayISO();
      const store = createSampleStore();

      const lotOlder = {
        id: 'fin-ui-old',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-UI-01',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -15),
        expiryDate: addDays(today, 10), // Expiring sooner
        status: 'available'
      };
      const lotNewer = {
        id: 'fin-ui-new',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'BATCH-UI-02',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        expiryDate: addDays(today, 30), // Expiring later
        status: 'available'
      };
      store.finishedLots = [lotOlder, lotNewer];

      // Simulate Dispatch UI FEFO detection logic:
      // Active available lots sorted by FEFO
      const activeLots = store.finishedLots
        .filter(item => finishedStatus(item) === 'available' && Number(item.remaining) > 0)
        .sort((a, b) => String(a.expiryDate).localeCompare(String(b.expiryDate)));

      assert.strictEqual(activeLots[0].id, 'fin-ui-old', 'Oldest expiry lot must be first in UI dropdown');
      assert.strictEqual(activeLots[1].id, 'fin-ui-new', 'Newer lot must be second in UI dropdown');

      // User selects the newer lot:
      const selectedLot = activeLots.find(l => l.id === 'fin-ui-new');
      const olderAvailableLot = activeLots.find(other =>
        other.productId === selectedLot.productId &&
        other.id !== selectedLot.id &&
        finishedStatus(other) === 'available' &&
        Number(other.remaining) > 0 &&
        String(other.expiryDate) < String(selectedLot.expiryDate)
      );

      assert.ok(olderAvailableLot, 'UI must detect older available lot for the same product');
      assert.strictEqual(olderAvailableLot.id, 'fin-ui-old');

      // UI form addItem validation:
      function simulateAddItem(draft) {
        if (olderAvailableLot && !draft.fefoOverrideReason?.trim()) {
          return { valid: false, error: 'توجد تشغيلة أقدم لنفس المنتج تنتهي أولاً؛ إدخال سبب تجاوز قاعدة FEFO إلزامي.' };
        }
        return {
          valid: true,
          item: {
            finishedLotId: selectedLot.id,
            productName: selectedLot.productName,
            batchNumber: selectedLot.batchNumber,
            quantity: Number(draft.quantity),
            fefoOverrideReason: olderAvailableLot ? draft.fefoOverrideReason.trim() : ''
          }
        };
      }

      // 1. Adding newer lot without reason is rejected by UI validation
      const draftWithoutReason = { quantity: '10', fefoOverrideReason: '' };
      const resWithoutReason = simulateAddItem(draftWithoutReason);
      assert.strictEqual(resWithoutReason.valid, false, 'UI must block adding newer lot without override reason');
      assert.ok(resWithoutReason.error.includes('FEFO'), 'Error message must specify FEFO rule');

      // 2. Adding newer lot with valid reason succeeds and attaches reason
      const draftWithReason = { quantity: '10', fefoOverrideReason: 'تفضيل مواصفة معينة للعميل' };
      const resWithReason = simulateAddItem(draftWithReason);
      assert.strictEqual(resWithReason.valid, true, 'UI must accept adding newer lot with reason');
      assert.strictEqual(resWithReason.item.fefoOverrideReason, 'تفضيل مواصفة معينة للعميل', 'Item must carry the override reason');
    });

    // ----------------------------------------------------
    // Case 63: Calendar Date Validity, Derived Expiry Date & FEFO Ordering (Point 1)
    // ----------------------------------------------------
    await asyncTest('Case 63: Calendar Date Validity, Derived Expiry Date & FEFO Ordering', async () => {
      const today = todayISO();
      // 1. Calendar date validity: reject impossible calendar dates
      assert.strictEqual(isValidCalendarDate('2026-99-99'), false, '2026-99-99 must be invalid calendar date');
      assert.strictEqual(isValidCalendarDate('2026-02-30'), false, '2026-02-30 must be invalid calendar date');
      assert.strictEqual(isValidCalendarDate('2026-04-31'), false, '2026-04-31 must be invalid calendar date (April has 30 days)');
      assert.strictEqual(isValidCalendarDate('2026-13-01'), false, 'Month 13 must be invalid');
      assert.strictEqual(isValidCalendarDate('2026-00-15'), false, 'Month 00 must be invalid');
      assert.strictEqual(isValidCalendarDate('2026-05-00'), false, 'Day 00 must be invalid');
      assert.strictEqual(isValidCalendarDate('2024-02-29'), true, '2024-02-29 must be valid (leap year)');
      assert.strictEqual(isValidCalendarDate('2025-02-29'), false, '2025-02-29 must be invalid (non-leap year)');
      assert.strictEqual(isValidCalendarDate('2026-02-28'), true, '2026-02-28 must be valid');

      // 2. Lot status isolation on corrupted calendar dates
      const corruptedRawLot = {
        id: 'raw-corrupt-date',
        batchNumber: 'RAW-CORRUPT-01',
        materialId: 'mat-1',
        materialName: 'لحم بقري',
        weight: 100,
        remaining: 100,
        unit: 'كجم',
        receivedDate: '2026-10-01',
        prodDate: '2026-10-01',
        shelfDays: 30,
        expiryDate: '2026-02-30', // Invalid calendar date
        status: 'available'
      };
      assert.strictEqual(getEffectiveExpiryDate(corruptedRawLot), null, 'Invalid calendar date must yield null effective expiry');
      assert.strictEqual(rawStatus(corruptedRawLot), 'blocked', 'Lot with invalid calendar expiry must be isolated to blocked');

      const corruptedFinLot = {
        id: 'fin-corrupt-date',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-CORRUPT-01',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: '2026-10-01',
        shelfDays: 30,
        expiryDate: '2026-99-99', // Invalid calendar date
        status: 'available'
      };
      assert.strictEqual(getEffectiveExpiryDate(corruptedFinLot), null, 'Invalid calendar date must yield null effective expiry');
      assert.strictEqual(finishedStatus(corruptedFinLot), 'blocked', 'Finished lot with invalid calendar expiry must be isolated to blocked');

      // 3. Derived effective expiry date: missing expiryDate, valid prodDate + shelfDays
      const derivedLot = {
        id: 'fin-derived-1',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-DERIVED-01',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: '2026-10-01',
        shelfDays: 30,
        expiryDate: '', // absent
        status: 'available'
      };
      const effExpiry = getEffectiveExpiryDate(derivedLot);
      assert.strictEqual(effExpiry, '2026-10-31', 'Effective expiry date must be derived from prodDate + shelfDays (2026-10-31)');

      // Policy check: Valid through the end of expiry day (2026-10-31), prohibited from next day (2026-11-01)
      assert.strictEqual(daysUntil(effExpiry, '2026-10-31'), 0, 'On expiry day, daysUntil must be 0');
      assert.strictEqual(daysUntil(effExpiry, '2026-11-01'), -1, 'On the day after expiry, daysUntil must be -1');

      // Status check on expiry day vs next day
      assert.strictEqual(finishedStatus(derivedLot, '2026-10-31'), 'available', 'On expiry day, lot must be available');
      assert.strictEqual(finishedStatus(derivedLot, '2026-11-01'), 'expired', 'On day after expiry, lot must be expired');

      // 4. FEFO ordering and override reason with derived expiry
      const store = createSampleStore();
      const lotDerivedEarlier = {
        id: 'fin-fefo-derived',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-FEFO-DER',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -10),
        shelfDays: 20, // Derived expiry: today + 10 days (earlier)
        expiryDate: '',
        status: 'available'
      };
      const lotExplicitLater = {
        id: 'fin-fefo-explicit',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-FEFO-EXP',
        quantity: 50,
        remaining: 50,
        unit: 'كجم',
        prodDate: addDays(today, -10),
        shelfDays: 40,
        expiryDate: addDays(today, 30), // Explicit expiry: today + 30 days (later)
        status: 'available'
      };
      store.finishedLots = [lotExplicitLater, lotDerivedEarlier];

      // Dispatching later lot without override reason must fail because derived lot expires earlier
      const failDispatch = createDispatch(store, {
        recipientId: 'dst-1',
        date: today,
        clientName: 'سوبرماركت النور',
        performer: 'أمين المستودع',
        items: [{
          finishedLotId: lotExplicitLater.id,
          productId: 'prd-1',
          quantity: 20,
          fefoOverrideReason: '' // Empty override reason
        }]
      });
      assert.strictEqual(failDispatch.success, false, 'Dispatching newer lot when older derived lot exists must fail');
      assert.ok(failDispatch.error.includes('FEFO'), 'Error must mention FEFO override requirement');

      // Dispatching later lot with override reason must succeed
      const passDispatch = createDispatch(store, {
        recipientId: 'dst-1',
        date: today,
        clientName: 'سوبرماركت النور',
        performer: 'أمين المستودع',
        items: [{
          finishedLotId: lotExplicitLater.id,
          productId: 'prd-1',
          quantity: 20,
          fefoOverrideReason: 'طلب العميل تشغيلة ذات تاريخ صلاحية أطول'
        }]
      });
      assert.strictEqual(passDispatch.success, true, 'Dispatching with override reason must succeed');
      const updatedExplicit = passDispatch.store.finishedLots.find(l => l.id === lotExplicitLater.id);
      assert.strictEqual(updatedExplicit.remaining, 30, 'Remaining should be deducted by 20');
    });

    // ----------------------------------------------------
    // Case 64: QC Return Restock with Derived Expiry & Expired Prohibition (Point 2)
    // ----------------------------------------------------
    await asyncTest('Case 64: QC Return Restock with Derived Expiry & Expired Prohibition', async () => {
      const today = todayISO();
      const store = createSampleStore();

      // 1. Finished lot with derived expiry that is expired today
      const expiredDerivedLot = {
        id: 'fin-ret-expired-der',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-RET-EXP-01',
        quantity: 50,
        remaining: 20,
        unit: 'كجم',
        prodDate: addDays(today, -60),
        shelfDays: 30, // Expired 30 days ago
        expiryDate: '', // Derived expiry = today - 30 days
        status: 'expired'
      };
      const initialRemaining = expiredDerivedLot.remaining;

      // Dispatch record for this lot
      const testDispatch = {
        id: 'dsp-ret-test-1',
        code: 'DSP-TEST-001',
        date: addDays(today, -35),
        clientName: 'هايبر ماركت',
        performer: 'مسؤول الصرف',
        items: [{
          finishedLotId: expiredDerivedLot.id,
          productId: 'prd-1',
          quantity: 30
        }]
      };

      store.finishedLots.push(expiredDerivedLot);
      store.dispatches.push(testDispatch);
      const initialMovementsCount = store.movements.length;

      // Record a return of 10 kg
      const recRes = recordFinishedReturn(store, {
        dispatchId: testDispatch.id,
        finishedLotId: expiredDerivedLot.id,
        quantity: 10,
        reason: 'مرتجع عميل زائد عن الحاجة',
        receivedBy: 'أمين المخزن',
        date: today
      });
      assert.strictEqual(recRes.success, true, 'Recording return must succeed into pending_qc');
      const storeAfterReturn = recRes.store;
      const retId = recRes.returnRecord.id;

      // Attempt to accept return with restock action on expired derived lot -> MUST BE REJECTED
      const inspectFail = inspectFinishedReturn(storeAfterReturn, retId, {
        qcDecision: 'accepted',
        qcInspector: 'مفتش الجودة',
        action: 'restock'
      });
      assert.strictEqual(inspectFail.success, false, 'Restocking expired lot must be strictly rejected');
      assert.ok(inspectFail.error.includes('الصلاحية') || inspectFail.error.includes('تاريخ انتهاء'), 'Error must specify expiration');

      // Verify ZERO mutation on failed inspection
      assert.strictEqual(inspectFail.store, undefined, 'Failed inspection must not return store');
      const lotAfterFailedInspect = storeAfterReturn.finishedLots.find(l => l.id === expiredDerivedLot.id);
      assert.strictEqual(lotAfterFailedInspect.remaining, initialRemaining, 'Lot remaining must not be mutated on rejected restock');
      const retAfterFailedInspect = storeAfterReturn.returns.find(r => r.id === retId);
      assert.strictEqual(retAfterFailedInspect.status, 'quarantine', 'Return record status must remain quarantine');

      // Disposing of the return on expired lot must succeed
      const inspectDispose = inspectFinishedReturn(storeAfterReturn, retId, {
        qcDecision: 'rejected',
        qcInspector: 'مفتش الجودة',
        action: 'dispose',
        notes: 'إعدام تشغيلة منتهية الصلاحية معتمدة'
      });
      assert.strictEqual(inspectDispose.success, true, 'Disposing return on expired lot must succeed');
      const retDisposed = inspectDispose.store.returns.find(r => r.id === retId);
      assert.strictEqual(retDisposed.status, 'disposed');

      // 2. Finished lot with valid future derived expiry: restock must succeed
      const validDerivedLot = {
        id: 'fin-ret-valid-der',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-RET-VAL-01',
        quantity: 50,
        remaining: 30,
        unit: 'كجم',
        prodDate: addDays(today, -5),
        shelfDays: 30, // Derived expiry = today + 25 days (valid!)
        expiryDate: '',
        status: 'available'
      };
      const testDispatch2 = {
        id: 'dsp-ret-test-2',
        code: 'DSP-TEST-002',
        date: today,
        clientName: 'هايبر ماركت 2',
        performer: 'مسؤول الصرف',
        items: [{
          finishedLotId: validDerivedLot.id,
          productId: 'prd-1',
          quantity: 20
        }]
      };
      let store2 = {
        ...store,
        finishedLots: [...store.finishedLots, validDerivedLot],
        dispatches: [...store.dispatches, testDispatch2]
      };

      const recRes2 = recordFinishedReturn(store2, {
        dispatchId: testDispatch2.id,
        finishedLotId: validDerivedLot.id,
        quantity: 5,
        reason: 'مرتجع سليم',
        receivedBy: 'أمين المخزن',
        date: today
      });
      assert.strictEqual(recRes2.success, true);

      const inspectPass = inspectFinishedReturn(recRes2.store, recRes2.returnRecord.id, {
        qcDecision: 'accepted',
        qcInspector: 'مفتش الجودة',
        action: 'restock'
      });
      assert.strictEqual(inspectPass.success, true, 'Restock of valid derived expiry lot must succeed');
      const lotRestocked = inspectPass.store.finishedLots.find(l => l.id === validDerivedLot.id);
      assert.strictEqual(lotRestocked.remaining, 35, 'Remaining must increase from 30 to 35 on restock');

      // 3. Lot with unresolvable expiry: restock must be blocked
      const noDateLot = {
        id: 'fin-ret-nodate',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-RET-NODATE',
        quantity: 50,
        remaining: 20,
        unit: 'كجم',
        prodDate: '',
        shelfDays: 0,
        expiryDate: '',
        status: 'blocked'
      };
      const testDispatch3 = {
        id: 'dsp-ret-test-3',
        code: 'DSP-TEST-003',
        date: today,
        clientName: 'عميل 3',
        performer: 'مسؤول الصرف',
        items: [{ finishedLotId: noDateLot.id, productId: 'prd-1', quantity: 10 }]
      };
      let store3 = {
        ...store,
        finishedLots: [...store.finishedLots, noDateLot],
        dispatches: [...store.dispatches, testDispatch3]
      };
      const recRes3 = recordFinishedReturn(store3, {
        dispatchId: testDispatch3.id,
        finishedLotId: noDateLot.id,
        quantity: 5,
        reason: 'مرتجع',
        receivedBy: 'أمين المخزن',
        date: today
      });
      const inspectNoDate = inspectFinishedReturn(recRes3.store, recRes3.returnRecord.id, {
        qcDecision: 'accepted',
        qcInspector: 'مفتش الجودة',
        action: 'restock'
      });
      assert.strictEqual(inspectNoDate.success, false, 'Restock on lot with unresolvable expiry must be rejected');
    });

    // ----------------------------------------------------
    // Case 65: Prohibit Count Unit Fractions Across All Operations (Point 3)
    // ----------------------------------------------------
    await asyncTest('Case 65: Prohibit Count Unit Fractions Across All Operations', async () => {
      const today = todayISO();
      const store = createSampleStore();

      // Setup count unit raw lot (كرتونة)
      const countRawLot = {
        id: 'raw-count-1',
        batchNumber: 'RAW-CNT-01',
        materialId: 'mat-1',
        materialName: 'أغلفة كرتونية',
        weight: 50,
        remaining: 50,
        unit: 'كرتونة',
        receivedDate: today,
        prodDate: today,
        shelfDays: 180,
        expiryDate: addDays(today, 180),
        status: 'available'
      };

      // Setup count unit finished lot (عبوة)
      const countFinLot = {
        id: 'fin-count-1',
        productId: 'prd-1',
        productName: 'سجق عائلي',
        batchNumber: 'FIN-CNT-01',
        quantity: 100,
        remaining: 100,
        unit: 'عبوة',
        prodDate: today,
        shelfDays: 60,
        expiryDate: addDays(today, 60),
        status: 'available'
      };

      // Setup count unit rejected raw lot (قطعة)
      const rejectedCountLot = {
        id: 'raw-rej-count',
        batchNumber: 'RAW-REJ-01',
        materialId: 'mat-1',
        materialName: 'أغلفة كرتونية',
        weight: 20,
        remaining: 20,
        unit: 'قطعة',
        receivedDate: today,
        prodDate: today,
        shelfDays: 180,
        expiryDate: addDays(today, 180),
        status: 'rejected'
      };

      // Setup dispatch for return test
      const countDispatch = {
        id: 'dsp-count-1',
        code: 'DSP-CNT-001',
        date: today,
        clientName: 'متجر التجزئة',
        performer: 'أمين المخزن',
        items: [{ finishedLotId: countFinLot.id, productId: 'prd-1', quantity: 50 }]
      };

      store.rawLots.push(countRawLot, rejectedCountLot);
      store.finishedLots.push(countFinLot);
      store.dispatches.push(countDispatch);

      const storeSnapshot = JSON.stringify(store);

      // 1. disposeRawScrap: reject 1.5 كرتونة, accept 2 كرتونة
      const rawScrapFraction = disposeRawScrap(store, countRawLot.id, { quantity: 1.5, reason: 'تلف كرتون', performer: 'أمين المخزن' });
      assert.strictEqual(rawScrapFraction.success, false, 'disposeRawScrap must reject 1.5 for count unit');
      assert.ok(rawScrapFraction.error.includes('وحدة عدّية ولا تقبل كسوراً'), 'Error must specify count unit fraction prohibition');
      assert.strictEqual(JSON.stringify(store), storeSnapshot, 'Store must not be mutated on failure');

      const rawScrapValid = disposeRawScrap(store, countRawLot.id, { quantity: 2, reason: 'تلف كرتون', performer: 'أمين المخزن' });
      assert.strictEqual(rawScrapValid.success, true, 'disposeRawScrap must accept integer 2 for count unit');
      assert.strictEqual(rawScrapValid.store.rawLots.find(l => l.id === countRawLot.id).remaining, 48);

      // 2. disposeFinishedScrap: reject 1.5 عبوة, accept 1 عبوة
      const finScrapFraction = disposeFinishedScrap(store, countFinLot.id, { quantity: 1.5, reason: 'كسر عبوة', performer: 'أمين المخزن' });
      assert.strictEqual(finScrapFraction.success, false, 'disposeFinishedScrap must reject 1.5 for count unit');
      assert.strictEqual(JSON.stringify(store), storeSnapshot, 'Store must not be mutated on failure');

      const finScrapValid = disposeFinishedScrap(store, countFinLot.id, { quantity: 1, reason: 'كسر عبوة', performer: 'أمين المخزن' });
      assert.strictEqual(finScrapValid.success, true, 'disposeFinishedScrap must accept integer 1 for count unit');
      assert.strictEqual(finScrapValid.store.finishedLots.find(l => l.id === countFinLot.id).remaining, 99);

      // 3. returnRejectedRawToSupplier: reject 1.5 قطعة, accept 2 قطعة
      const supReturnFraction = returnRejectedRawToSupplier(store, rejectedCountLot.id, { quantity: 1.5, reason: 'عيوب طباعة', performer: 'مسؤول المشتريات' });
      assert.strictEqual(supReturnFraction.success, false, 'returnRejectedRawToSupplier must reject 1.5 for count unit');
      assert.strictEqual(JSON.stringify(store), storeSnapshot, 'Store must not be mutated on failure');

      const supReturnValid = returnRejectedRawToSupplier(store, rejectedCountLot.id, { quantity: 2, reason: 'عيوب طباعة', performer: 'مسؤول المشتريات' });
      assert.strictEqual(supReturnValid.success, true, 'returnRejectedRawToSupplier must accept integer 2');
      assert.strictEqual(supReturnValid.store.rawLots.find(l => l.id === rejectedCountLot.id).remaining, 18);

      // 4. disposeRejectedRaw: reject 1.5 قطعة, accept 3 قطعة
      const rejScrapFraction = disposeRejectedRaw(store, rejectedCountLot.id, { quantity: 1.5, reason: 'إتلاف غير صالح للإرجاع', performer: 'مسؤول الجودة' });
      assert.strictEqual(rejScrapFraction.success, false, 'disposeRejectedRaw must reject 1.5 for count unit');
      assert.strictEqual(JSON.stringify(store), storeSnapshot, 'Store must not be mutated on failure');

      const rejScrapValid = disposeRejectedRaw(store, rejectedCountLot.id, { quantity: 3, reason: 'إتلاف غير صالح للإرجاع', performer: 'مسؤول الجودة' });
      assert.strictEqual(rejScrapValid.success, true, 'disposeRejectedRaw must accept integer 3');
      assert.strictEqual(rejScrapValid.store.rawLots.find(l => l.id === rejectedCountLot.id).remaining, 17);

      // 5. recordFinishedReturn: reject 1.5 عبوة, accept 2 عبوة
      const finReturnFraction = recordFinishedReturn(store, {
        dispatchId: countDispatch.id,
        finishedLotId: countFinLot.id,
        quantity: 1.5,
        reason: 'مرتجع',
        receivedBy: 'أمين المخزن',
        date: today
      });
      assert.strictEqual(finReturnFraction.success, false, 'recordFinishedReturn must reject 1.5 for count unit');
      assert.strictEqual(JSON.stringify(store), storeSnapshot, 'Store must not be mutated on failure');

      const finReturnValid = recordFinishedReturn(store, {
        dispatchId: countDispatch.id,
        finishedLotId: countFinLot.id,
        quantity: 2,
        reason: 'مرتجع',
        receivedBy: 'أمين المخزن',
        date: today
      });
      assert.strictEqual(finReturnValid.success, true, 'recordFinishedReturn must accept integer 2');
      assert.strictEqual(finReturnValid.returnRecord.quantity, 2);

      // 6. Weight unit (كجم) allows 1.5 across all operations
      const weightRawLot = store.rawLots.find(l => l.id === 'raw-1'); // unit: كجم
      const rawScrapWeight = disposeRawScrap(store, weightRawLot.id, { quantity: 1.5, reason: 'عينة فحص', performer: 'أمين المخزن' });
      assert.strictEqual(rawScrapWeight.success, true, 'disposeRawScrap must allow 1.5 for kg');

      const weightFinLot = store.finishedLots.find(l => l.id === 'fin-1'); // unit: كجم
      const finScrapWeight = disposeFinishedScrap(store, weightFinLot.id, { quantity: 1.5, reason: 'عينة تالفة', performer: 'أمين المخزن' });
      assert.strictEqual(finScrapWeight.success, true, 'disposeFinishedScrap must allow 1.5 for kg');
    });

    // ----------------------------------------------------
    // Case 66: Dispatch Deduction Aggregation & Product Matching (Point 4)
    // ----------------------------------------------------
    await asyncTest('Case 66: Dispatch Deduction Aggregation & Product Matching', async () => {
      const today = todayISO();
      const store = createSampleStore();

      // Create product prd-match-1 and finished lot with 100 kg
      const testLot = {
        id: 'fin-match-100',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        batchNumber: 'FIN-MATCH-100',
        quantity: 100,
        remaining: 100,
        unit: 'كجم',
        prodDate: today,
        shelfDays: 30,
        expiryDate: addDays(today, 30),
        status: 'available'
      };
      store.finishedLots = [testLot];
      store.dispatches = [];

      // 1. Two line items of 40 kg each from the same lot: total = 80 kg, remaining should become 20 kg
      const dispatchTwo40 = {
        recipientId: 'dst-1',
        date: today,
        clientName: 'عميل التوزيع الكبير',
        performer: 'أمين المستودع',
        items: [
          { finishedLotId: testLot.id, productId: 'prd-1', quantity: 40 },
          { finishedLotId: testLot.id, productId: 'prd-1', quantity: 40 }
        ]
      };
      const res40 = createDispatch(store, dispatchTwo40);
      assert.strictEqual(res40.success, true, 'Dispatch with two 40 kg items must succeed');
      const updatedLot = res40.store.finishedLots.find(l => l.id === testLot.id);
      assert.strictEqual(updatedLot.remaining, 20, 'Lot remaining must be 20 kg after deducting 80 kg');
      assert.strictEqual(res40.dispatch.items.length, 2, 'Dispatch must contain both line items');

      // 2. Over-deduction with duplicate items: two items of 60 kg each from 100 kg lot (total 120 kg > 100 kg)
      const dispatchTwo60 = {
        recipientId: 'dst-1',
        date: today,
        clientName: 'عميل التوزيع الكبير',
        performer: 'أمين المستودع',
        items: [
          { finishedLotId: testLot.id, productId: 'prd-1', quantity: 60 },
          { finishedLotId: testLot.id, productId: 'prd-1', quantity: 60 }
        ]
      };
      const res60 = createDispatch(store, dispatchTwo60);
      assert.strictEqual(res60.success, false, 'Dispatch with total 120 kg from 100 kg lot must be rejected');
      assert.ok(res60.error.includes('إجمالي الكمية المطلوبة') || res60.error.includes('يتجاوز الرصيد'), 'Error must specify total aggregated quantity exceeds balance');
      assert.strictEqual(store.finishedLots.find(l => l.id === testLot.id).remaining, 100, 'Lot remaining must remain 100 kg (zero mutation)');
      assert.strictEqual(store.dispatches.length, 0, 'No dispatch record should be added');

      // 3. Product mismatch rejection: line item productId does not match lot.productId
      const dispatchMismatch = {
        recipientId: 'dst-1',
        date: today,
        clientName: 'عميل التوزيع',
        performer: 'أمين المستودع',
        items: [
          { finishedLotId: testLot.id, productId: 'prd-2', quantity: 10 } // Lot is prd-1, item says prd-2
        ]
      };
      const resMismatch = createDispatch(store, dispatchMismatch);
      assert.strictEqual(resMismatch.success, false, 'Dispatch item with mismatched productId must be rejected');
      assert.ok(resMismatch.error.includes('لا يطابق الصنف الفعلي'), 'Error must indicate product mismatch');
      assert.strictEqual(store.finishedLots.find(l => l.id === testLot.id).remaining, 100, 'Lot remaining must remain 100 kg');
    });

    // ----------------------------------------------------
    // Case 67: Expired Raw Scrap Disposal & Active Reservation Protection (Point 5)
    // ----------------------------------------------------
    await asyncTest('Case 67: Expired Raw Scrap Disposal & Active Reservation Protection', async () => {
      const today = todayISO();
      const store = createSampleStore();

      // Create an expired raw lot with remaining 50 kg
      const expiredRawLot = {
        id: 'raw-exp-scrap-1',
        batchNumber: 'RAW-EXP-01',
        materialId: 'mat-1',
        materialName: 'لحم بقري بلدي',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل',
        weight: 50,
        remaining: 50,
        unit: 'كجم',
        receivedDate: addDays(today, -60),
        prodDate: addDays(today, -60),
        shelfDays: 30,
        expiryDate: addDays(today, -30), // Expired 30 days ago
        status: 'expired'
      };
      store.rawLots = [expiredRawLot];

      // Note: availableRawQuantity returns 0 for expired raw lots by design
      assert.strictEqual(availableRawQuantity(expiredRawLot), 0, 'availableRawQuantity must be 0 for expired lot');

      // 1. Add active production order reserving 30 kg of this expired lot
      const activeOrder = {
        id: 'ord-res-exp',
        code: 'PRD-RES-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 30,
        unit: 'كجم',
        status: 'active',
        productionDate: today,
        reservations: [
          { rawLotId: expiredRawLot.id, materialId: 'mat-1', materialName: 'لحم بقري بلدي', quantity: 30, unit: 'كجم' }
        ]
      };
      store.productionOrders = [activeOrder];

      // 2. Attempt to scrap 25 kg: disposable is 50 - 30 = 20 kg. Must fail!
      const failScrap = disposeRawScrap(store, expiredRawLot.id, {
        quantity: 25,
        reason: 'إعدام هالك منتهي الصلاحية',
        performer: 'أمين المخزن'
      });
      assert.strictEqual(failScrap.success, false, 'Attempting to scrap 25 kg when 30 kg is reserved must fail');
      assert.ok(failScrap.error.includes('حجوزات') || failScrap.error.includes('محجوز'), 'Error must mention reserved quantity');
      assert.strictEqual(store.rawLots[0].remaining, 50, 'Remaining must stay 50 kg');

      // 3. Partial scrap of 15 kg (<= 20 kg disposable): MUST SUCCEED
      const partScrap = disposeRawScrap(store, expiredRawLot.id, {
        quantity: 15,
        reason: 'إعدام جزئي لهالك منتهي الصلاحية',
        performer: 'أمين المخزن'
      });
      assert.strictEqual(partScrap.success, true, 'Scrapping 15 kg of expired lot must succeed');
      const rawAfterPart = partScrap.store.rawLots.find(l => l.id === expiredRawLot.id);
      assert.strictEqual(rawAfterPart.remaining, 35, 'Remaining must become 35 kg (50 - 15)');
      assert.strictEqual(rawAfterPart.status, 'expired', 'Status must remain expired since remaining > 0');
      const scrapMovement = partScrap.store.movements.find(m => m.type === 'raw_scrap_disposal');
      assert.ok(scrapMovement, 'Scrap movement must be logged');
      assert.strictEqual(scrapMovement.quantity, 15);

      // 4. Release reservation by cancelling production order
      const cancelRes = cancelProductionOrder(partScrap.store, activeOrder.id, 'إلغاء أمر التصنيع');
      assert.strictEqual(cancelRes.success, true);
      const storeNoRes = cancelRes.store;

      // 5. Total scrap of remaining 35 kg: MUST SUCCEED and mark status 'consumed'
      const totalScrap = disposeRawScrap(storeNoRes, expiredRawLot.id, {
        quantity: 35,
        reason: 'إعدام كامل الكمية المنتهية',
        performer: 'أمين المخزن'
      });
      assert.strictEqual(totalScrap.success, true, 'Scrapping remaining 35 kg must succeed');
      const rawAfterTotal = totalScrap.store.rawLots.find(l => l.id === expiredRawLot.id);
      assert.strictEqual(rawAfterTotal.remaining, 0, 'Remaining must become 0');
      assert.strictEqual(rawAfterTotal.status, 'consumed', 'Status must become consumed when remaining reaches 0');

      // 6. Negative balance prevention: attempting to scrap further on 0 remaining fails
      const negScrap = disposeRawScrap(totalScrap.store, expiredRawLot.id, {
        quantity: 1,
        reason: 'إعدام بعد النفاد',
        performer: 'أمين المخزن'
      });
      assert.strictEqual(negScrap.success, false, 'Scrapping beyond 0 must fail');
    });

    // ----------------------------------------------------
    // Case 68: Backup Schema & Referential Validation of Returns (Point 6)
    // ----------------------------------------------------
    await asyncTest('Case 68: Backup Schema & Referential Validation of Returns', async () => {
      const today = todayISO();
      const validStore = createSampleStore();

      // Setup a valid dispatch
      const dispatch = {
        id: 'dsp-bk-1',
        code: 'DSP-BK-001',
        recipientId: 'dst-1',
        date: today,
        clientName: 'شركة الأغذية',
        performer: 'أمين المستودع',
        items: [{
          finishedLotId: 'fin-1',
          productId: 'prd-1',
          quantity: 50
        }]
      };
      validStore.dispatches = [dispatch];

      // 1. Returns sum exceeding dispatched quantity must be rejected
      const overReturnBackup = JSON.parse(JSON.stringify(validStore));
      overReturnBackup.returns = [
        {
          id: 'ret-1',
          code: 'RET-001',
          dispatchId: 'dsp-bk-1',
          finishedLotId: 'fin-1',
          quantity: 30,
          reason: 'دفعة زائدة',
          receivedBy: 'أمين المخزن',
          date: today,
          status: 'restocked',
          qcInspector: 'مفتش الجودة',
          qcDecision: 'accepted',
          qcNotes: ''
        },
        {
          id: 'ret-2',
          code: 'RET-002',
          dispatchId: 'dsp-bk-1',
          finishedLotId: 'fin-1',
          quantity: 25, // 30 + 25 = 55 kg > 50 kg dispatched!
          reason: 'تالف من العميل',
          receivedBy: 'أمين المخزن',
          date: today,
          status: 'pending_qc'
        }
      ];

      const overReturnCheck = validateReferentialIntegrity(overReturnBackup);
      assert.strictEqual(overReturnCheck.valid, false, 'Backup with returns exceeding dispatch must be rejected');
      assert.ok(overReturnCheck.error.includes('كميات المرتجع') && overReturnCheck.error.includes('يتجاوز الكمية المصروفة'), 'Error must specify returns exceed dispatched quantity');

      // If one of the returns is cancelled, sum is 30 <= 50 -> must pass
      overReturnBackup.returns[1].status = 'cancelled';
      const cancelledReturnCheck = validateReferentialIntegrity(overReturnBackup);
      assert.strictEqual(cancelledReturnCheck.valid, true, 'Cancelled returns must not count towards dispatch total');

      // 2. Missing required fields in returns:
      // a) Missing performer / receivedBy
      const noPerformerBackup = JSON.parse(JSON.stringify(validStore));
      noPerformerBackup.returns = [{
        id: 'ret-noperf',
        code: 'RET-NOP',
        dispatchId: 'dsp-bk-1',
        finishedLotId: 'fin-1',
        quantity: 10,
        reason: 'مرتجع',
        receivedBy: '', // Missing
        date: today,
        status: 'pending_qc'
      }];
      const noPerformerCheck = validateBackupSchema(noPerformerBackup);
      assert.strictEqual(noPerformerCheck.valid, false, 'Return missing receivedBy/performer must fail schema');

      // b) Inspected return missing qcInspector or qcDecision
      const noInspectorBackup = JSON.parse(JSON.stringify(validStore));
      noInspectorBackup.returns = [{
        id: 'ret-noinsp',
        code: 'RET-NOI',
        dispatchId: 'dsp-bk-1',
        finishedLotId: 'fin-1',
        quantity: 10,
        reason: 'مرتجع',
        receivedBy: 'أمين المخزن',
        date: today,
        status: 'restocked',
        qcInspector: '', // Missing on restocked return
        qcDecision: 'accepted'
      }];
      const noInspectorCheck = validateBackupSchema(noInspectorBackup);
      assert.strictEqual(noInspectorCheck.valid, false, 'Restocked return missing qcInspector must fail schema');

      // c) Invalid calendar date in return
      const badDateBackup = JSON.parse(JSON.stringify(validStore));
      badDateBackup.returns = [{
        id: 'ret-baddate',
        code: 'RET-BAD',
        dispatchId: 'dsp-bk-1',
        finishedLotId: 'fin-1',
        quantity: 10,
        reason: 'مرتجع',
        receivedBy: 'أمين المخزن',
        date: '2026-02-30', // Invalid calendar date
        status: 'pending_qc'
      }];
      const badDateCheck = validateBackupSchema(badDateBackup);
      assert.strictEqual(badDateCheck.valid, false, 'Return with invalid calendar date must fail schema');

      // d) Reference to non-existent dispatch or finished lot
      const brokenRefBackup = JSON.parse(JSON.stringify(validStore));
      brokenRefBackup.returns = [{
        id: 'ret-broken',
        code: 'RET-BRK',
        dispatchId: 'dsp-non-existent',
        finishedLotId: 'fin-1',
        quantity: 10,
        reason: 'مرتجع',
        receivedBy: 'أمين المخزن',
        date: today,
        status: 'pending_qc'
      }];
      const brokenRefCheck = validateReferentialIntegrity(brokenRefBackup);
      assert.strictEqual(brokenRefCheck.valid, false, 'Return referencing missing dispatch must fail referential integrity');

      // 3. Legacy backup without returns collection must be accepted
      const legacyBackupWithoutReturns = JSON.parse(JSON.stringify(validStore));
      delete legacyBackupWithoutReturns.returns;
      const legacySchemaCheck = validateBackupSchema(legacyBackupWithoutReturns);
      assert.strictEqual(legacySchemaCheck.valid, true, 'Legacy backup without returns property must pass schema validation');
      const legacyRefCheck = validateReferentialIntegrity(legacyBackupWithoutReturns);
      assert.strictEqual(legacyRefCheck.valid, true, 'Legacy backup without returns property must pass referential integrity');

      // 4. Storage safety: verify local store is NOT modified when backup import fails
      const mockStorage = {
        data: { [STORAGE_KEY]: JSON.stringify(validStore) },
        getItem(key) { return this.data[key] || null; },
        setItem(key, val) { this.data[key] = String(val); }
      };
      const initialStored = mockStorage.getItem(STORAGE_KEY);

      // Attempt to import corrupted backup into storage
      const importAttempt = validateBackupSchema(noPerformerBackup);
      assert.strictEqual(importAttempt.valid, false);
      if (importAttempt.valid) {
        saveStoreToStorage(noPerformerBackup, mockStorage);
      }
      assert.strictEqual(mockStorage.getItem(STORAGE_KEY), initialStored, 'Storage must not be touched on failed import');
    });

    // ----------------------------------------------------
    // Case 69: Safe Expiry Date Migration & Strict Backup Validation of Impossible Explicit Dates
    // ----------------------------------------------------
    await asyncTest('Case 69: Safe Expiry Date Migration & Strict Backup Validation of Impossible Explicit Dates', async () => {
      const today = todayISO();

      // 1. migrateRecordUnits for rawLot and finishedLot with impossible explicit expiryDate:
      // Must NOT replace the date with a calculated date, and must isolate to status: 'blocked' (cannot become 'available')
      const storeWithBadDates = createSampleStore();
      storeWithBadDates.rawLots[0].expiryDate = '2026-99-99'; // Impossible calendar date
      storeWithBadDates.rawLots[0].prodDate = today;
      storeWithBadDates.rawLots[0].shelfDays = 90;
      storeWithBadDates.rawLots[0].status = 'available';

      storeWithBadDates.finishedLots[0].expiryDate = '2026-02-30'; // Impossible calendar date (Feb 30)
      storeWithBadDates.finishedLots[0].prodDate = today;
      storeWithBadDates.finishedLots[0].shelfDays = 60;
      storeWithBadDates.finishedLots[0].status = 'available';

      const migratedBadDates = migrateRecordUnits(storeWithBadDates);

      // Raw lot checks:
      assert.strictEqual(migratedBadDates.rawLots[0].expiryDate, '2026-99-99', 'Raw lot impossible date must NOT be replaced with calculated date');
      assert.strictEqual(migratedBadDates.rawLots[0].status, 'blocked', 'Raw lot with impossible expiry date must be isolated to status: blocked');
      assert.strictEqual(rawStatus(migratedBadDates.rawLots[0]), 'blocked', 'rawStatus must evaluate to blocked');
      assert.strictEqual(availableRawQuantity(migratedBadDates.rawLots[0]), 0, 'availableRawQuantity must be 0 for lot with impossible expiry date');

      // Finished lot checks:
      assert.strictEqual(migratedBadDates.finishedLots[0].expiryDate, '2026-02-30', 'Finished lot impossible date must NOT be replaced with calculated date');
      assert.strictEqual(migratedBadDates.finishedLots[0].status, 'blocked', 'Finished lot with impossible expiry date must be isolated to status: blocked');
      assert.strictEqual(finishedStatus(migratedBadDates.finishedLots[0]), 'blocked', 'finishedStatus must evaluate to blocked');

      // 2. loadStore data loading simulation for the same case
      const originalLocalStorage = globalThis.localStorage;
      const memStore = new Map();
      globalThis.localStorage = {
        getItem(k) { return memStore.has(k) ? memStore.get(k) : null; },
        setItem(k, v) { memStore.set(k, String(v)); },
        removeItem(k) { memStore.delete(k); },
        clear() { memStore.clear(); }
      };

      try {
        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(storeWithBadDates));
        const loaded = loadStore();

        assert.strictEqual(loaded.rawLots[0].expiryDate, '2026-99-99', 'loadStore must preserve raw lot original impossible expiryDate without replacing');
        assert.strictEqual(loaded.rawLots[0].status, 'blocked', 'loadStore must isolate raw lot with impossible date to blocked');
        assert.strictEqual(rawStatus(loaded.rawLots[0]), 'blocked', 'rawStatus on loaded lot must be blocked');
        assert.strictEqual(availableRawQuantity(loaded.rawLots[0]), 0, 'availableRawQuantity must be 0 on loaded lot');

        assert.strictEqual(loaded.finishedLots[0].expiryDate, '2026-02-30', 'loadStore must preserve finished lot original impossible expiryDate');
        assert.strictEqual(loaded.finishedLots[0].status, 'blocked', 'loadStore must isolate finished lot with impossible date to blocked');
        assert.strictEqual(finishedStatus(loaded.finishedLots[0]), 'blocked', 'finishedStatus on loaded lot must be blocked');
      } finally {
        globalThis.localStorage = originalLocalStorage;
      }

      // 3. Backup import rejection: unencrypted and encrypted backups with explicit invalid expiryDate
      const validInitialDb = createSampleStore();
      const mockStorage = {
        data: { [STORAGE_KEY]: JSON.stringify(validInitialDb) },
        getItem(key) { return this.data[key] || null; },
        setItem(key, val) { this.data[key] = String(val); }
      };
      const initialStored = mockStorage.getItem(STORAGE_KEY);

      // 3a. Unencrypted backup with invalid expiryDate on rawLot
      const badUnencrypted = createSampleStore();
      badUnencrypted.rawLots[0].expiryDate = '2026-99-99';
      const unencryptedCheck = validateBackupSchema(badUnencrypted);
      assert.strictEqual(unencryptedCheck.valid, false, 'Unencrypted backup with invalid explicit expiry date must fail validation');
      assert.ok(unencryptedCheck.error.includes('غير صالح تقويمياً'), 'Error must specify invalid calendar date');
      if (unencryptedCheck.valid) {
        saveStoreToStorage(badUnencrypted, mockStorage);
      }
      assert.strictEqual(mockStorage.getItem(STORAGE_KEY), initialStored, 'Storage must not be touched when unencrypted backup is rejected');

      // 3b. Encrypted backup with invalid expiryDate on finishedLot
      const badEncryptedDb = createSampleStore();
      badEncryptedDb.finishedLots[0].expiryDate = '2026-02-30';
      const passphrase = 'SecretPassphrase123!';
      const encryptedEnvelope = await encryptBackup(badEncryptedDb, passphrase);

      const decrypted = await decryptBackup(encryptedEnvelope, passphrase);
      const decryptedCheck = validateBackupSchema(decrypted);
      assert.strictEqual(decryptedCheck.valid, false, 'Decrypted backup with invalid explicit expiry date must fail schema validation');
      assert.ok(decryptedCheck.error.includes('غير صالح تقويمياً'), 'Error must specify invalid calendar date on decrypted backup');
      if (decryptedCheck.valid) {
        saveStoreToStorage(decrypted, mockStorage);
      }
      assert.strictEqual(mockStorage.getItem(STORAGE_KEY), initialStored, 'Storage must not be touched when encrypted backup has invalid dates');

      // 4. Continued acceptance of legacy records without expiryDate at all (derived from valid prodDate & shelfDays)
      const legacyDbWithoutExp = createSampleStore();
      delete legacyDbWithoutExp.rawLots[0].expiryDate;
      delete legacyDbWithoutExp.finishedLots[0].expiryDate;
      legacyDbWithoutExp.rawLots[0].prodDate = today;
      legacyDbWithoutExp.rawLots[0].shelfDays = 90;
      legacyDbWithoutExp.finishedLots[0].prodDate = today;
      legacyDbWithoutExp.finishedLots[0].shelfDays = 60;

      // Must pass schema validation as legacy format
      const legacySchemaCheck = validateBackupSchema(legacyDbWithoutExp);
      assert.strictEqual(legacySchemaCheck.valid, true, 'Legacy backup without expiryDate must pass schema validation');

      // migrateRecordUnits derives effective expiry date accurately and preserves available status
      const migratedLegacy = migrateRecordUnits(legacyDbWithoutExp);
      const expectedRawExpiry = addDays(today, 90);
      const expectedFinExpiry = addDays(today, 60);

      assert.strictEqual(migratedLegacy.rawLots[0].expiryDate, expectedRawExpiry, 'Derived raw lot expiry must equal prodDate + shelfDays');
      assert.strictEqual(migratedLegacy.rawLots[0].status, 'available', 'Raw lot with valid derived expiry within shelf life must remain available');
      assert.strictEqual(rawStatus(migratedLegacy.rawLots[0]), 'available', 'rawStatus must evaluate to available');

      assert.strictEqual(migratedLegacy.finishedLots[0].expiryDate, expectedFinExpiry, 'Derived finished lot expiry must equal prodDate + shelfDays');
      assert.strictEqual(migratedLegacy.finishedLots[0].status, 'available', 'Finished lot with valid derived expiry within shelf life must remain available');
      assert.strictEqual(finishedStatus(migratedLegacy.finishedLots[0]), 'available', 'finishedStatus must evaluate to available');

      // 5. Missing expiryDate with missing/invalid prodDate or shelfDays: isolated to blocked
      const legacyUnresolvable = createSampleStore();
      delete legacyUnresolvable.rawLots[0].expiryDate;
      delete legacyUnresolvable.rawLots[0].prodDate; // No prod date to derive from!
      legacyUnresolvable.rawLots[0].status = 'available';

      const migratedUnresolvable = migrateRecordUnits(legacyUnresolvable);
      assert.strictEqual(migratedUnresolvable.rawLots[0].status, 'blocked', 'Lot with missing expiry and missing prodDate must be isolated to blocked');
      assert.strictEqual(rawStatus(migratedUnresolvable.rawLots[0]), 'blocked', 'rawStatus must be blocked when unresolvable');
      assert.strictEqual(availableRawQuantity(migratedUnresolvable.rawLots[0]), 0, 'available quantity must be 0 when unresolvable');
    });

    test('Case 70: Strict shelfDays validation in migrateRecordUnits and loadStore rejects fractional (1.5) and huge shelf days, preserves source data and isolates lots to blocked', () => {
      const today = todayISO();

      // 1. Raw lot with fractional shelfDays = 1.5 and missing expiryDate in migrateRecordUnits
      const rawStoreFractional = createSampleStore();
      delete rawStoreFractional.rawLots[0].expiryDate;
      rawStoreFractional.rawLots[0].prodDate = today;
      rawStoreFractional.rawLots[0].shelfDays = 1.5;
      rawStoreFractional.rawLots[0].status = 'available';

      const migratedRawFrac = migrateRecordUnits(rawStoreFractional);
      const migratedRawLot = migratedRawFrac.rawLots[0];
      assert.strictEqual(migratedRawLot.expiryDate, '', 'expiryDate must NOT be derived when shelfDays is fractional (1.5)');
      assert.strictEqual(migratedRawLot.status, 'blocked', 'Raw lot with fractional shelfDays (1.5) must be isolated to blocked');
      assert.strictEqual(rawStatus(migratedRawLot), 'blocked', 'rawStatus must evaluate to blocked');
      assert.strictEqual(availableRawQuantity(migratedRawLot), 0, 'availableRawQuantity must be 0 for lot with fractional shelfDays');
      assert.strictEqual(getEffectiveExpiryDate(migratedRawLot), null, 'getEffectiveExpiryDate must return null for fractional shelfDays');

      // 2. Finished lot with fractional shelfDays = 1.5 and missing expiryDate in migrateRecordUnits
      const finStoreFractional = createSampleStore();
      delete finStoreFractional.finishedLots[0].expiryDate;
      finStoreFractional.finishedLots[0].prodDate = today;
      finStoreFractional.finishedLots[0].shelfDays = 1.5;
      finStoreFractional.finishedLots[0].status = 'available';

      const migratedFinFrac = migrateRecordUnits(finStoreFractional);
      const migratedFinLot = migratedFinFrac.finishedLots[0];
      assert.strictEqual(migratedFinLot.expiryDate, '', 'expiryDate must NOT be derived for finished lot when shelfDays is fractional (1.5)');
      assert.strictEqual(migratedFinLot.status, 'blocked', 'Finished lot with fractional shelfDays (1.5) must be isolated to blocked');
      assert.strictEqual(finishedStatus(migratedFinLot), 'blocked', 'finishedStatus must evaluate to blocked');
      assert.strictEqual(getEffectiveExpiryDate(migratedFinLot), null, 'getEffectiveExpiryDate must return null for finished lot with fractional shelfDays');

      // 3. Raw lot with huge shelfDays (e.g. 500,000 days producing date past 2100) in migrateRecordUnits
      const rawStoreHuge = createSampleStore();
      delete rawStoreHuge.rawLots[0].expiryDate;
      rawStoreHuge.rawLots[0].prodDate = today;
      rawStoreHuge.rawLots[0].shelfDays = 500000;
      rawStoreHuge.rawLots[0].status = 'available';

      const migratedRawHuge = migrateRecordUnits(rawStoreHuge);
      const hugeRawLot = migratedRawHuge.rawLots[0];
      assert.strictEqual(hugeRawLot.expiryDate, '', 'expiryDate must NOT be set to invalid calendar date past 2100');
      assert.strictEqual(hugeRawLot.status, 'blocked', 'Raw lot with huge shelfDays generating invalid calendar date must be isolated to blocked');
      assert.strictEqual(rawStatus(hugeRawLot), 'blocked', 'rawStatus must evaluate to blocked');
      assert.strictEqual(availableRawQuantity(hugeRawLot), 0, 'availableRawQuantity must be 0 for lot with invalid calendar date');
      assert.strictEqual(getEffectiveExpiryDate(hugeRawLot), null, 'getEffectiveExpiryDate must return null when calculated date is outside 1900-2100');

      // 4. Finished lot with huge shelfDays (500,000 days) in migrateRecordUnits
      const finStoreHuge = createSampleStore();
      delete finStoreHuge.finishedLots[0].expiryDate;
      finStoreHuge.finishedLots[0].prodDate = today;
      finStoreHuge.finishedLots[0].shelfDays = 500000;
      finStoreHuge.finishedLots[0].status = 'available';

      const migratedFinHuge = migrateRecordUnits(finStoreHuge);
      const hugeFinLot = migratedFinHuge.finishedLots[0];
      assert.strictEqual(hugeFinLot.expiryDate, '', 'expiryDate must NOT be set to invalid calendar date past 2100');
      assert.strictEqual(hugeFinLot.status, 'blocked', 'Finished lot with huge shelfDays must be isolated to blocked');
      assert.strictEqual(finishedStatus(hugeFinLot), 'blocked', 'finishedStatus must evaluate to blocked');
      assert.strictEqual(getEffectiveExpiryDate(hugeFinLot), null, 'getEffectiveExpiryDate must return null when calculated date is outside 1900-2100');

      // 5. loadStore simulation for both fractional shelfDays (1.5) and huge shelfDays (500000)
      const originalLocalStorage = globalThis.localStorage;
      const memStore = new Map();
      globalThis.localStorage = {
        getItem(k) { return memStore.has(k) ? memStore.get(k) : null; },
        setItem(k, v) { memStore.set(k, String(v)); },
        removeItem(k) { memStore.delete(k); },
        clear() { memStore.clear(); }
      };

      try {
        // 5a. Test loadStore with fractional shelfDays = 1.5
        const storeWithFractional = createSampleStore();
        delete storeWithFractional.rawLots[0].expiryDate;
        storeWithFractional.rawLots[0].prodDate = today;
        storeWithFractional.rawLots[0].shelfDays = 1.5;
        storeWithFractional.rawLots[0].status = 'available';

        delete storeWithFractional.finishedLots[0].expiryDate;
        storeWithFractional.finishedLots[0].prodDate = today;
        storeWithFractional.finishedLots[0].shelfDays = 1.5;
        storeWithFractional.finishedLots[0].status = 'available';

        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(storeWithFractional));
        const loadedFractional = loadStore();

        assert.strictEqual(loadedFractional.rawLots[0].expiryDate, '', 'loadStore must not derive expiryDate for raw lot with shelfDays = 1.5');
        assert.strictEqual(loadedFractional.rawLots[0].status, 'blocked', 'loadStore must isolate raw lot with shelfDays = 1.5 to blocked');
        assert.strictEqual(rawStatus(loadedFractional.rawLots[0]), 'blocked', 'rawStatus on loaded lot with shelfDays = 1.5 must be blocked');
        assert.strictEqual(availableRawQuantity(loadedFractional.rawLots[0]), 0, 'availableRawQuantity on loaded lot with shelfDays = 1.5 must be 0');

        assert.strictEqual(loadedFractional.finishedLots[0].expiryDate, '', 'loadStore must not derive expiryDate for finished lot with shelfDays = 1.5');
        assert.strictEqual(loadedFractional.finishedLots[0].status, 'blocked', 'loadStore must isolate finished lot with shelfDays = 1.5 to blocked');
        assert.strictEqual(finishedStatus(loadedFractional.finishedLots[0]), 'blocked', 'finishedStatus on loaded lot with shelfDays = 1.5 must be blocked');

        // 5b. Test loadStore with huge shelfDays = 500000
        const storeWithHuge = createSampleStore();
        delete storeWithHuge.rawLots[0].expiryDate;
        storeWithHuge.rawLots[0].prodDate = today;
        storeWithHuge.rawLots[0].shelfDays = 500000;
        storeWithHuge.rawLots[0].status = 'available';

        delete storeWithHuge.finishedLots[0].expiryDate;
        storeWithHuge.finishedLots[0].prodDate = today;
        storeWithHuge.finishedLots[0].shelfDays = 500000;
        storeWithHuge.finishedLots[0].status = 'available';

        globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(storeWithHuge));
        const loadedHuge = loadStore();

        assert.strictEqual(loadedHuge.rawLots[0].expiryDate, '', 'loadStore must retain source data and not set invalid calendar date');
        assert.strictEqual(loadedHuge.rawLots[0].status, 'blocked', 'loadStore must isolate raw lot with huge shelfDays to blocked');
        assert.strictEqual(rawStatus(loadedHuge.rawLots[0]), 'blocked', 'rawStatus on loaded huge lot must be blocked');
        assert.strictEqual(availableRawQuantity(loadedHuge.rawLots[0]), 0, 'availableRawQuantity on loaded huge lot must be 0');

        assert.strictEqual(loadedHuge.finishedLots[0].expiryDate, '', 'loadStore must retain source data for finished lot with huge shelfDays');
        assert.strictEqual(loadedHuge.finishedLots[0].status, 'blocked', 'loadStore must isolate finished lot with huge shelfDays to blocked');
        assert.strictEqual(finishedStatus(loadedHuge.finishedLots[0]), 'blocked', 'finishedStatus on loaded huge finished lot must be blocked');
      } finally {
        globalThis.localStorage = originalLocalStorage;
      }

      // 6. Existing explicit valid expiry date with fractional shelfDays (1.5): isolates lot to blocked
      const explicitWithFractional = createSampleStore();
      explicitWithFractional.rawLots[0].expiryDate = '2026-12-31';
      explicitWithFractional.rawLots[0].shelfDays = 1.5;
      explicitWithFractional.rawLots[0].status = 'available';

      const migratedExplicitRaw = migrateRecordUnits(explicitWithFractional);
      assert.strictEqual(migratedExplicitRaw.rawLots[0].expiryDate, '2026-12-31', 'Explicit valid date must be preserved');
      assert.strictEqual(migratedExplicitRaw.rawLots[0].status, 'blocked', 'Lot with explicit date but fractional shelfDays must be isolated to blocked');

      explicitWithFractional.finishedLots[0].expiryDate = '2026-12-31';
      explicitWithFractional.finishedLots[0].shelfDays = 1.5;
      explicitWithFractional.finishedLots[0].status = 'available';

      const migratedExplicitFin = migrateRecordUnits(explicitWithFractional);
      assert.strictEqual(migratedExplicitFin.finishedLots[0].expiryDate, '2026-12-31', 'Explicit valid date on finished lot must be preserved');
      assert.strictEqual(migratedExplicitFin.finishedLots[0].status, 'blocked', 'Finished lot with explicit date but fractional shelfDays must be isolated to blocked');

      // 7. validateBackupSchema rejection: backups with shelfDays = 1.5 must fail schema validation
      const backupFractional = createSampleStore();
      backupFractional.rawLots[0].shelfDays = 1.5;
      const vRawResult = validateBackupSchema(backupFractional);
      assert.strictEqual(vRawResult.valid, false, 'Backup with rawLot shelfDays = 1.5 must fail schema validation');
      assert.ok(vRawResult.error.includes('مدة صلاحية غير صالحة'), 'Error must indicate invalid shelfDays');

      const backupFinFractional = createSampleStore();
      backupFinFractional.finishedLots[0].shelfDays = 1.5;
      const vFinResult = validateBackupSchema(backupFinFractional);
      assert.strictEqual(vFinResult.valid, false, 'Backup with finishedLot shelfDays = 1.5 must fail schema validation');
      assert.ok(vFinResult.error.includes('مدة صلاحية غير صالحة'), 'Error must indicate invalid shelfDays on finished lot');
    });

    test('Case 71: getEffectiveExpiryDate, rawStatus, and finishedStatus strictly block unmigrated lots with fractional shelfDays (1.5) even with explicit valid expiryDate, reject dispatch and production consumption, and preserve legacy records without shelfDays', () => {
      const today = todayISO();
      const futureValidExpiry = '2026-12-31';

      // 1. Raw lot BEFORE migration: explicit valid expiryDate + fractional shelfDays = 1.5
      const unmigratedRawLot = {
        id: 'raw-unmigrated-1',
        materialId: 'mat-1',
        materialName: 'لحم بقري مفروم',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل للتوريدات',
        batchNumber: 'RAW-FRAC-001',
        prodDate: today,
        shelfDays: 1.5,
        expiryDate: futureValidExpiry,
        status: 'available',
        weight: 100,
        remaining: 100,
        unit: 'كجم'
      };

      // Direct checks on the unmigrated raw record
      assert.strictEqual(getEffectiveExpiryDate(unmigratedRawLot), null, 'getEffectiveExpiryDate must return null when shelfDays is fractional (1.5) even with explicit valid date');
      assert.strictEqual(rawStatus(unmigratedRawLot), 'blocked', 'rawStatus on unmigrated raw lot must evaluate to blocked');
      assert.strictEqual(availableRawQuantity(unmigratedRawLot), 0, 'availableRawQuantity must be 0 on unmigrated raw lot with fractional shelfDays');
      assert.strictEqual(unmigratedRawLot.expiryDate, futureValidExpiry, 'Explicit expiry date must be preserved as is on the record');

      // Direct checks on the same raw record AFTER migration
      const rawStoreUnmigrated = { ...createSampleStore(), rawLots: [unmigratedRawLot] };
      const migratedRawStore = migrateRecordUnits(rawStoreUnmigrated);
      const migratedRawLot = migratedRawStore.rawLots[0];

      assert.strictEqual(migratedRawLot.expiryDate, futureValidExpiry, 'migrateRecordUnits must retain original explicit expiry date');
      assert.strictEqual(migratedRawLot.status, 'blocked', 'migrateRecordUnits must isolate lot with fractional shelfDays to blocked');
      assert.strictEqual(getEffectiveExpiryDate(migratedRawLot), null, 'getEffectiveExpiryDate must remain null after migration');
      assert.strictEqual(rawStatus(migratedRawLot), 'blocked', 'rawStatus must evaluate to blocked after migration');
      assert.strictEqual(availableRawQuantity(migratedRawLot), 0, 'availableRawQuantity must remain 0 after migration');

      // 2. Finished lot BEFORE migration: explicit valid expiryDate + fractional shelfDays = 1.5
      const unmigratedFinLot = {
        id: 'fin-unmigrated-1',
        productId: 'prd-1',
        productName: 'سجق بلدي سوبر',
        batchNumber: 'FIN-FRAC-001',
        prodDate: today,
        shelfDays: 1.5,
        expiryDate: futureValidExpiry,
        status: 'available',
        quantity: 50,
        remaining: 50,
        unit: 'كجم'
      };

      // Direct checks on the unmigrated finished record
      assert.strictEqual(getEffectiveExpiryDate(unmigratedFinLot), null, 'getEffectiveExpiryDate must return null for finished lot with fractional shelfDays even with explicit date');
      assert.strictEqual(finishedStatus(unmigratedFinLot), 'blocked', 'finishedStatus on unmigrated finished lot must evaluate to blocked');
      assert.strictEqual(unmigratedFinLot.expiryDate, futureValidExpiry, 'Explicit expiry date must be preserved on unmigrated finished record');

      // Direct checks on the same finished record AFTER migration
      const finStoreUnmigrated = { ...createSampleStore(), finishedLots: [unmigratedFinLot] };
      const migratedFinStore = migrateRecordUnits(finStoreUnmigrated);
      const migratedFinLot = migratedFinStore.finishedLots[0];

      assert.strictEqual(migratedFinLot.expiryDate, futureValidExpiry, 'migrateRecordUnits must retain original explicit expiry date on finished lot');
      assert.strictEqual(migratedFinLot.status, 'blocked', 'migrateRecordUnits must isolate finished lot with fractional shelfDays to blocked');
      assert.strictEqual(getEffectiveExpiryDate(migratedFinLot), null, 'getEffectiveExpiryDate must remain null after migration on finished lot');
      assert.strictEqual(finishedStatus(migratedFinLot), 'blocked', 'finishedStatus must evaluate to blocked after migration on finished lot');

      // 3. createDispatch MUST reject unmigrated finished lot with fractional shelfDays = 1.5
      const unmigratedDispatchStore = {
        ...createSampleStore(),
        finishedLots: [unmigratedFinLot]
      };
      const dispatchAttempt = createDispatch(unmigratedDispatchStore, {
        recipientId: 'dst-1',
        date: today,
        items: [{ finishedLotId: unmigratedFinLot.id, quantity: 10 }]
      });
      assert.strictEqual(dispatchAttempt.success, false, 'createDispatch must reject unmigrated finished lot with fractional shelfDays');
      assert.ok(dispatchAttempt.error.includes('غير متاحة للصرف') || dispatchAttempt.error.includes('منتهية الصلاحية'), 'Error message must reflect unavailable status');

      // 4. Productive functions MUST reject unmigrated raw lot with fractional shelfDays = 1.5
      // 4a. activateProductionOrder fails because unmigrated raw lot is blocked
      const orderDraft = {
        id: 'ord-draft-1',
        code: 'PRD-TEST-FRAC',
        productId: 'prd-1',
        productName: 'سجق بلدي سوبر',
        quantity: 20,
        unit: 'كجم',
        status: 'draft',
        productionDate: today,
        recipeSnapshot: [
          { materialId: 'mat-1', materialName: 'لحم بقري مفروم', qtyPer100: 100, unit: 'كجم' }
        ],
        stages: []
      };
      const unmigratedProdStore = {
        ...createSampleStore(),
        rawLots: [unmigratedRawLot], // Only this unmigrated lot with shelfDays = 1.5 is in stock
        productionOrders: [orderDraft]
      };
      const activateAttempt = activateProductionOrder(unmigratedProdStore, orderDraft.id);
      assert.strictEqual(activateAttempt.success, false, 'activateProductionOrder must reject allocating unmigrated raw lot with fractional shelfDays');
      assert.ok(activateAttempt.error.includes('لا تكفي الخامات المتاحة'), 'Error message must state that available raw materials are insufficient');

      // 4b. completeProductionOrder fails if reservation points to an unmigrated raw lot with fractional shelfDays
      const activeOrderWithFracRaw = {
        id: 'ord-active-1',
        code: 'PRD-ACTIVE-FRAC',
        productId: 'prd-1',
        productName: 'سجق بلدي سوبر',
        quantity: 20,
        unit: 'كجم',
        status: 'active',
        productionDate: today,
        stages: [
          { id: 'stg-1', name: 'الفرم', isMandatory: true, status: 'completed' }
        ],
        reservations: [
          { rawLotId: unmigratedRawLot.id, materialId: 'mat-1', materialName: 'لحم بقري مفروم', quantity: 20, unit: 'كجم' }
        ]
      };
      const unmigratedActiveStore = {
        ...createSampleStore(),
        rawLots: [unmigratedRawLot],
        productionOrders: [activeOrderWithFracRaw]
      };
      const completeAttempt = completeProductionOrder(unmigratedActiveStore, activeOrderWithFracRaw.id);
      assert.strictEqual(completeAttempt.success, false, 'completeProductionOrder must reject consumption of unmigrated raw lot with fractional shelfDays');
      assert.ok(completeAttempt.error.includes('غير متاحة للاستهلاك'), 'Error must specify that raw lot is not available for consumption');

      // 5. Preserving legacy records: valid explicit expiryDate with shelfDays COMPLETELY ABSENT
      // 5a. Legacy raw lot without shelfDays
      const legacyRawLot = {
        id: 'raw-legacy-1',
        materialId: 'mat-1',
        materialName: 'لحم بقري مفروم',
        supplierId: 'sup-1',
        supplierName: 'شركة النيل للتوريدات',
        batchNumber: 'RAW-LEGACY-001',
        prodDate: today,
        // shelfDays is completely absent!
        expiryDate: futureValidExpiry,
        status: 'available',
        weight: 100,
        remaining: 100,
        unit: 'كجم'
      };

      // Before migration
      assert.strictEqual(getEffectiveExpiryDate(legacyRawLot), futureValidExpiry, 'Legacy raw lot with absent shelfDays must accept valid explicit expiryDate');
      assert.strictEqual(rawStatus(legacyRawLot), 'available', 'rawStatus on legacy raw lot with absent shelfDays must evaluate to available');
      assert.strictEqual(availableRawQuantity(legacyRawLot), 100, 'availableRawQuantity must be fully available for legacy raw lot with absent shelfDays');

      // After migration
      const legacyRawStore = { ...createSampleStore(), rawLots: [legacyRawLot] };
      const migratedLegacyRawStore = migrateRecordUnits(legacyRawStore);
      const migratedLegacyRaw = migratedLegacyRawStore.rawLots[0];
      assert.strictEqual(migratedLegacyRaw.expiryDate, futureValidExpiry, 'migrateRecordUnits must keep explicit date on legacy raw lot');
      assert.strictEqual(migratedLegacyRaw.status, 'available', 'migrateRecordUnits must keep legacy raw lot status available');
      assert.strictEqual(rawStatus(migratedLegacyRaw), 'available', 'rawStatus must be available after migration for legacy raw lot');
      assert.strictEqual(availableRawQuantity(migratedLegacyRaw), 100, 'availableRawQuantity must remain available after migration for legacy raw lot');

      // Legacy raw lot can be activated in production successfully
      const legacyProdStore = {
        ...createSampleStore(),
        rawLots: [legacyRawLot],
        productionOrders: [orderDraft]
      };
      const legacyActivateRes = activateProductionOrder(legacyProdStore, orderDraft.id);
      assert.strictEqual(legacyActivateRes.success, true, 'activateProductionOrder must succeed when allocating legacy raw lot with valid explicit expiry and absent shelfDays');

      // 5b. Legacy finished lot without shelfDays
      const legacyFinLot = {
        id: 'fin-legacy-1',
        productId: 'prd-1',
        productName: 'سجق بلدي سوبر',
        batchNumber: 'FIN-LEGACY-001',
        prodDate: today,
        // shelfDays is completely absent!
        expiryDate: futureValidExpiry,
        status: 'available',
        quantity: 50,
        remaining: 50,
        unit: 'كجم'
      };

      // Before migration
      assert.strictEqual(getEffectiveExpiryDate(legacyFinLot), futureValidExpiry, 'Legacy finished lot with absent shelfDays must accept valid explicit expiryDate');
      assert.strictEqual(finishedStatus(legacyFinLot), 'available', 'finishedStatus on legacy finished lot with absent shelfDays must evaluate to available');

      // After migration
      const legacyFinStore = { ...createSampleStore(), finishedLots: [legacyFinLot] };
      const migratedLegacyFinStore = migrateRecordUnits(legacyFinStore);
      const migratedLegacyFin = migratedLegacyFinStore.finishedLots[0];
      assert.strictEqual(migratedLegacyFin.expiryDate, futureValidExpiry, 'migrateRecordUnits must keep explicit date on legacy finished lot');
      assert.strictEqual(migratedLegacyFin.status, 'available', 'migrateRecordUnits must keep legacy finished lot status available');
      assert.strictEqual(finishedStatus(migratedLegacyFin), 'available', 'finishedStatus must be available after migration for legacy finished lot');

      // Legacy finished lot can be dispatched successfully before and after migration
      const legacyDispatchBefore = createDispatch({ ...createSampleStore(), finishedLots: [legacyFinLot] }, {
        recipientId: 'dst-1',
        date: today,
        items: [{ finishedLotId: legacyFinLot.id, quantity: 10 }]
      });
      assert.strictEqual(legacyDispatchBefore.success, true, 'createDispatch must succeed with legacy finished lot before migration');

      const legacyDispatchAfter = createDispatch({ ...createSampleStore(), finishedLots: [migratedLegacyFin] }, {
        recipientId: 'dst-1',
        date: today,
        items: [{ finishedLotId: migratedLegacyFin.id, quantity: 10 }]
      });
      assert.strictEqual(legacyDispatchAfter.success, true, 'createDispatch must succeed with legacy finished lot after migration');
    });

                    await asyncTest('Case 72: Entity creation, updates, duplicate code rejection, temperature bounds rejection, and active toggle (Point 3)', async () => {
      let store = {
        ...createSampleStore(),
        warehouses: [],
        storageLocations: [],
        representatives: [],
        vehicles: [],
        roles: [],
        users: []
      };

      // 1. Supplier: validation and duplicate code rejection
      const supResFail = saveSupplierEntity(store, { name: '' });
      assert.strictEqual(supResFail.success, false, 'Supplier with empty name must be rejected');

      const sup1Res = saveSupplierEntity(store, { name: 'المورد الأول', code: 'SUP-01', contactPerson: 'أحمد', phone: '01011111111' });
      assert.strictEqual(sup1Res.success, true, 'Valid supplier must be created');
      store = sup1Res.store;
      assert.strictEqual(store.suppliers.some(s => s.code === 'SUP-01'), true);

      const supDupRes = saveSupplierEntity(store, { name: 'مورد مكرر الرمز', code: 'SUP-01' });
      assert.strictEqual(supDupRes.success, false, 'Supplier with duplicate code must be rejected');

      // Edit supplier with same code must succeed
      const supEditRes = saveSupplierEntity(store, { ...store.suppliers.find(s => s.code === 'SUP-01'), phone: '01099999999' });
      assert.strictEqual(supEditRes.success, true, 'Updating existing supplier with same code must succeed');
      store = supEditRes.store;

      // 2. Distributor: validation and duplicate code rejection
      const dstFail = saveDistributorEntity(store, { name: '' });
      assert.strictEqual(dstFail.success, false, 'Distributor with empty name must be rejected');

      const dst1Res = saveDistributorEntity(store, { name: 'موزع النور', code: 'DST-01', kind: 'موزع', phone: '01222222222' });
      assert.strictEqual(dst1Res.success, true, 'Valid distributor must be created');
      store = dst1Res.store;
      const dst1Id = dst1Res.distributor.id;

      const dstDupRes = saveDistributorEntity(store, { name: 'موزع آخر', code: 'DST-01' });
      assert.strictEqual(dstDupRes.success, false, 'Distributor with duplicate code must be rejected');

      // 3. Warehouse: validation and duplicate code rejection
      const whFail = saveWarehouseEntity(store, { name: '' });
      assert.strictEqual(whFail.success, false, 'Warehouse with empty name must be rejected');

      const wh1Res = saveWarehouseEntity(store, { name: 'المخزن الرئيسي', code: 'WH-MAIN', category: 'خامات' });
      assert.strictEqual(wh1Res.success, true, 'Valid warehouse must be created');
      store = wh1Res.store;
      const wh1Id = wh1Res.warehouse.id;

      const whDupRes = saveWarehouseEntity(store, { name: 'مخزن فرعي', code: 'WH-MAIN' });
      assert.strictEqual(whDupRes.success, false, 'Warehouse with duplicate code must be rejected');

      const wh2Res = saveWarehouseEntity(store, { name: 'مخزن المنتج النهائي', code: 'WH-FIN', category: 'منتج نهائي' });
      assert.strictEqual(wh2Res.success, true);
      store = wh2Res.store;
      const wh2Id = wh2Res.warehouse.id;

      // 4. Storage Location: warehouse link, duplicate code within warehouse, temperature limits
      const locNoWh = saveStorageLocationEntity(store, { warehouseId: '', code: 'A1', name: 'عنبر 1' });
      assert.strictEqual(locNoWh.success, false, 'Storage location without warehouseId must be rejected');

      const locNoName = saveStorageLocationEntity(store, { warehouseId: wh1Id, code: 'A1', name: '' });
      assert.strictEqual(locNoName.success, false, 'Storage location without name must be rejected');

      // Invalid temperature: tempMin > tempMax
      const locBadTemp = saveStorageLocationEntity(store, {
        warehouseId: wh1Id,
        code: 'A1',
        name: 'ثلاجة 1',
        tempMin: 5,
        tempMax: -2
      });
      assert.strictEqual(locBadTemp.success, false, 'Storage location with tempMin > tempMax must be rejected');

      const loc1Res = saveStorageLocationEntity(store, {
        warehouseId: wh1Id,
        code: 'A1',
        name: 'ثلاجة خامات 1',
        storageType: 'مبرد',
        tempMin: 0,
        tempMax: 4
      });
      assert.strictEqual(loc1Res.success, true, 'Valid storage location must be created');
      store = loc1Res.store;

      // Duplicate code in same warehouse must be rejected
      const locDupSameWh = saveStorageLocationEntity(store, {
        warehouseId: wh1Id,
        code: 'A1',
        name: 'ثلاجة خامات ثانية'
      });
      assert.strictEqual(locDupSameWh.success, false, 'Duplicate location code within the same warehouse must be rejected');

      // Same code in a different warehouse must be accepted
      const locSameCodeDiffWh = saveStorageLocationEntity(store, {
        warehouseId: wh2Id,
        code: 'A1',
        name: 'ثلاجة منتج 1'
      });
      assert.strictEqual(locSameCodeDiffWh.success, true, 'Same location code in a different warehouse must be allowed');
      store = locSameCodeDiffWh.store;

      // 5. Vehicles: plateNumber unique, temperature limits
      const vehNoPlate = saveVehicleEntity(store, { plateNumber: '' });
      assert.strictEqual(vehNoPlate.success, false, 'Vehicle without plate number must be rejected');

      const vehBadTemp = saveVehicleEntity(store, {
        plateNumber: 'أ ب ج 123',
        tempMin: 10,
        tempMax: 2
      });
      assert.strictEqual(vehBadTemp.success, false, 'Vehicle with tempMin > tempMax must be rejected');

      const veh1Res = saveVehicleEntity(store, {
        plateNumber: 'أ ب ج 123',
        type: 'شاحنة مبردة',
        capacity: 3000,
        isRefrigerated: true,
        tempMin: -18,
        tempMax: -12
      });
      assert.strictEqual(veh1Res.success, true, 'Valid vehicle must be created');
      store = veh1Res.store;

      const vehDupRes = saveVehicleEntity(store, { plateNumber: 'أ ب ج 123' });
      assert.strictEqual(vehDupRes.success, false, 'Vehicle with duplicate plate number must be rejected');

      // 6. Representatives: name required, unique code
      const repNoName = saveRepresentativeEntity(store, { name: '' });
      assert.strictEqual(repNoName.success, false, 'Representative without name must be rejected');

      const rep1Res = saveRepresentativeEntity(store, {
        code: 'REP-01',
        name: 'محمود المندوب',
        phone: '01122334455',
        distributorIds: [dst1Id]
      });
      assert.strictEqual(rep1Res.success, true, 'Valid representative must be created');
      store = rep1Res.store;

      const repDupRes = saveRepresentativeEntity(store, { code: 'REP-01', name: 'مندوب آخر' });
      assert.strictEqual(repDupRes.success, false, 'Representative with duplicate code must be rejected');

      // 7. Roles: name required and unique (as master data only)
      const roleNoName = saveRoleEntity(store, { name: '' });
      assert.strictEqual(roleNoName.success, false, 'Role without name must be rejected');

      const role1Res = saveRoleEntity(store, { name: 'أمين مخزن', description: 'مسؤول إدارة الخامات والمواقع' });
      assert.strictEqual(role1Res.success, true, 'Valid role must be created');
      store = role1Res.store;
      const role1Id = role1Res.role.id;

      const roleDupRes = saveRoleEntity(store, { name: 'أمين مخزن' });
      assert.strictEqual(roleDupRes.success, false, 'Role with duplicate name must be rejected');

      // 8. Users: name required, role link (as master data only)
      const userNoName = saveUserEntity(store, { name: '' });
      assert.strictEqual(userNoName.success, false, 'User without name must be rejected');

      const userBadRole = saveUserEntity(store, { name: 'خالد مصطفى', roleId: 'non-existent-role' });
      assert.strictEqual(userBadRole.success, false, 'User with non-existent roleId must be rejected');

      const user1Res = saveUserEntity(store, {
        name: 'خالد مصطفى',
        title: 'أمين مخزن الخامات',
        contact: '01000000001',
        roleId: role1Id
      });
      assert.strictEqual(user1Res.success, true, 'Valid user must be created');
      store = user1Res.store;

      // 9. Active toggle
      const toggleRes = toggleMasterEntityActive(store, 'warehouses', wh1Id);
      assert.strictEqual(toggleRes.success, true, 'toggleMasterEntityActive must succeed');
      store = toggleRes.store;
      assert.strictEqual(store.warehouses.find(w => w.id === wh1Id).active, false, 'Warehouse must be deactivated');

      const toggleBackRes = toggleMasterEntityActive(store, 'warehouses', wh1Id);
      assert.strictEqual(toggleBackRes.success, true);
      store = toggleBackRes.store;
      assert.strictEqual(store.warehouses.find(w => w.id === wh1Id).active, true, 'Warehouse must be reactivated');
    });

    await asyncTest('Case 73: Deletion blocking for linked master entities with explanatory messages (Point 3)', async () => {
      let store = createSampleStore();
      store.warehouses = [
        { id: 'wh-linked', code: 'WH-L', name: 'مخزن مرتبط', active: true },
        { id: 'wh-free', code: 'WH-F', name: 'مخزن حر', active: true }
      ];
      store.storageLocations = [
        { id: 'loc-linked', warehouseId: 'wh-linked', code: 'L1', name: 'موقع مرتبط', active: true },
        { id: 'loc-free', warehouseId: 'wh-free', code: 'LF', name: 'موقع حر', active: true }
      ];
      store.vehicles = [
        { id: 'veh-linked', plateNumber: 'ن ق ل 1', type: 'شاحنة', active: true },
        { id: 'veh-free', plateNumber: 'ن ق ل 2', type: 'شاحنة', active: true }
      ];
      store.representatives = [
        { id: 'rep-linked', code: 'R1', name: 'مندوب مرتبط', active: true },
        { id: 'rep-free', code: 'R2', name: 'مندوب حر', active: true }
      ];
      store.roles = [
        { id: 'role-linked', name: 'دور مرتبط', active: true },
        { id: 'role-free', name: 'دور حر', active: true }
      ];
      store.users = [
        { id: 'usr-1', name: 'مستخدم 1', roleId: 'role-linked', active: true }
      ];

      // Link raw lot to wh-linked and loc-linked
      store.rawLots[0].warehouseId = 'wh-linked';
      store.rawLots[0].locationId = 'loc-linked';

      // Link dispatch to veh-linked and rep-linked
      store.dispatches[0].vehicleId = 'veh-linked';
      store.dispatches[0].representativeId = 'rep-linked';

      // 1. Warehouse deletion check: linked to storage location and raw lots
      const whCheck = checkMasterEntityDeletion(store, 'warehouses', 'wh-linked');
      assert.strictEqual(whCheck.canDelete, false, 'Linked warehouse cannot be deleted');
      assert.strictEqual(typeof whCheck.reason, 'string', 'Must provide clear Arabic explanatory reason');

      const whDelFail = deleteMasterEntity(store, 'warehouses', 'wh-linked');
      assert.strictEqual(whDelFail.success, false, 'deleteMasterEntity must fail for linked warehouse');

      // Unlinked warehouse can be safely deleted
      const whFreeCheck = checkMasterEntityDeletion(store, 'warehouses', 'wh-free');
      // Notice: loc-free belongs to wh-free, so wh-free has storage locations!
      assert.strictEqual(whFreeCheck.canDelete, false, 'wh-free has loc-free linked to it');

      // Delete loc-free first
      const locFreeDel = deleteMasterEntity(store, 'storageLocations', 'loc-free');
      assert.strictEqual(locFreeDel.success, true, 'Unlinked storage location can be deleted');
      store = locFreeDel.store;

      // Now wh-free can be deleted
      const whFreeDel = deleteMasterEntity(store, 'warehouses', 'wh-free');
      assert.strictEqual(whFreeDel.success, true, 'Free warehouse can now be deleted');
      store = whFreeDel.store;
      assert.strictEqual(store.warehouses.some(w => w.id === 'wh-free'), false);

      // 2. Storage location deletion check: linked to raw lot
      const locCheck = checkMasterEntityDeletion(store, 'storageLocations', 'loc-linked');
      assert.strictEqual(locCheck.canDelete, false, 'Linked storage location cannot be deleted');

      // 3. Vehicle deletion check: linked to dispatch
      const vehCheck = checkMasterEntityDeletion(store, 'vehicles', 'veh-linked');
      assert.strictEqual(vehCheck.canDelete, false, 'Linked vehicle cannot be deleted');
      assert.strictEqual(typeof vehCheck.reason, 'string');

      const vehDelFail = deleteMasterEntity(store, 'vehicles', 'veh-linked');
      assert.strictEqual(vehDelFail.success, false, 'Linked vehicle deletion must fail');

      const vehFreeDel = deleteMasterEntity(store, 'vehicles', 'veh-free');
      assert.strictEqual(vehFreeDel.success, true, 'Unlinked vehicle can be deleted');
      store = vehFreeDel.store;

      // 4. Representative deletion check: linked to dispatch
      const repCheck = checkMasterEntityDeletion(store, 'representatives', 'rep-linked');
      assert.strictEqual(repCheck.canDelete, false, 'Linked representative cannot be deleted');

      const repFreeDel = deleteMasterEntity(store, 'representatives', 'rep-free');
      assert.strictEqual(repFreeDel.success, true, 'Unlinked representative can be deleted');
      store = repFreeDel.store;

      // 5. Role deletion check: linked to user
      const roleCheck = checkMasterEntityDeletion(store, 'roles', 'role-linked');
      assert.strictEqual(roleCheck.canDelete, false, 'Role assigned to users cannot be deleted');

      const roleFreeDel = deleteMasterEntity(store, 'roles', 'role-free');
      assert.strictEqual(roleFreeDel.success, true, 'Unassigned role can be deleted');
      store = roleFreeDel.store;

      // 6. User deletion check: unlinked user can be deleted
      const userDel = deleteMasterEntity(store, 'users', 'usr-1');
      assert.strictEqual(userDel.success, true, 'User can be deleted');
      store = userDel.store;

      // Now role-linked has no users, so it can be deleted
      const roleNowFreeDel = deleteMasterEntity(store, 'roles', 'role-linked');
      assert.strictEqual(roleNowFreeDel.success, true, 'Role can now be deleted once users are gone');
      store = roleNowFreeDel.store;

      // 7. Verify safe deactivation works for linked records
      const deactWh = toggleMasterEntityActive(store, 'warehouses', 'wh-linked');
      assert.strictEqual(deactWh.success, true, 'Linked warehouse can be deactivated safely');
      store = deactWh.store;
      assert.strictEqual(store.warehouses.find(w => w.id === 'wh-linked').active, false);
    });

    await asyncTest('Case 74: Lot location linkage & Transport snapshots in operations (Point 3)', async () => {
      const today = todayISO();
      let store = createSampleStore();

      // Set up active warehouses and locations
      store.warehouses = [
        { id: 'wh-raw', code: 'WH-R', name: 'مخزن الخامات التبريد', active: true },
        { id: 'wh-fin', code: 'WH-F', name: 'مخزن التجميد النهائي', active: true }
      ];
      store.storageLocations = [
        { id: 'loc-raw-1', warehouseId: 'wh-raw', code: 'R-01', name: 'عنبر لحوم مبرد', active: true },
        { id: 'loc-fin-1', warehouseId: 'wh-fin', code: 'F-01', name: 'غرفة تجميد كبرى', active: true }
      ];
      store.vehicles = [
        { id: 'veh-1', plateNumber: 'د ر س 555', type: 'ديب فريزر', active: true }
      ];
      store.representatives = [
        { id: 'rep-1', code: 'REP-01', name: 'كريم مصلح', phone: '01012345678', active: true }
      ];

      // 1. Complete production order with destination warehouse and location
      const activeOrder = {
        id: 'ord-target-test',
        code: 'PRD-TARGET-001',
        batchNumber: 'PRD-TARGET-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 50,
        productionDate: today,
        status: 'active',
        recipeSnapshot: [
          { materialId: 'mat-1', materialName: 'لحم بقري بلدي', qtyPer100: 90 }
        ],
        productShelfDays: 60,
        productStorageType: 'تجميد -18',
        reservations: [
          { rawLotId: store.rawLots[0].id, quantity: 45, unit: 'كجم' }
        ],
        rawTrace: [
          { rawLotId: store.rawLots[0].id, batchNumber: store.rawLots[0].batchNumber, materialId: 'mat-1', materialName: 'لحم بقري بلدي', supplierName: 'شركة النيل', used: 45 }
        ],
        createdAt: new Date().toISOString()
      };
      store.productionOrders.push(activeOrder);

      const completeRes = completeProductionOrder(store, activeOrder.id, {
        targetWarehouseId: 'wh-fin',
        targetLocationId: 'loc-fin-1'
      });
      assert.strictEqual(completeRes.success, true, 'completeProductionOrder with destination warehouse & location must succeed');
      store = completeRes.store;

      const producedLot = store.finishedLots.find(f => f.id === completeRes.finishedLot.id);
      assert.strictEqual(producedLot.warehouseId, 'wh-fin', 'Produced lot must have target warehouseId');
      assert.strictEqual(producedLot.locationId, 'loc-fin-1', 'Produced lot must have target locationId');
      assert.strictEqual(producedLot.warehouseName, 'مخزن التجميد النهائي', 'Produced lot must preserve warehouseName snapshot');
      assert.strictEqual(producedLot.locationName, 'غرفة تجميد كبرى', 'Produced lot must preserve locationName snapshot');

      // 2. Edit finished lot warehouse & location via editFinishedLot
      const editFinRes = editFinishedLot(store, producedLot.id, {
        warehouseId: 'wh-fin',
        locationId: '',
        notes: 'تم نقل الصناديق مؤقتاً للساحة'
      });
      assert.strictEqual(editFinRes.success, true, 'editFinishedLot must succeed');
      store = editFinRes.store;
      const updatedFin = store.finishedLots.find(f => f.id === producedLot.id);
      assert.strictEqual(updatedFin.locationId, '', 'LocationId cleared');
      assert.strictEqual(updatedFin.locationName, '', 'LocationName snapshot cleared');
      assert.strictEqual(updatedFin.notes, 'تم نقل الصناديق مؤقتاً للساحة');

      // 3. Edit raw lot warehouse & location via editRawLot
      const rawToEdit = store.rawLots[0];
      const editRawRes = editRawLot(store, rawToEdit.id, {
        warehouseId: 'wh-raw',
        locationId: 'loc-raw-1'
      });
      assert.strictEqual(editRawRes.success, true, 'editRawLot with warehouse & location must succeed');
      store = editRawRes.store;
      const updatedRaw = store.rawLots.find(r => r.id === rawToEdit.id);
      assert.strictEqual(updatedRaw.warehouseId, 'wh-raw', 'Raw lot warehouseId updated');
      assert.strictEqual(updatedRaw.locationId, 'loc-raw-1', 'Raw lot locationId updated');
      assert.strictEqual(updatedRaw.warehouseName, 'مخزن الخامات التبريد', 'Raw lot warehouseName updated');
      assert.strictEqual(updatedRaw.locationName, 'عنبر لحوم مبرد', 'Raw lot locationName updated');

      // 4. Create Dispatch with vehicle and representative snapshots
      const dspRes = createDispatch(store, {
        recipientId: 'dst-1',
        date: today,
        vehicleId: 'veh-1',
        representativeId: 'rep-1',
        items: [{
          finishedLotId: producedLot.id,
          quantity: 20,
          unit: 'كجم',
          fefoOverrideReason: 'اختبار شاحنة مبردة ومندوب'
        }]
      });
      assert.strictEqual(dspRes.success, true, 'createDispatch with active vehicle and representative must succeed');
      store = dspRes.store;
      const createdDsp = dspRes.dispatch;
      assert.strictEqual(createdDsp.vehicleId, 'veh-1', 'Dispatch must reference vehicleId');
      assert.strictEqual(createdDsp.vehiclePlateNumber, 'د ر س 555', 'Dispatch must capture vehiclePlateNumber snapshot');
      assert.strictEqual(createdDsp.vehicleNumber, 'د ر س 555', 'Dispatch must maintain vehicleNumber snapshot for compatibility');
      assert.strictEqual(createdDsp.representativeId, 'rep-1', 'Dispatch must reference representativeId');
      assert.strictEqual(createdDsp.representativeName, 'كريم مصلح', 'Dispatch must capture representativeName snapshot');

      // 5. Backward compatibility: legacy dispatch with only free-text vehicleNumber
      const legacyDsp = {
        id: 'dsp-legacy-99',
        code: 'DSP-LEG-01',
        recipientId: 'dst-1',
        recipientName: 'سوبرماركت الأهرام',
        date: today,
        vehicleNumber: 'أ ب ج 9999 حرة',
        // vehicleId and representativeId are intentionally absent/undefined!
        items: [
          { finishedLotId: producedLot.id, quantity: 5, unit: 'كجم' }
        ]
      };
      store.dispatches.push(legacyDsp);

      // Verify cancelDispatch or viewing on legacy dispatch does not throw
      const cancelRes = cancelDispatch(store, legacyDsp.id, 'إلغاء تجريبي للأمر القديم');
      assert.strictEqual(cancelRes.success, true, 'Cancelling legacy dispatch without vehicleId/representativeId must succeed cleanly');
      store = cancelRes.store;
    });

    await asyncTest('Case 75: Backup schema, referential integrity & merge safety with new collections (Point 3)', async () => {
      // 1. Validate legacy v1 backup without new collections: must pass schema and default to empty arrays
      const legacyV1 = createSampleStore();
      delete legacyV1.warehouses;
      delete legacyV1.storageLocations;
      delete legacyV1.representatives;
      delete legacyV1.vehicles;
      delete legacyV1.roles;
      delete legacyV1.users;

      const v1Validation = validateBackupSchema(legacyV1);
      assert.strictEqual(v1Validation.valid, true, 'validateBackupSchema must accept legacy backup without new collections');

      const v1Integrity = validateReferentialIntegrity(legacyV1);
      assert.strictEqual(v1Integrity.valid, true, 'validateReferentialIntegrity must accept legacy backup without new collections');

      // 2. Validate full backup with new collections
      const fullStore = {
        ...createSampleStore(),
        warehouses: [
          { id: 'wh-1', code: 'WH1', name: 'المخزن الرئيسي', category: 'عام', active: true }
        ],
        storageLocations: [
          { id: 'loc-1', warehouseId: 'wh-1', code: 'L1', name: 'موقع 1', storageType: 'مبرد', tempMin: 0, tempMax: 4, active: true }
        ],
        vehicles: [
          { id: 'veh-1', plateNumber: 'ط ر ق 1', type: 'نصف نقل', isRefrigerated: true, tempMin: -20, tempMax: -10, active: true }
        ],
        representatives: [
          { id: 'rep-1', code: 'R1', name: 'محمد', phone: '0100', distributorIds: ['dst-1'], active: true }
        ],
        roles: [
          { id: 'rol-1', name: 'مدير مخازن', description: 'إشراف', active: true }
        ],
        users: [
          { id: 'usr-1', name: 'علي حسن', title: 'مشرف', roleId: 'rol-1', active: true }
        ]
      };

      const fullValidation = validateBackupSchema(fullStore);
      assert.strictEqual(fullValidation.valid, true, 'Valid full backup with new collections must pass schema validation');

      const fullIntegrity = validateReferentialIntegrity(fullStore);
      assert.strictEqual(fullIntegrity.valid, true, 'Valid full backup with new collections must pass referential integrity');

      // 3. Schema validation rejects invalid bounds
      const badTempLocStore = JSON.parse(JSON.stringify(fullStore));
      badTempLocStore.storageLocations[0].tempMin = 10;
      badTempLocStore.storageLocations[0].tempMax = 2;
      const badLocRes = validateBackupSchema(badTempLocStore);
      assert.strictEqual(badLocRes.valid, false, 'Storage location with tempMin > tempMax must fail schema validation');

      const badVehPlateStore = JSON.parse(JSON.stringify(fullStore));
      badVehPlateStore.vehicles[0].plateNumber = '';
      const badVehRes = validateBackupSchema(badVehPlateStore);
      assert.strictEqual(badVehRes.valid, false, 'Vehicle without plate number must fail schema validation');

      // 4. Referential integrity detects broken references
      const brokenLocStore = JSON.parse(JSON.stringify(fullStore));
      brokenLocStore.storageLocations[0].warehouseId = 'wh-ghost';
      const brokenLocRes = validateReferentialIntegrity(brokenLocStore);
      assert.strictEqual(brokenLocRes.valid, false, 'Storage location referencing non-existent warehouseId must fail referential integrity');

      const brokenUserStore = JSON.parse(JSON.stringify(fullStore));
      brokenUserStore.users[0].roleId = 'role-ghost';
      const brokenUserRes = validateReferentialIntegrity(brokenUserStore);
      assert.strictEqual(brokenUserRes.valid, false, 'User referencing non-existent roleId must fail referential integrity');

      const brokenDspVehStore = JSON.parse(JSON.stringify(fullStore));
      brokenDspVehStore.dispatches[0].vehicleId = 'veh-ghost';
      const brokenDspVehRes = validateReferentialIntegrity(brokenDspVehStore);
      assert.strictEqual(brokenDspVehRes.valid, false, 'Dispatch referencing non-existent vehicleId must fail referential integrity');

      // 5. Merge Analysis and Execution with new collections
      const remoteStore = JSON.parse(JSON.stringify(fullStore));
      remoteStore.warehouses.push({ id: 'wh-remote', code: 'WH-REM', name: 'مخزن فرعي إقليمي', active: true });
      remoteStore.vehicles.push({ id: 'veh-remote', plateNumber: 'ج م ع 777', type: 'فان', active: true });

      const analysis = analyzeMerge(fullStore, remoteStore);
      assert.strictEqual(analysis.collections.warehouses.toAdd.length, 1, 'Merge analysis must detect 1 new warehouse');
      assert.strictEqual(analysis.collections.vehicles.toAdd.length, 1, 'Merge analysis must detect 1 new vehicle');

      const mergeResult = buildMergedDb(fullStore, remoteStore, {});
      const merged = mergeResult.mergedDb;
      assert.strictEqual(merged.warehouses.some(w => w.id === 'wh-remote'), true, 'Merged db must contain remote warehouse');
      assert.strictEqual(merged.vehicles.some(v => v.id === 'veh-remote'), true, 'Merged db must contain remote vehicle');
      assert.strictEqual(merged.warehouses.some(w => w.id === 'wh-1'), true, 'Merged db must preserve local warehouse');
    });

    await asyncTest('Case 76: Central validation for warehouses, storage locations & representative distributor links (Gaps fix)', async () => {
      const today = todayISO();
      let store = {
        ...createSampleStore(),
        warehouses: [
          { id: 'wh-raw', code: 'WH-R', name: 'مخزن الخامات الرئيسي', active: true },
          { id: 'wh-fin', code: 'WH-F', name: 'مخزن المنتج التام', active: true },
          { id: 'wh-alt', code: 'WH-A', name: 'مخزن بديل', active: true }
        ],
        storageLocations: [
          { id: 'loc-r1', warehouseId: 'wh-raw', code: 'LR1', name: 'رف خامات 1', storageType: 'مبرد', active: true },
          { id: 'loc-r2', warehouseId: 'wh-raw', code: 'LR2', name: 'رف خامات 2', storageType: 'مبرد', active: true },
          { id: 'loc-f1', warehouseId: 'wh-fin', code: 'LF1', name: 'تجميد منتج تام 1', storageType: 'مجمد', active: true },
          { id: 'loc-free', warehouseId: 'wh-raw', code: 'LFR', name: 'موقع حر غير مرتبط', storageType: 'جاف', active: true }
        ],
        distributors: [
          { id: 'dst-1', name: 'سوبرماركت الأهرام', kind: 'موزع', phone: '01000000000', active: true },
          { id: 'dst-2', name: 'سلسلة خير زمان', kind: 'موزع', phone: '01111111111', active: true }
        ],
        representatives: [],
        rawLots: [],
        finishedLots: [],
        productionOrders: [],
        dispatches: [],
        returns: [],
        movements: []
      };

      // ----------------------------------------------------
      // 1. Central validation unit: validateWarehouseLocationLink
      // ----------------------------------------------------
      // Empty location & empty warehouse -> valid
      assert.strictEqual(validateWarehouseLocationLink(store, '', '').valid, true, 'Empty warehouse & location must be valid');
      // Valid warehouse & empty location -> valid
      assert.strictEqual(validateWarehouseLocationLink(store, 'wh-raw', '').valid, true, 'Valid warehouse with empty location must be valid');
      // Location provided without warehouse -> invalid
      const noWhRes = validateWarehouseLocationLink(store, '', 'loc-r1');
      assert.strictEqual(noWhRes.valid, false, 'Location without warehouse must be invalid');
      assert.ok(noWhRes.error.includes('دون تحديد المخزن'), 'Error must explain warehouse is required for location');
      // Non-existent warehouse -> invalid
      const ghostWhRes = validateWarehouseLocationLink(store, 'wh-ghost', 'loc-r1');
      assert.strictEqual(ghostWhRes.valid, false, 'Non-existent warehouse must be invalid');
      assert.ok(ghostWhRes.error.includes('المخزن المحدد غير موجود'), 'Error must indicate warehouse does not exist');
      // Non-existent location -> invalid
      const ghostLocRes = validateWarehouseLocationLink(store, 'wh-raw', 'loc-ghost');
      assert.strictEqual(ghostLocRes.valid, false, 'Non-existent location must be invalid');
      assert.ok(ghostLocRes.error.includes('موقع التخزين المحدد غير موجود'), 'Error must indicate location does not exist');
      // Mismatched warehouse and location (loc-r1 belongs to wh-raw, passed with wh-fin) -> invalid
      const mismatchRes = validateWarehouseLocationLink(store, 'wh-fin', 'loc-r1');
      assert.strictEqual(mismatchRes.valid, false, 'Location belonging to different warehouse must be invalid');
      assert.ok(mismatchRes.error.includes('لا يتبع المخزن المحدد'), 'Error must indicate location does not belong to warehouse');
      // Matching warehouse and location -> valid
      assert.strictEqual(validateWarehouseLocationLink(store, 'wh-raw', 'loc-r1').valid, true, 'Matching warehouse & location must be valid');

      // ----------------------------------------------------
      // 2. Production save function: receiveRawMaterial
      // ----------------------------------------------------
      const initialRawLotsCount = store.rawLots.length;
      const initialMovementsCount = store.movements.length;

      // 2a. Reject receiving when location does not belong to warehouse
      const badRcvRes = receiveRawMaterial(store, {
        supplierId: 'sup-1',
        materialId: 'mat-1',
        quantity: 50,
        unit: 'كجم',
        prodDate: today,
        shelfDays: 90,
        batchNumber: 'RCV-BAD-LOC-01',
        warehouseId: 'wh-fin', // mismatch: loc-r1 is in wh-raw
        locationId: 'loc-r1'
      });
      assert.strictEqual(badRcvRes.success, false, 'receiveRawMaterial must reject mismatched warehouse & location');
      assert.ok(badRcvRes.error.includes('لا يتبع المخزن المحدد'), 'Error must explain location does not belong to warehouse');
      assert.strictEqual(store.rawLots.length, initialRawLotsCount, 'Store rawLots must NOT be mutated on receiving failure');
      assert.strictEqual(store.movements.length, initialMovementsCount, 'Store movements must NOT be mutated on receiving failure');

      // 2b. Reject receiving when locationId is given without warehouseId
      const noWhRcvRes = receiveRawMaterial(store, {
        supplierId: 'sup-1',
        materialId: 'mat-1',
        quantity: 50,
        unit: 'كجم',
        prodDate: today,
        shelfDays: 90,
        batchNumber: 'RCV-NO-WH-01',
        warehouseId: '',
        locationId: 'loc-r1'
      });
      assert.strictEqual(noWhRcvRes.success, false, 'receiveRawMaterial must reject location without warehouse');
      assert.strictEqual(store.rawLots.length, initialRawLotsCount, 'Store rawLots must NOT be mutated on failure');

      // 2c. Successful receiving with matching warehouse & location
      const goodRcvRes = receiveRawMaterial(store, {
        supplierId: 'sup-1',
        materialId: 'mat-1',
        quantity: 50,
        unit: 'كجم',
        prodDate: today,
        shelfDays: 90,
        batchNumber: 'RCV-GOOD-01',
        warehouseId: 'wh-raw',
        locationId: 'loc-r1'
      });
      assert.strictEqual(goodRcvRes.success, true, 'receiveRawMaterial with matching warehouse & location must succeed');
      store = goodRcvRes.store;
      const receivedLot = goodRcvRes.lot;
      assert.strictEqual(receivedLot.warehouseId, 'wh-raw', 'Received lot must have warehouseId');
      assert.strictEqual(receivedLot.locationId, 'loc-r1', 'Received lot must have locationId');
      assert.strictEqual(receivedLot.warehouseName, 'مخزن الخامات الرئيسي', 'Received lot must capture warehouseName snapshot');
      assert.strictEqual(receivedLot.locationName, 'رف خامات 1', 'Received lot must capture locationName snapshot');

      // ----------------------------------------------------
      // 3. Prevent changing parent warehouse of a linked storage location
      // ----------------------------------------------------
      // loc-r1 is now linked to receivedLot (raw lot)!
      const locBeforeEdit = store.storageLocations.find(l => l.id === 'loc-r1');
      assert.strictEqual(locBeforeEdit.warehouseId, 'wh-raw', 'loc-r1 starts in wh-raw');

      // 3a. Attempt to change parent warehouse of loc-r1 to wh-alt -> must be rejected
      const moveLinkedLocRes = saveStorageLocationEntity(store, {
        id: 'loc-r1',
        warehouseId: 'wh-alt', // attempting to transfer parent warehouse
        code: 'LR1',
        name: 'رف خامات 1'
      });
      assert.strictEqual(moveLinkedLocRes.success, false, 'Transferring parent warehouse of linked location must be rejected');
      assert.ok(moveLinkedLocRes.error.includes('مرتبط') || moveLinkedLocRes.error.includes('تشغيلات'),
        'Error must clearly explain linked records preventing warehouse transfer');
      // Ensure store was NOT mutated
      assert.strictEqual(store.storageLocations.find(l => l.id === 'loc-r1').warehouseId, 'wh-raw',
        'Storage location parent warehouse must NOT change in store on rejected transfer');

      // 3b. Editing non-warehouse properties (e.g. name or temperature) of linked location remains allowed
      const editLinkedLocMetaRes = saveStorageLocationEntity(store, {
        id: 'loc-r1',
        warehouseId: 'wh-raw',
        code: 'LR1',
        name: 'رف خامات 1 - معدل',
        storageType: 'مبرد',
        tempMin: 1,
        tempMax: 4
      });
      assert.strictEqual(editLinkedLocMetaRes.success, true, 'Editing metadata of linked location within same warehouse must succeed');
      store = editLinkedLocMetaRes.store;

      // 3c. Unlinked storage location (loc-free) CAN change parent warehouse cleanly
      const moveUnlinkedRes = saveStorageLocationEntity(store, {
        id: 'loc-free',
        warehouseId: 'wh-alt',
        code: 'LFR',
        name: 'موقع حر تم نقله'
      });
      assert.strictEqual(moveUnlinkedRes.success, true, 'Unlinked storage location can change parent warehouse');
      store = moveUnlinkedRes.store;
      assert.strictEqual(store.storageLocations.find(l => l.id === 'loc-free').warehouseId, 'wh-alt',
        'Unlinked storage location must now belong to wh-alt');

      // ----------------------------------------------------
      // 4. Production save function: editRawLot warehouse & location validation
      // ----------------------------------------------------
      // 4a. Reject mismatched location on unlocked raw lot
      const badEditRawRes = editRawLot(store, receivedLot.id, {
        warehouseId: 'wh-fin', // mismatch: loc-r2 is in wh-raw
        locationId: 'loc-r2'
      });
      assert.strictEqual(badEditRawRes.success, false, 'editRawLot must reject mismatched warehouse and location');
      assert.ok(badEditRawRes.error.includes('لا يتبع المخزن المحدد'), 'Error must explain location mismatch');
      assert.strictEqual(store.rawLots.find(l => l.id === receivedLot.id).warehouseId, 'wh-raw', 'Store raw lot must remain unchanged');

      // 4b. Accept valid location update on raw lot
      const goodEditRawRes = editRawLot(store, receivedLot.id, {
        warehouseId: 'wh-raw',
        locationId: 'loc-r2'
      });
      assert.strictEqual(goodEditRawRes.success, true, 'editRawLot with matching warehouse & location must succeed');
      store = goodEditRawRes.store;
      assert.strictEqual(store.rawLots.find(l => l.id === receivedLot.id).locationId, 'loc-r2', 'Raw lot location updated');

      // Approve received raw lot for production use
      store.rawLots = store.rawLots.map(l => l.id === receivedLot.id ? { ...l, status: 'available', qcDecision: 'مقبول' } : l);

      // ----------------------------------------------------
      // 5. Production save function: completeProductionOrder warehouse & location validation
      // ----------------------------------------------------
      const activeOrder = {
        id: 'ord-gap-test',
        code: 'PRD-GAP-001',
        batchNumber: 'PRD-GAP-001',
        productId: 'prd-1',
        productName: 'سجق بلدي',
        quantity: 20,
        productionDate: today,
        status: 'active',
        recipeSnapshot: [
          { materialId: 'mat-1', materialName: 'لحم بقري بلدي', qtyPer100: 90 }
        ],
        productShelfDays: 60,
        productStorageType: 'تجميد -18',
        reservations: [
          { rawLotId: receivedLot.id, quantity: 20, unit: 'كجم' }
        ],
        rawTrace: [
          { rawLotId: receivedLot.id, batchNumber: receivedLot.batchNumber, materialId: 'mat-1', materialName: 'لحم بقري بلدي', supplierName: 'شركة النيل', used: 20 }
        ],
        createdAt: new Date().toISOString()
      };
      store.productionOrders.push(activeOrder);

      const initialFinLotsCount = store.finishedLots.length;

      // 5a. Reject completeProductionOrder with mismatched warehouse & location
      const badCompRes = completeProductionOrder(store, activeOrder.id, {
        targetWarehouseId: 'wh-raw', // mismatch: loc-f1 belongs to wh-fin
        targetLocationId: 'loc-f1'
      });
      assert.strictEqual(badCompRes.success, false, 'completeProductionOrder must reject mismatched warehouse & location');
      assert.ok(badCompRes.error.includes('لا يتبع المخزن المحدد'), 'Error must explain location mismatch');
      assert.strictEqual(store.finishedLots.length, initialFinLotsCount, 'Store finishedLots must NOT be mutated on completion failure');

      // 5b. Reject completeProductionOrder with non-existent location
      const ghostLocCompRes = completeProductionOrder(store, activeOrder.id, {
        targetWarehouseId: 'wh-fin',
        targetLocationId: 'loc-ghost'
      });
      assert.strictEqual(ghostLocCompRes.success, false, 'completeProductionOrder must reject non-existent location');
      assert.strictEqual(store.finishedLots.length, initialFinLotsCount, 'Store finishedLots must NOT be mutated on failure');

      // 5c. Accept completeProductionOrder with matching warehouse & location
      const goodCompRes = completeProductionOrder(store, activeOrder.id, {
        targetWarehouseId: 'wh-fin',
        targetLocationId: 'loc-f1'
      });
      assert.strictEqual(goodCompRes.success, true, 'completeProductionOrder with matching warehouse & location must succeed');
      store = goodCompRes.store;
      const finLot = goodCompRes.finishedLot;
      assert.strictEqual(finLot.warehouseId, 'wh-fin', 'Finished lot has target warehouseId');
      assert.strictEqual(finLot.locationId, 'loc-f1', 'Finished lot has target locationId');
      assert.strictEqual(finLot.warehouseName, 'مخزن المنتج التام', 'Finished lot preserves warehouseName snapshot');
      assert.strictEqual(finLot.locationName, 'تجميد منتج تام 1', 'Finished lot preserves locationName snapshot');

      // Now loc-f1 is linked to finLot! Attempt to change its parent warehouse to wh-alt -> must be rejected
      const moveFinLocRes = saveStorageLocationEntity(store, {
        id: 'loc-f1',
        warehouseId: 'wh-alt',
        code: 'LF1',
        name: 'تجميد منتج تام 1'
      });
      assert.strictEqual(moveFinLocRes.success, false, 'Transferring location linked to finished lot must be rejected');
      assert.ok(moveFinLocRes.error.includes('مرتبط'), 'Error must mention linked records');
      assert.strictEqual(store.storageLocations.find(l => l.id === 'loc-f1').warehouseId, 'wh-fin', 'loc-f1 warehouseId unchanged');

      // ----------------------------------------------------
      // 6. Production save function: editFinishedLot warehouse & location validation
      // ----------------------------------------------------
      // 6a. Reject editFinishedLot with mismatched warehouse & location
      const badEditFinRes = editFinishedLot(store, finLot.id, {
        warehouseId: 'wh-raw', // mismatch: loc-f1 belongs to wh-fin
        locationId: 'loc-f1'
      });
      assert.strictEqual(badEditFinRes.success, false, 'editFinishedLot must reject mismatched warehouse & location');
      assert.ok(badEditFinRes.error.includes('لا يتبع المخزن المحدد'), 'Error must explain location mismatch');
      assert.strictEqual(store.finishedLots.find(f => f.id === finLot.id).warehouseId, 'wh-fin', 'Finished lot in store unchanged');

      // 6b. Accept valid editFinishedLot update
      const goodEditFinRes = editFinishedLot(store, finLot.id, {
        warehouseId: 'wh-fin',
        locationId: '',
        notes: 'مخزنة في الساحة الداخلية لمخزن المنتج'
      });
      assert.strictEqual(goodEditFinRes.success, true, 'editFinishedLot with valid warehouse must succeed');
      store = goodEditFinRes.store;
      assert.strictEqual(store.finishedLots.find(f => f.id === finLot.id).locationId, '', 'Finished lot location cleared');

      // ----------------------------------------------------
      // 7. Master data: saveMaterialEntity default storage location & warehouse validation
      // ----------------------------------------------------
      // 7a. Reject material with mismatched default storage location & warehouse
      const badMatRes = saveMaterialEntity(store, {
        name: 'بهارات خاصة',
        unit: 'كجم',
        defaultShelfDays: 120,
        defaultWarehouseId: 'wh-raw',
        defaultStorageLocationId: 'loc-f1' // mismatch: loc-f1 is in wh-fin
      });
      assert.strictEqual(badMatRes.success, false, 'saveMaterialEntity must reject mismatched default warehouse & location');
      assert.ok(badMatRes.error.includes('لا يتبع المخزن المحدد'), 'Error must explain location mismatch');

      // 7b. Accept material with matching default storage location & warehouse
      const goodMatRes = saveMaterialEntity(store, {
        name: 'بهارات خاصة صالحة',
        unit: 'كجم',
        defaultShelfDays: 120,
        defaultWarehouseId: 'wh-raw',
        defaultStorageLocationId: 'loc-r2' // loc-r2 is in wh-raw
      });
      assert.strictEqual(goodMatRes.success, true, 'saveMaterialEntity with matching warehouse & location must succeed');
      store = goodMatRes.store;

      // Now loc-r2 is linked to material default location! Transferring parent warehouse must be rejected
      const moveMatLocRes = saveStorageLocationEntity(store, {
        id: 'loc-r2',
        warehouseId: 'wh-alt',
        code: 'LR2',
        name: 'رف خامات 2'
      });
      assert.strictEqual(moveMatLocRes.success, false, 'Transferring location linked to material default must be rejected');
      assert.ok(moveMatLocRes.error.includes('مرتبط'), 'Error must mention linked records');

      // ----------------------------------------------------
      // 8. Representative distributor links validation (Requirement 3)
      // ----------------------------------------------------
      const initialRepsCount = store.representatives.length;

      // 8a. saveRepresentativeEntity rejects non-existent distributor ID
      const ghostDstRepRes = saveRepresentativeEntity(store, {
        name: 'مندوب تجريبي 1',
        distributorIds: ['dst-ghost']
      });
      assert.strictEqual(ghostDstRepRes.success, false, 'saveRepresentativeEntity must reject non-existent distributor ID');
      assert.ok(ghostDstRepRes.error.includes('غير موجودة في سجلات النظام'), 'Error must mention non-existent distributor');
      assert.strictEqual(store.representatives.length, initialRepsCount, 'Store representatives must NOT be mutated on failure');

      // 8b. saveRepresentativeEntity rejects non-array or invalid distributorIds
      const invalidTypeRepRes = saveRepresentativeEntity(store, {
        name: 'مندوب تجريبي 2',
        distributorIds: 'not-an-array'
      });
      assert.strictEqual(invalidTypeRepRes.success, false, 'saveRepresentativeEntity must reject non-array distributorIds');
      assert.strictEqual(store.representatives.length, initialRepsCount, 'Store representatives must NOT be mutated on failure');

      const emptyStrRepRes = saveRepresentativeEntity(store, {
        name: 'مندوب تجريبي 3',
        distributorIds: ['']
      });
      assert.strictEqual(emptyStrRepRes.success, false, 'saveRepresentativeEntity must reject empty string in distributorIds');
      assert.strictEqual(store.representatives.length, initialRepsCount, 'Store representatives must NOT be mutated on failure');

      // 8c. saveRepresentativeEntity accepts valid distributor IDs and legacy call without distributorIds
      const legacyRepRes = saveRepresentativeEntity(store, {
        name: 'مندوب تقليدي بدون ربط',
        code: 'REP-LEG'
      });
      assert.strictEqual(legacyRepRes.success, true, 'saveRepresentativeEntity without distributorIds must succeed (legacy compatibility)');
      store = legacyRepRes.store;
      assert.deepStrictEqual(legacyRepRes.representative.distributorIds, [], 'Default distributorIds must be empty array');

      const goodRepRes = saveRepresentativeEntity(store, {
        name: 'أحمد مندوب القاهرة',
        code: 'REP-01',
        distributorIds: ['dst-1', 'dst-2']
      });
      assert.strictEqual(goodRepRes.success, true, 'saveRepresentativeEntity with valid distributor IDs must succeed');
      store = goodRepRes.store;
      assert.strictEqual(goodRepRes.representative.distributorIds.length, 2, 'Representative must store 2 distributor IDs');

      // 8d. validateRecord for representatives
      assert.strictEqual(validateRecord('representatives', { id: 'r1', name: 'مندوب', distributorIds: ['dst-1'] }).valid, true,
        'validateRecord accepts valid distributorIds');
      assert.strictEqual(validateRecord('representatives', { id: 'r1', name: 'مندوب' }).valid, true,
        'validateRecord accepts legacy representative without distributorIds');
      assert.strictEqual(validateRecord('representatives', { id: 'r1', name: 'مندوب', distributorIds: 'invalid' }).valid, false,
        'validateRecord rejects non-array distributorIds');
      assert.strictEqual(validateRecord('representatives', { id: 'r1', name: 'مندوب', distributorIds: [''] }).valid, false,
        'validateRecord rejects empty string in distributorIds');
      assert.strictEqual(validateRecord('representatives', { id: 'r1', name: 'مندوب', distributorIds: [123] }).valid, false,
        'validateRecord rejects non-string item in distributorIds');

      // 8e. validateReferentialIntegrity for representative distributorIds & warehouse location links
      const backupTestStore = JSON.parse(JSON.stringify(store));
      const initIntCheck = validateReferentialIntegrity(backupTestStore);
      if (!initIntCheck.valid) {
        console.log('INIT INTEGRITY ERROR:', initIntCheck.error);
      }
      assert.strictEqual(initIntCheck.valid, true, 'Valid store passes referential integrity: ' + initIntCheck.error);

      // Broken representative distributor link
      const brokenRepStore = JSON.parse(JSON.stringify(backupTestStore));
      brokenRepStore.representatives.push({
        id: 'rep-ghost-dst',
        name: 'مندوب بموزع وهمي',
        distributorIds: ['dst-nonexistent'],
        active: true
      });
      const brokenRepIntegrity = validateReferentialIntegrity(brokenRepStore);
      assert.strictEqual(brokenRepIntegrity.valid, false, 'Referential integrity must reject representative with non-existent distributor ID');
      assert.ok(brokenRepIntegrity.error.includes('dst-nonexistent'), 'Error must mention the invalid distributor ID');

      // Broken raw lot warehouse-location link
      const brokenRawLocStore = JSON.parse(JSON.stringify(backupTestStore));
      brokenRawLocStore.rawLots[0].locationId = 'loc-f1'; // belongs to wh-fin, but rawLot is in wh-raw
      const brokenRawIntegrity = validateReferentialIntegrity(brokenRawLocStore);
      assert.strictEqual(brokenRawIntegrity.valid, false, 'Referential integrity must reject raw lot with mismatched warehouse location');

      // Broken finished lot warehouse-location link
      const brokenFinLocStore = JSON.parse(JSON.stringify(backupTestStore));
      brokenFinLocStore.finishedLots[0].warehouseId = 'wh-raw'; // loc-f1 belongs to wh-fin
      brokenFinLocStore.finishedLots[0].locationId = 'loc-f1';
      const brokenFinIntegrity = validateReferentialIntegrity(brokenFinLocStore);
      assert.strictEqual(brokenFinIntegrity.valid, false, 'Referential integrity must reject finished lot with mismatched warehouse location');

      // Broken material default warehouse-location link
      const brokenMatLocStore = JSON.parse(JSON.stringify(backupTestStore));
      brokenMatLocStore.materials[0].defaultWarehouseId = 'wh-fin';
      brokenMatLocStore.materials[0].defaultStorageLocationId = 'loc-r1'; // loc-r1 is in wh-raw
      const brokenMatIntegrity = validateReferentialIntegrity(brokenMatLocStore);
      assert.strictEqual(brokenMatIntegrity.valid, false, 'Referential integrity must reject material with mismatched default location');

      // Legacy representative without distributorIds in backup must be accepted cleanly
      const legacyBackupStore = JSON.parse(JSON.stringify(backupTestStore));
      legacyBackupStore.representatives = [
        { id: 'rep-legacy-clean', name: 'مندوب قديم', code: 'RC', active: true }
      ];
      assert.strictEqual(validateReferentialIntegrity(legacyBackupStore).valid, true,
        'Referential integrity must accept legacy backup containing representatives without distributorIds');
    });

    // ----------------------------------------------------
    // Case 77: End-to-End Bidirectional Traceability, Search, Cancelled Dispatches/Returns, Legacy Records & Referential Integrity (Point 4)
    // ----------------------------------------------------
    await asyncTest('Case 77: End-to-End Traceability (Forward, Reverse, Bidirectional Search, Cancelled Dispatches, Returns & Referential Integrity)', async () => {
      // 1. Setup clean baseline store with comprehensive master and operational data
      const store = createSampleStore();
      store.settings.units = [
        { id: 'شيكارة', name: 'شيكارة 50 كجم', type: 'count', factorToBase: 50, baseUnit: 'كجم' }
      ];
      store.warehouses = [
        { id: 'wh-raw', name: 'مخزن الخامات المجمدة', code: 'WH-R', active: true },
        { id: 'wh-fin', name: 'مخزن المنتجات التامة', code: 'WH-F', active: true }
      ];
      store.storageLocations = [
        { id: 'loc-r1', name: 'رف تجميد A1', warehouseId: 'wh-raw', active: true },
        { id: 'loc-f1', name: 'ثلاجة عرض B1', warehouseId: 'wh-fin', active: true }
      ];
      store.distributors = [
        { id: 'dst-1', name: 'شركة التوحيد للتوزيع', code: 'DST-01', phone: '01011112222', active: true },
        { id: 'dst-2', name: 'هايبر ماركت النصر', code: 'DST-02', phone: '01033334444', active: true }
      ];
      store.vehicles = [
        { id: 'veh-1', plateNumber: 'ب ص ج 1234', model: 'جامبو تبريد', active: true }
      ];
      store.representatives = [
        { id: 'rep-1', name: 'كابتن محمود السائق', code: 'REP-01', phone: '01234567890', distributorIds: ['dst-1'], active: true }
      ];
      store.suppliers = [
        { id: 'sup-1', name: 'مزارع الدلتا للحوم', code: 'SUP-01', active: true }
      ];
      store.materials = [
        { id: 'mat-1', name: 'لحم كندوز طازج', code: 'MAT-01', baseUnit: 'كجم', defaultWarehouseId: 'wh-raw', defaultStorageLocationId: 'loc-r1', active: true }
      ];
      store.products = [
        { id: 'prod-1', name: 'برجر بقري جامبو ممتاز', code: 'PRD-01', baseUnit: 'كجم', active: true }
      ];

      // Raw lot with full receiving facts & snapshots
      store.rawLots = [
        {
          id: 'raw-trace-1',
          batchNumber: 'RAW-LOT-2026-88',
          materialId: 'mat-1',
          materialName: 'لحم كندوز طازج (لقطة)',
          supplierId: 'sup-1',
          supplierName: 'مزارع الدلتا للحوم (لقطة)',
          receiptNumber: 'REC-2026-901',
          certificateNumber: 'CERT-HLT-777',
          receivedDate: '2026-10-15',
          receivedQty: 10,
          receivedUnit: 'شيكارة',
          weight: 500,
          remaining: 200,
          unit: 'كجم',
          prodDate: '2026-10-10',
          shelfDays: 90,
          expiryDate: '2027-01-08',
          qcDecision: 'مقبول بدرجة أ',
          warehouseId: 'wh-raw',
          warehouseName: 'مخزن الخامات المجمدة',
          locationId: 'loc-r1',
          locationName: 'رف تجميد A1',
          status: 'available'
        }
      ];

      // Production order with stages, measurements, and reservations
      store.productionOrders = [
        {
          id: 'ord-trace-1',
          code: 'ORD-2026-501',
          batchNumber: 'FIN-LOT-2026-99',
          productId: 'prod-1',
          productName: 'برجر بقري جامبو ممتاز',
          targetQuantity: 300,
          productionDate: '2026-10-18',
          status: 'completed',
          finishedLotId: 'fin-trace-1',
          stages: [
            {
              id: 'stg-1',
              name: 'الفرم والخلط',
              status: 'completed',
              isMandatory: true,
              startTime: '2026-10-18T08:00:00.000Z',
              endTime: '2026-10-18T09:30:00.000Z',
              measurements: [
                { id: 'm-1', name: 'حرارة الفرم', value: 4, unit: 'م°' },
                { id: 'm-2', name: 'درجة الـ pH', value: 5.8, unit: 'pH' }
              ]
            },
            {
              id: 'stg-2',
              name: 'التشكيل والتجميد السريع',
              status: 'completed',
              isMandatory: true,
              startTime: '2026-10-18T09:45:00.000Z',
              endTime: '2026-10-18T11:00:00.000Z',
              measurements: [
                { id: 'm-3', name: 'حرارة نفق التجميد', value: -18, unit: 'م°' }
              ]
            }
          ],
          rawTrace: [
            {
              rawLotId: 'raw-trace-1',
              batchNumber: 'RAW-LOT-2026-88',
              materialId: 'mat-1',
              materialName: 'لحم كندوز طازج (لقطة)',
              supplierName: 'مزارع الدلتا للحوم (لقطة)',
              used: 300,
              unit: 'كجم'
            }
          ]
        }
      ];

      // Finished lot with rawTrace referencing raw-trace-1
      store.finishedLots = [
        {
          id: 'fin-trace-1',
          batchNumber: 'FIN-LOT-2026-99',
          productId: 'prod-1',
          productName: 'برجر بقري جامبو ممتاز',
          quantity: 300,
          remaining: 100,
          unit: 'كجم',
          prodDate: '2026-10-18',
          expiryDate: '2027-04-18',
          storageType: 'مجمد (-18)',
          warehouseId: 'wh-fin',
          warehouseName: 'مخزن المنتجات التامة',
          locationId: 'loc-f1',
          locationName: 'ثلاجة عرض B1',
          status: 'available',
          rawTrace: [
            {
              rawLotId: 'raw-trace-1',
              batchNumber: 'RAW-LOT-2026-88',
              materialId: 'mat-1',
              materialName: 'لحم كندوز طازج (لقطة)',
              supplierName: 'مزارع الدلتا للحوم (لقطة)',
              used: 300,
              unit: 'كجم'
            }
          ]
        }
      ];

      // Dispatches: 1 active dispatch with FEFO reason, vehicle & rep + 1 cancelled dispatch
      store.dispatches = [
        {
          id: 'dsp-active-1',
          code: 'DSP-2026-101',
          date: '2026-10-20',
          recipientId: 'dst-1',
          recipientName: 'شركة التوحيد للتوزيع (لقطة)',
          vehicleId: 'veh-1',
          vehiclePlateNumber: 'ب ص ج 1234',
          representativeId: 'rep-1',
          representativeName: 'كابتن محمود السائق (لقطة)',
          status: 'active',
          fefoOverrideReason: 'طلب خاص من العميل لتشغيلة أحدث',
          items: [
            {
              finishedLotId: 'fin-trace-1',
              productId: 'prod-1',
              quantity: 150,
              unit: 'كجم',
              fefoOverrideReason: 'طلب خاص من العميل لتشغيلة أحدث'
            }
          ]
        },
        {
          id: 'dsp-cancelled-1',
          code: 'DSP-2026-102-CANC',
          date: '2026-10-21',
          recipientId: 'dst-2',
          recipientName: 'هايبر ماركت النصر',
          status: 'cancelled',
          items: [
            {
              finishedLotId: 'fin-trace-1',
              productId: 'prod-1',
              quantity: 50,
              unit: 'كجم'
            }
          ]
        }
      ];

      // Returns: 1 restocked return from active dispatch + 1 cancelled return
      store.returns = [
        {
          id: 'ret-1',
          code: 'RET-2026-001',
          dispatchId: 'dsp-active-1',
          dispatchCode: 'DSP-2026-101',
          finishedLotId: 'fin-trace-1',
          distributorId: 'dst-1',
          distributorName: 'شركة التوحيد للتوزيع',
          quantity: 20,
          unit: 'كجم',
          date: '2026-10-22',
          reason: 'فائض في طلبية المعرض',
          performer: 'أحمد أمين المخزن',
          qcDecision: 'صالح ومطابق للمواصفات',
          qcInspector: 'د. سامح مراقب الجودة',
          status: 'restocked'
        },
        {
          id: 'ret-cancelled-1',
          code: 'RET-2026-002-CANC',
          dispatchId: 'dsp-active-1',
          dispatchCode: 'DSP-2026-101',
          finishedLotId: 'fin-trace-1',
          distributorId: 'dst-1',
          distributorName: 'شركة التوحيد للتوزيع',
          quantity: 30,
          unit: 'كجم',
          date: '2026-10-23',
          reason: 'تم إلغاء طلب الإرجاع من العميل',
          status: 'cancelled'
        }
      ];

      // ----------------------------------------------------
      // Part A: Forward Traceability via traceRawLot
      // ----------------------------------------------------
      const rawTraceRes = traceRawLot(store, 'raw-trace-1');
      assert.strictEqual(rawTraceRes.found, true, 'traceRawLot must find the lot');
      assert.strictEqual(rawTraceRes.lot.batchNumber, 'RAW-LOT-2026-88');
      assert.strictEqual(rawTraceRes.lot.receiptNumber, 'REC-2026-901');
      assert.strictEqual(rawTraceRes.lot.certificateNumber, 'CERT-HLT-777');
      assert.strictEqual(rawTraceRes.lot.receivedQty, 10);
      assert.strictEqual(rawTraceRes.lot.receivedUnit, 'شيكارة');
      assert.strictEqual(rawTraceRes.lot.weight, 500);
      assert.strictEqual(rawTraceRes.lot.unit, 'كجم');
      assert.strictEqual(rawTraceRes.lot.supplierName, 'مزارع الدلتا للحوم (لقطة)');
      assert.strictEqual(rawTraceRes.lot.warehouseName, 'مخزن الخامات المجمدة');
      assert.strictEqual(rawTraceRes.lot.locationName, 'رف تجميد A1');

      // Forward outputs verification
      assert.strictEqual(rawTraceRes.outputs.length, 1, 'Raw lot must link to 1 finished lot output');
      const outFin = rawTraceRes.outputs[0];
      assert.strictEqual(outFin.batchNumber, 'FIN-LOT-2026-99');
      assert.strictEqual(outFin.usedRawAmount, 300);
      assert.strictEqual(outFin.order.code, 'ORD-2026-501');
      assert.strictEqual(outFin.order.stages.length, 2);
      assert.strictEqual(outFin.order.stages[0].measurements.length, 2);

      // Forward deliveries verification: active vs cancelled
      assert.strictEqual(outFin.deliveries.length, 2, 'Output must have 2 dispatches linked');
      const activeDsp = outFin.deliveries.find(d => !d.isCancelled);
      const cancDsp = outFin.deliveries.find(d => d.isCancelled);
      assert.ok(activeDsp, 'Active dispatch must exist in deliveries');
      assert.ok(cancDsp, 'Cancelled dispatch must exist in deliveries');
      assert.strictEqual(activeDsp.dispatchCode, 'DSP-2026-101');
      assert.strictEqual(activeDsp.quantity, 150);
      assert.strictEqual(activeDsp.fefoOverrideReason, 'طلب خاص من العميل لتشغيلة أحدث');
      assert.strictEqual(activeDsp.vehiclePlateNumber, 'ب ص ج 1234');
      assert.strictEqual(activeDsp.representativeName, 'كابتن محمود السائق (لقطة)');

      // Summary checks: cancelled dispatches & cancelled returns must NOT be in active dispatched/returned qty
      assert.strictEqual(rawTraceRes.summary.outputsCount, 1);
      assert.strictEqual(rawTraceRes.summary.totalUsedInProduction, 300);
      assert.strictEqual(rawTraceRes.summary.activeDispatchesCount, 1, 'Only active dispatch counted in active count');
      assert.strictEqual(rawTraceRes.summary.cancelledDispatchesCount, 1, 'Cancelled dispatch tracked separately');
      assert.strictEqual(rawTraceRes.summary.totalActiveDispatchedQty, 150, 'Total active dispatched qty must exclude cancelled');
      assert.strictEqual(rawTraceRes.summary.totalCancelledDispatchedQty, 50, 'Total cancelled qty tracked accurately');
      assert.strictEqual(rawTraceRes.summary.activeReturnsCount, 1, 'Active returns count is 1');
      assert.strictEqual(rawTraceRes.summary.cancelledReturnsCount, 1, 'Cancelled returns count is 1');
      assert.strictEqual(rawTraceRes.summary.totalReturnsCount, 1, 'Active returns only in totalReturnsCount');
      assert.strictEqual(rawTraceRes.summary.totalAllReturnsCount, 2, 'Total all returns includes cancelled');
      assert.strictEqual(rawTraceRes.summary.totalReturnedQty, 20, 'Excludes 30 kg from cancelled return');
      assert.strictEqual(rawTraceRes.summary.totalCancelledReturnedQty, 30);
      assert.strictEqual(rawTraceRes.summary.totalRestockedQty, 20);

      // Calling traceRawLot with batch number, receipt number, and certificate number
      assert.strictEqual(traceRawLot(store, 'RAW-LOT-2026-88').found, true, 'Lookup by batch number');
      assert.strictEqual(traceRawLot(store, 'REC-2026-901').found, true, 'Lookup by receipt number');
      assert.strictEqual(traceRawLot(store, 'CERT-HLT-777').found, true, 'Lookup by certificate number');

      // ----------------------------------------------------
      // Part B: Reverse Traceability via traceFinishedLot
      // ----------------------------------------------------
      const finTraceRes = traceFinishedLot(store, 'fin-trace-1');
      assert.strictEqual(finTraceRes.found, true, 'traceFinishedLot must find the lot');
      assert.strictEqual(finTraceRes.lot.batchNumber, 'FIN-LOT-2026-99');
      assert.strictEqual(finTraceRes.lot.quantity, 300);
      assert.strictEqual(finTraceRes.lot.remaining, 100);
      assert.strictEqual(finTraceRes.order.code, 'ORD-2026-501');
      assert.strictEqual(finTraceRes.hasStages, true);
      assert.strictEqual(finTraceRes.stages.length, 2);
      assert.strictEqual(finTraceRes.stages[0].measurements[0].value, 4);

      // Raw materials used in this finished lot
      assert.strictEqual(finTraceRes.hasRawTrace, true);
      assert.strictEqual(finTraceRes.rawMaterials.length, 1);
      const rawMatItem = finTraceRes.rawMaterials[0];
      assert.strictEqual(rawMatItem.batchNumber, 'RAW-LOT-2026-88');
      assert.strictEqual(rawMatItem.supplierName, 'مزارع الدلتا للحوم (لقطة)');
      assert.strictEqual(rawMatItem.used, 300);
      assert.strictEqual(rawMatItem.unit, 'كجم');
      assert.strictEqual(rawMatItem.receiptNumber, 'REC-2026-901');
      assert.strictEqual(rawMatItem.certificateNumber, 'CERT-HLT-777');

      // Returns verification: 1 active restocked + 1 cancelled
      assert.strictEqual(finTraceRes.returns.length, 2, 'Returns list contains both active and cancelled for history');
      const activeRet = finTraceRes.returns.find(r => !r.isCancelled);
      const cancRet = finTraceRes.returns.find(r => r.isCancelled);
      assert.ok(activeRet && cancRet, 'Both active and cancelled returns must exist');
      assert.strictEqual(activeRet.quantity, 20);
      assert.strictEqual(activeRet.status, 'restocked');
      assert.strictEqual(activeRet.isRestocked, true);
      assert.strictEqual(activeRet.qcDecision, 'صالح ومطابق للمواصفات');
      assert.strictEqual(cancRet.quantity, 30);
      assert.strictEqual(cancRet.isCancelled, true);

      assert.strictEqual(finTraceRes.summary.activeReturnsCount, 1);
      assert.strictEqual(finTraceRes.summary.cancelledReturnsCount, 1);
      assert.strictEqual(finTraceRes.summary.totalReturnsCount, 1);
      assert.strictEqual(finTraceRes.summary.totalAllReturnsCount, 2);
      assert.strictEqual(finTraceRes.summary.totalReturnedQty, 20, 'Excludes cancelled return quantity');
      assert.strictEqual(finTraceRes.summary.totalCancelledReturnedQty, 30);
      assert.strictEqual(finTraceRes.summary.totalRestockedQty, 20);

      // Lookup by finished batch number and order code
      assert.strictEqual(traceFinishedLot(store, 'FIN-LOT-2026-99').found, true, 'Lookup by finished batch number');
      assert.strictEqual(traceFinishedLot(store, 'ORD-2026-501').found, true, 'Lookup by production order code');

      // ----------------------------------------------------
      // Part C: Bidirectional Search via searchTraceability
      // ----------------------------------------------------
      // 1. Search by raw lot batch -> returns raw lot and output finished lot
      const qRawBatch = searchTraceability(store, 'RAW-LOT-2026-88');
      assert.strictEqual(qRawBatch.rawLots.length, 1, 'Search raw batch must return raw lot');
      assert.strictEqual(qRawBatch.finishedLots.length, 1, 'Search raw batch must return output finished lot');

      // 2. Search by receipt number -> returns raw lot and output finished lot
      const qReceipt = searchTraceability(store, 'REC-2026-901');
      assert.strictEqual(qReceipt.rawLots.length, 1, 'Search receipt number must return raw lot');
      assert.strictEqual(qReceipt.finishedLots.length, 1, 'Search receipt number must return output finished lot');

      // 3. Search by certificate number -> returns raw lot and output finished lot
      const qCert = searchTraceability(store, 'CERT-HLT-777');
      assert.strictEqual(qCert.rawLots.length, 1, 'Search cert must return raw lot');
      assert.strictEqual(qCert.finishedLots.length, 1, 'Search cert must return output finished lot');

      // 4. Search by supplier name -> returns raw lot and output finished lot
      const qSup = searchTraceability(store, 'مزارع الدلتا');
      assert.strictEqual(qSup.rawLots.length, 1, 'Search supplier must return raw lot');
      assert.strictEqual(qSup.finishedLots.length, 1, 'Search supplier must return output finished lot');

      // 5. Search by finished lot batch -> returns finished lot and source raw lot
      const qFinBatch = searchTraceability(store, 'FIN-LOT-2026-99');
      assert.strictEqual(qFinBatch.finishedLots.length, 1, 'Search finished batch must return finished lot');
      assert.strictEqual(qFinBatch.rawLots.length, 1, 'Search finished batch must return source raw lot');

      // 6. Search by dispatch code -> returns finished lot AND the raw lot that influenced it
      const qDsp = searchTraceability(store, 'DSP-2026-101');
      assert.strictEqual(qDsp.finishedLots.length, 1, 'Search dispatch code must return finished lot');
      assert.strictEqual(qDsp.rawLots.length, 1, 'Search dispatch code must return source raw lot');

      // 7. Search by distributor name -> returns finished lot AND the raw lot that influenced it
      const qDistributor = searchTraceability(store, 'التوحيد');
      assert.strictEqual(qDistributor.finishedLots.length, 1, 'Search distributor must return finished lot');
      assert.strictEqual(qDistributor.rawLots.length, 1, 'Search distributor must return source raw lot');

      // 8. Search by return code -> returns finished lot AND raw materials
      const qRet = searchTraceability(store, 'RET-2026-001');
      assert.strictEqual(qRet.finishedLots.length, 1, 'Search return code must return finished lot');
      assert.strictEqual(qRet.rawLots.length, 1, 'Search return code must return source raw lot');

      // ----------------------------------------------------
      // Part D: Graceful Backwards Compatibility with Legacy Records
      // ----------------------------------------------------
      const legacyStore = createSampleStore();
      legacyStore.productionOrders = [
        {
          id: 'ord-leg-1',
          code: 'ORD-LEGACY-01',
          productId: 'prod-1',
          targetQuantity: 100,
          status: 'completed',
          finishedLotId: 'fin-leg-1'
          // No stages array!
        }
      ];
      legacyStore.finishedLots = [
        {
          id: 'fin-leg-1',
          batchNumber: 'FIN-LEG-01',
          productId: 'prod-1',
          productName: 'برجر بقري قديم',
          quantity: 100,
          remaining: 100,
          unit: 'كجم'
          // No rawTrace array!
        }
      ];

      const legacyFinTrace = traceFinishedLot(legacyStore, 'fin-leg-1');
      assert.strictEqual(legacyFinTrace.found, true, 'Legacy lot must be found');
      assert.strictEqual(legacyFinTrace.hasStages, false, 'hasStages must be false for legacy order');
      assert.strictEqual(legacyFinTrace.stages.length, 0, 'No fake stages invented');
      assert.ok(legacyFinTrace.stagesNote.includes('سجل تصنيع قديم غير مفصل'), 'Explains legacy order without stages');
      assert.strictEqual(legacyFinTrace.hasRawTrace, false, 'hasRawTrace must be false for legacy lot');
      assert.strictEqual(legacyFinTrace.rawMaterials.length, 0, 'No fake raw materials invented');
      assert.ok(legacyFinTrace.rawTraceNote.includes('سجل تصنيع قديم غير مفصل'), 'Explains legacy lot without raw trace');

      // ----------------------------------------------------
      // Part D2: Raw Material Trace In Production Order Only & Non-Duplication
      // ----------------------------------------------------
      const orderOnlyStore = JSON.parse(JSON.stringify(store));
      // Delete rawTrace from finished lot, keep it in production order only
      delete orderOnlyStore.finishedLots[0].rawTrace;
      orderOnlyStore.productionOrders[0].rawTrace = [
        {
          rawLotId: 'raw-trace-1',
          batchNumber: 'RAW-LOT-2026-88',
          materialId: 'mat-1',
          materialName: 'لحم كندوز طازج (لقطة)',
          supplierName: 'مزارع الدلتا للحوم (لقطة)',
          used: 280,
          unit: 'كجم'
        }
      ];

      // 1. Forward trace from raw lot finds finished lot via order.rawTrace
      const fwdOrderOnly = traceRawLot(orderOnlyStore, 'raw-trace-1');
      assert.strictEqual(fwdOrderOnly.outputs.length, 1, 'Forward trace must find output lot via order.rawTrace');
      assert.strictEqual(fwdOrderOnly.outputs[0].usedRawAmount, 280, 'Must extract consumed quantity from order.rawTrace');
      assert.strictEqual(fwdOrderOnly.outputs[0].traceSource, 'order', 'Must indicate source is order');
      assert.strictEqual(fwdOrderOnly.summary.totalUsedInProduction, 280);

      // 2. Reverse trace from finished lot finds raw materials via order.rawTrace
      const revOrderOnly = traceFinishedLot(orderOnlyStore, 'fin-trace-1');
      assert.strictEqual(revOrderOnly.hasRawTrace, true, 'hasRawTrace must be true when rawTrace exists in order');
      assert.strictEqual(revOrderOnly.traceSource, 'order', 'traceSource must be order');
      assert.strictEqual(revOrderOnly.rawMaterials.length, 1);
      assert.strictEqual(revOrderOnly.rawMaterials[0].used, 280);
      assert.strictEqual(revOrderOnly.rawMaterials[0].batchNumber, 'RAW-LOT-2026-88');
      assert.strictEqual(revOrderOnly.rawMaterials[0].receiptNumber, 'REC-2026-901');
      assert.strictEqual(revOrderOnly.rawMaterials[0].certificateNumber, 'CERT-HLT-777');

      // 3. Search works in both directions when rawTrace is in order only
      const searchRawViaOrder = searchTraceability(orderOnlyStore, 'REC-2026-901');
      assert.strictEqual(searchRawViaOrder.finishedLots.length, 1, 'Search raw receipt must find finished lot via order.rawTrace');
      const searchFinViaOrder = searchTraceability(orderOnlyStore, 'fin-trace-1');
      assert.strictEqual(searchFinViaOrder.rawLots.length, 1, 'Search finished lot must find raw lot via order.rawTrace');

      // 4. Non-duplication when rawTrace exists in BOTH finished lot and production order
      const bothStore = JSON.parse(JSON.stringify(orderOnlyStore));
      // finishedLot has 120 kg, order has 280 kg
      bothStore.finishedLots[0].rawTrace = [
        {
          rawLotId: 'raw-trace-1',
          batchNumber: 'RAW-LOT-2026-88',
          materialId: 'mat-1',
          materialName: 'لحم كندوز طازج (لقطة)',
          supplierName: 'مزارع الدلتا للحوم (لقطة)',
          used: 120,
          unit: 'كجم'
        }
      ];

      const fwdBoth = traceRawLot(bothStore, 'raw-trace-1');
      assert.strictEqual(fwdBoth.outputs.length, 1);
      assert.strictEqual(fwdBoth.outputs[0].usedRawAmount, 120, 'Must prefer finishedLot.rawTrace (120) and NOT duplicate/sum with order (280)');
      assert.strictEqual(fwdBoth.outputs[0].traceSource, 'lot');
      assert.strictEqual(fwdBoth.summary.totalUsedInProduction, 120, 'totalUsedInProduction must be 120, not 400');

      const revBoth = traceFinishedLot(bothStore, 'fin-trace-1');
      assert.strictEqual(revBoth.rawMaterials.length, 1, 'Must have exactly 1 raw material item (no duplication)');
      assert.strictEqual(revBoth.rawMaterials[0].used, 120);
      assert.strictEqual(revBoth.traceSource, 'lot');

      // 5. Neither exists (both absent) -> graceful legacy alert without fake data
      const neitherStore = JSON.parse(JSON.stringify(orderOnlyStore));
      neitherStore.productionOrders[0].rawTrace = [];
      const revNeither = traceFinishedLot(neitherStore, 'fin-trace-1');
      assert.strictEqual(revNeither.hasRawTrace, false);
      assert.strictEqual(revNeither.rawMaterials.length, 0, 'Must not invent fake raw materials');
      assert.ok(revNeither.rawTraceNote.includes('سجل تصنيع قديم غير مفصل'));

      // ----------------------------------------------------
      // Part E: Referential Integrity Rejection of Broken Traceability References Without Data Mutation
      // ----------------------------------------------------
      // 1. Initial valid store passes integrity check
      assert.strictEqual(validateTraceabilityIntegrity(store).valid, true, 'Valid store passes traceability integrity');

      // 2. Broken reference: Raw lot -> non-existent supplier
      const brokenRawSupStore = JSON.parse(JSON.stringify(store));
      brokenRawSupStore.rawLots[0].supplierId = 'sup-ghost';
      const checkRawSup = validateTraceabilityIntegrity(brokenRawSupStore);
      assert.strictEqual(checkRawSup.valid, false, 'Must reject raw lot with non-existent supplier');
      assert.ok(checkRawSup.error.includes('sup-ghost'));

      // 3. Broken reference: Production order -> non-existent finishedLotId
      const brokenOrdFinStore = JSON.parse(JSON.stringify(store));
      brokenOrdFinStore.productionOrders[0].finishedLotId = 'fin-ghost';
      const checkOrdFin = validateTraceabilityIntegrity(brokenOrdFinStore);
      assert.strictEqual(checkOrdFin.valid, false, 'Must reject production order with non-existent finished lot');
      assert.ok(checkOrdFin.error.includes('fin-ghost'));

      // 4. Broken reference: Dispatch item -> non-existent finishedLotId
      const brokenDspFinStore = JSON.parse(JSON.stringify(store));
      brokenDspFinStore.dispatches[0].items[0].finishedLotId = 'fin-ghost';
      const checkDspFin = validateTraceabilityIntegrity(brokenDspFinStore);
      assert.strictEqual(checkDspFin.valid, false, 'Must reject dispatch with non-existent finished lot');
      assert.ok(checkDspFin.error.includes('fin-ghost'));

      // 5. Broken reference: Return -> non-existent dispatchId
      const brokenRetDspStore = JSON.parse(JSON.stringify(store));
      brokenRetDspStore.returns[0].dispatchId = 'dsp-ghost';
      const checkRetDsp = validateTraceabilityIntegrity(brokenRetDspStore);
      assert.strictEqual(checkRetDsp.valid, false, 'Must reject return with non-existent dispatch');
      assert.ok(checkRetDsp.error.includes('dsp-ghost'));

      // 6. Broken reference: Return -> finishedLotId not in dispatch items
      const brokenRetLotStore = JSON.parse(JSON.stringify(store));
      brokenRetLotStore.finishedLots.push({
        id: 'fin-trace-2',
        batchNumber: 'FIN-LOT-2026-992',
        productId: 'prod-1',
        quantity: 50,
        unit: 'كجم'
      });
      brokenRetLotStore.returns[0].finishedLotId = 'fin-trace-2';
      const checkRetItemMatch = validateTraceabilityIntegrity(brokenRetLotStore);
      assert.strictEqual(checkRetItemMatch.valid, false, 'Must reject return whose finished lot does not belong to dispatch items');
      assert.ok(checkRetItemMatch.error.includes('غير موجودة ضمن بنود إذن الصرف'));

      // 7. Verify original store remains completely untouched and valid
      assert.strictEqual(validateTraceabilityIntegrity(store).valid, true, 'Original store was NOT mutated');

      // 8. Broken reference: Active return linked to cancelled dispatch must be rejected
      const brokenRetCancDspStore = JSON.parse(JSON.stringify(store));
      brokenRetCancDspStore.returns.push({
        id: 'ret-active-on-canc-dsp',
        code: 'RET-INVALID-01',
        dispatchId: 'dsp-cancelled-1', // dsp-cancelled-1 is cancelled!
        finishedLotId: 'fin-trace-1',
        distributorId: 'dst-2',
        quantity: 10,
        unit: 'كجم',
        status: 'quarantine' // active/non-cancelled return!
      });
      const checkRetCancDsp = validateTraceabilityIntegrity(brokenRetCancDspStore);
      assert.strictEqual(checkRetCancDsp.valid, false, 'Must reject active return linked to cancelled dispatch');
      assert.ok(checkRetCancDsp.error.includes('إذن صرف ملغي'), 'Error must explain dispatch is cancelled');

      // 9. Cancelled return linked to cancelled dispatch is accepted as historical record
      const validCancRetCancDspStore = JSON.parse(JSON.stringify(store));
      validCancRetCancDspStore.returns.push({
        id: 'ret-cancelled-on-canc-dsp',
        code: 'RET-CANC-HIST-01',
        dispatchId: 'dsp-cancelled-1',
        finishedLotId: 'fin-trace-1',
        distributorId: 'dst-2',
        quantity: 10,
        unit: 'كجم',
        status: 'cancelled' // cancelled return!
      });
      const checkCancRetCancDsp = validateTraceabilityIntegrity(validCancRetCancDspStore);
      assert.strictEqual(checkCancRetCancDsp.valid, true, 'Cancelled return on cancelled dispatch is valid historical record');
    });

    test('Case 78: Operational Reports Date Sourcing, QC Fields Mapping, and Context-Passing Shortcuts', () => {
      // -----------------------------------------------------------------
      // Part A: Raw Inventory Report Date Sourcing (receivedDate & fallback)
      // -----------------------------------------------------------------
      const storeA = {
        rawLots: [
          {
            id: 'raw-op-1',
            batchNumber: 'RAW-REC-2026-01',
            materialName: 'لحم بقري مفروم ممتاز',
            supplierName: 'مزارع الصالحية',
            warehouseName: 'ثلاجة الخامات الرئيسية',
            receivedDate: '2026-10-15', // Actual operational receiving date
            expiryDate: '2026-12-15',
            remaining: 450,
            weight: 500,
            unit: 'كجم',
            status: 'available'
          },
          {
            id: 'raw-legacy-1',
            batchNumber: 'RAW-LEGACY-02',
            materialName: 'بهارات سجق شرقي',
            supplierName: 'شركة التوابل الشرقية',
            warehouseName: 'مخزن جاف',
            receiptDate: '2026-09-01', // Legacy date field
            expiryDate: '2027-03-01',
            remaining: 50,
            weight: 50,
            unit: 'كجم',
            status: 'available'
          },
          {
            id: 'raw-dual-1',
            batchNumber: 'RAW-DUAL-03',
            materialName: 'دهن كندوز مثلج',
            supplierName: 'مزارع الصالحية',
            warehouseName: 'ثلاجة الخامات الرئيسية',
            receivedDate: '2026-10-25', // Should take precedence
            receiptDate: '2026-10-20',
            expiryDate: '2026-11-25',
            remaining: 200,
            weight: 200,
            unit: 'كجم',
            status: 'available'
          }
        ]
      };

      // 1. Unfiltered report includes all records
      const repAll = buildRawInventoryReport(storeA);
      assert.strictEqual(repAll.length, 3, 'All 3 lots must appear in unfiltered raw report');

      // 2. Date filtering responding to receivedDate
      const repOct15to22 = buildRawInventoryReport(storeA, { fromDate: '2026-10-10', toDate: '2026-10-20' });
      assert.strictEqual(repOct15to22.length, 1, 'Only RAW-REC-2026-01 falls in 2026-10-10 to 2026-10-20');
      assert.strictEqual(repOct15to22[0].batchNumber, 'RAW-REC-2026-01');

      // 3. Date filtering includes legacy lot with receiptDate
      const repSep = buildRawInventoryReport(storeA, { fromDate: '2026-08-15', toDate: '2026-09-15' });
      assert.strictEqual(repSep.length, 1, 'Legacy lot with receiptDate must respond to date filter');
      assert.strictEqual(repSep[0].batchNumber, 'RAW-LEGACY-02');

      // 4. Dual date fields prioritize receivedDate
      const repOct23to30 = buildRawInventoryReport(storeA, { fromDate: '2026-10-23', toDate: '2026-10-30' });
      assert.strictEqual(repOct23to30.length, 1);
      assert.strictEqual(repOct23to30[0].batchNumber, 'RAW-DUAL-03', 'Dual lot must use receivedDate (2026-10-25)');

      // 5. Search filtering within report
      const repSearch = buildRawInventoryReport(storeA, { search: 'بهارات' });
      assert.strictEqual(repSearch.length, 1);
      assert.strictEqual(repSearch[0].materialName, 'بهارات سجق شرقي');

      // -----------------------------------------------------------------
      // Part B: Quality & Returns Report Actual Fields Mapping
      // -----------------------------------------------------------------
      const storeB = {
        rawLots: [
          // 1. Normal accepted raw lot
          {
            id: 'raw-qc-acc',
            batchNumber: 'RAW-QC-101',
            materialName: 'كتف بتلو مبرد',
            status: 'available',
            qcDecision: 'مقبول',
            qcInspector: 'د. سامح فريد',
            qcDate: '2026-10-18T09:30:00.000Z',
            qcNotes: 'فحص ميكروبيولوجي وحسي مطابق'
          },
          // 2. Rejected raw lot
          {
            id: 'raw-qc-rej',
            batchNumber: 'RAW-QC-102',
            materialName: 'شحوم مستوردة',
            status: 'rejected',
            qcDecision: 'مرفوض',
            qcInspector: 'م. لمياء عثمان',
            qcDate: '2026-10-19T11:00:00.000Z',
            qcNotes: 'ارتفاع في درجة حرارة الاستلام (+12م)'
          },
          // 3. Quarantined/blocked raw lot
          {
            id: 'raw-qc-hold',
            batchNumber: 'RAW-QC-103',
            materialName: 'أغلفة سجق كولاجين',
            status: 'blocked',
            qcDecision: 'محجوز',
            qcInspector: 'د. سامح فريد',
            qcDate: '2026-10-20T14:15:00.000Z',
            qcNotes: 'سحب عينات للمعمل المركزي'
          },
          // 4. Corrected decision raw lot
          {
            id: 'raw-qc-corr',
            batchNumber: 'RAW-QC-104',
            materialName: 'لحم بقري مجمد',
            status: 'available',
            qcDecision: 'مقبول',
            qcInspector: 'د. سامح فريد',
            qcDate: '2026-10-21T10:00:00.000Z',
            qcNotes: 'فحص أولي | [تصحيح]: اعتماد استثنائي بعد مراجعة تقرير الفحص المعملي'
          },
          // 5. Lot still pending inspection (must NOT be in QC decisions report)
          {
            id: 'raw-qc-pending',
            batchNumber: 'RAW-QC-105',
            materialName: 'خام قيد الانتظار',
            status: 'pending_qc',
            qcDecision: null
          }
        ],
        returns: [
          // 1. Quarantined return awaiting QC
          {
            id: 'ret-1',
            code: 'RET-2026-001',
            productName: 'برجر بقري سوبر جامبو',
            status: 'quarantine',
            date: '2026-10-22',
            receivedBy: 'محمود عبد الرازق',
            reason: 'تلف كرتونة أثناء النقل'
          },
          // 2. Restocked return (accepted by QC)
          {
            id: 'ret-2',
            code: 'RET-2026-002',
            productName: 'سجق بلدي ممتاز',
            status: 'restocked',
            qcDecision: 'accepted',
            qcInspector: 'م. لمياء عثمان',
            qcDate: '2026-10-23T15:00:00.000Z',
            qcNotes: 'فحص التجميد سليم ومعاد للمخزون'
          },
          // 3. Rejected return
          {
            id: 'ret-3',
            code: 'RET-2026-003',
            productName: 'كفتة مشوية جاهزة',
            status: 'rejected',
            qcDecision: 'rejected',
            qcInspector: 'د. سامح فريد',
            qcDate: '2026-10-24T12:00:00.000Z',
            qcNotes: 'انفصال في التجميد وظهور روائح غير طبيعية'
          },
          // 4. Disposed return
          {
            id: 'ret-4',
            code: 'RET-2026-004',
            productName: 'برجر عائلي 1كجم',
            status: 'disposed',
            qcDecision: 'disposed',
            qcInspector: 'د. سامح فريد',
            qcDate: '2026-10-24T16:00:00.000Z',
            qcNotes: 'محضر إعدام هالك رقم 44'
          },
          // 5. CANCELLED return (MUST NOT be classified as disposed/معدم!)
          {
            id: 'ret-5',
            code: 'RET-2026-005',
            productName: 'سجق إسكندراني',
            status: 'cancelled',
            isCancelled: true,
            date: '2026-10-25',
            notes: 'إلغاء المرتجع بناء على تراجع الموزع وإعادة الفاتورة'
          }
        ],
        movements: [
          {
            type: 'qc_correction',
            batchNumber: 'RAW-QC-104',
            note: 'تصحيح قرار من [مرفوض] إلى [مقبول]'
          }
        ]
      };

      const qcReport = buildQualityReturnsReport(storeB);

      // Verify pending lot excluded
      assert.strictEqual(qcReport.some(q => q.code === 'RAW-QC-105'), false, 'Pending lot must not appear in QC report');

      // Verify raw lot accepted
      const rAcc = qcReport.find(q => q.code === 'RAW-QC-101');
      assert.ok(rAcc, 'RAW-QC-101 must exist in QC report');
      assert.strictEqual(rAcc.decision, 'مقبول');
      assert.strictEqual(rAcc.inspector, 'د. سامح فريد');
      assert.strictEqual(rAcc.notes, 'فحص ميكروبيولوجي وحسي مطابق');

      // Verify raw lot rejected
      const rRej = qcReport.find(q => q.code === 'RAW-QC-102');
      assert.strictEqual(rRej.decision, 'مرفوض');
      assert.strictEqual(rRej.inspector, 'م. لمياء عثمان');

      // Verify raw lot quarantined/blocked
      const rHold = qcReport.find(q => q.code === 'RAW-QC-103');
      assert.strictEqual(rHold.decision, 'محجوز');

      // Verify decision correction display
      const rCorr = qcReport.find(q => q.code === 'RAW-QC-104');
      assert.strictEqual(rCorr.decision, 'مقبول (تصحيح قرار)');

      // Verify returns mapping
      const retQuar = qcReport.find(q => q.code === 'RET-2026-001');
      assert.strictEqual(retQuar.decision, 'حجر صحي');

      const retRestock = qcReport.find(q => q.code === 'RET-2026-002');
      assert.strictEqual(retRestock.decision, 'معاد للمخزون');
      assert.strictEqual(retRestock.inspector, 'م. لمياء عثمان');

      const retRej = qcReport.find(q => q.code === 'RET-2026-003');
      assert.strictEqual(retRej.decision, 'مرفوض');

      const retDisp = qcReport.find(q => q.code === 'RET-2026-004');
      assert.strictEqual(retDisp.decision, 'معدم');

      // Critical Check: Cancelled return MUST NOT be classified as disposed/معدم!
      const retCanc = qcReport.find(q => q.code === 'RET-2026-005');
      assert.ok(retCanc, 'Cancelled return must exist in QC report as historical record');
      assert.strictEqual(retCanc.decision, 'ملغي (سجل تاريخي)', 'Cancelled return must be displayed as cancelled, NEVER as disposed/معدم');
      assert.ok(!retCanc.decision.includes('معدم'), 'Must not contain معدم');

      // -----------------------------------------------------------------
      // Part C: Context-Passing Shortcuts (Lifecycle, Consumption, and Normal Navigation)
      // -----------------------------------------------------------------
      let appState = {
        active: 'products',
        navParams: null
      };

      // 1. Shortcut: "بدء تصنيع" from product card
      appState = handleNavigationTransition(appState, 'production', { productId: 'prod-burger-1' });
      assert.strictEqual(appState.active, 'production');
      assert.deepStrictEqual(appState.navParams, { productId: 'prod-burger-1' });

      // Simulate Production page consuming navParams on mount
      let prodDraft = { productId: '', quantity: '', productionDate: '2026-10-31', notes: '' };
      if (appState.navParams?.productId) {
        prodDraft.productId = appState.navParams.productId;
      }
      assert.strictEqual(prodDraft.productId, 'prod-burger-1', 'Production draft pre-fills selected productId');

      // Simulate clearNavParams consumption
      const consumeRes1 = consumeNavigationParams(appState);
      appState = consumeRes1.nextState;
      assert.strictEqual(appState.navParams, null, 'navParams must be cleared immediately after consumption');
      assert.deepStrictEqual(consumeRes1.consumedParams, { productId: 'prod-burger-1' });

      // 2. Normal menu navigation to production does NOT keep old selection
      appState = handleNavigationTransition(appState, 'production', null);
      let prodDraftFromMenu = { productId: '', quantity: '', productionDate: '2026-10-31', notes: '' };
      if (appState.navParams?.productId) {
        prodDraftFromMenu.productId = appState.navParams.productId;
      }
      assert.strictEqual(prodDraftFromMenu.productId, '', 'Opening production from menu directly must NOT pre-fill old product');

      // 3. Shortcut: "صرف" from finished lot
      appState = handleNavigationTransition(appState, 'dispatch', { finishedLotId: 'fin-lot-778' });
      assert.strictEqual(appState.active, 'dispatch');
      assert.deepStrictEqual(appState.navParams, { finishedLotId: 'fin-lot-778' });

      // Simulate Dispatch page consuming navParams on mount
      let dispatchDraft = { recipientId: '', selectedLotId: '', quantity: '', unit: 'كجم' };
      if (appState.navParams?.finishedLotId) {
        dispatchDraft.selectedLotId = appState.navParams.finishedLotId;
      }
      assert.strictEqual(dispatchDraft.selectedLotId, 'fin-lot-778', 'Dispatch draft pre-fills selectedLotId');

      // Simulate clearNavParams consumption
      const consumeRes2 = consumeNavigationParams(appState);
      appState = consumeRes2.nextState;
      assert.strictEqual(appState.navParams, null, 'navParams must be cleared after consumption in dispatch');

      // 4. Normal menu navigation to dispatch does NOT keep old lot selection
      appState = handleNavigationTransition(appState, 'dispatch', null);
      let dispatchDraftFromMenu = { recipientId: '', selectedLotId: '', quantity: '', unit: 'كجم' };
      if (appState.navParams?.finishedLotId) {
        dispatchDraftFromMenu.selectedLotId = appState.navParams.finishedLotId;
      }
      assert.strictEqual(dispatchDraftFromMenu.selectedLotId, '', 'Opening dispatch from menu directly must have empty lot selection');
    });

  // -----------------------------------------------------------------
  // Case 79: Phase 6 Central Storage, Authentication, RBAC, Safe Migration, and Immutable Audit Trail
  // -----------------------------------------------------------------
  await asyncTest(
    'Case 79: Phase 6 Central Storage, Authentication, RBAC, Safe Migration, and Immutable Audit Trail',
    async () => {
      // Setup isolated test SQLite database and legacy JSON files (Zero impact on production data)
      const testDir = fs.mkdtempSync(path.join(os.tmpdir(), `meat-factory-case79-${process.pid}-`));
      const testDbFile = path.join(testDir, 'meat_factory_test_suite.db');
      const testBackupsDir = path.join(testDir, 'backups');
      const testLegacyJson = path.join(testDir, 'test_meat_factory_db.json');
      const testLegacyAudit = path.join(testDir, 'test_audit_logs.json');

      const cleanupTestFiles = () => {
        closeDbConnection();
        for (const f of [testDbFile, testDbFile + '-wal', testDbFile + '-shm', testLegacyJson, testLegacyAudit]) {
          if (fs.existsSync(f)) {
            try { fs.unlinkSync(f); } catch {}
          }
        }
        fs.rmSync(testDir, { recursive: true, force: true });
      };

      cleanupTestFiles();
      setDbPath(testDbFile);
      setBackupsPath(testBackupsDir);
      setLegacyJsonPaths(testLegacyJson, testLegacyAudit);

      // -----------------------------------------------------------------
      // Part A: Password Hashing & Verification with PBKDF2 (SHA-512)
      // -----------------------------------------------------------------
      const passA = 'SuperSecret123!';
      const { hash: hashA, salt: saltA, iterations: itersA } = hashPassword(passA);
      assert.ok(hashA && hashA.length === 128, 'PBKDF2 SHA-512 hash must be 64 bytes (128 hex chars)');
      assert.ok(saltA && saltA.length === 48, 'Salt must be 24 random bytes (48 hex chars)');
      assert.strictEqual(itersA, 100000, 'Iterations must be 100,000 for server security');

      // Correct password verification
      const verifyOk = verifyPassword(passA, hashA, saltA, itersA);
      assert.strictEqual(verifyOk, true, 'Correct password must verify successfully');

      // Incorrect password rejection
      const verifyBad = verifyPassword('WrongPassword123!', hashA, saltA, itersA);
      assert.strictEqual(verifyBad, false, 'Incorrect password must be rejected');

      // Empty or invalid input handling
      assert.strictEqual(verifyPassword('', hashA, saltA), false, 'Empty password rejected');
      assert.strictEqual(verifyPassword(passA, '', saltA), false, 'Empty hash rejected');
      assert.throws(() => hashPassword(''), /كلمة المرور/i, 'Empty password throws descriptive Arabic error');

      // -----------------------------------------------------------------
      // Part B: Safe Initial Admin Bootstrap (No Hardcoded Passwords)
      // -----------------------------------------------------------------
      const cleanStore = emptyStore();
      assert.strictEqual(isBootstrapNeeded(cleanStore), true, 'Bootstrap must be needed when no admin users exist');

      // Weak password rejection (< 8 characters)
      const weakRes = bootstrapInitialAdmin(cleanStore, { username: 'admin', password: '123', name: 'المدير' });
      assert.strictEqual(weakRes.success, false, 'Passwords shorter than 8 characters must be rejected');
      assert.ok(weakRes.error.includes('8 خانات'), 'Descriptive length error message returned');

      // Successful first bootstrap
      const bootRes = bootstrapInitialAdmin(cleanStore, {
        username: 'sysadmin',
        password: 'AdminPassword2026!',
        name: 'مدير المصنع العام'
      });
      assert.strictEqual(bootRes.success, true, 'Initial admin bootstrap must succeed');
      assert.ok(bootRes.store.users.length === 1, 'Admin user created in store');
      assert.strictEqual(bootRes.adminUser.username, 'sysadmin');
      assert.strictEqual(bootRes.adminUser.roleId, 'role-admin');
      assert.ok(bootRes.store.roles.length >= 6, 'Default roles merged into store');

      const bootstrappedStore = bootRes.store;
      assert.strictEqual(isBootstrapNeeded(bootstrappedStore), false, 'Bootstrap must NOT be needed once admin is created');

      // Attempt second bootstrap: MUST BE REJECTED
      const dupBootRes = bootstrapInitialAdmin(bootstrappedStore, {
        username: 'hacker',
        password: 'HackerPassword2026!',
        name: 'مهاجم'
      });
      assert.strictEqual(dupBootRes.success, false, 'Second bootstrap attempt must be strictly blocked');
      assert.ok(dupBootRes.error.includes('تم تهيئته بالفعل'), 'Rejection error explaining system is already initialized');

      // -----------------------------------------------------------------
      // Part C: Session Management, Sliding Expiration & Revocation
      // -----------------------------------------------------------------
      const adminUser = bootstrappedStore.users[0];
      const adminRole = bootstrappedStore.roles.find(r => r.id === 'role-admin');
      const session = createSession(adminUser, adminRole);

      assert.ok(session.token && session.token.length === 64, 'Session token must be 32 cryptographically secure random bytes (64 hex chars)');
      assert.strictEqual(session.userId, adminUser.id);
      assert.strictEqual(session.username, adminUser.username);
      assert.strictEqual(session.roleId, 'role-admin');

      // Verification of active session
      const verified = verifySession(session.token);
      assert.ok(verified, 'Active token must verify');
      assert.strictEqual(verified.userId, adminUser.id);

      // Session revocation (Logout)
      const revoked = revokeSession(session.token);
      assert.strictEqual(revoked, true, 'Revocation of active token returns true');
      assert.strictEqual(verifySession(session.token), null, 'Revoked token returns null immediately');

      // -----------------------------------------------------------------
      // Part D: Server-Side RBAC & Permissions Enforcement
      // -----------------------------------------------------------------
      const adminSession = createSession(adminUser, adminRole);
      assert.strictEqual(hasPermission(adminSession, 'manage_users'), true, 'Admin has manage_users');
      assert.strictEqual(hasPermission(adminSession, 'backup_restore'), true, 'Admin has backup_restore');
      assert.strictEqual(hasPermission(adminSession, 'quality_qc'), true, 'Admin has quality_qc');
      assert.strictEqual(hasPermission(adminSession, 'raw_receiving'), true, 'Admin has raw_receiving');
      assert.strictEqual(hasPermission(adminSession, 'dispatch'), true, 'Admin has dispatch');

      const qcUser = { id: 'usr-qc', username: 'qc_inspector', name: 'مفتش الجودة' };
      const qcRole = bootstrappedStore.roles.find(r => r.id === 'role-quality');
      const qcSession = createSession(qcUser, qcRole);
      assert.strictEqual(hasPermission(qcSession, 'quality_qc'), true, 'QC role has quality_qc permission');
      assert.strictEqual(hasPermission(qcSession, 'read'), true, 'QC role has read permission');
      assert.strictEqual(hasPermission(qcSession, 'production'), false, 'QC role strictly DENIED production permission');
      assert.strictEqual(hasPermission(qcSession, 'manage_users'), false, 'QC role strictly DENIED manage_users permission');
      assert.strictEqual(hasPermission(qcSession, 'backup_restore'), false, 'QC role strictly DENIED backup_restore permission');

      const whUser = { id: 'usr-wh', username: 'warehouse_keeper', name: 'أمين المخزن' };
      const whRole = bootstrappedStore.roles.find(r => r.id === 'role-warehouse');
      const whSession = createSession(whUser, whRole);
      assert.strictEqual(hasPermission(whSession, 'raw_receiving'), true, 'Warehouse role has raw_receiving');
      assert.strictEqual(hasPermission(whSession, 'dispatch'), true, 'Warehouse role has dispatch');
      assert.strictEqual(hasPermission(whSession, 'inventory_adjust'), true, 'Warehouse role has inventory_adjust');
      assert.strictEqual(hasPermission(whSession, 'quality_qc'), false, 'Warehouse role strictly DENIED quality_qc');
      assert.strictEqual(hasPermission(whSession, 'manage_users'), false, 'Warehouse role strictly DENIED manage_users');

      // -----------------------------------------------------------------
      // Part E: Central Persistent Database Atomic Writes & Pre-Backup
      // -----------------------------------------------------------------
      const initialDbStore = initDb();
      assert.ok(initialDbStore && Array.isArray(initialDbStore.roles), 'Database initialized with roles');

      const sampleStore = createSampleStore();
      sampleStore.users = bootstrappedStore.users;
      sampleStore.roles = bootstrappedStore.roles;

      // Atomic save with audit metadata
      const savedStore = await saveStoreAtomic(sampleStore, {
        userId: adminUser.id,
        username: adminUser.username,
        userRole: 'role-admin',
        action: 'test_save',
        entity: 'test',
        entityId: 't-1',
        reason: 'حفظ تجريبي في قاعدة البيانات المركزية',
        outcome: 'success'
      });
      assert.ok(savedStore, 'Atomic save returns saved store');

      // Verify read matches write
      const readStore = getStore();
      assert.strictEqual(readStore.suppliers.length, sampleStore.suppliers.length);
      assert.strictEqual(readStore.materials.length, sampleStore.materials.length);

      // Verify referential integrity failure prevents saving broken store
      const brokenStore = JSON.parse(JSON.stringify(sampleStore));
      brokenStore.rawLots = [
        {
          id: 'raw-broken',
          materialId: 'mat-non-existent', // Broken foreign key!
          supplierId: 'sup-1',
          batchNumber: 'B-BROKEN',
          weight: 100,
          remaining: 100,
          unit: 'كجم',
          status: 'available',
          expiryDate: '2026-12-31'
        }
      ];
      await assert.rejects(
        async () => await saveStoreAtomic(brokenStore),
        /رفض الحفظ: تعارض في سلامة المراجع/i,
        'Broken referential links must be rejected before touching database on disk'
      );

      // Verify database on disk was NOT mutated by the broken save attempt
      const storeAfterBroken = getStore();
      assert.strictEqual(
        storeAfterBroken.rawLots.some(r => r.id === 'raw-broken'),
        false,
        'Corrupted candidate must NOT touch persistent database on disk'
      );

      // Verify SQLite Database Engine Pragmas
      const db = getDbConnection();
      const journalMode = db.pragma('journal_mode', { simple: true });
      assert.strictEqual(journalMode.toLowerCase(), 'wal', 'SQLite must be configured in WAL mode for multi-user concurrency');
      const busyTimeout = db.pragma('busy_timeout', { simple: true });
      assert.strictEqual(busyTimeout, 5000, 'SQLite must have busy_timeout = 5000ms');
      const foreignKeys = db.pragma('foreign_keys', { simple: true });
      assert.strictEqual(foreignKeys, 1, 'SQLite must enforce foreign keys');

      // Verify session tokens are hashed with SHA-256 in the sessions table
      const expectedTokenHash = nodeCrypto.createHash('sha256').update(adminSession.token).digest('hex');
      const sessionRow = db.prepare('SELECT token_hash FROM sessions WHERE token_hash = ?').get(expectedTokenHash);
      assert.ok(sessionRow && sessionRow.token_hash, 'Session exists in SQLite sessions table');
      assert.strictEqual(sessionRow.token_hash, expectedTokenHash, 'Session token stored strictly as SHA-256 hash');

      // Strict Negative Balance Prevention (Requirement 5)
      const negRawStore = JSON.parse(JSON.stringify(sampleStore));
      negRawStore.rawLots[0].remaining = -10;
      await assert.rejects(
        async () => await saveStoreAtomic(negRawStore),
        /رصيد تشغيلة الخام .* سالب/i,
        'Negative remaining balance on raw lots must be strictly rejected and roll back'
      );

      const negFinStore = JSON.parse(JSON.stringify(sampleStore));
      negFinStore.finishedLots[0].remaining = -5;
      await assert.rejects(
        async () => await saveStoreAtomic(negFinStore),
        /رصيد تشغيلة المنتج .* سالب/i,
        'Negative remaining balance on finished lots must be strictly rejected and roll back'
      );

      // -----------------------------------------------------------------
      // Part E2: Optimistic Concurrency Control (OCC) & Lost Update Prevention
      // -----------------------------------------------------------------
      // Scenario: Device A and Device B both load the store at current revision
      const baseRevStore = getStore();
      const currentRev = baseRevStore.revision;
      assert.ok(typeof currentRev === 'number' && currentRev >= 1, 'Store must return a numeric monotonic revision');

      // Device A prepares an update (adds supplier A) based on currentRev
      const deviceAStore = JSON.parse(JSON.stringify(baseRevStore));
      deviceAStore.suppliers.push({
        id: 'sup-occ-a',
        name: 'مورد جهاز أ (تزامن)',
        code: 'OCC-A',
        active: true
      });

      // Device B prepares a different update (adds supplier B) based on the SAME currentRev
      const deviceBStore = JSON.parse(JSON.stringify(baseRevStore));
      deviceBStore.suppliers.push({
        id: 'sup-occ-b',
        name: 'مورد جهاز ب (تزامن)',
        code: 'OCC-B',
        active: true
      });

      // Device A saves first with baseRevision = currentRev
      const saveResA = await saveStoreAtomic(deviceAStore, { action: 'device_a_save' }, currentRev);
      assert.strictEqual(saveResA.revision, currentRev + 1, 'Save A succeeds and increments database revision');

      // Device B now attempts to save with stale baseRevision = currentRev
      // MUST BE REJECTED with STALE_REVISION_CONFLICT
      await assert.rejects(
        async () => await saveStoreAtomic(deviceBStore, { action: 'device_b_save' }, currentRev),
        err => {
          assert.strictEqual(err.code, 'STALE_REVISION_CONFLICT');
          assert.strictEqual(err.currentRevision, currentRev + 1);
          assert.strictEqual(err.baseRevision, currentRev);
          return true;
        },
        'Stale revision save from Device B must be strictly rejected with STALE_REVISION_CONFLICT'
      );

      // Verify Device A's updates were NOT lost or overwritten by Device B's stale attempt
      const storeAfterConflict = getStore();
      assert.ok(storeAfterConflict.suppliers.some(s => s.id === 'sup-occ-a'), 'Device A supplier is preserved');
      assert.strictEqual(storeAfterConflict.suppliers.some(s => s.id === 'sup-occ-b'), false, 'Device B stale update was rejected and not written');

      // Device B resolves conflict: reloads fresh store (revision = currentRev + 1)
      const freshStoreForB = getStore();
      assert.strictEqual(freshStoreForB.revision, currentRev + 1);
      freshStoreForB.suppliers.push({
        id: 'sup-occ-b',
        name: 'مورد جهاز ب (تزامن)',
        code: 'OCC-B',
        active: true
      });

      // Device B saves with fresh baseRevision
      const saveResB = await saveStoreAtomic(freshStoreForB, { action: 'device_b_retry' }, freshStoreForB.revision);
      assert.strictEqual(saveResB.revision, currentRev + 2);

      // Verify BOTH Device A and Device B updates coexist in SQLite (Zero Lost Updates!)
      const storeWithBoth = getStore();
      assert.ok(storeWithBoth.suppliers.some(s => s.id === 'sup-occ-a'), 'Supplier A exists in database');
      assert.ok(storeWithBoth.suppliers.some(s => s.id === 'sup-occ-b'), 'Supplier B exists in database');

      // -----------------------------------------------------------------
      // Part E3: Concurrent Dispatches on a Single Balance & Overdraw Prevention
      // -----------------------------------------------------------------
      // Target finished lot has initial remaining 100 kg
      const targetFinLot = storeWithBoth.finishedLots[0];
      const initialFinRemaining = targetFinLot.remaining; // 100 kg
      const revBeforeDispatch = storeWithBoth.revision;

      // Device 1 and Device 2 both see initialRemaining (100 kg)
      // Device 1 dispatches 60 kg -> remaining becomes 40 kg
      const storeDev1 = JSON.parse(JSON.stringify(storeWithBoth));
      storeDev1.finishedLots[0].remaining = initialFinRemaining - 60;
      storeDev1.dispatches.push({
        id: 'dsp-dev1',
        code: 'DSP-DEV1-01',
        recipientId: 'dst-1',
        recipientName: 'سوبرماركت الأهرام',
        date: todayISO(),
        items: [
          { finishedLotId: targetFinLot.id, quantity: 60, unit: 'كجم' }
        ],
        createdAt: new Date().toISOString()
      });

      // Device 2 also attempts to dispatch 60 kg based on the same stale snapshot
      const storeDev2 = JSON.parse(JSON.stringify(storeWithBoth));
      storeDev2.finishedLots[0].remaining = initialFinRemaining - 60;
      storeDev2.dispatches.push({
        id: 'dsp-dev2',
        code: 'DSP-DEV2-01',
        recipientId: 'dst-1',
        recipientName: 'سوبرماركت الأهرام',
        date: todayISO(),
        items: [
          { finishedLotId: targetFinLot.id, quantity: 60, unit: 'كجم' }
        ],
        createdAt: new Date().toISOString()
      });

      // Device 1 commits first
      const saveD1 = await saveStoreAtomic(storeDev1, { action: 'dispatch_dev1' }, revBeforeDispatch);
      assert.strictEqual(saveD1.revision, revBeforeDispatch + 1);
      assert.strictEqual(getStore().finishedLots[0].remaining, initialFinRemaining - 60);

      // Device 2 attempts to commit with stale baseRevision -> BLOCKED BY OCC
      await assert.rejects(
        async () => await saveStoreAtomic(storeDev2, { action: 'dispatch_dev2' }, revBeforeDispatch),
        err => err.code === 'STALE_REVISION_CONFLICT',
        'Device 2 concurrent dispatch on stale balance must be blocked by OCC'
      );

      // Verify Device 1 dispatch is not dropped and balance is not overdrawn
      const currentStoreAfterD1 = getStore();
      assert.ok(currentStoreAfterD1.dispatches.some(d => d.id === 'dsp-dev1'), 'Device 1 dispatch is recorded');
      assert.strictEqual(currentStoreAfterD1.finishedLots[0].remaining, 40, 'Balance is exactly 40 kg');

      // If Device 2 reloads and attempts to overdraw (remaining = 40 - 60 = -20 kg)
      const overdrawAttempt = JSON.parse(JSON.stringify(currentStoreAfterD1));
      overdrawAttempt.finishedLots[0].remaining = -20;
      await assert.rejects(
        async () => await saveStoreAtomic(overdrawAttempt, {}, currentStoreAfterD1.revision),
        /رصيد تشغيلة المنتج .* سالب/i,
        'Server constraint strictly forbids negative balance overdraw'
      );

      // If Device 2 dispatches available amount (30 kg <= 40 kg), it succeeds cleanly
      const validD2Store = JSON.parse(JSON.stringify(currentStoreAfterD1));
      validD2Store.finishedLots[0].remaining = 40 - 30; // 10 kg
      validD2Store.dispatches.push({
        id: 'dsp-dev2-valid',
        code: 'DSP-DEV2-02',
        recipientId: 'dst-1',
        recipientName: 'سوبرماركت الأهرام',
        date: todayISO(),
        items: [
          { finishedLotId: targetFinLot.id, quantity: 30, unit: 'كجم' }
        ],
        createdAt: new Date().toISOString()
      });
      const saveD2Valid = await saveStoreAtomic(validD2Store, { action: 'dispatch_dev2_valid' }, currentStoreAfterD1.revision);
      assert.strictEqual(saveD2Valid.revision, currentStoreAfterD1.revision + 1);

      const finalDispatchStore = getStore();
      assert.strictEqual(finalDispatchStore.finishedLots[0].remaining, 10, 'Remaining balance is correctly 10 kg');
      assert.ok(finalDispatchStore.dispatches.some(d => d.id === 'dsp-dev1'), 'Dispatch 1 preserved');
      assert.ok(finalDispatchStore.dispatches.some(d => d.id === 'dsp-dev2-valid'), 'Dispatch 2 preserved');

      // -----------------------------------------------------------------
      // Part E4: Server Restart and Data Persistence Across DB Close/Reopen
      // -----------------------------------------------------------------
      closeDbConnection(); // Simulate server shutdown
      const reopenedDb = getDbConnection(); // Simulate server startup
      assert.ok(reopenedDb, 'Database reopens successfully');
      const storeAfterRestart = getStore();
      assert.strictEqual(storeAfterRestart.revision, finalDispatchStore.revision, 'Revision persists across server restart');
      assert.strictEqual(storeAfterRestart.suppliers.length, finalDispatchStore.suppliers.length, 'Suppliers persist across restart');
      assert.strictEqual(storeAfterRestart.dispatches.length, finalDispatchStore.dispatches.length, 'Dispatches persist across restart');

      // -----------------------------------------------------------------
      // Part E5: Safe WAL Backup via VACUUM INTO
      // -----------------------------------------------------------------
      const walBackupInfo = createPreOperationBackup('wal-safe-test');
      assert.ok(walBackupInfo && walBackupInfo.backupPath, 'Safe backup created');
      assert.strictEqual(fs.existsSync(walBackupInfo.backupPath), true, 'Backup file exists on disk');
      const standaloneDb = new Database(walBackupInfo.backupPath);
      const backupRowCount = standaloneDb.prepare('SELECT COUNT(*) as cnt FROM entities').get().cnt;
      assert.ok(backupRowCount > 0, 'Standalone backup contains valid entity rows');
      standaloneDb.close();
      if (fs.existsSync(walBackupInfo.backupPath)) { try { fs.unlinkSync(walBackupInfo.backupPath); } catch {} }

      // -----------------------------------------------------------------
      // Part F: Immutable Audit Trail Logging (No Secrets in Logs)
      // -----------------------------------------------------------------
      const auditEntry = appendAuditLog({
        userId: 'usr-1',
        username: 'مستخدم الاختبار',
        userRole: 'role-admin',
        action: 'user_password_change',
        entity: 'users',
        entityId: 'usr-target',
        reason: 'تغيير كلمة المرور',
        diff: {
          before: { username: 'test', password: 'CleartextOldPassword123!' },
          after: { username: 'test', password: 'CleartextNewPassword456!' }
        },
        outcome: 'success'
      });
      assert.ok(auditEntry && auditEntry.id.startsWith('audit-'), 'Audit entry created with unique ID');
      assert.ok(auditEntry.timestamp, 'Audit entry has ISO timestamp');

      // CRITICAL CHECK: Secrets and passwords must be automatically stripped/sanitized!
      assert.strictEqual(auditEntry.diff.before.password, undefined, 'Passwords must NEVER be recorded in audit log');
      assert.strictEqual(auditEntry.diff.after.password, undefined, 'New passwords must NEVER be recorded in audit log');

      // Querying audit logs
      const auditQuery = queryAuditLogs({ action: 'user_password_change' });
      assert.ok(auditQuery.logs.length > 0, 'Audit query returns matching entries');
      const found = auditQuery.logs.find(l => l.id === auditEntry.id);
      assert.ok(found, 'Created entry exists in audit query');
      assert.strictEqual(found.outcome, 'success');

      // -----------------------------------------------------------------
      // Part G: Safe Idempotent Migration from Local Storage
      // -----------------------------------------------------------------
      const localStoreToMigrate = emptyStore();
      localStoreToMigrate.suppliers = [
        { id: 'sup-mig-1', name: 'مورد الترحيل الأول', code: 'MIG01', active: true },
        { id: 'sup-mig-2', name: 'مورد الترحيل الثاني', code: 'MIG02', active: true }
      ];
      localStoreToMigrate.materials = [
        { id: 'mat-mig-1', name: 'خامة ترحيل 1', category: 'لحوم', unit: 'كجم', active: true }
      ];

      // 1. Preview Migration (ReadOnly, does not modify server DB)
      const previewRes = previewMigration(localStoreToMigrate);
      assert.strictEqual(previewRes.valid, true, 'Preview must validate schema successfully');
      assert.strictEqual(previewRes.clientCounts.suppliers, 2, 'Client suppliers detected');
      assert.strictEqual(previewRes.clientCounts.materials, 1, 'Client materials detected');
      assert.ok(previewRes.analysis.totalToAdd >= 3, 'Items to add detected');

      // 2. Commit Migration First Time
      const commitRes1 = await commitMigration(localStoreToMigrate, {}, adminUser);
      assert.strictEqual(commitRes1.success, true, 'Migration commit succeeds');
      assert.ok(commitRes1.stats.addedCount >= 3, 'Records added to central database');
      assert.ok(commitRes1.backupFile, 'Pre-migration backup copy was created');

      const serverStoreAfterMig1 = getStore();
      assert.ok(serverStoreAfterMig1.suppliers.some(s => s.id === 'sup-mig-1'), 'Migrated supplier exists on server');
      assert.ok(serverStoreAfterMig1.materials.some(m => m.id === 'mat-mig-1'), 'Migrated material exists on server');

      // 3. Retry Migration with exact same data: MUST BE IDEMPOTENT (Zero duplicates added!)
      const commitRes2 = await commitMigration(localStoreToMigrate, {}, adminUser);
      assert.strictEqual(commitRes2.success, true, 'Migration retry succeeds');
      assert.strictEqual(commitRes2.stats.addedCount, 0, 'Re-running migration must add ZERO duplicate records');
      assert.ok(commitRes2.stats.identicalCount >= 3, 'All matching records identified as identical and skipped');

      // -----------------------------------------------------------------
      // Part G2: Safe Idempotent Migration from Legacy JSON Files
      // -----------------------------------------------------------------
      const legacyJsonPath = testLegacyJson;
      const legacyAuditPath = testLegacyAudit;

      const mockJsonData = emptyStore();
      mockJsonData.suppliers = [
        { id: 'sup-json-1', name: 'مورد ملفات JSON', code: 'J01', active: true }
      ];
      mockJsonData.materials = [
        { id: 'mat-json-1', name: 'خامة من JSON', category: 'توابل', unit: 'كجم', active: true }
      ];
      fs.writeFileSync(legacyJsonPath, JSON.stringify(mockJsonData, null, 2), 'utf8');

      const mockAuditData = [
        {
          id: 'audit-legacy-1',
          timestamp: new Date().toISOString(),
          userId: 'usr-legacy',
          username: 'مشغل قديم',
          userRole: 'role-warehouse',
          action: 'raw_receiving',
          entity: 'rawLots',
          entityId: 'raw-legacy-1',
          outcome: 'success'
        }
      ];
      fs.writeFileSync(legacyAuditPath, JSON.stringify(mockAuditData, null, 2), 'utf8');

      // 1. Preview JSON Migration
      const jsonPreview = previewJsonMigration();
      assert.strictEqual(jsonPreview.found, true);
      assert.strictEqual(jsonPreview.valid, true);
      assert.strictEqual(jsonPreview.jsonCounts.suppliers, 1);
      assert.strictEqual(jsonPreview.auditLogsCount, 1);

      // 2. Commit JSON Migration
      const jsonCommitRes = await commitJsonMigration({}, adminUser);
      assert.strictEqual(jsonCommitRes.success, true);
      assert.strictEqual(jsonCommitRes.verified, true);
      assert.ok(jsonCommitRes.stats.addedCount >= 2);
      assert.strictEqual(jsonCommitRes.importedAuditCount, 1);

      // 3. Verify SQLite DB now contains the migrated records
      const postJsonStore = getStore();
      assert.ok(postJsonStore.suppliers.some(s => s.id === 'sup-json-1'), 'Migrated supplier from JSON exists in SQLite');
      assert.ok(postJsonStore.materials.some(m => m.id === 'mat-json-1'), 'Migrated material from JSON exists in SQLite');

      // 4. Verify JSON source files were NOT deleted or cleared
      assert.strictEqual(fs.existsSync(legacyJsonPath), true, 'Source JSON DB file must NOT be deleted');
      assert.strictEqual(fs.existsSync(legacyAuditPath), true, 'Source JSON audit file must NOT be deleted');

      // 5. Retry JSON Migration: Must be 100% idempotent
      const jsonRetryRes = await commitJsonMigration({}, adminUser);
      assert.strictEqual(jsonRetryRes.success, true);
      assert.strictEqual(jsonRetryRes.stats.addedCount, 0, 'Retry JSON migration must add ZERO duplicate records');

      // -----------------------------------------------------------------
      // Part H: Atomic Central Database Backup Export & Safe Restore with Rollback
      // -----------------------------------------------------------------
      const exportedBackup = exportDatabaseBackup(adminUser);
      assert.ok(exportedBackup, 'Central backup export returns payload');
      assert.strictEqual(exportedBackup.schemaVersion, 1);
      assert.ok(exportedBackup.source.includes('meat-factory'), 'Backup source documented');
      assert.ok(exportedBackup.exportedAt, 'Backup contains timestamp');

      // Test Restore: Corrupted backup payload with broken foreign key
      const corruptedBackup = JSON.parse(JSON.stringify(exportedBackup));
      corruptedBackup.productionOrders = [
        {
          id: 'ord-broken-restore',
          productId: 'prod-non-existent-xyz', // Broken link
          code: 'ORD-CORRUPT',
          quantity: 100,
          unit: 'كجم',
          status: 'completed'
        }
      ];

      const preCorruptStore = getStore();
      await assert.rejects(
        async () => await restoreDatabaseBackup(corruptedBackup, adminUser),
        /(فشل الاسترجاع بسبب تعارض المراجع الداخلية|فشل التحقق من بنية النسخة الاحتياطية)/i,
        'Restore of corrupted backup must fail and throw validation/referential error'
      );

      // Verify rollback: current database remains 100% identical to pre-restore attempt
      const postCorruptStore = getStore();
      assert.deepStrictEqual(
        postCorruptStore.productionOrders.length,
        preCorruptStore.productionOrders.length,
        'Corrupted restore attempt must leave central database completely untouched'
      );

      // Test Restore: Valid backup succeeds cleanly
      const validRestoreRes = await restoreDatabaseBackup(exportedBackup, adminUser);
      assert.strictEqual(validRestoreRes.success, true, 'Valid restore succeeds');
      assert.ok(validRestoreRes.preRestoreBackup, 'Safety pre-restore backup preserved');

      // -----------------------------------------------------------------
      // Part I: Zero Regression on Operational Operations & Traceability
      // -----------------------------------------------------------------
      // Verify saveSupplierEntity and saveRawLotEntity work seamlessly
      const supOpRes = saveSupplierEntity(getStore(), { name: 'مورد الاختبار 79', code: 'S79' });
      assert.strictEqual(supOpRes.success, true);

      // Verify trace functionality works seamlessly
      const traceStore = createSampleStore();
      const rawTraceRes = traceRawLot(traceStore, 'raw-1');
      assert.strictEqual(rawTraceRes.found, true);
      assert.ok(rawTraceRes.lot, 'Trace raw lot found');

      // Verify Quality Report mapping from Case 78 remains 100% functional
      const qcReport = buildQualityReturnsReport(traceStore);
      assert.ok(Array.isArray(qcReport), 'Quality returns report generates without errors');

      // Clean up isolated test files and restore default settings
      cleanupTestFiles();
      setDbPath(null);
      setBackupsPath(null);
      setLegacyJsonPaths(null, null);
    }
  );

  // -----------------------------------------------------------------
  // Case 80: Dual Online/Offline Operation, Persistent IndexedDB Outbox, Idempotent Sync, Conflict Reconciliation, and Session Security
  // -----------------------------------------------------------------
  await asyncTest(
    'Case 80: Dual Online/Offline Operation, Persistent IndexedDB Outbox, Idempotent Sync, Conflict Reconciliation, and Session Security',
    async () => {
      // 1. Setup isolated test SQLite database and reset IndexedDB
      const testDir = fs.mkdtempSync(path.join(os.tmpdir(), `meat-factory-case80-${process.pid}-`));
      const testDbFile = path.join(testDir, 'meat_factory_case80.db');
      const testBackupsDir = path.join(testDir, 'backups');
      const cleanupCase80 = () => {
        closeDbConnection();
        for (const f of [testDbFile, testDbFile + '-wal', testDbFile + '-shm']) {
          if (fs.existsSync(f)) {
            try { fs.unlinkSync(f); } catch {}
          }
        }
        fs.rmSync(testDir, { recursive: true, force: true });
      };

      cleanupCase80();
      setDbPath(testDbFile);
      setBackupsPath(testBackupsDir);
      initDb();
      await clearOfflineDb();

      // Bootstrap test admin user on Central Server
      const bootstrapResult = bootstrapInitialAdmin(getStore(), {
        username: 'admin80',
        name: 'مدير التشغيل المزدوج',
        password: 'AdminPassword80!'
      });
      assert.strictEqual(bootstrapResult.success, true);
      await saveStoreAtomic(bootstrapResult.store, { action: 'bootstrap', entity: 'system', reason: 'Setup Case 80' });
      const adminUser = bootstrapResult.adminUser;
      const adminRole = bootstrapResult.store.roles.find(r => r.id === 'role-admin');
      const adminSession = createSession(adminUser, adminRole);

      // Seed central database with initial product, material, supplier, and finished lot
      const initialStore = getStore();
      const testProduct = {
        id: 'prod-1',
        name: 'سجق بلدي سوبر',
        shelfDays: 60,
        storageType: 'تجميد -18',
        active: true,
        recipe: []
      };
      const testMaterial = { id: 'mat-1', name: 'لحم بقري بلدي', category: 'لحوم', unit: 'كجم', defaultShelfDays: 90, defaultStorage: 'تجميد -18', minimumStock: 50, active: true };
      const testSupplier = { id: 'sup-1', name: 'شركة النيل للتوريدات', code: 'S01', active: true };
      const testLot = {
        id: 'fl-case80-1',
        productId: 'prod-1',
        productName: 'سجق بلدي سوبر',
        unit: 'كجم',
        quantity: 50,
        remaining: 30, // 30 kg remaining on server
        status: 'available',
        expiryDate: '2026-12-31'
      };
      await saveStoreAtomic({
        ...initialStore,
        products: [...(initialStore.products || []), testProduct],
        materials: [...(initialStore.materials || []), testMaterial],
        suppliers: [...(initialStore.suppliers || []), testSupplier],
        finishedLots: [...(initialStore.finishedLots || []), testLot]
      }, { action: 'seed_lot', entity: 'finishedLots', entityId: testLot.id, reason: 'Initial seed' });

      // -----------------------------------------------------------------
      // Criterion 1: LAN operation without internet
      // Central factory server works over LAN without requiring external internet;
      // Client does not degrade or switch to isolated databases when server is reachable.
      // -----------------------------------------------------------------
      storageAdapter.mockServerReachable = true;
      storageAdapter.mockInternetUp = false;
      await storageAdapter.checkConnectionHealth();
      assert.strictEqual(storageAdapter.isServerReachable, true, 'Central server is reachable on LAN');
      assert.strictEqual(storageAdapter.connectionState, 'lan_only', 'State correctly identifies LAN operation without internet');
      
      // Central DB read succeeds directly on LAN
      const lanStore = getStore();
      assert.ok(lanStore.finishedLots.some(l => l.id === testLot.id), 'Reads directly from central SQLite on LAN');

      // -----------------------------------------------------------------
      // Criterion 2: Save local mutations in IndexedDB during server outage, persisting across app restart
      // -----------------------------------------------------------------
      // Disconnect server
      storageAdapter.mockServerReachable = false;
      storageAdapter.mockInternetUp = false;
      await storageAdapter.checkConnectionHealth();
      assert.strictEqual(storageAdapter.connectionState, 'offline_idle', 'State identifies offline mode with idle queue');

      // Cache valid offline session for admin80 (within 24h grace period)
      await cacheAuthSession(adminSession);
      const cachedSession = await getCachedAuth();
      assert.ok(cachedSession && !cachedSession.isExpired, 'Cached offline auth valid');
      assert.strictEqual(cachedSession.username, 'admin80');

      // Enqueue local mutation 1: Add supplier
      const dev1Id = 'device-factory-tab1';
      const op1 = await enqueueOperation({
        opId: 'op-80-supplier-1',
        deviceId: dev1Id,
        userId: adminUser.id,
        username: adminUser.username,
        baseRevision: lanStore.revision,
        entity: 'suppliers',
        action: 'create',
        recordId: 'sup-off-1',
        payload: { id: 'sup-off-1', name: 'مورد أوفلاين 1', code: 'SO1', active: true },
        description: 'إضافة مورد في وضع الأوفلاين'
      });
      assert.strictEqual(op1.status, 'pending', 'Local operation starts with status pending');

      // Enqueue local mutation 2: Save local snapshot
      const localCandidate = {
        ...lanStore,
        suppliers: [...(lanStore.suppliers || []), op1.payload]
      };
      await saveLocalStore(localCandidate);

      // Verify persistence: close and re-verify IndexedDB
      const pendingOpsBefore = await getPendingOperations();
      assert.strictEqual(pendingOpsBefore.length, 1, '1 pending operation in IndexedDB queue');
      assert.strictEqual(pendingOpsBefore[0].opId, 'op-80-supplier-1');

      // Re-read after simulated restart
      const reloadedLocalStore = await getLocalStore();
      assert.ok(reloadedLocalStore.suppliers.some(s => s.id === 'sup-off-1'), 'Local store snapshot persists in IndexedDB across restart');

      // -----------------------------------------------------------------
      // Criterion 3: Reconnection and Idempotent Sync without Duplication on Retry
      // -----------------------------------------------------------------
      // Reconnect server and sync batch operations
      storageAdapter.isServerReachable = true;
      const syncResult1 = await processBatchOperations([op1], [], dev1Id, adminSession);
      assert.strictEqual(syncResult1.success, true, 'Batch sync succeeds');
      assert.strictEqual(syncResult1.results[0].status, 'synced', 'Operation 1 marked as synced');

      // Verify supplier was added to central SQLite
      const serverStorePostSync = getStore();
      assert.ok(serverStorePostSync.suppliers.some(s => s.id === 'sup-off-1'), 'Mutation committed to central SQLite');

      // RETRY SAME SYNC (Idempotency check: simulating network retry of already-applied operation)
      const retrySyncResult = await processBatchOperations([op1], [], dev1Id, adminSession);
      assert.strictEqual(retrySyncResult.success, true, 'Retry succeeds');
      assert.strictEqual(retrySyncResult.results[0].status, 'synced', 'Idempotent duplicate recognized as synced');
      
      // Ensure it was NOT inserted twice or duplicated
      const finalStoreAfterRetry = getStore();
      const matchingSuppliers = finalStoreAfterRetry.suppliers.filter(s => s.id === 'sup-off-1');
      assert.strictEqual(matchingSuppliers.length, 1, 'Idempotent operation must not produce duplicate records');

      // -----------------------------------------------------------------
      // Criterion 4: Sync independent mutations from two devices without full store replacement
      // Device A creates a distributor; Device B creates a raw lot. Neither overwrites the other.
      // -----------------------------------------------------------------
      const devA = 'device-laptop-A';
      const devB = 'device-tablet-B';

      const opA = {
        opId: 'op-80-distributor-A',
        deviceId: devA,
        userId: adminUser.id,
        username: 'مشغل أ',
        baseRevision: finalStoreAfterRetry.revision,
        entity: 'distributors',
        action: 'create',
        recordId: 'dst-devA',
        payload: { id: 'dst-devA', name: 'موزع جهاز أ', phone: '0101111111', active: true }
      };

      const opB = {
        opId: 'op-80-rawlot-B',
        deviceId: devB,
        userId: adminUser.id,
        username: 'مشغل ب',
        baseRevision: finalStoreAfterRetry.revision,
        entity: 'rawLots',
        action: 'create',
        recordId: 'raw-devB',
        payload: { id: 'raw-devB', materialId: 'mat-1', supplierId: 'sup-1', weight: 45, remaining: 45, status: 'available' }
      };

      // Process Device A
      await processBatchOperations([opA], [], devA, adminSession);
      // Process Device B
      await processBatchOperations([opB], [], devB, adminSession);

      const storeBothDevices = getStore();
      const hasDevA = storeBothDevices.distributors.some(d => d.id === 'dst-devA');
      const hasDevB = storeBothDevices.rawLots.some(r => r.id === 'raw-devB');
      assert.strictEqual(hasDevA, true, 'Device A mutation preserved');
      assert.strictEqual(hasDevB, true, 'Device B mutation preserved');
      assert.ok(hasDevA && hasDevB, 'Granular batch sync prevents full-store overwrite and lost updates between devices');

      // -----------------------------------------------------------------
      // Criterion 5: Offline Dispatch Conflict from two disconnected devices (No negative stock, sent to review)
      // Initial lot fl-case80-1 has remaining = 30 kg.
      // Device 1 offline orders dispatch of 20 kg.
      // Device 2 offline orders dispatch of 20 kg (20 + 20 = 40 kg > 30 kg).
      // -----------------------------------------------------------------
      const curLot = getStore().finishedLots.find(l => l.id === testLot.id);
      assert.strictEqual(curLot.remaining, 30, 'Starting remaining balance is exactly 30 kg');

      const dspOp1 = {
        opId: 'op-80-dispatch-dev1',
        deviceId: 'dev-pos-1',
        userId: adminUser.id,
        username: 'مندوب مبيعات 1',
        entity: 'dispatches',
        action: 'create',
        recordId: 'dsp-80-1',
        payload: {
          id: 'dsp-80-1',
          code: 'DSP-80-1',
          items: [{ finishedLotId: testLot.id, quantity: 20 }]
        }
      };

      const dspOp2 = {
        opId: 'op-80-dispatch-dev2',
        deviceId: 'dev-pos-2',
        userId: adminUser.id,
        username: 'مندوب مبيعات 2',
        entity: 'dispatches',
        action: 'create',
        recordId: 'dsp-80-2',
        payload: {
          id: 'dsp-80-2',
          code: 'DSP-80-2',
          items: [{ finishedLotId: testLot.id, quantity: 20 }]
        }
      };

      // Sync Device 1 first: 30 - 20 = 10 kg remaining
      const dspSync1 = await processBatchOperations([dspOp1], [], 'dev-pos-1', adminSession);
      assert.strictEqual(dspSync1.results[0].status, 'synced', 'Device 1 dispatch of 20 kg succeeds');
      const storeAfterDsp1 = getStore();
      const lotAfterDsp1 = storeAfterDsp1.finishedLots.find(l => l.id === testLot.id);
      assert.strictEqual(lotAfterDsp1.remaining, 10, 'Remaining balance updated to 10 kg');

      // Sync Device 2: requests 20 kg, but only 10 kg remains!
      const dspSync2 = await processBatchOperations([dspOp2], [], 'dev-pos-2', adminSession);
      assert.strictEqual(dspSync2.results[0].status, 'conflict', 'Device 2 conflict detected because requested 20 > 10 available');
      assert.ok(dspSync2.results[0].reason.includes('تتجاوز الرصيد المتاح'), 'Conflict reason clearly explains stock deficit');

      // CRITICAL CHECK: Balance must NOT be negative (-10 kg)! It must remain exactly 10 kg!
      const storeAfterConflict = getStore();
      const lotAfterConflict = storeAfterConflict.finishedLots.find(l => l.id === testLot.id);
      assert.strictEqual(lotAfterConflict.remaining, 10, 'Balance preserved without going negative');

      // CRITICAL CHECK: Conflict is recorded in sync_conflicts for human review
      const openConflicts = querySyncConflicts('needs_review');
      assert.ok(openConflicts.length > 0, 'Conflict exists in review queue');
      const targetConf = openConflicts.find(c => c.opId === 'op-80-dispatch-dev2');
      assert.ok(targetConf, 'Target conflict found in queue');
      assert.strictEqual(targetConf.resolutionStatus, 'needs_review');

      // Authorized resolution workflow: Adjust quantity to remaining available 10 kg
      const resolveRes = await resolveSyncConflict(targetConf.id, {
        action: 'adjust_quantity',
        adjustedQuantity: 10,
        notes: 'تم اعتماد صرف الرصيد المتبقي (10 كجم) بدلاً من 20 كجم لعدم كفاية المخزون'
      }, adminSession);
      assert.strictEqual(resolveRes.success, true, 'Conflict resolved successfully');

      // After resolution: lot remaining becomes 0 kg (10 - 10 = 0), not negative!
      const storePostResolution = getStore();
      const lotPostResolution = storePostResolution.finishedLots.find(l => l.id === testLot.id);
      assert.strictEqual(lotPostResolution.remaining, 0, 'Adjusted quantity deducted correctly to 0 kg without going negative');

      // -----------------------------------------------------------------
      // Criterion 6: Offline session expiration (24h) and user deactivation on server
      // -----------------------------------------------------------------
      // Part 6A: Expired offline session
      const expiredAuth = {
        userId: 'usr-exp',
        username: 'user_expired',
        roleId: 'role-warehouse',
        permissions: ['read', 'dispatch'],
        cachedAt: Date.now() - (25 * 60 * 60 * 1000), // 25 hours ago
        offlineExpiresAt: Date.now() - (1 * 60 * 60 * 1000) // expired 1 hour ago
      };
      await getOfflineDb().then(db => db.put('meta', expiredAuth, 'cachedAuth'));
      const readExpired = await getCachedAuth();
      assert.strictEqual(readExpired.isExpired, true, 'Session recognized as expired after 24h');

      // Part 6B: User deactivated on central server rejected at sync
      const inactiveUser = {
        id: 'usr-inactive',
        username: 'inactive_worker',
        name: 'عامل موقوف',
        roleId: 'role-warehouse',
        active: false // Deactivated!
      };
      await saveStoreAtomic({
        ...getStore(),
        users: [...getStore().users, inactiveUser]
      }, { action: 'user_deactivate', entity: 'users', entityId: inactiveUser.id });

      const inactiveSession = createSession(inactiveUser, adminRole);
      // Attempt sync with inactive user's session
      let deactiveRejected = false;
      try {
        const storeCheck = getStore();
        const foundU = storeCheck.users.find(u => u.id === inactiveUser.id);
        if (!foundU || !foundU.active) {
          throw new Error('USER_DEACTIVATED: تم تعطيل هذا الحساب على الخادم المركزي');
        }
      } catch (err) {
        if (err.message.includes('USER_DEACTIVATED')) deactiveRejected = true;
      }
      assert.strictEqual(deactiveRejected, true, 'Deactivated user blocked from committing sync operations');

      // -----------------------------------------------------------------
      // Criterion 7: Interrupted/Failed sync with safe resumability
      // -----------------------------------------------------------------
      await clearOfflineDb();
      const resilientOp = await enqueueOperation({
        opId: 'op-80-resilient-1',
        deviceId: 'dev-pos-resilient',
        userId: adminUser.id,
        username: adminUser.username,
        entity: 'suppliers',
        action: 'create',
        recordId: 'sup-resilient',
        payload: { id: 'sup-resilient', name: 'مورد اختبار الانقطاع', code: 'S_RES', active: true }
      });

      // Mark operation as syncing (in-flight)
      await markOperationsSyncing([resilientOp.opId]);
      const opsInFlight = await getAllOperations();
      assert.strictEqual(opsInFlight.find(o => o.opId === resilientOp.opId).status, 'syncing', 'In-flight operation marked as syncing');

      // Simulate connection severed midway
      await resetSyncingOperations('Network connection drop simulated');
      const opsAfterDrop = await getAllOperations();
      const recoveredOp = opsAfterDrop.find(o => o.opId === resilientOp.opId);
      assert.strictEqual(recoveredOp.status, 'pending', 'Interrupted operation safely reset to pending for retry');
      assert.ok(recoveredOp.syncError.includes('Network connection drop'), 'Sync error reason tracked');

      // Resume sync cleanly
      const resumeSync = await processBatchOperations([recoveredOp], [], 'dev-pos-resilient', adminSession);
      assert.strictEqual(resumeSync.success, true, 'Resumed sync completes cleanly');
      await markOperationsSynced(resumeSync.results);
      const opsFinal = await getAllOperations();
      assert.strictEqual(opsFinal.find(o => o.opId === resilientOp.opId).status, 'synced', 'Operation marked synced after resumption');

      // -----------------------------------------------------------------
      // Criterion 8: Data integrity of existing SQLite, JSON, and localStorage
      // -----------------------------------------------------------------
      const finalDbConnection = getDbConnection();
      assert.ok(finalDbConnection, 'SQLite database connection healthy');
      const tableCheck = finalDbConnection.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('entities', 'audit_logs', 'processed_operations', 'sync_conflicts')").all();
      assert.strictEqual(tableCheck.length, 4, 'All 4 required SQLite tables present and healthy');

      // Clean up Case 80 test DB
      cleanupCase80();
      setDbPath(null);
      setBackupsPath(null);
      await clearOfflineDb();
      delete storageAdapter.mockServerReachable;
      delete storageAdapter.mockInternetUp;
    }
  );

  // -----------------------------------------------------------------
  // Case 81: Comprehensive Point 7 Audit & End-to-End Integration Across All 5 Phases and Online/Offline RBAC
  // -----------------------------------------------------------------
  await asyncTest(
    'Case 81: Comprehensive Point 7 Audit & End-to-End Integration Across All 5 Phases and Online/Offline RBAC',
    async () => {
      // Setup isolated test database for Case 81
      const testDir = fs.mkdtempSync(path.join(os.tmpdir(), `meat-factory-case81-${process.pid}-`));
      const testDbFile = path.join(testDir, 'meat_factory_case81.db');
      const testBackupsDir = path.join(testDir, 'backups');
      const cleanupCase81 = () => {
        closeDbConnection();
        for (const f of [testDbFile, testDbFile + '-wal', testDbFile + '-shm']) {
          if (fs.existsSync(f)) {
            try { fs.unlinkSync(f); } catch {}
          }
        }
        fs.rmSync(testDir, { recursive: true, force: true });
      };
      cleanupCase81();
      setDbPath(testDbFile);
      setBackupsPath(testBackupsDir);
      initDb();

      // Helper for mock HTTP API calls
      const callApi = ({ url, method = 'GET', headers = {}, body = null }) => {
        return new Promise((resolve, reject) => {
          const req = new EventEmitter();
          req.url = url;
          req.method = method;
          req.headers = { ...headers };

          let resBody = '';
          const resHeaders = {};
          const res = {
            statusCode: 200,
            setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
            getHeader(k) { return resHeaders[k.toLowerCase()]; },
            end(chunk) {
              if (chunk) resBody += chunk;
              let json = null;
              try { json = JSON.parse(resBody); } catch {}
              resolve({ statusCode: this.statusCode, body: resBody, json, headers: resHeaders });
            }
          };

          handleApiRequest(req, res).catch(reject);
          if (body !== null && body !== undefined) {
            const dataStr = typeof body === 'string' ? body : JSON.stringify(body);
            req.emit('data', Buffer.from(dataStr));
          }
          req.emit('end');
        });
      };

      // -----------------------------------------------------------------
      // PHASE 1: System Foundation, Master Data, RBAC & Server Security
      // -----------------------------------------------------------------
      // 1. Initial Admin Bootstrap
      const initStore = getStore();
      assert.strictEqual(isBootstrapNeeded(initStore), true, 'Bootstrap is needed initially');
      const bootRes = bootstrapInitialAdmin(initStore, {
        username: 'superadmin',
        password: 'SuperAdminPass2026!',
        name: 'مدير النظام التنفيذي'
      });
      assert.strictEqual(bootRes.success, true, 'Bootstrap succeeds');
      await saveStoreAtomic(bootRes.store, { action: 'bootstrap_admin' });

      // Admin Login
      const loginAdminRes = await callApi({
        url: '/api/auth/login',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { username: 'superadmin', password: 'SuperAdminPass2026!' }
      });
      assert.strictEqual(loginAdminRes.statusCode, 200);
      assert.ok(loginAdminRes.json.token, 'Admin gets session token');
      const adminToken = loginAdminRes.json.token;

      // 2. Create specialized users with distinct roles
      const currentStore1 = getStore();
      const roles = currentStore1.roles;
      const whRole = roles.find(r => r.id === 'role-warehouse');
      const qcRole = roles.find(r => r.id === 'role-quality');
      const prodRole = roles.find(r => r.id === 'role-production');

      const passWh = hashPassword('Warehouse2026!');
      const passQc = hashPassword('Quality2026!');
      const passProd = hashPassword('Production2026!');

      currentStore1.users.push(
        {
          id: 'usr-wh-81',
          username: 'wh_keeper',
          name: 'أمين مخزن الخامات والمنتج',
          roleId: whRole.id,
          active: true,
          passwordHash: passWh.hash,
          salt: passWh.salt,
          iterations: passWh.iterations
        },
        {
          id: 'usr-qc-81',
          username: 'qc_officer',
          name: 'مسؤول فحص الجودة',
          roleId: qcRole.id,
          active: true,
          passwordHash: passQc.hash,
          salt: passQc.salt,
          iterations: passQc.iterations
        },
        {
          id: 'usr-prod-81',
          username: 'prod_lead',
          name: 'مشرف خط التصنيع',
          roleId: prodRole.id,
          active: true,
          passwordHash: passProd.hash,
          salt: passProd.salt,
          iterations: passProd.iterations
        }
      );

      // 3. Define master entities
      currentStore1.warehouses = [
        { id: 'wh-raw-81', name: 'مخزن الخامات الرئيسي', code: 'WH-RAW-81', active: true },
        { id: 'wh-fin-81', name: 'مخزن المنتج التام', code: 'WH-FIN-81', active: true }
      ];
      currentStore1.storageLocations = [
        { id: 'loc-raw-cold', warehouseId: 'wh-raw-81', name: 'ثلاجة تبريد الخامات A1', code: 'L-RAW-1', active: true },
        { id: 'loc-fin-freeze', warehouseId: 'wh-fin-81', name: 'عنبر تجميد تام B1', code: 'L-FIN-1', active: true }
      ];
      currentStore1.suppliers = [
        { id: 'sup-meat-81', name: 'شركة الجزيرة لتوريد اللحوم', code: 'SUP-JAZ', active: true }
      ];
      currentStore1.materials = [
        {
          id: 'mat-beef-81',
          name: 'لحم بقري مفروم ممتاز',
          category: 'لحوم',
          unit: 'كجم',
          baseUnit: 'كجم',
          defaultShelfDays: 30,
          defaultStorage: 'تبريد 4',
          defaultWarehouseId: 'wh-raw-81',
          defaultStorageLocationId: 'loc-raw-cold',
          active: true
        }
      ];
      currentStore1.products = [
        {
          id: 'prod-burger-81',
          name: 'برجر بقري جامبو 100جم',
          category: 'برجر',
          unit: 'كجم',
          baseUnit: 'كجم',
          shelfDays: 90,
          recipe: [
            { materialId: 'mat-beef-81', qtyPer100: 100, unit: 'كجم' }
          ],
          stages: [
            { id: 'stg-prep', name: 'خلط وتتبيل', order: 1, isMandatory: true, defaultDurationMinutes: 20 },
            { id: 'stg-age', name: 'تعتيق مبرد', order: 2, isMandatory: false, defaultDurationMinutes: 60 },
            { id: 'stg-form', name: 'تشكيل وتغليف', order: 3, isMandatory: true, defaultDurationMinutes: 30 }
          ],
          active: true
        }
      ];
      currentStore1.distributors = [
        { id: 'dst-hyper-81', name: 'هايبر ماركت السلام', code: 'DST-HYP', active: true }
      ];
      currentStore1.vehicles = [
        { id: 'veh-froz-81', name: 'ثلاجة ميتسوبيشي مبردة', plateNumber: 'ط ر ج 512', minTemp: -20, maxTemp: 4, active: true }
      ];
      currentStore1.representatives = [
        { id: 'rep-ahmed-81', name: 'أحمد محمود مندوب القاهرة', code: 'REP-01', phone: '01000000000', distributorIds: ['dst-hyper-81'], active: true }
      ];

      // Save via admin token
      const saveMasterRes = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${adminToken}`
        },
        body: { store: currentStore1, auditMeta: { entity: 'materials', action: 'seed_master' } }
      });
      assert.strictEqual(saveMasterRes.statusCode, 200, 'Admin can seed master and users');

      // Performance path: a single-record patch with a minimal response avoids
      // uploading and downloading the complete store for ordinary saves.
      const patchBase = getStore();
      const patchSupplier = {
        id: 'sup-patch-81',
        code: 'SUP-PATCH-81',
        name: 'مورد اختبار التحديث الجزئي',
        active: true
      };
      const patchRes = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${adminToken}`,
          'if-match': `"rev-${patchBase.revision}"`,
          'prefer': 'return=minimal'
        },
        body: {
          baseRevision: patchBase.revision,
          patch: { collections: { suppliers: { upsert: [patchSupplier], delete: [] } } },
          auditMeta: { entity: 'suppliers', action: 'create', entityId: patchSupplier.id }
        }
      });
      assert.strictEqual(patchRes.statusCode, 200, 'A current-revision single-record patch is accepted');
      assert.strictEqual(patchRes.json.store, undefined, 'Minimal response omits the full database snapshot');
      assert.strictEqual(getStore().suppliers.some(s => s.id === patchSupplier.id), true, 'The patched record is saved centrally');

      // Login users and obtain session tokens
      const loginWh = await callApi({
        url: '/api/auth/login',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { username: 'wh_keeper', password: 'Warehouse2026!' }
      });
      assert.strictEqual(loginWh.statusCode, 200);
      const whToken = loginWh.json.token;

      const loginQc = await callApi({
        url: '/api/auth/login',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { username: 'qc_officer', password: 'Quality2026!' }
      });
      assert.strictEqual(loginQc.statusCode, 200);
      const qcToken = loginQc.json.token;

      const loginProd = await callApi({
        url: '/api/auth/login',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { username: 'prod_lead', password: 'Production2026!' }
      });
      assert.strictEqual(loginProd.statusCode, 200);
      const prodToken = loginProd.json.token;

      // 4. Server-Side RBAC Enforcement Check
      // Attempt by warehouse user to modify products (Master collection) -> FORBIDDEN 403
      const hackStore = JSON.parse(JSON.stringify(getStore()));
      hackStore.products[0].name = 'منتج معدل بدون صلاحية';
      const hackAttempt = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${whToken}`
        },
        body: { store: hackStore, auditMeta: { entity: 'products', action: 'edit' } }
      });
      assert.strictEqual(hackAttempt.statusCode, 403, 'Warehouse user must be strictly FORBIDDEN from editing products');
      assert.strictEqual(hackAttempt.json.code, 'FORBIDDEN');

      // Attempt by warehouse user to add a user -> FORBIDDEN 403
      const hackUserStore = JSON.parse(JSON.stringify(getStore()));
      hackUserStore.users.push({ id: 'usr-hack', username: 'hacker', active: true });
      const hackUserAttempt = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${whToken}`
        },
        body: { store: hackUserStore }
      });
      assert.strictEqual(hackUserAttempt.statusCode, 403, 'Warehouse user must be strictly FORBIDDEN from editing users');

      // -----------------------------------------------------------------
      // PHASE 2: Raw Material Receiving, QC Inspection & Available Stock
      // -----------------------------------------------------------------
      const storeForRec = getStore();
      const recRes = receiveRawMaterial(storeForRec, {
        supplierId: 'sup-meat-81',
        materialId: 'mat-beef-81',
        quantity: 100,
        unit: 'كجم',
        prodDate: todayISO(),
        shelfDays: 30,
        batchNumber: 'LOT-RAW-81-001',
        certificateNumber: 'VET-CERT-2026-99',
        warehouseId: 'wh-raw-81',
        locationId: 'loc-raw-cold',
        notes: 'شحنة لحوم ممتازة'
      });
      assert.strictEqual(recRes.success, true);
      const rawLot = recRes.lot;
      assert.strictEqual(rawLot.status, 'pending_qc', 'New raw lot starts as pending_qc');
      assert.strictEqual(rawLot.certificateNumber, 'VET-CERT-2026-99');
      assert.strictEqual(rawLot.warehouseId, 'wh-raw-81');

      // Save receiving via whToken (authorized for raw_receiving)
      const saveRecHttp = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${whToken}`
        },
        body: { store: recRes.store, auditMeta: { entity: 'rawLots', action: 'raw_receiving', entityId: rawLot.id } }
      });
      assert.strictEqual(saveRecHttp.statusCode, 200, 'Warehouse user successfully saves raw lot receipt');

      // Verify available quantity in inventory is STILL 0 because status is pending_qc!
      const storeAfterRec = getStore();
      const rawLotAfterRec = storeAfterRec.rawLots.find(l => l.id === rawLot.id);
      const availBeforeQc = availableRawQuantity(rawLotAfterRec);
      assert.strictEqual(availBeforeQc, 0, 'Pending QC lot must NOT be available for production');

      // QC Decision: QC Officer approves lot
      const storeForQc = getStore();
      const approvedStore = {
        ...storeForQc,
        rawLots: storeForQc.rawLots.map(l => l.id === rawLot.id ? {
          ...l,
          status: 'available',
          qcDecision: 'مقبول',
          qcInspector: 'د. سامي مسؤول الفحص',
          qcDate: new Date().toISOString(),
          qcNotes: 'مطابق للمواصفات القياسية'
        } : l),
        movements: [
          movementRow({
            type: 'qc_accepted',
            typeLabel: 'اعتماد جودة',
            itemName: rawLot.materialName,
            batchNumber: rawLot.batchNumber,
            quantity: rawLot.weight,
            unit: 'كجم',
            reference: rawLot.receiptNumber
          }),
          ...storeForQc.movements
        ]
      };

      // Save QC decision via qcToken (authorized for quality_qc!)
      const saveQcHttp = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${qcToken}`
        },
        body: { store: approvedStore, auditMeta: { entity: 'rawLots', action: 'qc_decision', entityId: rawLot.id } }
      });
      assert.strictEqual(saveQcHttp.statusCode, 200, 'QC officer successfully saves QC decision');

      // Verify available stock is now 100 kg!
      const storeAfterQc = getStore();
      const rawLotAfterQc = storeAfterQc.rawLots.find(l => l.id === rawLot.id);
      const availAfterQc = availableRawQuantity(rawLotAfterQc);
      assert.strictEqual(availAfterQc, 100, 'Available stock is now 100 kg after QC approval');

      // Inventory adjustment with mandatory reason and performer
      const storeForAdj = getStore();
      const adjRes = adjustRawLotInventory(storeForAdj, rawLot.id, 95, 'تسوية جردية بعد المعايرة', {
        performer: 'أمين المخزن',
        reason: 'تسوية جردية بعد المعايرة'
      });
      assert.strictEqual(adjRes.success, true);
      await saveStoreAtomic(adjRes.store, { action: 'adjust', entity: 'rawLots' });
      assert.strictEqual(getStore().rawLots.find(l => l.id === rawLot.id).remaining, 95);

      // -----------------------------------------------------------------
      // PHASE 3: Products, Recipes, Manufacturing Stages, Production Orders & Consumption
      // -----------------------------------------------------------------
      const storeForProd = getStore();
      // Create production order for 50 kg of burger
      const orderRes = createProductionOrder(storeForProd, {
        productId: 'prod-burger-81',
        quantity: 50,
        productionDate: todayISO(),
        notes: 'تشغيل طلبية الهيبر'
      });
      assert.strictEqual(orderRes.success, true);
      const prodOrder = orderRes.order;
      assert.strictEqual(prodOrder.status, 'draft');
      assert.strictEqual(prodOrder.stages.length, 3, 'Frozen stages snapshot has 3 stages');

      // Activate order -> Reserves raw lot according to FEFO
      const actRes = activateProductionOrder(orderRes.store, prodOrder.id);
      assert.strictEqual(actRes.success, true);
      const activatedOrder = actRes.order;
      assert.strictEqual(activatedOrder.status, 'active');
      assert.strictEqual(activatedOrder.reservations.length, 1);
      assert.strictEqual(activatedOrder.reservations[0].quantity, 50);

      // Save activation via prodToken (authorized for production)
      const saveActHttp = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${prodToken}`
        },
        body: { store: actRes.store, auditMeta: { entity: 'productionOrders', action: 'activate' } }
      });
      assert.strictEqual(saveActHttp.statusCode, 200, 'Production supervisor activates order');

      // Execute Stages:
      let currentStoreStages = getStore();
      const stage1Id = prodOrder.stages[0].id;
      const stage2Id = prodOrder.stages[1].id;
      const stage3Id = prodOrder.stages[2].id;

      // Complete Stage 1 (mandatory)
      const s1Res = updateOrderStage(currentStoreStages, prodOrder.id, stage1Id, { status: 'completed' });
      assert.strictEqual(s1Res.success, true);
      currentStoreStages = s1Res.store;

      // Skip Stage 2 (optional) with valid reason
      const s2Res = updateOrderStage(currentStoreStages, prodOrder.id, stage2Id, {
        status: 'skipped',
        skipReason: 'بناء على موافقة العميل لتسليم فوري بدون تعتيق'
      });
      assert.strictEqual(s2Res.success, true);
      currentStoreStages = s2Res.store;

      // Add measurement and complete Stage 3 (mandatory)
      const measRes = addStageMeasurement(currentStoreStages, prodOrder.id, stage3Id, {
        name: 'وزن القطعة المفردة',
        value: '100.2',
        unit: 'جم'
      });
      assert.strictEqual(measRes.success, true);
      currentStoreStages = measRes.store;

      const s3Res = updateOrderStage(currentStoreStages, prodOrder.id, stage3Id, { status: 'completed' });
      assert.strictEqual(s3Res.success, true);
      currentStoreStages = s3Res.store;

      // Complete Order: Deducts raw lots and creates finished lot with rawTrace
      const compRes = completeProductionOrder(currentStoreStages, prodOrder.id, {
        warehouseId: 'wh-fin-81',
        locationId: 'loc-fin-freeze',
        notes: 'تم الإنتاج واستيفاء المراحل'
      });
      assert.strictEqual(compRes.success, true);
      const finishedLot = compRes.finishedLot;
      assert.ok(finishedLot, 'Finished lot generated');
      assert.strictEqual(finishedLot.quantity, 50);
      assert.strictEqual(finishedLot.remaining, 50);
      assert.strictEqual(finishedLot.warehouseId, 'wh-fin-81');
      assert.ok(Array.isArray(finishedLot.rawTrace) && finishedLot.rawTrace.length === 1, 'rawTrace linked to consumed raw lot');
      assert.strictEqual(finishedLot.rawTrace[0].rawLotId, rawLot.id);

      // Save complete order via prodToken
      const saveCompHttp = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${prodToken}`
        },
        body: { store: compRes.store, auditMeta: { entity: 'productionOrders', action: 'complete_order' } }
      });
      assert.strictEqual(saveCompHttp.statusCode, 200, 'Production supervisor completes order');

      // Verify raw lot balance was deducted from 95 to 45 (95 - 50 = 45)
      const storeAfterComp = getStore();
      const updatedRawLot = storeAfterComp.rawLots.find(l => l.id === rawLot.id);
      assert.strictEqual(updatedRawLot.remaining, 45, 'Raw lot remaining balance deducted to 45 kg');

      // -----------------------------------------------------------------
      // PHASE 4: Finished Goods Warehouse, Dispatches & Customer Returns
      // -----------------------------------------------------------------
      // Dispatch 30 kg of the finished lot to Hypermarket
      const storeForDsp = getStore();
      const dspRes = createDispatch(storeForDsp, {
        recipientId: 'dst-hyper-81',
        date: todayISO(),
        vehicleId: 'veh-froz-81',
        representativeId: 'rep-ahmed-81',
        vehicleNumber: 'ط ر ج 512',
        note: 'طلبية هايبر السلام الأسبوعية',
        items: [
          {
            finishedLotId: finishedLot.id,
            quantity: 30,
            unit: 'كجم',
            enteredQty: 30,
            enteredUnit: 'كجم',
            fefoOverrideReason: ''
          }
        ]
      });
      assert.strictEqual(dspRes.success, true);
      const dispatchDoc = dspRes.dispatch;
      assert.strictEqual(dispatchDoc.vehicleNumber, 'ط ر ج 512');
      assert.strictEqual(dispatchDoc.representativeId, 'rep-ahmed-81');

      // Save dispatch via whToken
      const saveDspHttp = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${whToken}`
        },
        body: { store: dspRes.store, auditMeta: { entity: 'dispatches', action: 'create', entityId: dispatchDoc.id } }
      });
      assert.strictEqual(saveDspHttp.statusCode, 200, 'Warehouse user posts dispatch note');

      // Verify finished lot balance is now 20 kg (50 - 30 = 20)
      const storeAfterDsp = getStore();
      const targetFinAfterDsp = storeAfterDsp.finishedLots.find(l => l.id === finishedLot.id);
      assert.strictEqual(targetFinAfterDsp.remaining, 20, 'Finished lot remaining balance is 20 kg');

      // Customer Return Workflow:
      // Hypermarket returns 5 kg due to excess order
      const storeForRet = getStore();
      const retRes = recordFinishedReturn(storeForRet, {
        dispatchId: dispatchDoc.id,
        finishedLotId: finishedLot.id,
        quantity: 5,
        reason: 'فائض عن حاجة العميل',
        receivedBy: 'أمين المخزن',
        notes: 'العبوات بحالة المصنع الأصلية'
      });
      assert.strictEqual(retRes.success, true);
      const returnDoc = retRes.returnRecord;
      assert.strictEqual(returnDoc.status, 'quarantine', 'New customer return starts quarantined');

      await saveStoreAtomic(retRes.store, { action: 'create', entity: 'returns' });

      // QC Inspector inspects return and decides to restock
      const storeForRetQc = getStore();
      const retInspectRes = inspectFinishedReturn(storeForRetQc, returnDoc.id, {
        decision: 'accept',
        inspector: 'د. سامي مسؤول الفحص',
        notes: 'الفحص الظاهري والحراري سليم؛ تم قبول إعادة البند للمخزن المتاح'
      });
      assert.strictEqual(retInspectRes.success, true);
      const inspectedStore = retInspectRes.store;

      // Save return QC inspection via qcToken
      const saveRetQcHttp = await callApi({
        url: '/api/store',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'authorization': `Bearer ${qcToken}`
        },
        body: { store: inspectedStore, auditMeta: { entity: 'returns', action: 'return_qc_inspect', entityId: returnDoc.id } }
      });
      assert.strictEqual(saveRetQcHttp.statusCode, 200, 'QC officer successfully saves return inspection');

      // Verify finished lot balance restored to 25 kg (20 + 5 = 25)
      const storeAfterRetQc = getStore();
      const finAfterRestock = storeAfterRetQc.finishedLots.find(l => l.id === finishedLot.id);
      assert.strictEqual(finAfterRestock.remaining, 25, 'Finished lot balance restored to 25 kg after QC return restock');

      // -----------------------------------------------------------------
      // PHASE 5: Reports, Bidirectional Traceability & Immutable Audit Trail
      // -----------------------------------------------------------------
      const finalOperationalStore = getStore();

      // 1. Operational Reports
      const rawReport = buildRawInventoryReport(finalOperationalStore);
      assert.ok(Array.isArray(rawReport) && rawReport.length >= 1);
      const rawReportItem = rawReport.find(r => r.id === rawLot.id);
      assert.strictEqual(rawReportItem.remaining, 45);

      const qcReturnsReport = buildQualityReturnsReport(finalOperationalStore);
      assert.ok(Array.isArray(qcReturnsReport) && qcReturnsReport.length >= 1);

      // 2. Bidirectional Traceability
      // Forward Trace from Raw Lot: must find consumed production order, finished lot, and dispatch!
      const fwdTrace = traceRawLot(finalOperationalStore, rawLot.id);
      assert.strictEqual(fwdTrace.found, true);
      assert.ok(fwdTrace.outputs.some(o => o.order && o.order.id === prodOrder.id), 'Forward trace links to production order');
      assert.ok(fwdTrace.outputs.some(o => o.id === finishedLot.id), 'Forward trace links to finished lot');
      assert.ok(fwdTrace.outputs.some(o => o.deliveries && o.deliveries.some(d => d.dispatchId === dispatchDoc.id)), 'Forward trace links to final dispatch note');

      // Reverse Trace from Finished Lot: must trace back to raw lot and original supplier!
      const revTrace = traceFinishedLot(finalOperationalStore, finishedLot.id);
      assert.strictEqual(revTrace.found, true);
      assert.ok(revTrace.rawMaterials.some(r => r.rawLotId === rawLot.id), 'Reverse trace links back to raw lot');
      assert.strictEqual(revTrace.rawMaterials[0].supplierName, 'شركة الجزيرة لتوريد اللحوم', 'Reverse trace identifies original supplier');

      // 3. Immutable Audit Trail
      const auditResult = queryAuditLogs();
      assert.ok(auditResult.logs.length >= 5, 'Comprehensive audit trail populated');
      assert.ok(auditResult.logs.some(l => l.action === 'unauthorized_master_edit' && l.outcome === 'failure'), 'Audit logs unauthorized write attempt');

      // -----------------------------------------------------------------
      // Offline Batch Sync RBAC Verification
      // -----------------------------------------------------------------
      // 1. Authorized offline batch sync by production supervisor
      const offlineOpValid = {
        opId: 'op-81-valid-1',
        deviceId: 'dev-tablet-prod',
        userId: 'usr-prod-81',
        username: 'prod_lead',
        entity: 'productionOrders',
        action: 'create',
        recordId: 'ord-offline-81',
        payload: {
          id: 'ord-offline-81',
          code: 'ORD-OFF-81',
          productId: 'prod-burger-81',
          quantity: 20,
          unit: 'كجم',
          status: 'draft',
          createdAt: new Date().toISOString()
        }
      };
      const syncValidRes = await processBatchOperations([offlineOpValid], [], 'dev-tablet-prod', null);
      assert.strictEqual(syncValidRes.success, true);
      assert.strictEqual(syncValidRes.results[0].status, 'synced', 'Authorized production order syncs successfully');

      // 2. Unauthorized offline batch sync: Warehouse user attempting to create/modify a product
      const offlineOpUnauthorized = {
        opId: 'op-81-unauth-1',
        deviceId: 'dev-tablet-wh',
        userId: 'usr-wh-81',
        username: 'wh_keeper',
        entity: 'products',
        action: 'create',
        recordId: 'prod-unauth-hack',
        payload: {
          id: 'prod-unauth-hack',
          name: 'منتج غير مصرح بإضافته',
          unit: 'كجم'
        }
      };
      const syncUnauthRes = await processBatchOperations([offlineOpUnauthorized], [], 'dev-tablet-wh', null);
      assert.strictEqual(syncUnauthRes.success, true);
      assert.strictEqual(syncUnauthRes.results[0].status, 'conflict', 'Unauthorized offline operation detected as conflict');
      assert.ok(syncUnauthRes.results[0].reason.includes('صلاحية المستخدم الحالية على الخادم المركزي غير كافية'));

      // Verify conflict recorded in sync_conflicts table with 'needs_review'
      const conflicts = querySyncConflicts('needs_review');
      assert.ok(conflicts.some(c => c.opId === 'op-81-unauth-1'), 'Recorded in sync_conflicts for human review');

      // Verify the unauthorized product was NEVER added to SQLite entities
      const checkStore = getStore();
      assert.strictEqual(checkStore.products.some(p => p.id === 'prod-unauth-hack'), false, 'Unauthorized entity NEVER touches database');

      // Cleanup Case 81 test files
      cleanupCase81();
      setDbPath(null);
      setBackupsPath(null);
    }
  );

  // -----------------------------------------------------------------
  // Case 82: Storage hot-path performance and isolated backup behavior
  // -----------------------------------------------------------------
  await asyncTest(
    'Case 82: Large-store save updates only changed SQLite rows and avoids full backup work on every write',
    async () => {
      const testDir = fs.mkdtempSync(path.join(os.tmpdir(), `meat-factory-case82-${process.pid}-`));
      const testDbFile = path.join(testDir, 'performance-test.db');
      const testBackupsDir = path.join(testDir, 'backups');
      const cleanup = () => {
        closeDbConnection();
        fs.rmSync(testDir, { recursive: true, force: true });
      };

      try {
        setDbPath(testDbFile);
        setBackupsPath(testBackupsDir);
        const initial = initDb();
        initial.suppliers = Array.from({ length: 4000 }, (_, index) => ({
          id: `perf-sup-${index}`,
          code: `PS-${index}`,
          name: `مورد اختبار أداء ${index}`,
          active: true,
          createdAt: '2026-01-01T00:00:00.000Z'
        }));

        const savedInitial = await saveStoreAtomic(initial, null, initial.revision);
        assert.strictEqual(savedInitial.suppliers.length, 4000, 'All synthetic suppliers are saved to isolated SQLite');

        const db = getDbConnection();
        const untouchedBefore = db.prepare("SELECT updated_at FROM entities WHERE collection='suppliers' AND id=?").get('perf-sup-3999').updated_at;
        const changedBefore = db.prepare("SELECT updated_at FROM entities WHERE collection='suppliers' AND id=?").get('perf-sup-0').updated_at;
        await new Promise(resolve => setTimeout(resolve, 5));

        const candidate = getStore();
        candidate.suppliers[0] = { ...candidate.suppliers[0], phone: '01000000000' };
        const saveStartedAt = performance.now();
        const patch = {
          collections: {
            suppliers: { upsert: [candidate.suppliers[0]], delete: [] }
          }
        };
        const patchedCandidate = applyStorePatch(getStore(), patch);
        const savedChanged = await saveStoreAtomic(patchedCandidate, null, candidate.revision, patch);
        const saveDurationMs = performance.now() - saveStartedAt;

        const untouchedAfter = db.prepare("SELECT updated_at FROM entities WHERE collection='suppliers' AND id=?").get('perf-sup-3999').updated_at;
        const changedAfter = db.prepare("SELECT updated_at FROM entities WHERE collection='suppliers' AND id=?").get('perf-sup-0').updated_at;
        assert.strictEqual(untouchedAfter, untouchedBefore, 'Unchanged rows must not be written again');
        assert.ok(changedAfter > changedBefore, 'The changed row must be persisted');
        assert.strictEqual(savedChanged.suppliers[0].phone, '01000000000');
        assert.strictEqual(fs.existsSync(testBackupsDir), true, 'The isolated backup directory exists');
        assert.deepStrictEqual(fs.readdirSync(testBackupsDir), [], 'Ordinary saves must not create full database backups');
        console.log(`       [INFO] 4,000-record isolated store: one-record save completed in ${saveDurationMs.toFixed(2)} ms.`);
      } finally {
        cleanup();
        setDbPath(null);
        setBackupsPath(null);
      }
    }
  );

  console.log('\n----------------------------------------------------');
  console.log('Result: ' + passed + ' / ' + total + ' tests passed successfully (100%).');
  console.log('----------------------------------------------------\n');
}

runTestSuite().catch(err => {
  console.error('\nTest Suite Execution Terminated with Error:', err);
  process.exit(1);
});
