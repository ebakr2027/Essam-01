const resultOptions = [
  { value: '', label: '—' },
  { value: 'pass', label: 'مطابق / سليم' },
  { value: 'fail', label: 'غير مطابق / يحتاج إجراء' },
  { value: 'na', label: 'لا ينطبق' }
]

const yesNoOptions = [
  { value: '', label: '—' },
  { value: 'yes', label: 'نعم' },
  { value: 'no', label: 'لا' }
]

const shifts = [
  { value: 'الأولى (A)', label: 'الوردية الأولى (A)' },
  { value: 'الثانية (B)', label: 'الوردية الثانية (B)' }
]

const report = (code, name, category, table, extra = {}) => ({
  id: `factory-${code.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}`,
  code,
  name,
  category,
  factoryReport: true,
  reportPeriod: 'date',
  fields: [],
  table,
  ...extra
})

const columns = (definitions) => definitions.map(([key, label, type = 'text', options]) => ({
  key,
  label,
  type,
  ...(options ? { options } : {})
}))

const checklistRows = (labels) => labels.map((label, index) => ({ id: `check-${index + 1}`, label }))
const dayRows = (count = 31) => Array.from({ length: count }, (_, index) => ({ id: `day-${index + 1}`, label: String(index + 1) }))
const monthColumns = (count = 31) => Array.from({ length: count }, (_, index) => ({ key: `day${index + 1}`, label: String(index + 1), type: 'select', options: resultOptions }))
const dailyChecklistColumns = columns([
  ['result', 'النتيجة', 'select', resultOptions],
  ['correctiveAction', 'الإجراء التصحيحي', 'text'],
  ['notes', 'ملاحظات', 'text']
])

const reports = []
const add = (...args) => reports.push(report(...args))

// نماذج رقابة المواد الخام والتشغيل
add('FP-34-01', 'مراقبة استخدام المواد الحافظة', 'جودة المواد الخام', {
  caption: 'سجل المواد الحافظة المستخدمة',
  rows: [{ id: 'preservative-1', label: 'نيتريت الصوديوم' }],
  columns: columns([
    ['preservative', 'المادة الحافظة', 'text'],
    ['quantity', 'الكمية', 'number'],
    ['unit', 'الوحدة', 'text']
  ]),
  allowAddRows: false,
  notesLabel: 'ملاحظات / الإجراء المتخذ',
  notices: ['الحد المسموح للنيتريت: لا يزيد عن 80 جزءًا في المليون.']
}, {
  fields: [
    { key: 'product', label: 'المنتج', type: 'text', required: true },
    { key: 'batchCount', label: 'عدد التشغيلات', type: 'number' },
    { key: 'batchWeight', label: 'وزن الخلطة (كجم)', type: 'number' },
    { key: 'qualityEngineer', label: 'مهندس الجودة', type: 'text' },
    { key: 'qualityManager', label: 'مدير الجودة', type: 'text' }
  ]
})

add('PL-CTRL', 'مراقبة البالتات الخشبية', 'جودة المواد الخام', {
  caption: 'سجل مراقبة البالتات الخشبية',
  rows: dayRows(),
  columns: columns([
    ['undamaged', 'سليمة دون كسر أو شرخ', 'select', resultOptions],
    ['pestFree', 'خالية من الحشرات', 'select', resultOptions],
    ['clean', 'نظيفة وخالية من الأوساخ', 'select', resultOptions],
    ['chemicalFree', 'خالية من التلوث الكيميائي', 'select', resultOptions],
    ['correctiveAction', 'الإجراء المتخذ', 'text'],
    ['responsible', 'القائم بالفحص', 'text']
  ]),
  dynamicMonthRows: true,
  period: 'month',
  notesLabel: 'ملاحظات'
})

const metalTestColumns = [
  ...columns([
    ['product', 'اسم الصنف', 'text'],
    ['productionDate', 'تاريخ الإنتاج', 'date'],
    ['batchNumber', 'رقم التشغيلة', 'text'],
    ['quantity', 'الكمية المفحوصة', 'number'],
    ['unit', 'الوحدة', 'select', [{ value: 'قطعة', label: 'قطعة' }, { value: 'كرتونة', label: 'كرتونة' }]]
  ]),
  ...['AM 8', 'AM 10', 'AM 12', 'PM 2', 'PM 4', 'PM 6'].map((time, index) => ({ key: `test${index + 1}`, label: `اختبار ${time}`, type: 'select', options: resultOptions }))
]
add('FP-14-07', 'تفتيش كاشف المعادن', 'عمليات التصنيع', {
  caption: 'سجل قراءات تفتيش المعادن',
  rows: [{ id: 'metal-test-1', label: '1' }],
  columns: metalTestColumns,
  allowAddRows: true,
  rowLabel: 'م',
  notesLabel: 'ملاحظات'
}, {
  fields: [{ key: 'device', label: 'رقم / اسم الجهاز', type: 'text' }]
})

