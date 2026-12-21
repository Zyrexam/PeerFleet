import AxeBuilder from '@axe-core/playwright'
import { expect, test, SESSION_CODE } from './fixtures.js'

const SCREENS = [
  ['home', '/'],
  ['session', '/#/session'],
  ['transfer', '/#/transfer'],
]

for (const [name, path] of SCREENS) {
  test(`no serious or critical axe violations on ${name}`, async ({ page }) => {
    await page.goto(path)
    if (name === 'session') {
      await expect(page.locator('#session-code')).toHaveText(SESSION_CODE, { timeout: 20_000 })
    }

    const { violations } = await new AxeBuilder({ page }).analyze()
    const blocking = violations
      .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
      .map((violation) => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length }))

    expect(blocking, 'serious or critical axe violations').toEqual([])
  })
}
