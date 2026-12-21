import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, SESSION_CODE } from './fixtures.js'

const OUTPUT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'test-results', 'screenshots')
const VIEWPORTS = [360, 768, 1440]
const SCREENS = [
  ['home', '/'],
  ['session', '/#/session'],
  ['transfer', '/#/transfer'],
]

for (const [name, path] of SCREENS) {
  for (const width of VIEWPORTS) {
    test(`${name} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(path)
      if (name === 'session') {
        await expect(page.locator('#session-code')).toHaveText(SESSION_CODE, { timeout: 20_000 })
      }
      await page.screenshot({ path: join(OUTPUT, `${name}-${width}.png`), fullPage: true })
    })
  }
}