// السلوك الصحي والمخالفات الصحية: خمسة أقسام لكل نموذج
const areas = [
  ['A', 'صالة تصنيع اللانشون'],
  ['B', 'صالة تعبئة اللانشون'],
  ['C', 'صالة التشكيل'],
  ['D', 'صالة المجمدات'],
  ['E', 'صالة التجهيز']
]

const behaviorItems = [
  'توافر ماء دافئ بأحواض غسل الأيدي', 'توافر صابون مضاد للبكتيريا', 'وجود مجفف أو وسيلة تجفيف للأيدي',
  'نظافة أحواض ووحدات غسل الأيدي', 'الالتزام بالزي المخصص للعمل', 'الالتزام بالحذاء المخصص للعمل',
  'عدم ارتداء الحلي أو الإكسسوارات', 'تقليم الأظافر ونظافتها', 'عدم وضع طلاء أو أظافر تركيبية',
  'عدم ظهور أعراض مرضية أو جروح مكشوفة', 'ارتداء غطاء الرأس بشكل صحيح', 'ارتداء قفازات الأيدي',
  'ارتداء الكمامة والمعطف', 'عدم تناول الطعام أو الشراب داخل صالات الإنتاج',
  'عدم وجود آثار تدخين أو مخلفات سجائر', 'غسل الأيدي وتعقيمها حسب التعليمات'
]
const behaviorTimes = ['8:00 ص', '10:00 ص', '12:00 ظ', '2:00 م', '4:00 م', '6:00 م']

for (const [suffix, area] of areas) {
  const code = `FP-25-17-${suffix}`
  add(code, `متابعة السلوك الصحي — ${area}`, 'السلوك الصحي والمخالفات الصحية', {
    caption: 'متابعة ممارسات النظافة الشخصية وممارسات التصنيع الجيد (GHP)',
    rows: checklistRows(behaviorItems),
    columns: behaviorTimes.map((time, index) => ({ key: `time${index + 1}`, label: time, type: 'select', options: resultOptions })),
    rowLabel: 'البند',
    notesLabel: 'ملاحظات ومسؤول المتابعة'
  }, { fields: [{ key: 'area', label: 'الصالة', type: 'text', defaultValue: area }] })

  const violationCode = `FP-25-18-${suffix}`
  add(violationCode, `تسجيل المخالفات الصحية — ${area}`, 'السلوك الصحي والمخالفات الصحية', {
    caption: 'أسماء العاملين المخالفين للشروط الصحية',
    rows: Array.from({ length: 15 }, (_, index) => ({ id: `violation-${index + 1}`, label: String(index + 1) })),
    columns: columns([
      ['employeeName', 'اسم العامل', 'text'],
      ['employeeCode', 'كود العامل', 'text'],
      ['violation', 'المخالفة', 'text'],
      ['repeatCount', 'تكرار المخالفة خلال الشهر', 'number'],
      ['penalty', 'العقوبة / الإجراء', 'text']
    ]),
    rowLabel: 'م',
    notesLabel: 'ملاحظات'
  }, { fields: [{ key: 'area', label: 'الصالة', type: 'text', defaultValue: area }] })
}

// النظافة الشهرية للأدوار والمصاعد
const monthlyAreas = [
  ['A', 'الدور الأرضي', ['الحمامات', 'الأرضيات والمنصات', 'الممرات', 'البالوعات', 'التجهيزات', 'المخازن', 'الأسقف', 'الجدران']],
  ['B', 'الدور الأول', ['الحمامات', 'الأرضيات والمنصات', 'الممرات', 'البالوعات', 'التجهيزات', 'المخازن', 'الأسقف', 'الجدران']],
  ['C', 'الدور الثاني', ['الحمامات', 'الأرضيات والمنصات', 'الممرات', 'البالوعات', 'التجهيزات', 'المخازن', 'الأسقف', 'الجدران']],
  ['D', 'الأسانسير (S)', ['أرضية الأسانسير', 'الجدران والأبواب', 'الأزرار', 'التهوية']],
  ['E', 'الأسانسير (L)', ['أرضية الأسانسير', 'الجدران والأبواب', 'الأزرار', 'التهوية']]
]
for (const [suffix, area, items] of monthlyAreas) {
  const code = `FP-25-11-${suffix}`
  add(code, `قائمة النظافة الشهرية — ${area}`, 'النظافة الشهرية', {
    caption: `متابعة نظافة ${area}`,
    rows: checklistRows(items),
    columns: monthColumns(),
    dynamicMonthColumns: true,
    rowLabel: 'المكان / البند',
    period: 'month',
    notesLabel: 'ملاحظات الشهر'
  }, { fields: [{ key: 'area', label: 'المكان', type: 'text', defaultValue: area }] })
}

