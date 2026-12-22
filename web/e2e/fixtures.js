import { test as base, expect } from '@playwright/test'

export const SESSION_CODE = /^[A-Za-z0-9_-]{12}$/

export const test = base.extend({
  paired: async ({ browser }, use) => {
    const hostContext = await browser.newContext()
    const guestContext = await browser.newContext()
    const host = await hostContext.newPage()
    const guest = await guestContext.newPage()
    try {
      await host.goto('/#/session')
      const codeEl = host.locator('#session-code')
      await expect(codeEl).toHaveText(SESSION_CODE, { timeout: 20_000 })
      const code = (await codeEl.textContent()).trim()

      await guest.goto(`/?s=${code}`)
      await host.locator('#join-requests button[data-action="approve"]').click()
      await expect(host.locator('#session-status')).toContainText('Paired', { timeout: 60_000 })
      await expect(guest.locator('#session-status')).toContainText('Paired', { timeout: 60_000 })

      await use({ host, guest, code })
    } finally {
      await hostContext.close()
      await guestContext.close()
    }
  },
})

export { expect }
