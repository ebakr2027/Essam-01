import { test, expect } from '@playwright/test'

/**
 * E2E — full production order lifecycle
 * ------------------------------------------------------------------
 * Drives the real Production page: create a draft order (product + recipe +
 * quantity + date), verify it appears in the orders table with the right
 * status, then activate it (which reserves raw materials FEFO) and verify
 * the status flips to "قيد التنفيذ".
 *
 * The harness seeds one product with a recipe and two mandatory stages, and
 * 1000 kg of raw material, so activation has enough stock.
 */

const ADMIN = { username: 'e2e_admin', password: 'E2e-Passw0rd!' }

// Each test starts from the pristine seed so order codes and stock are
// deterministic and tests cannot leak state into one another.
test.beforeEach(async ({ request }) => {
  const res = await request.post('/api/__test__/reset')
  expect(res.ok()).toBeTruthy()
})

async function login(page) {
  await page.goto('/')
  const userField = page.locator('#tqf-username-input')
  await expect(userField).toBeVisible()

  // The control starts as a free-text <input> and becomes a <select> once the
  // server advertises its active users. Wait for that switch to settle.
  const toggle = page.locator('button.tqf-toggle-input-btn')
  await expect(toggle).toBeVisible({ timeout: 15_000 })

  const tag = await userField.evaluate(el => el.tagName.toLowerCase())
  if (tag === 'select') await userField.selectOption(ADMIN.username)
  else await userField.fill(ADMIN.username)

  await page.locator('#tqf-password-input').fill(ADMIN.password)
  await page.locator('button.tqf-submit-btn').click()
  await expect(page.locator('main.main-area')).toBeVisible({ timeout: 20_000 })
}

async function openProduction(page) {
  // Sidebar groups are collapsible: expand "إدارة الإنتاج" first, then pick
  // the orders report entry inside it.
  const group = page.getByRole('button', { name: /إدارة الإنتاج/ }).first()
  await expect(group).toBeVisible({ timeout: 20_000 })
  await group.click()

  const entry = page.getByRole('button', { name: /تقرير أوامر التصنيع/ }).first()
  await expect(entry).toBeVisible({ timeout: 15_000 })
  await entry.click()

  await expect(page.getByRole('heading', { name: /أوامر التصنيع/ }).first()).toBeVisible({ timeout: 20_000 })
}

test.describe('production order — create and activate', () => {
  test('creates a draft order, shows it in the list, then activates it', async ({ page }) => {
    await login(page)
    await openProduction(page)

    // ---- create the draft ------------------------------------------------
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'حفظ كمسودة' }) })
    await expect(form).toBeVisible()

    // Product select: pick the seeded product (only option with a recipe).
    const productSelect = form.locator('select').first()
    const productValue = await productSelect.locator('option').nth(1).getAttribute('value')
    expect(productValue, 'a product with a recipe must be seeded').toBeTruthy()
    await productSelect.selectOption(productValue)

    // Quantity (kg) and production date (must not be in the future).
    await form.locator('input[type="number"]').first().fill('10')
    const today = new Date().toISOString().slice(0, 10)
    await form.locator('input[type="date"]').first().fill(today)

    // The requirements box should now show the recipe need and enough stock.
    await expect(form.locator('.requirements-box')).toBeVisible()

    const saveBtn = page.getByRole('button', { name: 'حفظ كمسودة' })
    await expect(saveBtn).toBeEnabled()
    await saveBtn.click()

    // ---- verify it appears in the table as a draft -----------------------
    const table = page.locator('table').first()
    await expect(table).toBeVisible()

    const firstRow = table.locator('tbody tr').first()
    await expect(firstRow).toBeVisible({ timeout: 15_000 })

    const orderCode = (await firstRow.locator('td').first().innerText()).trim()
    expect(orderCode).toMatch(/^PRD-/)

    // Product name and quantity are rendered in the row. The UI formats
    // numbers with Arabic-Indic digits, so accept either form.
    await expect(firstRow).toContainText('برجر لحم اختبار')
    await expect(firstRow).toContainText(/١٠|10/)

    // Status badge = draft ("مسودة").
    await expect(firstRow).toContainText('مسودة')

    // ---- activate the order ---------------------------------------------
    const activateBtn = firstRow.getByRole('button', { name: 'تفعيل الأمر' })
    await expect(activateBtn).toBeEnabled({ timeout: 15_000 })
    await activateBtn.click()

    // Status flips to active ("قيد التنفيذ") and the row keeps its code.
    await expect(firstRow).toContainText('قيد التنفيذ', { timeout: 20_000 })
    await expect(firstRow.locator('td').first()).toHaveText(orderCode)

    // The activation button is gone once the order is active.
    await expect(firstRow.getByRole('button', { name: 'تفعيل الأمر' })).toHaveCount(0)
  })

  test('the created order is persisted on the server, not only in the UI', async ({ page, request }) => {
    await login(page)
    await openProduction(page)

    const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'حفظ كمسودة' }) })
    const productSelect = form.locator('select').first()
    const productValue = await productSelect.locator('option').nth(1).getAttribute('value')
    await productSelect.selectOption(productValue)
    await form.locator('input[type="number"]').first().fill('5')
    await form.locator('input[type="date"]').first().fill(new Date().toISOString().slice(0, 10))
    await page.getByRole('button', { name: 'حفظ كمسودة' }).click()

    const table = page.locator('table').first()
    const firstRow = table.locator('tbody tr').first()
    await expect(firstRow).toBeVisible({ timeout: 15_000 })
    const orderCode = (await firstRow.locator('td').first().innerText()).trim()

    // Read the store back through the API using the browser's session cookie.
    const cookies = await page.context().cookies()
    const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ')
    const res = await request.get('/api/store', { headers: { cookie: cookieHeader } })
    expect(res.status()).toBe(200)

    const store = await res.json()
    const persisted = (store.productionOrders || []).find(o => o.code === orderCode)
    expect(persisted, 'the order must exist in the server store').toBeTruthy()
    expect(persisted.status).toBe('draft')
    expect(persisted.quantity).toBe(5)
    expect(persisted.stages.length).toBeGreaterThan(0)
    expect(persisted.recipeSnapshot.length).toBeGreaterThan(0)
  })
})
