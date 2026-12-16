import React, { useEffect, useRef, useState, useMemo } from 'react'
import { Badge, Button, Field, Input, PageHeading, Panel, Select, SectionTitle, Modal, ConfirmDialog, ConversionEditor, TextArea } from '../components.jsx'
import { makeId, todayISO, formatDate, getAllUnits, STANDARD_UNITS, migrateRecordUnits, number, rawStatus, finishedStatus, formatGroupedQuantities, daysUntil } from '../lib.js'
import { encryptBackup, decryptBackup, detectBackupFormat, isWebCryptoSupported, MIN_PASSPHRASE_LENGTH, PBKDF2_ITERATIONS } from '../crypto.js'
import { validateBackupSchema, analyzeMerge, buildMergedDb, validateReferentialIntegrity, checkLocalStoreIntegrity, COLLECTIONS } from '../backupMerge.js'
import {
  deleteMasterEntity,
  toggleMasterEntityActive,
  canModifyItemUnitOrConversions,
  saveMaterialEntity,
  saveSupplierEntity,
  saveDistributorEntity,
  saveWarehouseEntity,
  saveStorageLocationEntity,
  saveRepresentativeEntity,
  saveVehicleEntity,
  saveRoleEntity,
  saveUserEntity,
  checkMasterEntityDeletion,
  buildRawInventoryReport,
  buildQualityReturnsReport
} from '../operations.js'
import { storageAdapter, PERMISSIONS } from '../storageAdapter.js'
import CentralServerSection from './CentralServerSection.jsx'
import AuditLogSection from './AuditLogSection.jsx'

import { FACTORY_RESET_GROUPS, FACTORY_RESET_COLLECTION_LABELS, EMPTY_FACTORY_RESET_SELECTION } from './settings/factoryResetConfig.js'
import OperationalReports from './settings/OperationalReports.jsx'
import SettingsModals from './settings/SettingsModals.jsx'

