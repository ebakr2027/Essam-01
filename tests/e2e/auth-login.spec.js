import { test, expect } from '@playwright/test'

/**
 * E2E — real login flow
 * ------------------------------------------------------------------
 * Covers the security fix from the audit: the session must live in an
 * HttpOnly cookie, never in web storage, and bad credentials must be
 * rejected without issuing a session.
 *
 * Credentials come from the harness seed (tests/e2e/support/test-server.mjs),
 * which hashes the password with the same PBKDF2-SHA512 parameters the
 * production server uses.
 */

const ADMIN = { username: 'e2e_admin', password: 'E2e-Passw0rd!' }

async function fillCredentials(page, { username, password }) {
  const userField = page.locator('#tqf-username-input')
  await expect(userField).toBeVisible()

  // The control starts as a free-text <input> and becomes a <select> once the
  // server advertises its active users. Wait for that switch to settle.
  const toggle = page.locator('button.tqf-toggle-input-btn')
  await expect(toggle).toBeVisible({ timeout: 15_000 })

  const tagName = await userField.evaluate(el => el.tagName.toLowerCase())
  if (tagName === 'select') {
    const option = userField.locator(`option[value="${username}"]`)
    if (await option.count()) {
      await userField.selectOption(username)
    } else {
      // Unknown user: switch the control to free-text entry.
      await toggle.click()
      await page.locator('#tqf-username-input').fill(username)
    }
  } else {
    await userField.fill(username)
  }

  await page.locator('#tqf-password-input').fill(password)
}

test.describe('login — successful authentication', () => {
  test('logs in with real credentials and receives an HttpOnly session cookie', async ({ page, context }) => {
    await page.goto('/')
    await expect(page.locator('form.tqf-login-form')).toBeVisible()

    await fillCredentials(page, ADMIN)
    await page.locator('button.tqf-submit-btn').click()

    // The authenticated shell replaces the login screen.
    await expect(page.locator('main.main-area')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('form.tqf-login-form')).toHaveCount(0)

    // --- the security assertion: session cookie, not web storage ----------
    const cookies = await context.cookies()
    const session = cookies.find(c => c.name === 'mf_session')
    expect(session, 'mf_session cookie must be issued on login').toBeTruthy()
    expect(session.httpOnly, 'session cookie must be HttpOnly (XSS-proof)').toBe(true)
    expect(session.sameSite, 'session cookie must be SameSite=Strict').toBe('Strict')
    expect(session.value.length).toBeGreaterThan(32)

    // The CSRF companion cookie must be readable by the SPA (double-submit).
    const csrf = cookies.find(c => c.name === 'mf_csrf')
    expect(csrf, 'mf_csrf cookie must be issued').toBeTruthy()
    expect(csrf.httpOnly, 'CSRF cookie must be readable by JS').toBe(false)

    // Nothing token-like may be persisted in web storage.
    const storage = await page.evaluate(() => ({
      local: { ...localStorage },
      session: { ...sessionStorage }
    }))
    const dump = JSON.stringify(storage)
    expect(dump).not.toContain(session.value)
    expect(dump).not.toMatch(/"(token|accessToken|sessionToken)"\s*:\s*"[^"]{16,}"/)
  })

  test('the session survives a page reload (cookie is replayed)', async ({ page }) => {
    await page.goto('/')
    await fillCredentials(page, ADMIN)
    await page.locator('button.tqf-submit-btn').click()
    await expect(page.locator('main.main-area')).toBeVisible({ timeout: 20_000 })

    await page.reload()

    // Still authenticated: the HttpOnly cookie was sent automatically.
    await expect(page.locator('main.main-area')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('form.tqf-login-form')).toHaveCount(0)
  })
})

test.describe('login — rejected credentials', () => {
  test('rejects a wrong password and issues no session', async ({ page, context }) => {
    await page.goto('/')
    await expect(page.locator('form.tqf-login-form')).toBeVisible()

    await fillCredentials(page, { username: ADMIN.username, password: 'definitely-wrong' })
    await page.locator('button.tqf-submit-btn').click()

    // An error banner is shown and we stay on the login screen.
    await expect(page.locator('.tqf-error-banner')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('form.tqf-login-form')).toBeVisible()
    await expect(page.locator('main.main-area')).toHaveCount(0)

    // No session cookie was handed out.
    const cookies = await context.cookies()
    expect(cookies.find(c => c.name === 'mf_session')).toBeFalsy()
  })

  test('rejects an unknown username', async ({ page, context }) => {
    await page.goto('/')
    await expect(page.locator('form.tqf-login-form')).toBeVisible()

    await fillCredentials(page, { username: 'no_such_user', password: 'whatever-123' })
    await page.locator('button.tqf-submit-btn').click()

    await expect(page.locator('.tqf-error-banner')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('main.main-area')).toHaveCount(0)

    const cookies = await context.cookies()
    expect(cookies.find(c => c.name === 'mf_session')).toBeFalsy()
  })

  test('the API itself answers 401 for bad credentials', async ({ request }) => {
    const res = await request.post('/api/auth/login', {
      data: { username: ADMIN.username, password: 'wrong-password' }
    })
    expect(res.status()).toBe(401)
    const body = await res.json()
    expect(body.error).toBeTruthy()
    expect(res.headers()['set-cookie']).toBeUndefined()
  })
})