// درجات الحرارة والرطوبة في صالات التصنيع
for (const [suffix, area] of areas) {
  const code = `FP-25-27-${suffix}`
  add(code, `سجل الحرارة والرطوبة — ${area}`, 'حرارة ورطوبة صالات التصنيع', {
    caption: `قراءات درجات الحرارة والرطوبة النسبية — ${area}`,
    rows: dayRows(),
    columns: columns([
      ['temperatureAM', 'الحرارة صباحًا (°م)', 'number'],
      ['temperaturePM', 'الحرارة مساءً (°م)', 'number'],
      ['humidityAM', 'الرطوبة صباحًا (%)', 'number'],
      ['humidityPM', 'الرطوبة مساءً (%)', 'number'],
      ['correctiveAction', 'الإجراء التصحيحي', 'text'],
      ['notes', 'ملاحظات', 'text']
    ]),
    dynamicMonthRows: true,
    rowLabel: 'اليوم / التاريخ',
    period: 'month',
    notesLabel: 'ملاحظات عامة',
    notices: ['الحد الأعلى لدرجة حرارة الصالة 25°م.', 'النسبة المستهدفة للرطوبة النسبية من 40% إلى 60%.']
  }, { fields: [{ key: 'area', label: 'الصالة', type: 'text', defaultValue: area }] })
}

// سجلات درجات حرارة الثلاجات — أسبوع × 7 أيام × 12 قراءة
const fridgeAreas = [
  ['A', 'ثلاجة تبريد 1', 'تبريد', 4], ['B', 'ثلاجة تبريد 2', 'تبريد', 4], ['C', 'ثلاجة تبريد 3', 'تبريد', 4],
  ['D', 'ثلاجة تبريد 4', 'تبريد', 4], ['E', 'ثلاجة تجميد 1', 'تجميد', -18], ['F', 'ثلاجة تجميد 2', 'تجميد', -18],
  ['G', 'ثلاجة تجميد 3', 'تجميد', -18], ['H', 'ثلاجة تجميد 4', 'تجميد', -18], ['I', 'ثلاجة تجميد 5', 'تجميد', -18]
]
const readingTimes = ['6 ص', '8 ص', '10 ص', '12 ظ', '2 م', '4 م', '6 م', '8 م', '10 م', '12 ل', '2 ص', '4 ص']
for (const [suffix, area, type, target] of fridgeAreas) {
  const code = `FP-25-08-${suffix}`
  add(code, `درجات حرارة ${area}`, 'درجات حرارة الثلاجات', {
    caption: `سجل درجات حرارة ${area}`,
    rows: ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'].map((day, index) => ({ id: `week-${index + 1}`, label: day })),
    columns: [
      ...readingTimes.map((time, index) => ({ key: `reading${index + 1}`, label: time, type: 'number' })),
      ...columns([
        ['correctiveAction', 'الإجراء التصحيحي', 'text'],
        ['notes', 'ملاحظات', 'text']
      ])
    ],
    rowLabel: 'اليوم / التاريخ',
    period: 'week',
    notesLabel: 'ملاحظات عامة',
    notices: [`درجة الحرارة المستهدفة: ${target}°م.`]
  }, {
    fields: [
      { key: 'area', label: 'الموقع', type: 'text', defaultValue: area },
      { key: 'storageType', label: 'نوع التخزين', type: 'text', defaultValue: type },
      { key: 'targetTemperature', label: 'الدرجة المستهدفة (°م)', type: 'number', defaultValue: target }
    ]
  })
}

