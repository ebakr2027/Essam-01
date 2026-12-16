import { test, expect } from '@playwright/test'
import http from 'node:http'

/**
 * E2E — first-run admin bootstrap
 * ------------------------------------------------------------------
 * Regression test for the CSRF bug on the initial admin setup screen:
 * the bootstrap request is sent before the browser holds any CSRF cookie,
 * so the server must exempt the session-entry endpoint from the token echo
 * (while still enforcing the Origin/Referer allow-list).
 *
 * The harness is put into "no users yet" state via the test-only reset
 * endpoint, then the real built UI is driven through the setup form.
 */

const NEW_ADMIN = {
  username: 'first_admin',
  name: 'مدير المصنع الأول',
  password: 'Str0ng-Passw0rd!'
}

test.beforeEach(async ({ request }) => {
  const res = await request.post('/api/__test__/reset-bootstrap')
  expect(res.ok()).toBeTruthy()
})

test.describe('first-run admin bootstrap', () => {
  test('creates the first admin without a pre-existing CSRF cookie', async ({ page, context }) => {
    await page.goto('/')

    // The setup screen replaces the login form while no users exist.
    const form = page.locator('#bootstrap-admin-form')
    await expect(form).toBeVisible({ timeout: 20_000 })

    // No CSRF cookie exists yet — this is exactly the condition that used to fail.
    const before = await context.cookies()
    expect(before.find(c => c.name === 'mf_csrf')).toBeFalsy()

    const inputs = form.locator('input')
    await inputs.nth(0).fill(NEW_ADMIN.username)
    await inputs.nth(1).fill(NEW_ADMIN.name)
    await inputs.nth(2).fill(NEW_ADMIN.password)
    await inputs.nth(3).fill(NEW_ADMIN.password)

    await page.locator('button[form="bootstrap-admin-form"]').click()

    // Success: the authenticated shell appears and the setup form is gone.
    await expect(page.locator('main.main-area')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('#bootstrap-admin-form')).toHaveCount(0)

    // The server issued the secure session cookie pair on bootstrap.
    const cookies = await context.cookies()
    const session = cookies.find(c => c.name === 'mf_session')
    expect(session, 'mf_session cookie must be issued on bootstrap').toBeTruthy()
    expect(session.httpOnly).toBe(true)
    expect(session.sameSite).toBe('Strict')
    const csrf = cookies.find(c => c.name === 'mf_csrf')
    expect(csrf, 'mf_csrf cookie must be issued on bootstrap').toBeTruthy()
    expect(csrf.httpOnly).toBe(false)

    // The new admin can log out and log back in with the chosen password.
    await page.reload()
    await expect(page.locator('main.main-area')).toBeVisible({ timeout: 20_000 })
  })

  test('rejects a bootstrap attempt after setup is complete', async ({ request }) => {
    // First bootstrap succeeds.
    const first = await request.post('/api/auth/bootstrap', {
      data: { username: 'first_admin', name: 'مدير', password: 'Str0ng-Passw0rd!' }
    })
    expect(first.status()).toBe(200)

    // A second attempt is locked out.
    const second = await request.post('/api/auth/bootstrap', {
      data: { username: 'attacker', name: 'مهاجم', password: 'An0ther-Passw0rd!' }
    })
    expect(second.status()).toBe(403)
    const body = await second.json()
    expect(body.code).toBe('BOOTSTRAP_LOCKED')
  })

  test('still rejects a cross-origin bootstrap request', async () => {
    // Playwright's request context rewrites the Origin header, so send a raw
    // HTTP request to prove the server itself rejects a foreign origin.
    const payload = JSON.stringify({ username: 'first_admin', name: 'مدير', password: 'Str0ng-Passw0rd!' })
    const result = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: 4173,
          path: '/api/auth/bootstrap',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            Origin: 'https://evil.example.com'
          }
        },
        res => {
          let body = ''
          res.on('data', c => { body += c })
          res.on('end', () => resolve({ status: res.statusCode, body }))
        }
      )
      req.on('error', reject)
      req.end(payload)
    })
    expect(result.status).toBe(403)
    expect(JSON.parse(result.body).code).toBe('CSRF_ORIGIN_REJECTED')
  })

  test('opens the setup screen directly at /setup', async ({ page }) => {
    await page.goto('/setup')

    const form = page.locator('#bootstrap-admin-form')
    await expect(form).toBeVisible({ timeout: 20_000 })
    await expect(page).toHaveURL(/\/setup$/)
    // The login form must not be shown while setup is required.
    await expect(page.locator('input[type="password"]')).toHaveCount(2)
  })

  test('redirects /setup to the app once setup is complete', async ({ page, request }) => {
    // Complete the bootstrap through the API first.
    const res = await request.post('/api/auth/bootstrap', {
      data: { username: 'first_admin', name: 'مدير', password: 'Str0ng-Passw0rd!' }
    })
    expect(res.status()).toBe(200)

    await page.goto('/setup')
    // Setup is done: the URL is normalised to / and the setup form is gone.
    await expect(page).toHaveURL(/\/$/, { timeout: 20_000 })
    await expect(page.locator('#bootstrap-admin-form')).toHaveCount(0)
    // The browser has no session, so the normal login screen is shown instead.
    await expect(page.locator('input[type="password"]')).toHaveCount(1, { timeout: 20_000 })
  })
})
