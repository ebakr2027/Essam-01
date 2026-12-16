import React from 'react'
import {
  Button,
  ConversionEditor,
  Field,
  Input,
  Modal,
  Select
} from '../../components.jsx'
import {
  canModifyItemUnitOrConversions
} from '../../operations.js'
import {
  PERMISSIONS
} from '../../storageAdapter.js'
import {
  FACTORY_RESET_GROUPS,
  FACTORY_RESET_COLLECTION_LABELS
} from './factoryResetConfig.js'

/**
 * SettingsModals
 * All modal dialogs of the Settings page, extracted from the parent so the
 * page component stays readable. Every binding it needs is passed explicitly
 * through props — there is no hidden shared state.
 */
export default function SettingsModals({
  db,
  actionError,
  activeActionTab,
  allUnits,
  applyMerge,
  applyReplace,
  confirmReplaceChecked,
  decryptError,
  decryptPassword,
  deleteTarget,
  editingMaterial,
  editingRecipient,
  editingRepresentative,
  editingRole,
  editingStorageLocation,
  editingSupplier,
  editingUser,
  editingVehicle,
  editingWarehouse,
  executeDeleteTarget,
  executeFactoryResetSelection,
  exportConfirmPassword,
  exportError,
  exportPassword,
  factoryResetConfirmation,
  factoryResetError,
  factoryResetPassword,
  factoryResetPreview,
  factoryResetSelection,
  handleDecryptAndProceed,
  handleEncryptedExport,
  handleProceedLegacyPlaintext,
  handleSaveEditDistributor,
  handleSaveEditMaterial,
  handleSaveEditRepresentative,
  handleSaveEditRole,
  handleSaveEditStorageLocation,
  handleSaveEditSupplier,
  handleSaveEditUser,
  handleSaveEditVehicle,
  handleSaveEditWarehouse,
  id,
  importedData,
  isApplying,
  isDecrypting,
  isDeleting,
  isExporting,
  isFactoryResetLoading,
  mergeAnalysis,
  mergeStats,
  name,
  previewFactoryResetSelection,
  setActiveActionTab,
  setConfirmReplaceChecked,
  setDecryptPassword,
  setDeleteTarget,
  setEditingMaterial,
  setEditingRecipient,
  setEditingRepresentative,
  setEditingRole,
  setEditingStorageLocation,
  setEditingSupplier,
  setEditingUser,
  setEditingVehicle,
  setEditingWarehouse,
  setExportConfirmPassword,
  setExportPassword,
  setFactoryResetConfirmation,
  setFactoryResetError,
  setFactoryResetPassword,
  setFactoryResetPreview,
  setShowActionModal,
  setShowDecryptModal,
  setShowExportModal,
  setShowFactoryResetMasterChoices,
  setShowFactoryResetModal,
  setShowFactoryResetReportChoices,
  setShowLegacyWarningModal,
  setShowResultModal,
  showActionModal,
  showDecryptModal,
  showDecryptPass,
  showExportModal,
  showExportPass,
  showFactoryResetMasterChoices,
  showFactoryResetModal,
  showFactoryResetReportChoices,
  showLegacyWarningModal,
  showResultModal,
  toggleFactoryResetGroup,
  toggleFactoryResetOption
}) {
  return (
    <>
      {/* -------------------- MODALS -------------------- */}

      {/* 1. EXPORT MODAL */}
      {showExportModal && (
        <div className="pwa-modal-backdrop no-print" onClick={() => !isExporting && setShowExportModal(false)}>
          <div className="pwa-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="export-title">
            <div className="pwa-modal-header">
              <h3 id="export-title">🔒 تصدير نسخة احتياطية مشفّرة</h3>
              <button className="pwa-modal-close" onClick={() => !isExporting && setShowExportModal(false)} aria-label="إغلاق">×</button>
            </div>
            <form onSubmit={handleEncryptedExport}>
              <div className="pwa-modal-body">
                <div className="backup-alert backup-alert-warning">
                  <span className="backup-alert-symbol">⚠️</span>
                  <div>
                    <b>تنبيه هام حول التشفير وعبارة المرور:</b>
                    <div>
                      سيتم تشفير ملف النسخة بالكامل عبر خوارزمية <b>AES-256-GCM</b> مع <b>PBKDF2 (250,000 تكرار مع SHA-256)</b>.
                      عبارة المرور لا تُحفظ بأي شكل. إذا نسيتها، <b>فلن يمكن استعادة أو فتح محتويات هذا الملف نهائياً</b>.
                    </div>
                  </div>
                </div>
                {exportError && <div className="backup-alert backup-alert-danger">{exportError}</div>}
                <Field label="عبارة المرور (10 أحرف فأكثر)" required>
                  <Input type={showExportPass ? 'text' : 'password'} value={exportPassword} onChange={e => setExportPassword(e.target.value)} placeholder="أدخل عبارة مرور قوية" autoFocus />
                </Field>
                <Field label="تأكيد عبارة المرور" required>
                  <Input type={showExportPass ? 'text' : 'password'} value={exportConfirmPassword} onChange={e => setExportConfirmPassword(e.target.value)} placeholder="أعد إدخال عبارة المرور" />
                </Field>
              </div>
              <div className="pwa-modal-footer">
                <Button variant="outline" type="button" onClick={() => setShowExportModal(false)} disabled={isExporting}>إلغاء</Button>
                <Button variant="primary" type="submit" disabled={isExporting}>{isExporting ? 'جارٍ التشفير...' : '🔒 تشفير وتنزيل'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2. DECRYPT IMPORT MODAL */}
      {showDecryptModal && (
        <div className="pwa-modal-backdrop no-print" onClick={() => !isDecrypting && setShowDecryptModal(false)}>
          <div className="pwa-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="pwa-modal-header">
              <h3>🔓 فك تشفير النسخة الاحتياطية</h3>
              <button className="pwa-modal-close" onClick={() => !isDecrypting && setShowDecryptModal(false)}>×</button>
            </div>
            <form onSubmit={handleDecryptAndProceed}>
              <div className="pwa-modal-body">
                {decryptError && <div className="backup-alert backup-alert-danger">{decryptError}</div>}
                <Field label="عبارة المرور لفك التشفير" required>
                  <Input type={showDecryptPass ? 'text' : 'password'} value={decryptPassword} onChange={e => setDecryptPassword(e.target.value)} placeholder="أدخل عبارة المرور" autoFocus />
                </Field>
              </div>
              <div className="pwa-modal-footer">
                <Button variant="outline" type="button" onClick={() => setShowDecryptModal(false)} disabled={isDecrypting}>إلغاء</Button>
                <Button variant="primary" type="submit" disabled={isDecrypting}>{isDecrypting ? 'جارٍ فك التشفير...' : '🔓 فك التشفير ومتابعة'}</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. LEGACY PLAINTEXT WARNING MODAL */}
      {showLegacyWarningModal && (
        <div className="pwa-modal-backdrop no-print" onClick={() => setShowLegacyWarningModal(false)}>
          <div className="pwa-modal" onClick={e => e.stopPropagation()} role="dialog">
            <div className="pwa-modal-header">
              <h3>⚠️ تنبيه: ملف غير مشفر</h3>
              <button className="pwa-modal-close" onClick={() => setShowLegacyWarningModal(false)}>×</button>
            </div>
            <div className="pwa-modal-body">
              <p>الملف المحدد عبارة عن نسخة غير مشفرة (Plaintext JSON). سيتم فحص المخطط وسلامة المراجع قبل المتابعة.</p>
            </div>
            <div className="pwa-modal-footer">
              <Button variant="outline" type="button" onClick={() => setShowLegacyWarningModal(false)}>إلغاء</Button>
              <Button variant="primary" type="button" onClick={handleProceedLegacyPlaintext}>متابعة الاستيراد</Button>
            </div>
          </div>
        </div>
      )}

      {/* 4. ACTION (MERGE / REPLACE) MODAL */}
      {showActionModal && importedData && (
        <Modal
          isOpen={true}
          onClose={() => !isApplying && setShowActionModal(false)}
          title="معاينة وخيارات تطبيق النسخة المستوردة"
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setShowActionModal(false)} disabled={isApplying}>إلغاء</Button>
              {activeActionTab === 'merge' ? (
                <Button variant="primary" type="button" onClick={applyMerge} disabled={isApplying}>
                  {isApplying ? 'جارٍ الدمج...' : 'تأكيد دمج البيانات'}
                </Button>
              ) : (
                <Button variant="danger" type="button" onClick={applyReplace} disabled={isApplying || !confirmReplaceChecked}>
                  {isApplying ? 'جارٍ الاستبدال...' : 'تأكيد استبدال البيانات بالكامل'}
                </Button>
              )}
            </>
          }
        >
          <div>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
              <button
                type="button"
                onClick={() => setActiveActionTab('merge')}
                style={{ padding: '6px 14px', borderRadius: 6, border: 'none', background: activeActionTab === 'merge' ? '#0f172a' : '#f1f5f9', color: activeActionTab === 'merge' ? '#fff' : '#475569', fontWeight: 'bold', cursor: 'pointer' }}
              >
                🔀 دمج ذكي مع البيانات الحالية
              </button>
              <button
                type="button"
                onClick={() => setActiveActionTab('replace')}
                style={{ padding: '6px 14px', borderRadius: 6, border: 'none', background: activeActionTab === 'replace' ? '#b91c1c' : '#f1f5f9', color: activeActionTab === 'replace' ? '#fff' : '#475569', fontWeight: 'bold', cursor: 'pointer' }}
              >
                ⚠️ استبدال كامل للبيانات
              </button>
            </div>

            {actionError && <div className="backup-alert backup-alert-danger" style={{ marginBottom: '12px' }}>{actionError}</div>}

            {activeActionTab === 'merge' && mergeAnalysis && (
              <div>
                <p>سيتم دمج السجلات الجديدة وحل أي تعارضات مع الاحتفاظ بإعدادات الجهاز الحالية.</p>
                <div style={{ background: '#f8fafc', padding: '10px 14px', borderRadius: 6, fontSize: '13px' }}>
                  <div>• سجلات جديدة للإضافة: <b>{mergeAnalysis.newRecordsCount}</b></div>
                  <div>• سجلات مطابقة تماماً: <b>{mergeAnalysis.identicalRecordsCount}</b></div>
                  <div>• سجلات متعارضة: <b>{mergeAnalysis.conflictsList.length}</b></div>
                </div>
              </div>
            )}

            {activeActionTab === 'replace' && (
              <div>
                <div className="backup-alert backup-alert-danger" style={{ marginBottom: '12px' }}>
                  <b>تحذير شديد:</b> سيتم مسح جميع البيانات الحالية على هذا الجهاز واستبدالها بالكامل ببيانات الملف المستورد.
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', marginTop: '12px' }}>
                  <input type="checkbox" checked={confirmReplaceChecked} onChange={e => setConfirmReplaceChecked(e.target.checked)} />
                  <b>أوافق على استبدال بيانات المصنع الحالية بالكامل وفقدان أي تعديلات غير موجودة بالنسخة.</b>
                </label>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* 5. MERGE STATS RESULT MODAL */}
      {showResultModal && mergeStats && (
        <Modal
          isOpen={true}
          onClose={() => setShowResultModal(false)}
          title="تم تطبيق الدمج بنجاح"
          footer={<Button variant="primary" type="button" onClick={() => setShowResultModal(false)}>إغلاق</Button>}
        >
          <div style={{ fontSize: '13px' }}>
            <div className="backup-alert backup-alert-success" style={{ marginBottom: '12px' }}>
              ✓ اكتمل دمج وحفظ بيانات النسخة الاحتياطية بنجاح داخل التخزين المحلي.
            </div>
            <div>• تم استيراد <b>{mergeStats.addedCount}</b> سجل جديد.</div>
            <div>• تم الاحتفاظ بـ <b>{mergeStats.keptCount}</b> سجل حالي.</div>
          </div>
        </Modal>
      )}

      {/* -------------------- EDIT ENTITY MODALS -------------------- */}

      {/* Edit Supplier */}
      {editingSupplier && (
        <Modal
          isOpen={true}
          onClose={() => setEditingSupplier(null)}
          title={'تعديل بيانات المورد: ' + editingSupplier.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingSupplier(null)}>إلغاء</Button>
              <Button type="submit" form="edit-supplier-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-supplier-form" onSubmit={handleSaveEditSupplier}>
            <Field label="اسم المورد" required><Input value={editingSupplier.name} onChange={e => setEditingSupplier({ ...editingSupplier, name: e.target.value })} required /></Field>
            <div className="two-fields">
              <Field label="كود المورد"><Input value={editingSupplier.code || ''} onChange={e => setEditingSupplier({ ...editingSupplier, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
              <Field label="مسؤول التواصل"><Input value={editingSupplier.contactPerson || ''} onChange={e => setEditingSupplier({ ...editingSupplier, contactPerson: e.target.value })} /></Field>
            </div>
            <div className="two-fields">
              <Field label="الهاتف"><Input value={editingSupplier.phone || ''} onChange={e => setEditingSupplier({ ...editingSupplier, phone: e.target.value })} /></Field>
              <Field label="البريد الإلكتروني"><Input value={editingSupplier.email || ''} onChange={e => setEditingSupplier({ ...editingSupplier, email: e.target.value })} /></Field>
            </div>
            <div className="two-fields">
              <Field label="العنوان"><Input value={editingSupplier.address || ''} onChange={e => setEditingSupplier({ ...editingSupplier, address: e.target.value })} /></Field>
              <Field label="الرقم الضريبي"><Input value={editingSupplier.taxNumber || ''} onChange={e => setEditingSupplier({ ...editingSupplier, taxNumber: e.target.value })} /></Field>
            </div>
          </form>
        </Modal>
      )}

      {/* Edit Material */}
      {editingMaterial && (
        <Modal
          isOpen={true}
          onClose={() => setEditingMaterial(null)}
          title={'تعديل بطاقة الخامة: ' + editingMaterial.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingMaterial(null)}>إلغاء</Button>
              <Button type="submit" form="edit-material-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-material-form" onSubmit={handleSaveEditMaterial}>
            <Field label="اسم الخامة" required><Input value={editingMaterial.name} onChange={e => setEditingMaterial({ ...editingMaterial, name: e.target.value })} required /></Field>
            <div className="two-fields">
              <Field label="كود الخامة"><Input value={editingMaterial.code || ''} onChange={e => setEditingMaterial({ ...editingMaterial, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
              <Field label="التصنيف"><Input value={editingMaterial.category || ''} onChange={e => setEditingMaterial({ ...editingMaterial, category: e.target.value })} /></Field>
            </div>
            <div className="two-fields">
              <Field label="وحدة القياس الأساسية">
                <Select value={editingMaterial.unit || 'كجم'} onChange={e => setEditingMaterial({ ...editingMaterial, unit: e.target.value })} disabled={!canModifyItemUnitOrConversions(db, 'materials', editingMaterial.id, '___PROBE___').allowed}>
                  {allUnits.map(u => <option key={u.id} value={u.id}>{u.name} ({u.id})</option>)}
                </Select>
              </Field>
              <Field label="صلاحية افتراضية (يوم)" required>
                <Input type="number" min="1" value={editingMaterial.defaultShelfDays} onChange={e => setEditingMaterial({ ...editingMaterial, defaultShelfDays: Number(e.target.value) })} required />
              </Field>
            </div>
            <div className="two-fields">
              <Field label="المخزن الافتراضي">
                <Select value={editingMaterial.defaultWarehouseId || ''} onChange={e => setEditingMaterial({ ...editingMaterial, defaultWarehouseId: e.target.value, defaultStorageLocationId: '' })}>
                  <option value="">بدون مخزن افتراضي</option>
                  {(db.warehouses || []).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </Select>
              </Field>
              <Field label="موقع التخزين الافتراضي">
                <Select value={editingMaterial.defaultStorageLocationId || ''} onChange={e => setEditingMaterial({ ...editingMaterial, defaultStorageLocationId: e.target.value })}>
                  <option value="">بدون موقع افتراضي</option>
                  {(db.storageLocations || []).filter(l => !editingMaterial.defaultWarehouseId || l.warehouseId === editingMaterial.defaultWarehouseId).map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <ConversionEditor
              conversions={editingMaterial.conversions || []}
              onChange={newConvs => setEditingMaterial({ ...editingMaterial, conversions: newConvs })}
              allUnits={allUnits}
              baseUnit={editingMaterial.unit || 'كجم'}
              lockedConversions={!canModifyItemUnitOrConversions(db, 'materials', editingMaterial.id, '___PROBE___').allowed ? (db.materials.find(m => m.id === editingMaterial.id)?.conversions || []) : []}
            />
          </form>
        </Modal>
      )}

      {/* Edit Distributor */}
      {editingRecipient && (
        <Modal
          isOpen={true}
          onClose={() => setEditingRecipient(null)}
          title={'تعديل جهة التوزيع: ' + editingRecipient.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingRecipient(null)}>إلغاء</Button>
              <Button type="submit" form="edit-distributor-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-distributor-form" onSubmit={handleSaveEditDistributor}>
            <Field label="اسم الجهة" required><Input value={editingRecipient.name} onChange={e => setEditingRecipient({ ...editingRecipient, name: e.target.value })} required /></Field>
            <div className="two-fields">
              <Field label="كود الجهة"><Input value={editingRecipient.code || ''} onChange={e => setEditingRecipient({ ...editingRecipient, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
              <Field label="نوع الجهة">
                <Select value={editingRecipient.kind || 'موزع'} onChange={e => setEditingRecipient({ ...editingRecipient, kind: e.target.value })}>
                  <option>موزع</option><option>عميل تجزئة</option><option>فرع داخلي</option>
                </Select>
              </Field>
            </div>
            <div className="two-fields">
              <Field label="مسؤول التواصل"><Input value={editingRecipient.contactPerson || ''} onChange={e => setEditingRecipient({ ...editingRecipient, contactPerson: e.target.value })} /></Field>
              <Field label="الهاتف"><Input value={editingRecipient.phone || ''} onChange={e => setEditingRecipient({ ...editingRecipient, phone: e.target.value })} /></Field>
            </div>
            <Field label="العنوان"><Input value={editingRecipient.address || ''} onChange={e => setEditingRecipient({ ...editingRecipient, address: e.target.value })} /></Field>
          </form>
        </Modal>
      )}

      {/* Edit Warehouse */}
      {editingWarehouse && (
        <Modal
          isOpen={true}
          onClose={() => setEditingWarehouse(null)}
          title={'تعديل بيانات المخزن: ' + editingWarehouse.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingWarehouse(null)}>إلغاء</Button>
              <Button type="submit" form="edit-warehouse-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-warehouse-form" onSubmit={handleSaveEditWarehouse}>
            <Field label="اسم المخزن" required><Input value={editingWarehouse.name} onChange={e => setEditingWarehouse({ ...editingWarehouse, name: e.target.value })} required /></Field>
            <div className="two-fields">
              <Field label="كود المخزن"><Input value={editingWarehouse.code || ''} onChange={e => setEditingWarehouse({ ...editingWarehouse, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
              <Field label="تصنيف المخزن">
                <Select value={editingWarehouse.category || 'عام'} onChange={e => setEditingWarehouse({ ...editingWarehouse, category: e.target.value })}>
                  <option value="خامات">خامات</option>
                  <option value="منتج نهائي">منتج نهائي</option>
                  <option value="حجر صحي/مرتجعات">حجر صحي / مرتجعات</option>
                  <option value="عام">عام</option>
                </Select>
              </Field>
            </div>
            <Field label="ملاحظات"><Input value={editingWarehouse.notes || ''} onChange={e => setEditingWarehouse({ ...editingWarehouse, notes: e.target.value })} /></Field>
          </form>
        </Modal>
      )}

      {/* Edit Storage Location */}
      {editingStorageLocation && (
        <Modal
          isOpen={true}
          onClose={() => setEditingStorageLocation(null)}
          title={'تعديل موقع التخزين: ' + editingStorageLocation.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingStorageLocation(null)}>إلغاء</Button>
              <Button type="submit" form="edit-storage-location-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-storage-location-form" onSubmit={handleSaveEditStorageLocation}>
            <Field label="المخزن التابع له" required>
              <Select value={editingStorageLocation.warehouseId} onChange={e => setEditingStorageLocation({ ...editingStorageLocation, warehouseId: e.target.value })}>
                {(db.warehouses || []).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
            <div className="two-fields">
              <Field label="اسم الموقع" required><Input value={editingStorageLocation.name} onChange={e => setEditingStorageLocation({ ...editingStorageLocation, name: e.target.value })} required /></Field>
              <Field label="كود الموقع"><Input value={editingStorageLocation.code || ''} onChange={e => setEditingStorageLocation({ ...editingStorageLocation, code: e.target.value })} placeholder="اختياري (فريد بالمخزن)" /></Field>
            </div>
            <Field label="نوع التخزين">
              <Select value={editingStorageLocation.storageType || 'مبرد'} onChange={e => setEditingStorageLocation({ ...editingStorageLocation, storageType: e.target.value })}>
                <option value="مبرد">مبرد (0-4°م)</option>
                <option value="مجمد">مجمد (-18°م)</option>
                <option value="جاف">جاف معتدل</option>
                <option value="مخصص">نوع مخصص</option>
              </Select>
            </Field>
            <div className="two-fields">
              <Field label="الحد الأدنى للحرارة (°م)"><Input type="number" step="0.5" value={editingStorageLocation.tempMin ?? ''} onChange={e => setEditingStorageLocation({ ...editingStorageLocation, tempMin: e.target.value })} /></Field>
              <Field label="الحد الأقصى للحرارة (°م)"><Input type="number" step="0.5" value={editingStorageLocation.tempMax ?? ''} onChange={e => setEditingStorageLocation({ ...editingStorageLocation, tempMax: e.target.value })} /></Field>
            </div>
            <Field label="ملاحظات"><Input value={editingStorageLocation.notes || ''} onChange={e => setEditingStorageLocation({ ...editingStorageLocation, notes: e.target.value })} /></Field>
          </form>
        </Modal>
      )}

      {/* Edit Vehicle */}
      {editingVehicle && (
        <Modal
          isOpen={true}
          onClose={() => setEditingVehicle(null)}
          title={'تعديل بيانات المركبة: ' + editingVehicle.plateNumber}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingVehicle(null)}>إلغاء</Button>
              <Button type="submit" form="edit-vehicle-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-vehicle-form" onSubmit={handleSaveEditVehicle}>
            <div className="two-fields">
              <Field label="رقم اللوحة / المركبة" required><Input value={editingVehicle.plateNumber} onChange={e => setEditingVehicle({ ...editingVehicle, plateNumber: e.target.value })} required /></Field>
              <Field label="نوع المركبة"><Input value={editingVehicle.type || ''} onChange={e => setEditingVehicle({ ...editingVehicle, type: e.target.value })} /></Field>
            </div>
            <div className="two-fields">
              <Field label="الحمولة / السعة"><Input value={editingVehicle.capacity || ''} onChange={e => setEditingVehicle({ ...editingVehicle, capacity: e.target.value })} /></Field>
              <Field label="تجهيز التبريد">
                <Select value={editingVehicle.isRefrigerated ? 'true' : 'false'} onChange={e => setEditingVehicle({ ...editingVehicle, isRefrigerated: e.target.value === 'true' })}>
                  <option value="false">غير مبردة (نقل جاف)</option>
                  <option value="true">مجهزة بوحدة تبريد / تجميد</option>
                </Select>
              </Field>
            </div>
            {editingVehicle.isRefrigerated && (
              <div className="two-fields">
                <Field label="أدنى حرارة تبريد (°م)"><Input type="number" step="0.5" value={editingVehicle.tempMin ?? ''} onChange={e => setEditingVehicle({ ...editingVehicle, tempMin: e.target.value })} /></Field>
                <Field label="أقصى حرارة تبريد (°م)"><Input type="number" step="0.5" value={editingVehicle.tempMax ?? ''} onChange={e => setEditingVehicle({ ...editingVehicle, tempMax: e.target.value })} /></Field>
              </div>
            )}
            <Field label="ملاحظات"><Input value={editingVehicle.notes || ''} onChange={e => setEditingVehicle({ ...editingVehicle, notes: e.target.value })} /></Field>
          </form>
        </Modal>
      )}

      {/* Edit Representative */}
      {editingRepresentative && (
        <Modal
          isOpen={true}
          onClose={() => setEditingRepresentative(null)}
          title={'تعديل بيانات المندوب: ' + editingRepresentative.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingRepresentative(null)}>إلغاء</Button>
              <Button type="submit" form="edit-representative-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-representative-form" onSubmit={handleSaveEditRepresentative}>
            <Field label="اسم المندوب" required><Input value={editingRepresentative.name} onChange={e => setEditingRepresentative({ ...editingRepresentative, name: e.target.value })} required /></Field>
            <div className="two-fields">
              <Field label="كود المندوب"><Input value={editingRepresentative.code || ''} onChange={e => setEditingRepresentative({ ...editingRepresentative, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
              <Field label="رقم الهاتف"><Input value={editingRepresentative.phone || ''} onChange={e => setEditingRepresentative({ ...editingRepresentative, phone: e.target.value })} /></Field>
            </div>
            <Field label="ملاحظات"><Input value={editingRepresentative.notes || ''} onChange={e => setEditingRepresentative({ ...editingRepresentative, notes: e.target.value })} /></Field>
          </form>
        </Modal>
      )}

      {/* Edit Role */}
      {editingRole && (
        <Modal
          isOpen={true}
          onClose={() => setEditingRole(null)}
          title={'تعديل الدور وصلاحيات النظام: ' + editingRole.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingRole(null)}>إلغاء</Button>
              <Button type="submit" form="edit-role-form">حفظ التعديلات والصلاحيات</Button>
            </>
          }
        >
          <form id="edit-role-form" onSubmit={handleSaveEditRole}>
            <Field label="اسم الدور الوظيفي" required><Input value={editingRole.name} onChange={e => setEditingRole({ ...editingRole, name: e.target.value })} required /></Field>
            <Field label="الوصف"><Input value={editingRole.description || ''} onChange={e => setEditingRole({ ...editingRole, description: e.target.value })} /></Field>
            
            <Field label="صلاحيات الدور المسموح بها في النظام">
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '8px',
                padding: '12px',
                background: '#f8fafc',
                borderRadius: '6px',
                border: '1px solid #e2e8f0',
                marginTop: '4px'
              }}>
                {Object.entries(PERMISSIONS).map(([permKey, permDef]) => {
                  const isChecked = (editingRole.permissions || []).includes(permKey)
                  const isAdminManageUsers = editingRole.id === 'role-admin' && (permKey === 'manage_users' || permKey === 'read')
                  return (
                    <label key={permKey} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: isAdminManageUsers ? 'not-allowed' : 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={isAdminManageUsers}
                        onChange={e => {
                          const cur = new Set(editingRole.permissions || [])
                          if (e.target.checked) cur.add(permKey)
                          else cur.delete(permKey)
                          setEditingRole({ ...editingRole, permissions: Array.from(cur) })
                        }}
                      />
                      <span>{permDef.label}</span>
                    </label>
                  )
                })}
              </div>
            </Field>
          </form>
        </Modal>
      )}

      {/* Edit User */}
      {editingUser && (
        <Modal
          isOpen={true}
          onClose={() => setEditingUser(null)}
          title={'تعديل بيانات المستخدم: ' + editingUser.name}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setEditingUser(null)}>إلغاء</Button>
              <Button type="submit" form="edit-user-form">حفظ التعديلات</Button>
            </>
          }
        >
          <form id="edit-user-form" onSubmit={handleSaveEditUser}>
            <div className="two-fields">
              <Field label="اسم المستخدم للدخول (Username)">
                <Input value={editingUser.username || ''} onChange={e => setEditingUser({ ...editingUser, username: e.target.value })} placeholder="اسم الدخول" />
              </Field>
              <Field label="اسم العرض للمستخدم" required>
                <Input value={editingUser.name} onChange={e => setEditingUser({ ...editingUser, name: e.target.value })} required />
              </Field>
            </div>
            <div className="two-fields">
              <Field label="المسمى الوظيفي">
                <Input value={editingUser.title || ''} onChange={e => setEditingUser({ ...editingUser, title: e.target.value })} />
              </Field>
              <Field label="الدور الوظيفي">
                <Select value={editingUser.roleId || ''} onChange={e => setEditingUser({ ...editingUser, roleId: e.target.value })}>
                  <option value="">بدون دور محدد</option>
                  {(db.roles || []).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </Select>
              </Field>
            </div>
            <div className="two-fields">
              <Field label="تعيين كلمة مرور جديدة (اتركها فارغة للإبقاء على الحالية)">
                <Input
                  type="password"
                  value={editingUser.password || ''}
                  onChange={e => setEditingUser({ ...editingUser, password: e.target.value })}
                  placeholder="8 خانات على الأقل للتغيير"
                />
              </Field>
              <Field label="بيانات التواصل">
                <Input value={editingUser.contact || ''} onChange={e => setEditingUser({ ...editingUser, contact: e.target.value })} placeholder="هاتف أو بريد" />
              </Field>
            </div>
          </form>
        </Modal>
      )}

      {/* Factory Reset: granular selection, impact preview, and explicit confirmation */}
      {showFactoryResetModal && (
        <Modal
          isOpen={true}
          wide
          onClose={() => !isFactoryResetLoading && setShowFactoryResetModal(false)}
          title="إعادة ضبط المصنع"
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setShowFactoryResetModal(false)} disabled={isFactoryResetLoading}>إلغاء</Button>
              {!factoryResetPreview ? (
                <Button variant="primary" type="button" onClick={previewFactoryResetSelection}
                  disabled={isFactoryResetLoading || !Object.values(factoryResetSelection).some(Boolean)}>
                  {isFactoryResetLoading ? 'جارٍ تجهيز المعاينة...' : 'معاينة ما سيتم حذفه'}
                </Button>
              ) : (
                <Button variant="danger" type="button" onClick={executeFactoryResetSelection}
                  disabled={isFactoryResetLoading || !factoryResetPassword || factoryResetConfirmation !== 'إعادة ضبط المصنع'}>
                  {isFactoryResetLoading ? 'جارٍ الحذف...' : 'تأكيد الحذف وإعادة الضبط'}
                </Button>
              )}
            </>
          }
        >
          <div className="backup-alert backup-alert-danger">
            <span className="backup-alert-symbol">⚠️</span>
            <div><b>الاختيارات قد تشمل بيانات تشغيلية مرتبطة.</b><div>راجع قائمة التأثيرات بعد المعاينة. ستنتهي جلسات الدخول على جميع الأجهزة بعد التنفيذ.</div></div>
          </div>

          {!factoryResetPreview && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
            <Button variant={showFactoryResetMasterChoices ? 'primary' : 'outline'} type="button" onClick={() => setShowFactoryResetMasterChoices(value => !value)}>
              {showFactoryResetMasterChoices ? '▾' : '▸'} البيانات الأساسية
            </Button>
            <Button variant={showFactoryResetReportChoices ? 'primary' : 'outline'} type="button" onClick={() => setShowFactoryResetReportChoices(value => !value)}>
              {showFactoryResetReportChoices ? '▾' : '▸'} التقارير والسجلات التشغيلية
            </Button>
          </div>}

          {!factoryResetPreview && FACTORY_RESET_GROUPS.filter(group =>
            group.title === 'البيانات الأساسية' ? showFactoryResetMasterChoices : showFactoryResetReportChoices
          ).map(group => (
            <section key={group.title} style={{ border: '1px solid #e8dfe1', borderRadius: '10px', padding: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '8px' }}>
                <div>
                  <h4 style={{ margin: 0, color: '#491722' }}>{group.title}</h4>
                  <small style={{ color: '#625b5d' }}>{group.description}</small>
                </div>
                <Button variant="outline" type="button" onClick={() => toggleFactoryResetGroup(group)}>
                  {group.options.every(option => factoryResetSelection[option.key]) ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
                </Button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '8px' }}>
                {group.options.map(option => (
                  <label key={option.key} style={{ display: 'flex', alignItems: 'flex-start', gap: '9px', padding: '10px', border: '1px solid #eee7e8', borderRadius: '8px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={Boolean(factoryResetSelection[option.key])} onChange={() => toggleFactoryResetOption(option.key)} style={{ marginTop: '4px' }} />
                    <span><b>{option.label}</b><small style={{ display: 'block', color: '#625b5d', lineHeight: 1.6 }}>{option.description}</small></span>
                  </label>
                ))}
              </div>
            </section>
          ))}

          {factoryResetPreview && (
            <>
              <div className="backup-alert backup-alert-warning">
                <span className="backup-alert-symbol">📋</span>
                <div>
                  <b>معاينة الحذف حسب البيانات الحالية</b>
                  <div>المجموعات والسجلات التالية ستُحذف أو تُمسح تبعاً لاختياراتك. ترتفع المراجعة من جديد تلقائياً إذا تغيرت البيانات قبل التأكيد.</div>
                </div>
              </div>
              <Button variant="outline" type="button" onClick={() => {
                setFactoryResetPreview(null)
                setFactoryResetError('')
              }} style={{ alignSelf: 'flex-start' }}>تعديل الاختيارات</Button>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '7px' }}>
                {Object.entries(factoryResetPreview.counts || {}).filter(([, count]) => count > 0).map(([collection, count]) => (
                  <div key={collection} style={{ padding: '8px 10px', background: '#fff8f8', border: '1px solid #efdddf', borderRadius: '7px' }}>
                    <b>{FACTORY_RESET_COLLECTION_LABELS[collection] || collection}</b>: {count} سجل
                  </div>
                ))}
                {factoryResetPreview.resetSettings && <div style={{ padding: '8px 10px', background: '#fff8f8', border: '1px solid #efdddf', borderRadius: '7px' }}><b>إعدادات المصنع والوحدات:</b> إعادة افتراضية</div>}
                {factoryResetPreview.clearAuditHistory && <>
                  <div style={{ padding: '8px 10px', background: '#fff8f8', border: '1px solid #efdddf', borderRadius: '7px' }}><b>سجلات التدقيق:</b> {factoryResetPreview.systemRecords.auditLogs} سجل</div>
                  <div style={{ padding: '8px 10px', background: '#fff8f8', border: '1px solid #efdddf', borderRadius: '7px' }}><b>سجلات الترحيل:</b> {factoryResetPreview.systemRecords.migrationHistory} سجل</div>
                </>}
                {factoryResetPreview.deleteBackups && <div style={{ padding: '8px 10px', background: '#fff8f8', border: '1px solid #efdddf', borderRadius: '7px' }}><b>النسخ الاحتياطية:</b> {factoryResetPreview.systemRecords.backups} ملفاً، وتشمل نسخة الأمان الجديدة</div>}
                <div style={{ padding: '8px 10px', background: '#fff8f8', border: '1px solid #efdddf', borderRadius: '7px' }}><b>جلسات الدخول المنتهية:</b> {factoryResetPreview.systemRecords.sessions}</div>
                <div style={{ padding: '8px 10px', background: '#fff8f8', border: '1px solid #efdddf', borderRadius: '7px' }}><b>سجلات المزامنة المتروكة:</b> {factoryResetPreview.systemRecords.syncConflicts + factoryResetPreview.systemRecords.processedOperations}</div>
              </div>
              {Object.values(factoryResetPreview.counts || {}).every(count => count === 0) && !factoryResetPreview.resetSettings && !factoryResetPreview.clearAuditHistory && !factoryResetPreview.deleteBackups && (
                <p>لا توجد سجلات من الأنواع المختارة حالياً، لكن ستُنهى جلسات الدخول وتُزال بيانات المزامنة القديمة.</p>
              )}
              <Field label="كلمة مرور حسابك الحالي" required>
                <Input type="password" autoComplete="current-password" value={factoryResetPassword} onChange={event => setFactoryResetPassword(event.target.value)} placeholder="أدخل كلمة المرور للتأكيد" />
              </Field>
              <Field label="اكتب عبارة التأكيد: إعادة ضبط المصنع" required>
                <Input value={factoryResetConfirmation} onChange={event => setFactoryResetConfirmation(event.target.value)} placeholder="إعادة ضبط المصنع" autoComplete="off" />
              </Field>
            </>
          )}

          {factoryResetError && <div className="backup-alert backup-alert-danger"><span className="backup-alert-symbol">⚠️</span><div>{factoryResetError}</div></div>}
        </Modal>
      )}

      {/* -------------------- UNIFIED DELETE / DEACTIVATE MODAL -------------------- */}
      {deleteTarget && (
        <Modal
          isOpen={true}
          onClose={() => !isDeleting && setDeleteTarget(null)}
          title={deleteTarget.isLinked ? ('تعذر حذف ' + deleteTarget.label) : ('تأكيد حذف ' + deleteTarget.label)}
          footer={
            <>
              <Button variant="text" type="button" onClick={() => setDeleteTarget(null)} disabled={isDeleting}>إلغاء</Button>
              {deleteTarget.isLinked ? (
                <Button variant="primary" type="button" onClick={executeDeleteTarget} disabled={isDeleting}>
                  {deleteTarget.item?.active === false ? 'إعادة التفعيل' : 'تعطيل السجل بدلاً من حذفه'}
                </Button>
              ) : (
                <Button variant="danger" type="button" onClick={executeDeleteTarget} disabled={isDeleting}>
                  {isDeleting ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}
                </Button>
              )}
            </>
          }
        >
          {deleteTarget.isLinked ? (
            <div className="confirm-dialog-content">
              <div className="backup-alert backup-alert-warning">
                <span className="backup-alert-symbol">⚠️</span>
                <div>
                  <b>لا يمكن حذف {deleteTarget.label} [{deleteTarget.name}] نهائياً:</b>
                  <div>{deleteTarget.reason}</div>
                </div>
              </div>
              <p>
                حذف هذا السجل نهائياً سيتسبب في كسر الروابط التاريخية وسجلات التتبع في النظام.
                لحماية سلامة البيانات، يتيح لك النظام <b>تعطيل السجل</b> لمنع استخدامه في أي عمليات جديدة، مع بقائه محفوظاً في التقارير والحركات السابقة.
              </p>
            </div>
          ) : (
            <div className="confirm-dialog-content">
              <p>
                هل أنت متأكد من رغبتك في حذف {deleteTarget.label} <b>[{deleteTarget.name}]</b> نهائياً؟
              </p>
              <div className="confirm-details-box">
                <div>• هذا السجل غير مرتبط بأي تشغيلات أو حركات أو سجلات تابعة.</div>
                <div>• الحذف نهائي ولا يمكن التراجع عنه إلا بإعادة الإضافة يدوياً.</div>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  )
}