// نظافة صالات التصنيع ومعداتها
const productionAreas = [
  ['A', 'صالة تصنيع اللانشون'], ['B', 'صالة تعبئة اللانشون'], ['C', 'صالة التشكيل'], ['D', 'صالة المجمدات'], ['E', 'صالة التجهيز']
]
const hygieneItems = ['الأرضيات', 'المصارف', 'الحوائط', 'الأحواض', 'الترابيزات', 'التخلص من المخلفات', 'البالوعات', 'الستائر البلاستيكية']
for (const [suffix, area] of productionAreas) {
  const code = `FP-25-13-${suffix}`
  add(code, `نظافة ${area}`, 'نظافة صالات التصنيع', {
    caption: `متابعة نظافة ${area}`,
    rows: checklistRows(hygieneItems),
    columns: columns([
      ['cleanliness', 'مستوى النظافة', 'select', resultOptions],
      ['disinfection', 'التطهير', 'select', resultOptions],
      ['correctiveAction', 'الإجراء التصحيحي', 'text'],
      ['notes', 'ملاحظات', 'text']
    ]),
    notesLabel: 'ملاحظات عامة'
  }, { fields: [{ key: 'area', label: 'المكان', type: 'text', defaultValue: area }] })
}

const equipmentByArea = [
  ['A', 'صالة تصنيع اللانشون', ['المفرمة', 'الكاتر', 'الخلاطة', 'الفيلر', 'الدباسة', 'الفرن البخاري', 'أواني النقل والاستنالس', 'تروليات النقل']],
  ['B', 'صالة تعبئة اللانشون', ['ماكينة التعبئة', 'ماكينة اللحام', 'ميزان التعبئة', 'السير الناقل', 'ترابيزات التعبئة', 'السكاكين', 'الأواني والصواني']],
  ['C', 'صالة التشكيل', ['ماكينة التشكيل', 'الخلاطة', 'السير الناقل', 'القوالب', 'الميزان', 'الأواني والصواني']],
  ['D', 'صالة المجمدات', ['الفريزر', 'ماكينة التشكيل', 'السير الناقل', 'الميزان', 'ترابيزات العمل', 'الأواني والصواني']],
  ['E', 'صالة التجهيز', ['معدات التجهيز', 'ماكينة الفرم', 'الخلاطة', 'ترابيزات العمل', 'السكاكين', 'الأواني والصواني']]
]
for (const [suffix, area, items] of equipmentByArea) {
  const code = `FP-25-14-${suffix}`
  add(code, `نظافة معدات ${area}`, 'نظافة معدات التصنيع', {
    caption: `متابعة نظافة معدات ${area}`,
    rows: checklistRows(items),
    columns: columns([
      ['frequency', 'الفترة الزمنية', 'text'],
      ['clean', 'النظافة', 'select', resultOptions],
      ['disinfected', 'التطهير', 'select', resultOptions],
      ['condition', 'الحالة', 'select', resultOptions],
      ['notes', 'ملاحظات', 'text']
    ]),
    notesLabel: 'ملاحظات عامة'
  }, { fields: [{ key: 'area', label: 'المكان', type: 'text', defaultValue: area }] })
}

const utensilAreas = [
  ['A', 'صالة تصنيع اللانشون', ['سكاكين', 'ألواح تقطيع', 'صواني', 'أحواض', 'مغارف']],
  ['B', 'صالة تعبئة اللانشون', ['سكاكين', 'مقصات', 'صواني', 'موازين', 'أدوات التعبئة']],
  ['C', 'صالات المصنعات', ['سكاكين', 'ألواح تقطيع', 'أواني', 'مغارف', 'أدوات يدوية']]
]
for (const [suffix, area, items] of utensilAreas) {
  const code = `FP-25-15-${suffix}`
  add(code, `نظافة أدوات ${area}`, 'نظافة أدوات التصنيع', {
    caption: `سجل نظافة أدوات ${area}`,
    rows: checklistRows(items),
    columns: columns([
      ['toolType', 'نوع الأداة', 'text'],
      ['received', 'العدد المستلم', 'number'],
      ['delivered', 'العدد المسلم', 'number'],
      ['clean', 'تم التنظيف', 'select', resultOptions],
      ['disinfected', 'تم التطهير', 'select', resultOptions],
      ['condition', 'الحالة', 'select', resultOptions],
      ['signature', 'توقيع المستلم', 'text']
    ]),
    notesLabel: 'ملاحظات وإجراءات المتابعة'
  }, { fields: [{ key: 'area', label: 'المكان', type: 'text', defaultValue: area }] })
}

