import { expect, test, SESSION_CODE } from './fixtures.js'

test('two browsers pair from an invite link', async ({ paired }) => {
  const { host, guest, code } = paired

  expect(code).toMatch(SESSION_CODE)
  await expect(host.locator('#session-status')).toContainText('Paired')
  await expect(guest.locator('#session-status')).toContainText('Paired')
})

test('a device waits until the host accepts it, and a decline turns it away', async ({ browser }) => {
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
    await expect(guest.locator('#session-status')).toContainText('Waiting for the host', { timeout: 20_000 })
    await expect(host.locator('#join-requests')).toContainText('wants to join')

    await host.locator('#join-requests button[data-action="decline"]').click()
    await expect(guest.locator('#session-status')).toContainText('Join declined')
    await expect(host.locator('#join-requests')).toBeHidden()
  } finally {
    await hostContext.close()
    await guestContext.close()
  }
})
