import { expect, test, SESSION_CODE } from './fixtures.js'

test('two browsers pair from an invite link', async ({ paired }) => {
  const { host, guest, code } = paired

  expect(code).toMatch(SESSION_CODE)
  await expect(host.locator('#session-status')).toContainText('Paired')
  await expect(guest.locator('#session-status')).toContainText('Paired')
})