// رصيف الاستلام والتحميل
const receivingChecks = [
  'درجة حرارة وحدة النقل للمواد المبردة (1–5°م)',
  'درجة حرارة وحدة النقل للمواد المجمدة (-18 إلى -16°م)',
  'درجة حرارة النقل للمواد الجافة ومواد التعبئة والتغليف (25–30°م)',
  'وحدة النقل مغطاة ومحكمة الغلق وتمنع دخول الآفات والملوثات',
  'سلامة وحدة النقل والأبواب قبل التحميل',
  'نظافة وسيلة النقل',
  'سلامة التعبئة والتغليف والبيانات التعريفية للأصناف',
  'عدم وجود نشاط حشري داخل وسيلة النقل أو الأصناف',
  'الفصل بين الخامات والأصناف لمنع التلوث العرضي',
  'نظافة البالتات وخلوها من بقايا المواد السابقة',
  'خلو السيارة من الروائح أو الملوثات الغريبة'
]
const vehicleColumns = columns([
  ['result', 'مطابق / غير مطابق', 'select', resultOptions],
  ['notes', 'ملاحظات', 'text'],
  ['correctiveAction', 'الإجراء التصحيحي', 'text']
])
add('FP-25-06-IN', 'فحص سيارات الموردين والنقل — الاستلام', 'رصيف الاستلام', {
  caption: 'قائمة فحص سيارات نقل الأغذية عند الاستلام',
  rows: checklistRows(receivingChecks), columns: vehicleColumns,
  notesLabel: 'ملاحظات عامة', notices: ['لا تترك الخامات المبردة أو المجمدة على رصيف الاستلام؛ تُنقل مباشرة إلى مواقع الحفظ المناسبة.']
}, {
  fields: [
    { key: 'vehicle', label: 'رقم / نوع السيارة', type: 'text', required: true },
    { key: 'supplier', label: 'المورد', type: 'text', required: true },
    { key: 'driver', label: 'السائق', type: 'text' },
    { key: 'arrivalTime', label: 'وقت الوصول', type: 'time' }
  ]
})

add('FP-25-06-OUT', 'فحص سيارة التوزيع والتحميل', 'رصيف التحميل', {
  caption: 'قائمة فحص سيارات النقل قبل التحميل والتوزيع',
  rows: checklistRows([
    'درجة حرارة صندوق النقل مناسبة لنوع المنتج', 'نظافة السيارة من الداخل', 'سلامة الأبواب والجوانب والإغلاق',
    'عدم وجود روائح أو آثار تلوث', 'خلو السيارة من الآفات', 'سلامة أرضية صندوق النقل',
    'مطابقة درجة حرارة السيارة للحمولة', 'سلامة العبوات قبل التحميل', 'توافر بيانات السيارة والسائق'
  ]), columns: vehicleColumns, notesLabel: 'ملاحظات عامة'
}, {
  fields: [
    { key: 'vehicle', label: 'رقم السيارة', type: 'text', required: true },
    { key: 'driver', label: 'السائق / المندوب', type: 'text' },
    { key: 'temperature', label: 'درجة حرارة السيارة (°م)', type: 'number' },
    { key: 'distributor', label: 'الموزع / جهة التسليم', type: 'text' }
  ]
})

