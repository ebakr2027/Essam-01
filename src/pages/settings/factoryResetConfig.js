export const FACTORY_RESET_GROUPS = [
  {
    title: 'البيانات الأساسية',
    description: 'تعريفات المصنع وحساباته التي تُستخدم في التشغيل اليومي.',
    options: [
      { key: 'master_suppliers', label: 'الموردون', description: 'يشمل سجلات استلام وفحص الخامات المرتبطة بهم.' },
      { key: 'master_materials', label: 'الخامات', description: 'يشمل المنتجات التي تعتمد وصفاتها على هذه الخامات والتشغيلات التابعة.' },
      { key: 'master_products', label: 'المنتجات والوصفات', description: 'يشمل أوامر الإنتاج والتشغيلات وحركات الصرف المرتبطة.' },
      { key: 'master_warehouses', label: 'المخازن ومواقع التخزين', description: 'يشمل أرصدة التشغيلات والحركات المرتبطة بالمخازن.' },
      { key: 'master_distributors', label: 'جهات التوزيع', description: 'يشمل أذونات الصرف والمرتجعات المرتبطة.' },
      { key: 'master_fleet', label: 'المركبات والمندوبون', description: 'يشمل أذونات الصرف التي تشير إليهم.' },
      { key: 'master_accounts', label: 'المستخدمون والأدوار والصلاحيات', description: 'يحذف كل الحسابات والأدوار ويعيد فتح إعداد مسؤول أول مرة.' },
      { key: 'master_settings', label: 'إعدادات المصنع والوحدات المخصصة', description: 'يعيد اسم المصنع والوحدات إلى الإعدادات الافتراضية.' }
    ]
  },
  {
    title: 'التقارير والسجلات التشغيلية',
    description: 'التقارير تُبنى من سجلات التشغيل نفسها؛ حذف تقرير يحذف مصدر بياناته وما يرتبط به.',
    options: [
      { key: 'report_raw_receiving', label: 'تقارير استلام وفحص الخامات', description: 'يحذف تشغيلات الخامات وقرارات فحصها، والتشغيلات التابعة.' },
      { key: 'report_production', label: 'تقارير الإنتاج وأوامر التشغيل', description: 'يحذف أوامر الإنتاج والتشغيلات النهائية التي نتجت عنها.' },
      { key: 'report_finished_inventory', label: 'تقارير مخزون المنتجات النهائية', description: 'يحذف التشغيلات النهائية وما يرتبط بها من صرف ومرتجعات.' },
      { key: 'report_dispatches', label: 'تقارير أذونات الصرف والتوزيع', description: 'يحذف الأذونات ومرتجعاتها وحركاتها المرتبطة، مع إبقاء الأرصدة الحالية كما هي.' },
      { key: 'report_returns', label: 'تقارير المرتجعات وفحصها', description: 'يحذف سجلات المرتجعات وقرارات فحصها.' },
      { key: 'report_quality_records', label: 'نماذج وسجلات الجودة', description: 'يحذف سجلات الفحوصات التشغيلية التي أُدخلت في نماذج الجودة.' },
      { key: 'report_movements', label: 'تقارير حركات المخزون', description: 'يحذف سجل الحركات فقط، مع إبقاء أرصدة المخزون الحالية.' },
      { key: 'report_audit', label: 'سجل التدقيق والترحيلات', description: 'يحذف سجلات الرقابة والترحيل؛ سيُسجل النظام عملية الإعادة الجديدة.' },
      { key: 'report_backups', label: 'النسخ الاحتياطية السابقة', description: 'يحذف نسخ النظام السابقة ونسخة ما قبل الإعادة بعد نجاح العملية.' }
    ]
  }
]

export const FACTORY_RESET_COLLECTION_LABELS = {
  suppliers: 'الموردون', materials: 'الخامات', products: 'المنتجات', warehouses: 'المخازن',
  storageLocations: 'مواقع التخزين', distributors: 'جهات التوزيع', vehicles: 'المركبات',
  representatives: 'المندوبون', users: 'المستخدمون', roles: 'الأدوار', rawLots: 'تشغيلات الخامات',
  productionOrders: 'أوامر الإنتاج', finishedLots: 'تشغيلات المنتجات النهائية', dispatches: 'أذونات الصرف',
  returns: 'المرتجعات', qualityRecords: 'سجلات الجودة', movements: 'حركات المخزون'
}

export const EMPTY_FACTORY_RESET_SELECTION = Object.fromEntries(
  FACTORY_RESET_GROUPS.flatMap(group => group.options.map(option => [option.key, false]))
)