export default function Settings({ db, update, replaceStore, commitStore, notify, currentUser, currentSession, storageMode, isServerOnline, onRefreshAuth, onShowInstallGuide, installPrompt, onInstallApp, isStandalone, navParams, clearNavParams }) {
  const [activeSettingsTab, setActiveSettingsTab] = useState('master') // 'master' | 'warehouses' | 'fleet' | 'users' | 'central' | 'audit' | 'system' | 'reports'

  useEffect(() => {
    const availableTabs = ['master', 'warehouses', 'fleet', 'users', 'central', 'audit', 'system', 'reports']
    if (availableTabs.includes(navParams?.settingsTab)) {
      setActiveSettingsTab(navParams.settingsTab)
      clearNavParams?.()
    }
  }, [navParams, clearNavParams])

  // Form states
  const [supplierForm, setSupplierForm] = useState({ name: '', code: '', contactPerson: '', phone: '', email: '', address: '', taxNumber: '', notes: '' })
  const [materialForm, setMaterialForm] = useState({ name: '', code: '', category: '', unit: 'كجم', defaultShelfDays: 90, defaultStorage: 'تجميد -18', defaultWarehouseId: '', defaultStorageLocationId: '', minimumStock: 0, conversions: [] })
  const [distributorForm, setDistributorForm] = useState({ name: '', code: '', kind: 'موزع', contactPerson: '', phone: '', address: '', notes: '' })
  const [warehouseForm, setWarehouseForm] = useState({ code: '', name: '', category: 'عام', notes: '' })
  const [storageLocationForm, setStorageLocationForm] = useState({ warehouseId: '', code: '', name: '', storageType: 'مبرد', tempMin: '', tempMax: '', notes: '' })
  const [vehicleForm, setVehicleForm] = useState({ plateNumber: '', type: 'شاحنة نقل', capacity: '', isRefrigerated: false, tempMin: '', tempMax: '', notes: '' })
  const [representativeForm, setRepresentativeForm] = useState({ code: '', name: '', phone: '', distributorIds: [], notes: '' })
  const [roleForm, setRoleForm] = useState({ name: '', description: '', permissions: ['read'] })
  const [userForm, setUserForm] = useState({ username: '', name: '', title: '', contact: '', roleId: 'role-warehouse', password: '', notes: '' })
  const [customUnit, setCustomUnit] = useState({ id: '', name: '', type: 'weight', allowDecimals: true, baseUnit: 'كجم', factorToBase: '1' })

  // Edit modal states
  const [editingSupplier, setEditingSupplier] = useState(null)
  const [editingMaterial, setEditingMaterial] = useState(null)
  const [editingRecipient, setEditingRecipient] = useState(null)
  const [editingWarehouse, setEditingWarehouse] = useState(null)
  const [editingStorageLocation, setEditingStorageLocation] = useState(null)
  const [editingVehicle, setEditingVehicle] = useState(null)
  const [editingRepresentative, setEditingRepresentative] = useState(null)
  const [editingRole, setEditingRole] = useState(null)
  const [editingUser, setEditingUser] = useState(null)

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [isDeleting, setIsDeleting] = useState(false)

  // Backup & Import states
  const importRef = useRef(null)
  const allUnits = getAllUnits(db.settings?.units)
  const [showExportModal, setShowExportModal] = useState(false)
  const [exportPassword, setExportPassword] = useState('')
  const [exportConfirmPassword, setExportConfirmPassword] = useState('')
  const [showExportPass, setShowExportPass] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [exportError, setExportError] = useState('')

  const [showFactoryResetModal, setShowFactoryResetModal] = useState(false)
  const [factoryResetSelection, setFactoryResetSelection] = useState({ ...EMPTY_FACTORY_RESET_SELECTION })
  const [factoryResetPreview, setFactoryResetPreview] = useState(null)
  const [factoryResetPassword, setFactoryResetPassword] = useState('')
  const [factoryResetConfirmation, setFactoryResetConfirmation] = useState('')
  const [factoryResetError, setFactoryResetError] = useState('')
  const [isFactoryResetLoading, setIsFactoryResetLoading] = useState(false)
  const [showFactoryResetMasterChoices, setShowFactoryResetMasterChoices] = useState(false)
  const [showFactoryResetReportChoices, setShowFactoryResetReportChoices] = useState(false)

  const [selectedFile, setSelectedFile] = useState(null)
  const [rawParsedFile, setRawParsedFile] = useState(null)
  const [showDecryptModal, setShowDecryptModal] = useState(false)
  const [decryptPassword, setDecryptPassword] = useState('')
  const [showDecryptPass, setShowDecryptPass] = useState(false)
  const [decryptError, setDecryptError] = useState('')
  const [isDecrypting, setIsDecrypting] = useState(false)

  const [showLegacyWarningModal, setShowLegacyWarningModal] = useState(false)
  const [showActionModal, setShowActionModal] = useState(false)
  const [importedData, setImportedData] = useState(null)
  const [isImportEncrypted, setIsImportEncrypted] = useState(true)
  const [activeActionTab, setActiveActionTab] = useState('merge') // 'merge' | 'replace'
  const [mergeAnalysis, setMergeAnalysis] = useState(null)
  const [conflictResolutions, setConflictResolutions] = useState({})
  const [confirmReplaceChecked, setConfirmReplaceChecked] = useState(false)
  const [isApplying, setIsApplying] = useState(false)
  const [actionError, setActionError] = useState('')
  const [showResultModal, setShowResultModal] = useState(false)
  const [mergeStats, setMergeStats] = useState(null)

  // --- Handlers: Master Entities ---
  function handleAddSupplier(e) {
    e.preventDefault()
    const opRes = saveSupplierEntity(db, supplierForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setSupplierForm({ name: '', code: '', contactPerson: '', phone: '', email: '', address: '', taxNumber: '', notes: '' })
    notify('تمت إضافة المورد بنجاح')
  }

  function handleSaveEditSupplier(e) {
    e.preventDefault()
    if (!editingSupplier) return
    const opRes = saveSupplierEntity(db, editingSupplier)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingSupplier(null)
    notify('تم تحديث بيانات المورد بنجاح')
  }

  function handleAddMaterial(e) {
    e.preventDefault()
    const opRes = saveMaterialEntity(db, materialForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setMaterialForm({ name: '', code: '', category: '', unit: 'كجم', defaultShelfDays: 90, defaultStorage: 'تجميد -18', defaultWarehouseId: '', defaultStorageLocationId: '', minimumStock: 0, conversions: [] })
    notify('تمت إضافة الخامة بنجاح')
  }

  function handleSaveEditMaterial(e) {
    e.preventDefault()
    if (!editingMaterial) return
    const opRes = saveMaterialEntity(db, editingMaterial)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingMaterial(null)
    notify('تم تحديث بيانات الخامة بنجاح')
  }

  function handleAddDistributor(e) {
    e.preventDefault()
    const opRes = saveDistributorEntity(db, distributorForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setDistributorForm({ name: '', code: '', kind: 'موزع', contactPerson: '', phone: '', address: '', notes: '' })
    notify('تمت إضافة جهة التوزيع بنجاح')
  }

  function handleSaveEditDistributor(e) {
    e.preventDefault()
    if (!editingRecipient) return
    const opRes = saveDistributorEntity(db, editingRecipient)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingRecipient(null)
    notify('تم تحديث بيانات جهة التوزيع بنجاح')
  }

  function handleAddWarehouse(e) {
    e.preventDefault()
    const opRes = saveWarehouseEntity(db, warehouseForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setWarehouseForm({ code: '', name: '', category: 'عام', notes: '' })
    notify('تمت إضافة المخزن بنجاح')
  }

  function handleSaveEditWarehouse(e) {
    e.preventDefault()
    if (!editingWarehouse) return
    const opRes = saveWarehouseEntity(db, editingWarehouse)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingWarehouse(null)
    notify('تم تحديث بيانات المخزن بنجاح')
  }

  function handleAddStorageLocation(e) {
    e.preventDefault()
    const opRes = saveStorageLocationEntity(db, storageLocationForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setStorageLocationForm({ warehouseId: storageLocationForm.warehouseId, code: '', name: '', storageType: 'مبرد', tempMin: '', tempMax: '', notes: '' })
    notify('تمت إضافة موقع التخزين بنجاح')
  }

  function handleSaveEditStorageLocation(e) {
    e.preventDefault()
    if (!editingStorageLocation) return
    const opRes = saveStorageLocationEntity(db, editingStorageLocation)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingStorageLocation(null)
    notify('تم تحديث بيانات موقع التخزين بنجاح')
  }

  function handleAddVehicle(e) {
    e.preventDefault()
    const opRes = saveVehicleEntity(db, vehicleForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setVehicleForm({ plateNumber: '', type: 'شاحنة نقل', capacity: '', isRefrigerated: false, tempMin: '', tempMax: '', notes: '' })
    notify('تمت إضافة المركبة بنجاح')
  }

  function handleSaveEditVehicle(e) {
    e.preventDefault()
    if (!editingVehicle) return
    const opRes = saveVehicleEntity(db, editingVehicle)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingVehicle(null)
    notify('تم تحديث بيانات المركبة بنجاح')
  }

  function handleAddRepresentative(e) {
    e.preventDefault()
    const opRes = saveRepresentativeEntity(db, representativeForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setRepresentativeForm({ code: '', name: '', phone: '', distributorIds: [], notes: '' })
    notify('تمت إضافة المندوب بنجاح')
  }

  function handleSaveEditRepresentative(e) {
    e.preventDefault()
    if (!editingRepresentative) return
    const opRes = saveRepresentativeEntity(db, editingRepresentative)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingRepresentative(null)
    notify('تم تحديث بيانات المندوب بنجاح')
  }

  function handleAddRole(e) {
    e.preventDefault()
    const opRes = saveRoleEntity(db, roleForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setRoleForm({ name: '', description: '', permissions: ['read'] })
    notify('تمت إضافة الدور الوظيفي بنجاح')
  }

  async function handleSaveEditRole(e) {
    e.preventDefault()
    if (!editingRole) return
    if (storageMode === 'server') {
      try {
        await storageAdapter.saveRole(editingRole)
        setEditingRole(null)
        notify('تم تحديث صلاحيات الدور الوظيفي بنجاح.')
        if (typeof onRefreshAuth === 'function') await onRefreshAuth()
      } catch (err) {
        notify('فشل تحديث الدور: ' + err.message, 'error')
      }
      return
    }

    const opRes = saveRoleEntity(db, editingRole)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingRole(null)
    notify('تم تحديث بيانات الدور الوظيفي بنجاح')
  }

  async function handleAddUser(e) {
    e.preventDefault()
    if (storageMode === 'server') {
      try {
        if (!userForm.username) {
          return notify('اسم المستخدم للدخول حقل إلزامي.', 'error')
        }
        if (!userForm.password || userForm.password.length < 8) {
          return notify('كلمة المرور يجب ألا تقل عن 8 خانات لحماية الحساب.', 'error')
        }
        await storageAdapter.saveUser({
          id: makeId('usr'),
          username: userForm.username.trim().toLowerCase(),
          name: userForm.name.trim(),
          title: userForm.title || '',
          roleId: userForm.roleId || 'role-warehouse',
          phone: userForm.contact || '',
          active: true
        }, userForm.password)
        setUserForm({ username: '', name: '', title: '', contact: '', roleId: 'role-warehouse', password: '', notes: '' })
        notify('تمت إضافة المستخدم وتشفير كلمة المرور بنجاح.')
        if (typeof onRefreshAuth === 'function') await onRefreshAuth()
      } catch (err) {
        notify('فشل إنشاء المستخدم: ' + err.message, 'error')
      }
      return
    }

    const opRes = saveUserEntity(db, userForm)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setUserForm({ username: '', name: '', title: '', contact: '', roleId: 'role-warehouse', password: '', notes: '' })
    notify('تمت إضافة المستخدم بنجاح')
  }

  async function handleSaveEditUser(e) {
    e.preventDefault()
    if (!editingUser) return
    if (storageMode === 'server') {
      try {
        if (editingUser.password && editingUser.password.length < 8) {
          return notify('كلمة المرور الجديدة يجب ألا تقل عن 8 خانات.', 'error')
        }
        await storageAdapter.saveUser(editingUser, editingUser.password || '')
        setEditingUser(null)
        notify('تم تحديث بيانات المستخدم بنجاح.')
        if (typeof onRefreshAuth === 'function') await onRefreshAuth()
      } catch (err) {
        notify('فشل تحديث المستخدم: ' + err.message, 'error')
      }
      return
    }

    const opRes = saveUserEntity(db, editingUser)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    setEditingUser(null)
    notify('تم تحديث بيانات المستخدم بنجاح')
  }

  // --- Deletion and Active Toggle ---
  function requestDelete(entityType, item, label) {
    const check = checkMasterEntityDeletion(db, entityType, item.id)
    setDeleteTarget({
      type: entityType,
      label,
      id: item.id,
      name: item.name || item.plateNumber || item.id,
      isLinked: check.isLinked,
      reason: check.reason,
      item
    })
  }

  function executeDeleteTarget() {
    if (!deleteTarget) return
    const col = deleteTarget.type

    if (deleteTarget.isLinked) {
      const targetActive = deleteTarget.item?.active === false ? true : false
      const opRes = toggleMasterEntityActive(db, col, deleteTarget.id, targetActive)
      if (!opRes.success) return notify(opRes.error, 'error')
      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return
      setDeleteTarget(null)
      notify(targetActive ? ('تم إعادة تفعيل ' + deleteTarget.label + ' [' + deleteTarget.name + '] بنجاح.') : ('تم تعطيل ' + deleteTarget.label + ' [' + deleteTarget.name + '] بنجاح للحفاظ على سلامة السجلات التاريخية.'))
      return
    }

    setIsDeleting(true)
    try {
      const opRes = deleteMasterEntity(db, col, deleteTarget.id)
      if (!opRes.success) return notify(opRes.error, 'error')
      const saveRes = update(() => opRes.store)
      if (!saveRes?.success) return
      setDeleteTarget(null)
      notify('تم حذف ' + deleteTarget.label + ' [' + deleteTarget.name + '] نهائياً')
    } finally {
      setIsDeleting(false)
    }
  }

  function toggleActive(collection, id) {
    const opRes = toggleMasterEntityActive(db, collection, id)
    if (!opRes.success) return notify(opRes.error, 'error')
    const saveRes = update(() => opRes.store)
    if (!saveRes?.success) return
    notify(opRes.nowActive ? 'تم تفعيل السجل بنجاح' : 'تم تعطيل السجل بنجاح')
  }

  // --- Custom Units ---
  function addCustomUnit(event) {
    event.preventDefault()
    const name = customUnit.name.trim()
    const id = customUnit.id.trim()
    if (!name || !id) return notify('اكتب اسم ورمز الوحدة أولاً', 'error')
    if (allUnits.some(u => u.id === id || u.name.toLowerCase() === name.toLowerCase())) {
      return notify('هذه الوحدة أو الرمز مسجل بالفعل', 'error')
    }

    const factorNum = Number(customUnit.factorToBase || 1)
    if (!Number.isFinite(factorNum) || factorNum <= 0) {
      return notify('معامل التحويل إلى وحدة الأساس يجب أن يكون رقماً موجباً أكبر من صفر', 'error')
    }

    const bUnit = (customUnit.baseUnit || id).trim()
    const newU = {
      id,
      name,
      type: customUnit.type,
      allowDecimals: customUnit.type === 'count' ? false : Boolean(customUnit.allowDecimals),
      factorToBase: factorNum,
      baseUnit: bUnit
    }
    const currentCustomUnits = Array.isArray(db.settings?.units) ? db.settings.units : []
    const saveRes = update(prev => ({
      ...prev,
      settings: {
        ...prev.settings,
        units: [...currentCustomUnits, newU]
      }
    }))
    if (!saveRes?.success) return
    setCustomUnit({ id: '', name: '', type: 'weight', allowDecimals: true, baseUnit: 'كجم', factorToBase: '1' })
    notify('تمت إضافة الوحدة الجديدة بنجاح')
  }

  // --- Backup & Crypto Handlers ---
  async function handleEncryptedExport(event) {
    event?.preventDefault()
    setExportError('')
    if (!isWebCryptoSupported()) {
      setExportError('Web Crypto API غير متوفر في بيئة المتصفح الحالية.')
      return
    }
    const pass = exportPassword.trim()
    if (!pass) return setExportError('يرجى كتابة عبارة مرور لتشفير النسخة الاحتياطية.')
    if (pass.length < MIN_PASSPHRASE_LENGTH) {
      return setExportError('عبارة مرور النسخة الاحتياطية الجديدة يجب ألا تقل عن ' + MIN_PASSPHRASE_LENGTH + ' أحرف.')
    }
    if (pass !== exportConfirmPassword.trim()) {
      return setExportError('عبارتا المرور غير متطابقتين.')
    }

    setIsExporting(true)
    try {
      const dataToExport = { ...db, exportedAt: new Date().toISOString() }
      const envelope = await encryptBackup(dataToExport, pass)
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'meat-factory-backup-' + todayISO() + '-encrypted.json'
      link.click()
      URL.revokeObjectURL(url)
      setShowExportModal(false)
      setExportPassword('')
      setExportConfirmPassword('')
      notify('تم تشفير وتنزيل النسخة الاحتياطية بنجاح')
    } catch (err) {
      setExportError(err.message || 'فشل تشفير النسخة الاحتياطية.')
    } finally {
      setIsExporting(false)
    }
  }

  function exportLegacyPlaintext() {
    if (!window.confirm('تنبيه أمني: التصدير غير المشفّر يحتوي على جميع بيانات المصنع كنص مكشوف دون حماية.\n\nهل ترغب بالتأكيد في تنزيل نسخة غير مشفّرة؟')) {
      return
    }
    const blob = new Blob([JSON.stringify({ ...db, exportedAt: new Date().toISOString() }, null, 2)], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'meat-factory-backup-' + todayISO() + '-plaintext.json'
    link.click()
    URL.revokeObjectURL(url)
    notify('تم تنزيل النسخة غير المشفرة')
  }

  function handleFileSelected(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setSelectedFile(file)
    event.target.value = ''
    const reader = new FileReader()
    reader.onload = e => {
      try {
        const text = e.target.result
        const parsed = JSON.parse(text)
        setRawParsedFile(parsed)
        const format = detectBackupFormat(parsed)
        if (format === 'encrypted') {
          setDecryptPassword('')
          setDecryptError('')
          setShowDecryptModal(true)
        } else if (format === 'plaintext') {
          setShowLegacyWarningModal(true)
        } else {
          notify('تنسيق الملف غير معروف كنسخة احتياطية صالحة لنظام Meat Factory ERP.', 'error')
        }
      } catch (err) {
        notify('فشل قراءة الملف كـ JSON صالح: ' + err.message, 'error')
      }
    }
    reader.readAsText(file)
  }

  async function handleDecryptAndProceed(event) {
    event?.preventDefault()
    setDecryptError('')
    const pass = decryptPassword.trim()
    if (!pass) return setDecryptError('يرجى كتابة عبارة المرور لفك التشفير.')
    setIsDecrypting(true)
    try {
      const decryptedDb = await decryptBackup(rawParsedFile, pass)
      const schemaCheck = validateBackupSchema(decryptedDb)
      if (!schemaCheck.valid) throw new Error(schemaCheck.error)
      const refCheck = validateReferentialIntegrity(decryptedDb)
      if (!refCheck.valid) throw new Error(refCheck.error)
      const localCheck = checkLocalStoreIntegrity(db)
      if (!localCheck.valid) throw new Error(localCheck.error)

      setShowDecryptModal(false)
      setImportedData(decryptedDb)
      setIsImportEncrypted(true)
      const analysis = analyzeMerge(db, decryptedDb)
      setMergeAnalysis(analysis)
      const initialResolutions = {}
      for (const conflict of analysis.conflictsList) {
        initialResolutions[conflict.collectionKey + ':' + conflict.id] = 'keep_current'
      }
      setConflictResolutions(initialResolutions)
      setActiveActionTab('merge')
      setShowActionModal(true)
    } catch (err) {
      setDecryptError(err.message || 'فشل فك التشفير. تأكد من صحة عبارة المرور.')
    } finally {
      setIsDecrypting(false)
    }
  }

  function handleProceedLegacyPlaintext() {
    try {
      const migratedLegacy = migrateRecordUnits(rawParsedFile)
      const schemaCheck = validateBackupSchema(migratedLegacy)
      if (!schemaCheck.valid) throw new Error(schemaCheck.error)
      const refCheck = validateReferentialIntegrity(migratedLegacy)
      if (!refCheck.valid) throw new Error(refCheck.error)
      const localCheck = checkLocalStoreIntegrity(db)
      if (!localCheck.valid) throw new Error(localCheck.error)

      setShowLegacyWarningModal(false)
      setImportedData(migratedLegacy)
      setIsImportEncrypted(false)
      const analysis = analyzeMerge(db, migratedLegacy)
      setMergeAnalysis(analysis)
      const initialResolutions = {}
      for (const conflict of analysis.conflictsList) {
        initialResolutions[conflict.collectionKey + ':' + conflict.id] = 'keep_current'
      }
      setConflictResolutions(initialResolutions)
      setActiveActionTab('merge')
      setShowActionModal(true)
    } catch (err) {
      setShowLegacyWarningModal(false)
      notify('مخطط الملف غير صالح: ' + err.message, 'error')
    }
  }

  function applyMerge() {
    setActionError('')
    setIsApplying(true)
    try {
      const { mergedDb, stats } = buildMergedDb(db, importedData, conflictResolutions)
      const commitRes = (commitStore || replaceStore)(mergedDb)
      if (!commitRes.success) throw new Error(commitRes.error || 'فشل حفظ التعديلات في التخزين المحلي.')
      setMergeStats(stats)
      setShowActionModal(false)
      setShowResultModal(true)
      notify('تم دمج البيانات وحفظها بنجاح!')
    } catch (err) {
      setActionError(err.message || 'تعذر تطبيق الدمج.')
    } finally {
      setIsApplying(false)
    }
  }

  function applyReplace() {
    if (!confirmReplaceChecked) return notify('يرجى تحديد خيار تأكيد الاستبدال أولاً', 'error')
    setActionError('')
    setIsApplying(true)
    try {
      const schemaCheck = validateBackupSchema(importedData)
      if (!schemaCheck.valid) throw new Error(schemaCheck.error)
      const dataToCommit = migrateRecordUnits(importedData)
      const commitRes = (commitStore || replaceStore)(dataToCommit)
      if (!commitRes.success) throw new Error(commitRes.error || 'فشل حفظ النسخة في التخزين المحلي.')
      setShowActionModal(false)
      notify('تم استبدال بيانات النظام بالكامل بالنسخة المستوردة بنجاح')
    } catch (err) {
      setActionError('فشل استبدال البيانات: ' + err.message)
    } finally {
      setIsApplying(false)
    }
  }

  const sessionPermissions = Array.isArray(currentSession?.permissions) ? currentSession.permissions : []
  const canFactoryReset = storageMode === 'server' && isServerOnline && (
    currentSession?.roleId === 'role-admin' || sessionPermissions.includes('*') ||
    (sessionPermissions.includes('manage_users') && sessionPermissions.includes('backup_restore'))
  )

  function openFactoryReset() {
    setFactoryResetSelection({ ...EMPTY_FACTORY_RESET_SELECTION })
    setFactoryResetPreview(null)
    setFactoryResetPassword('')
    setFactoryResetConfirmation('')
    setFactoryResetError('')
    setShowFactoryResetMasterChoices(false)
    setShowFactoryResetReportChoices(false)
    setShowFactoryResetModal(true)
  }

  function toggleFactoryResetGroup(group) {
    const allSelected = group.options.every(option => factoryResetSelection[option.key])
    setFactoryResetSelection(current => ({
      ...current,
      ...Object.fromEntries(group.options.map(option => [option.key, !allSelected]))
    }))
    setFactoryResetPreview(null)
    setFactoryResetError('')
  }

  function toggleFactoryResetOption(key) {
    setFactoryResetSelection(current => ({ ...current, [key]: !current[key] }))
    setFactoryResetPreview(null)
    setFactoryResetError('')
  }

  async function previewFactoryResetSelection() {
    setFactoryResetError('')
    setIsFactoryResetLoading(true)
    try {
      const preview = await storageAdapter.previewFactoryReset(factoryResetSelection)
      setFactoryResetPreview(preview)
    } catch (err) {
      setFactoryResetError(err.message || 'تعذرت معاينة البيانات المحددة.')
    } finally {
      setIsFactoryResetLoading(false)
    }
  }

  async function executeFactoryResetSelection() {
    if (!factoryResetPreview) return setFactoryResetError('عاين البيانات أولاً قبل التأكيد.')
    if (!factoryResetPassword) return setFactoryResetError('أدخل كلمة مرور حسابك للتأكيد.')
    if (factoryResetConfirmation !== 'إعادة ضبط المصنع') return setFactoryResetError('اكتب عبارة «إعادة ضبط المصنع» كما هي.')

    setFactoryResetError('')
    setIsFactoryResetLoading(true)
    try {
      const result = await storageAdapter.factoryReset({
        selection: factoryResetSelection,
        password: factoryResetPassword,
        confirmation: factoryResetConfirmation,
        expectedRevision: factoryResetPreview.revision
      })
      const cleanupNote = result.backupCleanupErrors?.length
        ? ' تعذر حذف بعض النسخ الاحتياطية، راجع مسؤول النظام.'
        : ''
      const backupNote = factoryResetSelection.report_backups
        ? ` تم حذف ${result.backupsRemoved} نسخة احتياطية.`
        : ''
      setShowFactoryResetModal(false)
      notify(`تمت إعادة الضبط بنجاح. ستنتهي جلسات الدخول على الأجهزة.${backupNote}${cleanupNote}`, cleanupNote ? 'error' : 'success')
      try { await onRefreshAuth?.() } catch {}
    } catch (err) {
      setFactoryResetError(err.message || 'تعذر تنفيذ إعادة ضبط المصنع.')
      if (err.code === 'STALE_FACTORY_RESET_PREVIEW') setFactoryResetPreview(null)
    } finally {
      setIsFactoryResetLoading(false)
    }
  }

  return (
    <div className="page-stack">
      <PageHeading eyebrow="إدارة النظام" title="الإعدادات والبيانات الأساسية" description="إدارة البيانات الأساسية، المخازن والمواقع، المناديب والمركبات، والمستخدمين والأدوار والنسخ الاحتياطي." />

      {/* Settings Navigation Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', borderBottom: '2px solid #e2e8f0', paddingBottom: '8px', flexWrap: 'wrap' }}>
        {[
          { key: 'master', label: '📦 البيانات الأساسية', count: (db.suppliers?.length || 0) + (db.materials?.length || 0) + (db.distributors?.length || 0) },
          { key: 'warehouses', label: '🏢 المخازن ومواقع التخزين', count: (db.warehouses?.length || 0) + (db.storageLocations?.length || 0) },
          { key: 'fleet', label: '🚚 المناديب والمركبات', count: (db.vehicles?.length || 0) + (db.representatives?.length || 0) },
          { key: 'users', label: '👥 المستخدمون والأدوار', count: (db.users?.length || 0) + (db.roles?.length || 0) },
          { key: 'central', label: '🌐 الخادم والترحيل المركزي', count: null },
          { key: 'audit', label: '🛡️ سجل التدقيق والرقابة', count: null },
          { key: 'system', label: '⚙️ النسخ الاحتياطي والوحدات', count: null },
          { key: 'reports', label: '📊 التقارير التشغيلية والطباعة', count: null }
        ].map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveSettingsTab(tab.key)}
            style={{
              padding: '8px 16px',
              borderRadius: '6px',
              border: 'none',
              background: activeSettingsTab === tab.key ? '#1e293b' : '#f1f5f9',
              color: activeSettingsTab === tab.key ? '#fff' : '#475569',
              fontWeight: 'bold',
              cursor: 'pointer',
              fontSize: '13px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <span>{tab.label}</span>
            {tab.count !== null && (
              <span style={{
                background: activeSettingsTab === tab.key ? '#334155' : '#cbd5e1',
                color: activeSettingsTab === tab.key ? '#f8fafc' : '#334155',
                padding: '1px 6px',
                borderRadius: '10px',
                fontSize: '11px'
              }}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* -------------------- TAB 1: MASTER DATA (SUPPLIERS, MATERIALS, DISTRIBUTORS) -------------------- */}
      {activeSettingsTab === 'master' && (
        <div className="settings-grid">
          {/* Suppliers Panel */}
          <Panel>
            <SectionTitle title="الموردون" subtitle={(db.suppliers || []).length + ' مورد'} />
            <form className="stack-form" onSubmit={handleAddSupplier}>
              <Field label="اسم المورد" required>
                <Input value={supplierForm.name} onChange={e => setSupplierForm({ ...supplierForm, name: e.target.value })} placeholder="مثال: شركة اللحوم الوطنية" />
              </Field>
              <div className="two-fields">
                <Field label="كود المورد"><Input value={supplierForm.code} onChange={e => setSupplierForm({ ...supplierForm, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
                <Field label="مسؤول التواصل"><Input value={supplierForm.contactPerson} onChange={e => setSupplierForm({ ...supplierForm, contactPerson: e.target.value })} placeholder="الاسم" /></Field>
              </div>
              <div className="two-fields">
                <Field label="الهاتف"><Input value={supplierForm.phone} onChange={e => setSupplierForm({ ...supplierForm, phone: e.target.value })} placeholder="رقم الهاتف" /></Field>
                <Field label="البريد الإلكتروني"><Input value={supplierForm.email} onChange={e => setSupplierForm({ ...supplierForm, email: e.target.value })} placeholder="email@example.com" /></Field>
              </div>
              <div className="two-fields">
                <Field label="العنوان"><Input value={supplierForm.address} onChange={e => setSupplierForm({ ...supplierForm, address: e.target.value })} placeholder="العنوان أو المدينة" /></Field>
                <Field label="الرقم الضريبي/التجاري"><Input value={supplierForm.taxNumber} onChange={e => setSupplierForm({ ...supplierForm, taxNumber: e.target.value })} placeholder="الرقم الضريبي" /></Field>
              </div>
              <Button type="submit">＋ إضافة مورد</Button>
            </form>
            <div className="master-list">{(db.suppliers || []).map(item => (
              <div className="master-row" key={item.id}>
                <span className="master-avatar">{item.name.slice(0, 1)}</span>
                <span className="master-name">
                  <b>{item.name}</b>
                  <small>{item.code ? ('كود: ' + item.code + ' · ') : ''}{item.phone || item.contactPerson || 'بدون تفاصيل'}</small>
                </span>
                <div className="master-actions">
                  <button type="button" className="mini-btn edit-btn" onClick={() => setEditingSupplier({ ...item })} title="تعديل المورد">تعديل</button>
                  <button type="button" className="mini-btn danger" onClick={() => requestDelete('suppliers', item, 'المورد')} title="حذف المورد">حذف</button>
                  <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('suppliers', item.id)}>
                    {item.active === false ? 'تفعيل' : 'تعطيل'}
                  </button>
                </div>
              </div>
            ))}</div>
          </Panel>

          {/* Materials Panel */}
          <Panel>
            <SectionTitle title="الخامات" subtitle={(db.materials || []).length + ' خامة'} />
            <form className="stack-form" onSubmit={handleAddMaterial}>
              <Field label="اسم الخامة" required><Input value={materialForm.name} onChange={e => setMaterialForm({ ...materialForm, name: e.target.value })} placeholder="مثال: لحم بقري مجمد" /></Field>
              <div className="two-fields">
                <Field label="كود الخامة"><Input value={materialForm.code} onChange={e => setMaterialForm({ ...materialForm, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
                <Field label="التصنيف"><Input value={materialForm.category} onChange={e => setMaterialForm({ ...materialForm, category: e.target.value })} placeholder="لحوم، توابل..." /></Field>
              </div>
              <div className="two-fields">
                <Field label="وحدة المخزون الأساسية"><Select value={materialForm.unit} onChange={e => setMaterialForm({ ...materialForm, unit: e.target.value })}>{allUnits.map(u => <option key={u.id} value={u.id}>{u.name} ({u.id})</option>)}</Select></Field>
                <Field label="صلاحية افتراضية (يوم)"><Input type="number" min="1" value={materialForm.defaultShelfDays} onChange={e => setMaterialForm({ ...materialForm, defaultShelfDays: Number(e.target.value) })} /></Field>
              </div>
              <div className="two-fields">
                <Field label="المخزن الافتراضي">
                  <Select value={materialForm.defaultWarehouseId} onChange={e => setMaterialForm({ ...materialForm, defaultWarehouseId: e.target.value, defaultStorageLocationId: '' })}>
                    <option value="">بدون مخزن افتراضي</option>
                    {(db.warehouses || []).filter(w => w.active !== false).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </Select>
                </Field>
                <Field label="موقع التخزين الافتراضي">
                  <Select value={materialForm.defaultStorageLocationId} onChange={e => setMaterialForm({ ...materialForm, defaultStorageLocationId: e.target.value })}>
                    <option value="">بدون موقع افتراضي</option>
                    {(db.storageLocations || []).filter(l => l.active !== false && (!materialForm.defaultWarehouseId || l.warehouseId === materialForm.defaultWarehouseId)).map(l => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="two-fields">
                <Field label="نوع التخزين الافتراضي"><Select value={materialForm.defaultStorage} onChange={e => setMaterialForm({ ...materialForm, defaultStorage: e.target.value })}><option>تجميد -18</option><option>تبريد 0-4</option><option>جاف</option><option>حسب تعليمات المورد</option></Select></Field>
                <Field label={'حد إعادة الطلب (' + (materialForm.unit || 'كجم') + ')'}><Input type="number" min="0" value={materialForm.minimumStock} onChange={e => setMaterialForm({ ...materialForm, minimumStock: Number(e.target.value) })} /></Field>
              </div>
              <ConversionEditor
                conversions={materialForm.conversions || []}
                onChange={newConvs => setMaterialForm({ ...materialForm, conversions: newConvs })}
                allUnits={allUnits}
                baseUnit={materialForm.unit || 'كجم'}
              />
              <Button type="submit">＋ إضافة خامة</Button>
            </form>
            <div className="master-list">{(db.materials || []).map(item => (
              <div className="master-row" key={item.id}>
                <span className="master-avatar material-avatar">▦</span>
                <span className="master-name">
                  <b>{item.name}</b>
                  <small>{item.code ? ('كود: ' + item.code + ' · ') : ''}{item.category || 'بدون تصنيف'} · {item.unit || 'كجم'}</small>
                </span>
                <div className="master-actions">
                  <button type="button" className="mini-btn edit-btn" onClick={() => setEditingMaterial({ ...item, conversions: item.conversions || [] })} title="تعديل الخامة">تعديل</button>
                  <button type="button" className="mini-btn danger" onClick={() => requestDelete('materials', item, 'الخامة')} title="حذف الخامة">حذف</button>
                  <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('materials', item.id)}>
                    {item.active === false ? 'تفعيل' : 'تعطيل'}
                  </button>
                </div>
              </div>
            ))}</div>
          </Panel>

          {/* Distributors Panel */}
          <Panel>
            <SectionTitle title="الموزعون وجهات التوزيع" subtitle={(db.distributors || []).length + ' جهة'} />
            <form className="stack-form" onSubmit={handleAddDistributor}>
              <Field label="اسم جهة التوزيع" required><Input value={distributorForm.name} onChange={e => setDistributorForm({ ...distributorForm, name: e.target.value })} placeholder="مثال: أسواق الأمانة" /></Field>
              <div className="two-fields">
                <Field label="كود الجهة"><Input value={distributorForm.code} onChange={e => setDistributorForm({ ...distributorForm, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
                <Field label="نوع الجهة"><Select value={distributorForm.kind} onChange={e => setDistributorForm({ ...distributorForm, kind: e.target.value })}><option>موزع</option><option>عميل تجزئة</option><option>فرع داخلي</option></Select></Field>
              </div>
              <div className="two-fields">
                <Field label="مسؤول التواصل"><Input value={distributorForm.contactPerson} onChange={e => setDistributorForm({ ...distributorForm, contactPerson: e.target.value })} placeholder="الاسم" /></Field>
                <Field label="رقم التواصل"><Input value={distributorForm.phone} onChange={e => setDistributorForm({ ...distributorForm, phone: e.target.value })} placeholder="الهاتف" /></Field>
              </div>
              <Field label="العنوان"><Input value={distributorForm.address} onChange={e => setDistributorForm({ ...distributorForm, address: e.target.value })} placeholder="العنوان" /></Field>
              <Button type="submit">＋ إضافة جهة</Button>
            </form>
            <div className="master-list">{(db.distributors || []).map(item => (
              <div className="master-row" key={item.id}>
                <span className="master-avatar recipient-avatar">↗</span>
                <span className="master-name">
                  <b>{item.name}</b>
                  <small>{item.code ? ('كود: ' + item.code + ' · ') : ''}{item.kind}{item.phone ? ' · ' + item.phone : ''}</small>
                </span>
                <div className="master-actions">
                  <button type="button" className="mini-btn edit-btn" onClick={() => setEditingRecipient({ ...item })} title="تعديل جهة التوزيع">تعديل</button>
                  <button type="button" className="mini-btn danger" onClick={() => requestDelete('distributors', item, 'جهة التوزيع')} title="حذف جهة التوزيع">حذف</button>
                  <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('distributors', item.id)}>
                    {item.active === false ? 'تفعيل' : 'تعطيل'}
                  </button>
                </div>
              </div>
            ))}</div>
          </Panel>
        </div>
      )}

      {/* -------------------- TAB 2: WAREHOUSES & STORAGE LOCATIONS -------------------- */}
      {activeSettingsTab === 'warehouses' && (
        <div className="settings-grid">
          {/* Warehouses */}
          <Panel>
            <SectionTitle title="المخازن والمستودعات" subtitle={(db.warehouses || []).length + ' مخزن'} />
            <form className="stack-form" onSubmit={handleAddWarehouse}>
              <Field label="اسم المخزن" required><Input value={warehouseForm.name} onChange={e => setWarehouseForm({ ...warehouseForm, name: e.target.value })} placeholder="مثال: مخزن الخامات الرئيسي" /></Field>
              <div className="two-fields">
                <Field label="كود المخزن"><Input value={warehouseForm.code} onChange={e => setWarehouseForm({ ...warehouseForm, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
                <Field label="تصنيف المخزن">
                  <Select value={warehouseForm.category} onChange={e => setWarehouseForm({ ...warehouseForm, category: e.target.value })}>
                    <option value="خامات">خامات</option>
                    <option value="منتج نهائي">منتج نهائي</option>
                    <option value="حجر صحي/مرتجعات">حجر صحي / مرتجعات</option>
                    <option value="عام">عام</option>
                  </Select>
                </Field>
              </div>
              <Field label="ملاحظات"><Input value={warehouseForm.notes} onChange={e => setWarehouseForm({ ...warehouseForm, notes: e.target.value })} placeholder="موقع، سعة، أمين المخزن..." /></Field>
              <Button type="submit">＋ إضافة مخزن</Button>
            </form>
            <div className="master-list">{(db.warehouses || []).map(item => (
              <div className="master-row" key={item.id}>
                <span className="master-avatar" style={{ background: '#0284c7' }}>🏢</span>
                <span className="master-name">
                  <b>{item.name}</b>
                  <small>{item.code ? ('كود: ' + item.code + ' · ') : ''}تصنيف: {item.category || 'عام'}</small>
                </span>
                <div className="master-actions">
                  <button type="button" className="mini-btn edit-btn" onClick={() => setEditingWarehouse({ ...item })} title="تعديل المخزن">تعديل</button>
                  <button type="button" className="mini-btn danger" onClick={() => requestDelete('warehouses', item, 'المخزن')} title="حذف المخزن">حذف</button>
                  <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('warehouses', item.id)}>
                    {item.active === false ? 'تفعيل' : 'تعطيل'}
                  </button>
                </div>
              </div>
            ))}</div>
          </Panel>

          {/* Storage Locations */}
          <Panel>
            <SectionTitle title="مواقع التخزين (الأرفف/العنابر)" subtitle={(db.storageLocations || []).length + ' موقع'} />
            <form className="stack-form" onSubmit={handleAddStorageLocation}>
              <Field label="المخزن التابع له" required>
                <Select value={storageLocationForm.warehouseId} onChange={e => setStorageLocationForm({ ...storageLocationForm, warehouseId: e.target.value })}>
                  <option value="">اختر المخزن</option>
                  {(db.warehouses || []).filter(w => w.active !== false).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </Select>
              </Field>
              <div className="two-fields">
                <Field label="اسم الموقع / العنبر" required><Input value={storageLocationForm.name} onChange={e => setStorageLocationForm({ ...storageLocationForm, name: e.target.value })} placeholder="مثال: ثلاجة A - رف 3" /></Field>
                <Field label="كود الموقع"><Input value={storageLocationForm.code} onChange={e => setStorageLocationForm({ ...storageLocationForm, code: e.target.value })} placeholder="اختياري (فريد داخل المخزن)" /></Field>
              </div>
              <Field label="نوع التخزين">
                <Select value={storageLocationForm.storageType} onChange={e => setStorageLocationForm({ ...storageLocationForm, storageType: e.target.value })}>
                  <option value="مبرد">مبرد (0-4°م)</option>
                  <option value="مجمد">مجمد (-18°م)</option>
                  <option value="جاف">جاف معتدل</option>
                  <option value="مخصص">نوع مخصص</option>
                </Select>
              </Field>
              <div className="two-fields">
                <Field label="الحد الأدنى للحرارة (°م)"><Input type="number" step="0.5" value={storageLocationForm.tempMin} onChange={e => setStorageLocationForm({ ...storageLocationForm, tempMin: e.target.value })} placeholder="-20" /></Field>
                <Field label="الحد الأقصى للحرارة (°م)"><Input type="number" step="0.5" value={storageLocationForm.tempMax} onChange={e => setStorageLocationForm({ ...storageLocationForm, tempMax: e.target.value })} placeholder="4" /></Field>
              </div>
              <Button type="submit">＋ إضافة موقع تخزين</Button>
            </form>
            <div className="master-list">{(db.storageLocations || []).map(item => {
              const wh = (db.warehouses || []).find(w => w.id === item.warehouseId)
              return (
                <div className="master-row" key={item.id}>
                  <span className="master-avatar" style={{ background: '#0d9488' }}>📍</span>
                  <span className="master-name">
                    <b>{item.name}</b>
                    <small>المخزن: {wh ? wh.name : '—'} · نوع: {item.storageType}{item.tempMin !== null && item.tempMax !== null ? (' (' + item.tempMin + '°م إلى ' + item.tempMax + '°م)') : ''}</small>
                  </span>
                  <div className="master-actions">
                    <button type="button" className="mini-btn edit-btn" onClick={() => setEditingStorageLocation({ ...item })} title="تعديل الموقع">تعديل</button>
                    <button type="button" className="mini-btn danger" onClick={() => requestDelete('storageLocations', item, 'موقع التخزين')} title="حذف الموقع">حذف</button>
                    <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('storageLocations', item.id)}>
                      {item.active === false ? 'تفعيل' : 'تعطيل'}
                    </button>
                  </div>
                </div>
              )
            })}</div>
          </Panel>
        </div>
      )}

      {/* -------------------- TAB 3: FLEET & TRANSPORT (VEHICLES & REPRESENTATIVES) -------------------- */}
      {activeSettingsTab === 'fleet' && (
        <div className="settings-grid">
          {/* Vehicles */}
          <Panel>
            <SectionTitle title="مركبات الأسطول والنقل" subtitle={(db.vehicles || []).length + ' مركبة'} />
            <form className="stack-form" onSubmit={handleAddVehicle}>
              <div className="two-fields">
                <Field label="رقم اللوحة / المركبة" required><Input value={vehicleForm.plateNumber} onChange={e => setVehicleForm({ ...vehicleForm, plateNumber: e.target.value })} placeholder="مثال: أ ب ج 1234" /></Field>
                <Field label="نوع المركبة"><Input value={vehicleForm.type} onChange={e => setVehicleForm({ ...vehicleForm, type: e.target.value })} placeholder="شاحنة، جامبو، فان..." /></Field>
              </div>
              <div className="two-fields">
                <Field label="الحمولة / السعة"><Input value={vehicleForm.capacity} onChange={e => setVehicleForm({ ...vehicleForm, capacity: e.target.value })} placeholder="مثال: 3.5 طن" /></Field>
                <Field label="تجهيز التبريد">
                  <Select value={vehicleForm.isRefrigerated ? 'true' : 'false'} onChange={e => setVehicleForm({ ...vehicleForm, isRefrigerated: e.target.value === 'true' })}>
                    <option value="false">غير مبردة (نقل جاف)</option>
                    <option value="true">مجهزة بوحدة تبريد / تجميد</option>
                  </Select>
                </Field>
              </div>
              {vehicleForm.isRefrigerated && (
                <div className="two-fields">
                  <Field label="أدنى حرارة تبريد (°م)"><Input type="number" step="0.5" value={vehicleForm.tempMin} onChange={e => setVehicleForm({ ...vehicleForm, tempMin: e.target.value })} placeholder="-18" /></Field>
                  <Field label="أقصى حرارة تبريد (°م)"><Input type="number" step="0.5" value={vehicleForm.tempMax} onChange={e => setVehicleForm({ ...vehicleForm, tempMax: e.target.value })} placeholder="4" /></Field>
                </div>
              )}
              <Button type="submit">＋ إضافة مركبة</Button>
            </form>
            <div className="master-list">{(db.vehicles || []).map(item => (
              <div className="master-row" key={item.id}>
                <span className="master-avatar" style={{ background: '#6366f1' }}>🚚</span>
                <span className="master-name">
                  <b>{item.plateNumber}</b>
                  <small>{item.type}{item.capacity ? ' · ' + item.capacity : ''}{item.isRefrigerated ? ' · ❄️ مبردة' : ''}</small>
                </span>
                <div className="master-actions">
                  <button type="button" className="mini-btn edit-btn" onClick={() => setEditingVehicle({ ...item })} title="تعديل المركبة">تعديل</button>
                  <button type="button" className="mini-btn danger" onClick={() => requestDelete('vehicles', item, 'المركبة')} title="حذف المركبة">حذف</button>
                  <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('vehicles', item.id)}>
                    {item.active === false ? 'تفعيل' : 'تعطيل'}
                  </button>
                </div>
              </div>
            ))}</div>
          </Panel>

          {/* Representatives */}
          <Panel>
            <SectionTitle title="المناديب ومسؤولو التسليم" subtitle={(db.representatives || []).length + ' مندوب'} />
            <form className="stack-form" onSubmit={handleAddRepresentative}>
              <Field label="اسم المندوب" required><Input value={representativeForm.name} onChange={e => setRepresentativeForm({ ...representativeForm, name: e.target.value })} placeholder="اسم المندوب الرباعي" /></Field>
              <div className="two-fields">
                <Field label="كود المندوب"><Input value={representativeForm.code} onChange={e => setRepresentativeForm({ ...representativeForm, code: e.target.value })} placeholder="اختياري (فريد)" /></Field>
                <Field label="رقم الهاتف"><Input value={representativeForm.phone} onChange={e => setRepresentativeForm({ ...representativeForm, phone: e.target.value })} placeholder="01xxxxxxxxx" /></Field>
              </div>
              <Field label="ملاحظات"><Input value={representativeForm.notes} onChange={e => setRepresentativeForm({ ...representativeForm, notes: e.target.value })} placeholder="خط السير، المنطقة..." /></Field>
              <Button type="submit">＋ إضافة مندوب</Button>
            </form>
            <div className="master-list">{(db.representatives || []).map(item => (
              <div className="master-row" key={item.id}>
                <span className="master-avatar" style={{ background: '#8b5cf6' }}>👤</span>
                <span className="master-name">
                  <b>{item.name}</b>
                  <small>{item.code ? ('كود: ' + item.code + ' · ') : ''}{item.phone || 'بدون هاتف'}</small>
                </span>
                <div className="master-actions">
                  <button type="button" className="mini-btn edit-btn" onClick={() => setEditingRepresentative({ ...item })} title="تعديل المندوب">تعديل</button>
                  <button type="button" className="mini-btn danger" onClick={() => requestDelete('representatives', item, 'المندوب')} title="حذف المندوب">حذف</button>
                  <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('representatives', item.id)}>
                    {item.active === false ? 'تفعيل' : 'تعطيل'}
                  </button>
                </div>
              </div>
            ))}</div>
          </Panel>
        </div>
      )}

      {/* -------------------- TAB 4: USERS & ROLES -------------------- */}
      {activeSettingsTab === 'users' && (
        <div className="page-stack">
          <div className="backup-alert backup-alert-info">
            <span className="backup-alert-symbol">🛡️</span>
            <div>
              <b>إدارة المستخدمين والأدوار والتحقق الخادمي:</b>
              <div>
                يتم التحقق من الجلسات والصلاحيات على الخادم المركزي. كلمات المرور تُشفر باستخدام خوارزمية <b>PBKDF2 مع SHA-512 وSalt فريد</b> ولا تُخزن كنص مكشوف.
              </div>
            </div>
          </div>

          <div className="settings-grid">
            {/* Roles */}
            <Panel>
              <SectionTitle title="الأدوار والمسميات الوظيفية" subtitle={(db.roles || []).length + ' دور'} />
              <form className="stack-form" onSubmit={handleAddRole}>
                <Field label="اسم الدور الوظيفي" required><Input value={roleForm.name} onChange={e => setRoleForm({ ...roleForm, name: e.target.value })} placeholder="مثال: مسؤول جودة، أمين مخزن" required /></Field>
                <Field label="وصف الدور والمسؤوليات"><Input value={roleForm.description} onChange={e => setRoleForm({ ...roleForm, description: e.target.value })} placeholder="وصف موجز للمسؤوليات" /></Field>
                <Button type="submit">＋ إضافة دور وظيفي</Button>
              </form>
              <div className="master-list">{(db.roles || []).map(item => (
                <div className="master-row" key={item.id}>
                  <span className="master-avatar" style={{ background: '#ec4899' }}>🛡️</span>
                  <span className="master-name">
                    <b>{item.name}</b>
                    <small>{item.description || 'بدون وصف'} · {Array.isArray(item.permissions) ? item.permissions.length + ' صلاحيات' : 'صلاحيات قياسية'}</small>
                  </span>
                  <div className="master-actions">
                    <button type="button" className="mini-btn edit-btn" onClick={() => setEditingRole({ ...item, permissions: Array.isArray(item.permissions) ? [...item.permissions] : ['read'] })} title="تعديل الدور والصلاحيات">صلاحيات</button>
                    {item.isSystem !== true && (
                      <button type="button" className="mini-btn danger" onClick={() => requestDelete('roles', item, 'الدور الوظيفي')} title="حذف الدور">حذف</button>
                    )}
                    {item.isSystem !== true && (
                      <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('roles', item.id)}>
                        {item.active === false ? 'تفعيل' : 'تعطيل'}
                      </button>
                    )}
                  </div>
                </div>
              ))}</div>
            </Panel>

            {/* Users */}
            <Panel>
              <SectionTitle title="سجل المستخدمين وحسابات الدخول" subtitle={(db.users || []).length + ' مستخدم'} />
              <form className="stack-form" onSubmit={handleAddUser}>
                <div className="two-fields">
                  <Field label="اسم المستخدم للدخول (Username)" required>
                    <Input value={userForm.username} onChange={e => setUserForm({ ...userForm, username: e.target.value })} placeholder="مثال: warehouse_mgr" required />
                  </Field>
                  <Field label="اسم العرض للمستخدم" required>
                    <Input value={userForm.name} onChange={e => setUserForm({ ...userForm, name: e.target.value })} placeholder="الاسم الكامل" required />
                  </Field>
                </div>
                <div className="two-fields">
                  <Field label="المسمى الوظيفي">
                    <Input value={userForm.title} onChange={e => setUserForm({ ...userForm, title: e.target.value })} placeholder="أمين مخزن، فني جودة..." />
                  </Field>
                  <Field label="الدور الوظيفي">
                    <Select value={userForm.roleId} onChange={e => setUserForm({ ...userForm, roleId: e.target.value })}>
                      <option value="">بدون دور محدد</option>
                      {(db.roles || []).filter(r => r.active !== false).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </Select>
                  </Field>
                </div>
                <div className="two-fields">
                  <Field label="كلمة المرور (8 خانات كحد أدنى)" required={storageMode === 'server'}>
                    <Input type="password" value={userForm.password} onChange={e => setUserForm({ ...userForm, password: e.target.value })} placeholder="••••••••" />
                  </Field>
                  <Field label="بيانات التواصل">
                    <Input value={userForm.contact} onChange={e => setUserForm({ ...userForm, contact: e.target.value })} placeholder="هاتف أو بريد" />
                  </Field>
                </div>
                <Button type="submit">＋ إضافة مستخدم جديد</Button>
              </form>
              <div className="master-list">{(db.users || []).map(item => {
                const roleObj = (db.roles || []).find(r => r.id === item.roleId)
                return (
                  <div className="master-row" key={item.id}>
                    <span className="master-avatar" style={{ background: '#3b82f6' }}>👤</span>
                    <span className="master-name">
                      <b>{item.name} {item.username ? <small style={{ color: '#0284c7' }}>({item.username})</small> : ''}</b>
                      <small>{item.title || 'موظف'} · الدور: {roleObj ? roleObj.name : '—'}</small>
                    </span>
                    <div className="master-actions">
                      <button type="button" className="mini-btn edit-btn" onClick={() => setEditingUser({ ...item, password: '' })} title="تعديل المستخدم">تعديل</button>
                      {item.roleId !== 'role-admin' && (
                        <button type="button" className="mini-btn danger" onClick={() => requestDelete('users', item, 'المستخدم')} title="حذف المستخدم">حذف</button>
                      )}
                      {item.roleId !== 'role-admin' && (
                        <button type="button" className={'link-button ' + (item.active === false ? 'is-inactive' : '')} onClick={() => toggleActive('users', item.id)}>
                          {item.active === false ? 'تفعيل' : 'تعطيل'}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}</div>
            </Panel>
          </div>
        </div>
      )}

      {/* -------------------- TAB: CENTRAL SERVER & MIGRATION -------------------- */}
      {activeSettingsTab === 'central' && (
        <CentralServerSection
          db={db}
          notify={notify}
          onRefreshAuth={onRefreshAuth}
          storageMode={storageMode}
          isServerOnline={isServerOnline}
        />
      )}

      {/* -------------------- TAB: IMMUTABLE AUDIT LOG -------------------- */}
      {activeSettingsTab === 'audit' && (
        <AuditLogSection notify={notify} />
      )}

      {/* -------------------- TAB 5: SYSTEM & BACKUP & UNITS -------------------- */}
      {activeSettingsTab === 'system' && (
        <div className="page-stack">
          {/* Backup Management Panel */}
          <Panel>
            <SectionTitle title="إدارة وحماية النسخ الاحتياطية" subtitle="تصدير مشفر واستيراد آمن مع فحص النزاهة وحل التعارضات" />
            <div className="backup-controls-layout">
              <div className="backup-action-card">
                <div className="backup-action-icon">🔒</div>
                <h3>تصدير نسخة مشفّرة (موصى به)</h3>
                <p>تشفير كامل للبيانات باستخدام AES-256-GCM مع اشتقاق المفاتيح بـ PBKDF2 لحماية معلومات المصنع.</p>
                <Button variant="primary" onClick={() => setShowExportModal(true)}>
                  🔒 تصدير نسخة مشفرة الآن
                </Button>
              </div>

              <div className="backup-action-card">
                <div className="backup-action-icon">📥</div>
                <h3>استيراد ودمج نسخة احتياطية</h3>
                <p>دعم استيراد النسخ المشفرة وغير المشفرة مع فحص المخطط وسلامة المعرفات وحل التعارضات.</p>
                <input
                  type="file"
                  ref={importRef}
                  style={{ display: 'none' }}
                  accept=".json,application/json"
                  onChange={handleFileSelected}
                />
                <Button variant="outline" onClick={() => importRef.current?.click()}>
                  📂 اختيار ملف نسخة للاستيراد
                </Button>
              </div>

              <div className="backup-action-card legacy-card">
                <div className="backup-action-icon">⚠️</div>
                <h3>تصدير نصي مكشوف (توافق)</h3>
                <p>تصدير ملف JSON غير مشفّر بدون كلمة مرور. لا يوصى باستخدامه إلا لأغراض التشخيص الداخلي.</p>
                <Button variant="danger" onClick={exportLegacyPlaintext}>
                  تصدير نصي غير مشفر
                </Button>
              </div>
            </div>
          </Panel>

          {/* Factory Reset Panel */}
          <Panel>
            <SectionTitle title="إعادة ضبط المصنع" subtitle="اختيار بيانات أو تقارير محددة لمسحها وإرجاع النظام إلى حالة الاستخدام الأولى" />
            <div className="backup-alert backup-alert-danger" style={{ marginBottom: '14px' }}>
              <span className="backup-alert-symbol">⚠️</span>
              <div>
                <b>الحذف نهائي ويؤثر على السجلات التابعة.</b>
                <div>ستظهر لك معاينة تفصيلية قبل التنفيذ. ينشئ النظام نسخة أمان تلقائياً، ويمكن اختيار حذف النسخ السابقة ونسخة الأمان بعد نجاح الإعادة.</div>
              </div>
            </div>
            <Button variant="danger" type="button" onClick={openFactoryReset} disabled={!canFactoryReset}>
              🏭 إعداد إعادة ضبط المصنع
            </Button>
            {!canFactoryReset && (
              <p className="field-hint" style={{ marginTop: '10px' }}>
                تتطلب هذه الخاصية اتصالاً بالخادم المركزي وحساباً بصلاحيات إدارة المستخدمين والنسخ الاحتياطي.
              </p>
            )}
          </Panel>

          {/* PWA Application Installation Panel */}
          <Panel>
            <SectionTitle title="📱 تثبيت النظام والتشغيل دون انقطاع (PWA)" subtitle="تثبيت التطبيق على جهاز الكمبيوتر أو الهاتف ودعم العمل دون اتصال بالإنترنت" />
            <div className="backup-controls-layout">
              <div className="backup-action-card">
                <div className="backup-action-icon">📱</div>
                <h3>{isStandalone ? 'تطبيق مستقل مثبت (PWA جاهز)' : 'تثبيت تطبيق مصنع البكر على جهازك'}</h3>
                <p>
                  {isStandalone
                    ? 'النظام مثبت ويعمل كتطبيق مستقل على جهازك مع دعم التخزين المحلي والتشغيل المستمر دون اتصال.'
                    : 'يمكنك تثبيت النظام كتطبيق على جهازك للوصول المباشر من سطح المكتب أو الشاشة الرئيسية والاستفادة من سرعة الاستجابة.'}
                </p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
                  {!isStandalone && installPrompt && (
                    <Button variant="primary" onClick={onInstallApp}>
                      📲 تثبيت التطبيق الآن
                    </Button>
                  )}
                  {onShowInstallGuide && (
                    <Button variant={isStandalone ? 'secondary' : 'outline'} onClick={onShowInstallGuide}>
                      ℹ️ عرض دليل وإرشادات التثبيت
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </Panel>

          {/* Custom Units Panel */}
          <Panel>
            <SectionTitle title="وحدات القياس المخصصة" subtitle="تعريف وحدات وزن وأعداد إضافية في النظام" />
            <form className="stack-form" onSubmit={addCustomUnit}>
              <div className="two-fields">
                <Field label="اسم الوحدة"><Input value={customUnit.name} onChange={e => setCustomUnit({ ...customUnit, name: e.target.value })} placeholder="مثال: طن، قفص، دستة" /></Field>
                <Field label="رمز الوحدة"><Input value={customUnit.id} onChange={e => setCustomUnit({ ...customUnit, id: e.target.value })} placeholder="مثال: ton, box" /></Field>
              </div>
              <div className="two-fields">
                <Field label="نوع الوحدة">
                  <Select value={customUnit.type} onChange={e => setCustomUnit({ ...customUnit, type: e.target.value, allowDecimals: e.target.value !== 'count' })}>
                    <option value="weight">وزن</option>
                    <option value="volume">حجم / سعة</option>
                    <option value="count">عدد / عبوة</option>
                  </Select>
                </Field>
                <Field label="معامل التحويل إلى وحدة الأساس"><Input type="number" step="0.0001" min="0.0001" value={customUnit.factorToBase} onChange={e => setCustomUnit({ ...customUnit, factorToBase: e.target.value })} placeholder="1" /></Field>
              </div>
              <Button type="submit">＋ إضافة الوحدة للنظام</Button>
            </form>
            <div className="master-list">{(db.settings?.units || []).map(u => (
              <div className="master-row" key={u.id}>
                <span className="master-avatar" style={{ background: '#64748b' }}>⚖️</span>
                <span className="master-name"><b>{u.name} ({u.id})</b><small>نوع: {u.type} · معامل: {u.factorToBase}</small></span>
              </div>
            ))}</div>
          </Panel>
        </div>
      )}

      {/* -------------------- TAB 6: OPERATIONAL REPORTS & PRINTING -------------------- */}
      {activeSettingsTab === 'reports' && (
        <OperationalReports db={db} />
      )}


      {/* -------------------- MODALS (extracted) -------------------- */}
      <SettingsModals
        db={db}
        actionError
        activeActionTab
        allUnits
        applyMerge
        applyReplace
        confirmReplaceChecked
        decryptError
        decryptPassword
        deleteTarget
        editingMaterial
        editingRecipient
        editingRepresentative
        editingRole
        editingStorageLocation
        editingSupplier
        editingUser
        editingVehicle
        editingWarehouse
        executeDeleteTarget
        executeFactoryResetSelection
        exportConfirmPassword
        exportError
        exportPassword
        factoryResetConfirmation
        factoryResetError
        factoryResetPassword
        factoryResetPreview
        factoryResetSelection
        handleDecryptAndProceed
        handleEncryptedExport
        handleProceedLegacyPlaintext
        handleSaveEditDistributor
        handleSaveEditMaterial
        handleSaveEditRepresentative
        handleSaveEditRole
        handleSaveEditStorageLocation
        handleSaveEditSupplier
        handleSaveEditUser
        handleSaveEditVehicle
        handleSaveEditWarehouse
        id
        importedData
        isApplying
        isDecrypting
        isDeleting
        isExporting
        isFactoryResetLoading
        mergeAnalysis
        mergeStats
        name
        previewFactoryResetSelection
        setActiveActionTab
        setConfirmReplaceChecked
        setDecryptPassword
        setDeleteTarget
        setEditingMaterial
        setEditingRecipient
        setEditingRepresentative
        setEditingRole
        setEditingStorageLocation
        setEditingSupplier
        setEditingUser
        setEditingVehicle
        setEditingWarehouse
        setExportConfirmPassword
        setExportPassword
        setFactoryResetConfirmation
        setFactoryResetError
        setFactoryResetPassword
        setFactoryResetPreview
        setShowActionModal
        setShowDecryptModal
        setShowExportModal
        setShowFactoryResetMasterChoices
        setShowFactoryResetModal
        setShowFactoryResetReportChoices
        setShowLegacyWarningModal
        setShowResultModal
        showActionModal
        showDecryptModal
        showDecryptPass
        showExportModal
        showExportPass
        showFactoryResetMasterChoices
        showFactoryResetModal
        showFactoryResetReportChoices
        showLegacyWarningModal
        showResultModal
        toggleFactoryResetGroup
        toggleFactoryResetOption
      />
    </div>
  )
}