add('FP-32-01', 'استلام الخامات الجافة ومواد التعبئة والتغليف', 'رصيف الاستلام', {
  caption: 'سجل استلام الخامات الجافة ومواد التعبئة والتغليف',
  rows: [{ id: 'receipt-1', label: '1' }],
  columns: columns([
    ['supplier', 'المورد', 'text'], ['material', 'الصنف / الخامة', 'text'], ['receiptTime', 'وقت الاستلام', 'time'],
    ['documentNo', 'رقم المستند', 'text'], ['batchNumber', 'رقم التشغيلة', 'text'], ['quantity', 'الكمية', 'number'],
    ['productionDate', 'تاريخ الإنتاج', 'date'], ['expiryDate', 'تاريخ الانتهاء', 'date'],
    ['packaging', 'سلامة العبوة', 'select', resultOptions], ['visual', 'الفحص الظاهري', 'select', resultOptions],
    ['decision', 'القرار', 'select', [{ value: '', label: '—' }, { value: 'مقبول', label: 'مقبول' }, { value: 'مرفوض', label: 'مرفوض' }]]
  ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات / سبب الرفض'
}, { fields: [{ key: 'shift', label: 'الوردية', type: 'select', options: shifts }] })

add('FP-32-02', 'استلام لحوم ودواجن', 'رصيف الاستلام', {
  caption: 'سجل استلام اللحوم والدواجن',
  rows: [{ id: 'receipt-1', label: '1' }],
  columns: columns([
    ['supplier', 'المورد', 'text'], ['material', 'الصنف', 'text'], ['batchNumber', 'رقم التشغيلة (Batch)', 'text'],
    ['quantity', 'الوزن / الكمية', 'number'], ['receiptTime', 'وقت الاستلام', 'time'], ['productionDate', 'تاريخ الإنتاج', 'date'],
    ['expiryDate', 'تاريخ الانتهاء', 'date'], ['productTemperature', 'حرارة المنتج (°م)', 'number'],
    ['vehicleTemperature', 'حرارة السيارة (°م)', 'number'], ['packaging', 'سلامة العبوات', 'select', resultOptions],
    ['visual', 'الفحص الظاهري والحسي', 'select', resultOptions], ['decision', 'القرار النهائي', 'select', [{ value: '', label: '—' }, { value: 'مقبول', label: 'مقبول' }, { value: 'مرفوض', label: 'مرفوض' }]]
  ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات الجودة'
}, { fields: [{ key: 'supplier', label: 'المورد', type: 'text' }, { key: 'shift', label: 'الوردية', type: 'select', options: shifts }] })

add('FP-25-07', 'فحص تحميل المنتج النهائي', 'رصيف التحميل', {
  caption: 'سجل فحص التحميل',
  rows: [{ id: 'loading-1', label: '1' }],
  columns: columns([
    ['product', 'المنتج', 'text'], ['batchNumber', 'رقم التشغيلة', 'text'], ['quantity', 'الكمية', 'number'],
    ['expiryDate', 'تاريخ الانتهاء', 'date'], ['temperature', 'درجة الحرارة (°م)', 'number'],
    ['packaging', 'سلامة العبوة', 'select', resultOptions], ['label', 'مطابقة الملصق', 'select', resultOptions],
    ['vehicle', 'رقم السيارة', 'text'], ['notes', 'ملاحظات', 'text']
  ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات / إجراء تصحيحي'
}, { fields: [{ key: 'distributor', label: 'الموزع / جهة التسليم', type: 'text' }, { key: 'driver', label: 'السائق', type: 'text' }] })

// عمليات التصنيع والتعبئة
add('FP-25-01', 'تسجيل عمليات تصنيع اللانشون', 'عمليات التصنيع', {
  caption: 'تسجيل مراحل تصنيع اللانشون',
  rows: [{ id: 'production-1', label: '1' }],
  columns: columns([
    ['product', 'اسم المنتج', 'text'], ['batchNumber', 'رقم الباتش', 'text'], ['productionDate', 'تاريخ الإنتاج', 'date'],
    ['expiryDate', 'تاريخ الانتهاء', 'date'], ['shelfLife', 'مدة الصلاحية (يوم)', 'number'], ['meatType', 'نوع اللحم', 'text'],
    ['mincingTemp', 'حرارة الفرم (°م)', 'number'], ['mincingPlate', 'رقم الوش', 'text'], ['deboner', 'جهاز فصل العظم', 'select', yesNoOptions],
    ['mixTemp', 'حرارة الخلط (°م)', 'number'], ['mixTime', 'مدة الخلط (دقيقة)', 'number'], ['spices', 'إضافة التوابل', 'select', yesNoOptions],
    ['cutterTemp', 'حرارة الكاتر (°م)', 'number'], ['cutDuration', 'مدة التنعيم (دقيقة)', 'number'],
    ['tumblerTime', 'وقت التامبلر', 'text'], ['vacuum', 'ضغط التفريغ (Bar)', 'number'], ['notes', 'ملاحظات', 'text']
  ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات عامة'
})

const productionVariants = [
  ['FP-25-02-A', 'تصنيع مجمدات (برجر — كفتة — سجق)', 'Burger/Kofta/Sausage'],
  ['FP-25-02-B', 'تصنيع (بانيه — ستربس — كوردون)', 'Pane/Strips/Cordon'],
  ['FP-25-02-C', 'تصنيع دواجن (شيش — فيليه)', 'Shish/Fillet'],
  ['FP-25-28', 'تصنيع المعلبات', 'Canned Goods']
]
for (const [code, name, type] of productionVariants) {
  add(code, name, 'عمليات التصنيع', {
    caption: `تقرير عمليات التصنيع — ${type}`,
    rows: [{ id: 'production-1', label: '1' }],
    columns: columns([
      ['product', 'الصنف / المنتج', 'text'], ['batchNumber', 'رقم التشغيلة', 'text'], ['productionDate', 'تاريخ الإنتاج', 'date'],
      ['rawMaterial', 'الخامة / المكونات', 'text'], ['rawBatch', 'تشغيلة الخام', 'text'], ['quantity', 'الكمية المستخدمة', 'number'],
      ['processTemperature', 'درجة حرارة التشغيل (°م)', 'number'], ['processTime', 'مدة التشغيل', 'number'],
      ['processCheck', 'مطابقة خطوات التشغيل', 'select', resultOptions], ['appearance', 'الفحص الظاهري', 'select', resultOptions],
      ['action', 'الإجراء التصحيحي', 'text'], ['notes', 'ملاحظات', 'text']
    ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات تشغيلية'
  }, { fields: [{ key: 'productFamily', label: 'خط / عائلة المنتج', type: 'text', defaultValue: type }] })
}

add('FP-25-04', 'تسجيل عمليات تعبئة اللانشون', 'عمليات التصنيع', {
  caption: 'سجل عمليات تعبئة اللانشون',
  rows: [{ id: 'packing-1', label: '1' }],
  columns: columns([
    ['product', 'الصنف', 'text'], ['pieceCount', 'العدد (قطعة)', 'number'], ['cartonCount', 'العدد (كرتونة)', 'number'],
    ['weight', 'الوزن (كجم)', 'number'], ['productionDate', 'تاريخ الإنتاج', 'date'], ['expiryDate', 'تاريخ الانتهاء', 'date'],
    ['shelfLife', 'مدة الصلاحية', 'number'], ['batchNumber', 'رقم الباتش', 'text'], ['temperature', 'حرارة المنتج (°م)', 'number'],
    ['weightCheck', 'مطابقة الوزن', 'select', resultOptions], ['printCheck', 'بيانات الطباعة والباركود', 'select', resultOptions],
    ['sealCheck', 'سلامة اللحام', 'select', resultOptions], ['labelCheck', 'مطابقة بطاقة البيانات', 'select', resultOptions],
    ['notes', 'ملاحظات', 'text']
  ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات التعبئة'
})

add('FP-25-05', 'تقرير تعبئة وفحص المجمدات', 'عمليات التصنيع', {
  caption: 'تقرير التعبئة والفحص الظاهري والحسي للمجمدات',
  rows: [{ id: 'frozen-1', label: '1' }],
  columns: columns([
    ['product', 'المنتج', 'text'], ['batchNumber', 'رقم التشغيلة', 'text'], ['productionDate', 'تاريخ الإنتاج', 'date'],
    ['expiryDate', 'تاريخ الانتهاء', 'date'], ['weight', 'الوزن / الكمية', 'number'], ['productTemp', 'حرارة المنتج (°م)', 'number'],
    ['packaging', 'سلامة العبوة', 'select', resultOptions], ['label', 'مطابقة البطاقة', 'select', resultOptions],
    ['seal', 'سلامة الإغلاق', 'select', resultOptions], ['sensory', 'الفحص الظاهري والحسي', 'select', resultOptions],
    ['waste', 'فاقد العبوات', 'number'], ['notes', 'ملاحظات', 'text']
  ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات الجودة'
})

add('FP-25-09', 'متابعة الفرن', 'عمليات التصنيع', {
  caption: 'سجل متابعة تشغيل الفرن',
  rows: [{ id: 'oven-1', label: '1' }],
  columns: columns([
    ['time', 'الوقت', 'time'], ['oven', 'رقم / اسم الفرن', 'text'], ['product', 'المنتج', 'text'], ['batchNumber', 'رقم التشغيلة', 'text'],
    ['temperature', 'درجة حرارة الفرن (°م)', 'number'], ['coreTemperature', 'درجة حرارة قلب المنتج (°م)', 'number'],
    ['duration', 'مدة التسوية (دقيقة)', 'number'], ['result', 'نتيجة المتابعة', 'select', resultOptions],
    ['correctiveAction', 'الإجراء التصحيحي', 'text'], ['notes', 'ملاحظات', 'text']
  ]), allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات عامة'
}, { fields: [{ key: 'shift', label: 'الوردية', type: 'select', options: shifts }] })

// الفحوصات المعملية وخطة المسحات
const chemistryColumns = columns([
  ['sample', 'العينة', 'text'], ['source', 'المصدر', 'text'], ['batchNumber', 'رقم التشغيلة', 'text'],
  ['protein', 'بروتين (%)', 'number'], ['fat', 'دهون (%)', 'number'], ['moisture', 'رطوبة (%)', 'number'],
  ['ash', 'رماد (%)', 'number'], ['carbohydrates', 'كربوهيدرات (%)', 'number'], ['extenders', 'مواد مالئة (%)', 'number'],
  ['redMeat', 'لحم أحمر (%)', 'number'], ['totalMeat', 'لحوم كلية (%)', 'number'], ['energy', 'طاقة (Kcal)', 'number'],
  ['compliance', 'المطابقة', 'select', resultOptions], ['correctiveAction', 'الإجراء التصحيحي', 'text']
])
add('LAB-06', 'فحص معملي كيميائي — خامات', 'المعمل', {
  caption: 'سجل فحص معملي كيميائي للخامات', rows: [{ id: 'lab-1', label: '1' }], columns: chemistryColumns,
  allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات وقرار المعمل'
})
add('LAB-02-L', 'فحص معملي كيميائي — قسم اللانشون', 'المعمل', {
  caption: 'سجل فحص معملي كيميائي — قسم اللانشون', rows: [{ id: 'lab-1', label: '1' }], columns: chemistryColumns,
  allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات وقرار المعمل'
})
add('LAB-02-M', 'فحص معملي كيميائي — قسم المصنعات', 'المعمل', {
  caption: 'سجل فحص معملي كيميائي — قسم المصنعات', rows: [{ id: 'lab-1', label: '1' }], columns: chemistryColumns,
  allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات وقرار المعمل'
})

const microbiologyColumns = columns([
  ['sample', 'العينة', 'text'], ['source', 'المصدر', 'text'], ['batchNumber', 'رقم التشغيلة', 'text'],
  ['apc', 'A.P.C', 'text'], ['coliform', 'Coliform', 'text'], ['sAureus', 'S. aureus', 'text'],
  ['eColi', 'E. coli', 'text'], ['salmonella', 'Salmonella', 'text'], ['shigella', 'Shigella', 'text'],
  ['compliance', 'المطابقة', 'select', resultOptions], ['correctiveAction', 'الإجراء التصحيحي', 'text']
])
for (const [code, name] of [
  ['LAB-05', 'فحص ميكروبيولوجي — خامات'],
  ['LAB-03-A1', 'فحص ميكروبيولوجي — قسم اللانشون'],
  ['LAB-03-A2', 'فحص ميكروبيولوجي — قسم المصنعات']
]) {
  add(code, name, 'المعمل', {
    caption: `سجل ${name}`,
    rows: [{ id: 'lab-1', label: '1' }], columns: microbiologyColumns,
    allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات وقرار المعمل'
  }, { fields: [{ key: 'year', label: 'سنة التقرير', type: 'number' }] })
}

for (const [code, name, sampleType] of [
  ['LAB-04-A', 'سجل مسحات الأسطح والمعدات', 'سطح / معدة'],
  ['LAB-04-B', 'سجل مسحات أيدي العاملين', 'عامل / يد']
]) {
  add(code, name, 'المعمل', {
    caption: name,
    rows: [{ id: 'swab-1', label: '1' }],
    columns: columns([
      ['sampleType', 'نوع العينة', 'text'], ['location', 'الموقع / اسم العامل', 'text'], ['sampleCode', 'كود العينة', 'text'],
      ['testMethod', 'طريقة الفحص', 'text'], ['result', 'النتيجة المعملية', 'text'],
      ['decision', 'القرار', 'select', resultOptions], ['correctiveAction', 'الإجراء التصحيحي', 'text']
    ]),
    allowAddRows: true, rowLabel: 'م', notesLabel: 'ملاحظات'
  }, { fields: [{ key: 'sampleType', label: 'نوع العينة', type: 'text', defaultValue: sampleType }] })
}

add('PLAN-SWAB-ANNUAL', 'الخطة السنوية للمسحات', 'المعمل', {
  caption: 'الخطة السنوية لسحب المسحات ومتابعة التنفيذ',
  rows: checklistRows(['مسحات الأسطح والمعدات', 'مسحات أيدي العاملين', 'منطقة الاستلام', 'صالة التصنيع', 'صالة التعبئة', 'مناطق التخزين']),
  columns: Array.from({ length: 12 }, (_, index) => ({ key: `month${index + 1}`, label: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'][index], type: 'select', options: resultOptions })),
  rowLabel: 'نقطة / نوع المسحة', period: 'year', notesLabel: 'ملاحظات الخطة'
}, { fields: [{ key: 'year', label: 'سنة الخطة', type: 'number', required: true }] })

const allCategories = [...new Set(reports.map(item => item.category))]

export const QUALITY_REPORT_CATEGORIES = allCategories.map(name => ({ id: name, label: name }))
export const QUALITY_REPORT_TEMPLATES = reports
export const QUALITY_REPORT_RESULT_OPTIONS = resultOptions
