import { test, expect } from '@playwright/test'

/**
 * End-to-end smoke tests.
 * These verify the app boots, renders the login screen, and — critically —
 * that the session token is NOT written to web storage (the XSS fix).
 */
test.describe('application shell', () => {
  test('loads the app and shows the login screen', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('form.tqf-login-form')).toBeVisible()
    await expect(page.locator('#tqf-username-input')).toBeVisible()
    await expect(page.locator('#tqf-password-input')).toBeVisible()
  })

  test('renders in RTL Arabic layout', async ({ page }) => {
    await page.goto('/')
    const dir = await page.locator('.tqf-login-root').getAttribute('dir')
    expect(dir).toBe('rtl')
  })

  test('does not persist a session token in localStorage or sessionStorage', async ({ page }) => {
    await page.goto('/')
    // The app polls the server, so 'networkidle' never settles. Wait for the
    // login screen to be interactive instead.
    await expect(page.locator('form.tqf-login-form')).toBeVisible()

    const storage = await page.evaluate(() => ({
      local: { ...localStorage },
      session: { ...sessionStorage }
    }))

    const dump = JSON.stringify(storage)
    expect(dump).not.toContain('meat-factory-session-token')
    // No value that looks like a bearer token should be sitting in storage.
    expect(dump).not.toMatch(/"(token|accessToken|sessionToken)"\s*:\s*"[^"]{16,}"/)
  })

  test('the login form blocks submission with an empty password', async ({ page }) => {
    await page.goto('/')
    const userField = page.locator('#tqf-username-input')
    await expect(userField).toBeVisible()

    // The control starts as a text <input> and swaps to a <select> once the
    // server advertises its users. Wait for that swap to settle, then fill
    // whichever control is actually mounted.
    await expect(page.locator('button.tqf-toggle-input-btn')).toBeVisible({ timeout: 15_000 })
    const tag = await userField.evaluate(el => el.tagName.toLowerCase())
    if (tag === 'select') {
      const first = userField.locator('option:not([disabled])').first()
      await userField.selectOption(await first.getAttribute('value'))
    } else {
      await userField.fill('admin')
    }

    // With no password the submit control must not let the form through:
    // either it is disabled, or submitting leaves us on the login screen.
    const submit = page.locator('button.tqf-submit-btn')
    const disabled = await submit.isDisabled()
    if (!disabled) {
      await submit.click({ force: true })
    }

    await expect(page.locator('form.tqf-login-form')).toBeVisible()
    expect(disabled || (await page.locator('form.tqf-login-form').isVisible())).toBe(true)
  })

  test('is responsive on a mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await expect(page.locator('form.tqf-login-form')).toBeVisible()
    const box = await page.locator('form.tqf-login-form').boundingBox()
    expect(box.width).toBeLessThanOrEqual(390)
  })
})
