import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './fixtures.js'

const PAYLOAD = 5 * 1024 * 1024

const openTransfer = (page) => page.getByRole('link', { name: 'Send a file' }).click()

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

test('a file crosses the data channel and the receiver verifies its SHA-256', async ({ paired }) => {
  const { host, guest } = paired
  const dir = await mkdtemp(join(tmpdir(), 'peerfleet-e2e-'))
  const content = randomBytes(PAYLOAD)
  const filePath = join(dir, 'payload.bin')
  await writeFile(filePath, content)
  const expected = sha256(content)

  try {
    await openTransfer(host)
    await openTransfer(guest)

    await host.locator('#file-input').setInputFiles(filePath)
    await guest.locator('[data-action="accept"]').click()

    await expect(guest.locator('#transfer-title')).toHaveText('Transfer complete', { timeout: 30_000 })
    await expect(host.locator('#transfer-title')).toHaveText('Delivered and verified', { timeout: 30_000 })
    await expect(guest.locator('.digest')).toHaveText(expected)

    const [download] = await Promise.all([
      guest.waitForEvent('download'),
      guest.evaluate(() => {
        window.showSaveFilePicker = undefined
      }).then(() => guest.getByRole('button', { name: 'Save to device' }).click()),
    ])
    expect(sha256(await readFile(await download.path()))).toBe(expected)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('an incoming offer brings the receiver to the transfer screen', async ({ paired }) => {
  const { host, guest } = paired
  await openTransfer(host)
  await host.locator('#file-input').setInputFiles({ name: 'route.bin', mimeType: 'application/octet-stream', buffer: randomBytes(128) })

  await expect(guest).toHaveURL(/#\/transfer/, { timeout: 20_000 })
  await expect(guest.locator('[data-action="accept"]')).toBeVisible()
  await guest.locator('[data-action="accept"]').click()
  await expect(guest.locator('#transfer-title')).toHaveText('Transfer complete', { timeout: 30_000 })
})

test('a hostile file name is shown as text, never run', async ({ paired }) => {
  const { host, guest } = paired
  const name = '<img src=x onerror="window.__xss=1">.txt'

  await openTransfer(host)
  await openTransfer(guest)

  await host.locator('#file-input').setInputFiles({ name, mimeType: 'text/plain', buffer: randomBytes(1024) })
  await guest.locator('[data-action="accept"]').click()

  await expect(guest.locator('#transfer-title')).toHaveText('Transfer complete', { timeout: 30_000 })
  expect(await guest.evaluate(() => window.__xss)).toBeUndefined()
  await expect(guest.locator('#transfer-panel')).toContainText(name)
})

test('cancelling on the receiver stops the sender', async ({ paired }) => {
  const { host, guest } = paired
  const dir = await mkdtemp(join(tmpdir(), 'peerfleet-e2e-'))
  const filePath = join(dir, 'big.bin')
  await writeFile(filePath, randomBytes(96 * 1024 * 1024))
  try {
    await openTransfer(host)
    await openTransfer(guest)

    await host.locator('#file-input').setInputFiles(filePath)
    await guest.locator('[data-action="accept"]').click()
    await expect(guest.locator('#transfer-title')).toHaveText('Receiving', { timeout: 30_000 })
    await guest.locator('[data-action="cancel"]').click()

    await expect(guest.locator('#transfer-title')).toHaveText('Transfer cancelled')
    await expect(host.locator('#transfer-title')).toHaveText('Transfer cancelled', { timeout: 15_000 })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('declining an offer tells the sender', async ({ paired }) => {
  const { host, guest } = paired
  await openTransfer(host)
  await openTransfer(guest)

  await host.locator('#file-input').setInputFiles({ name: 'no.bin', mimeType: 'application/octet-stream', buffer: randomBytes(64) })
  await guest.locator('[data-action="decline"]').click()

  await expect(guest.locator('#transfer-title')).toHaveText('Offer declined')
  await expect(host.locator('#transfer-title')).toHaveText('Offer declined', { timeout: 15_000 })
})

test('a third peer is turned away', async ({ browser, paired }) => {
  const third = await browser.newContext()
  const page = await third.newPage()
  try {
    await page.goto(`/?s=${paired.code}`)
    await expect(page.getByRole('heading', { name: 'This room is full.' })).toBeVisible({ timeout: 20_000 })
  } finally {
    await third.close()
  }
})

test('a tampered stream is rejected, never marked done', async ({ paired }) => {
  const { host, guest } = paired
  await openTransfer(host)
  await openTransfer(guest)

  await host.evaluate(() => {
    const send = RTCDataChannel.prototype.send
    let flipped = false
    RTCDataChannel.prototype.send = function (data) {
      if (!flipped && data instanceof ArrayBuffer) {
        flipped = true
        const copy = new Uint8Array(data.slice(0))
        copy[0] ^= 0xff
        return send.call(this, copy.buffer)
      }
      return send.call(this, data)
    }
  })

  await host.locator('#file-input').setInputFiles({ name: 'tampered.bin', mimeType: 'application/octet-stream', buffer: randomBytes(256 * 1024) })
  await guest.locator('[data-action="accept"]').click()

  await expect(guest.locator('#transfer-title')).toHaveText('Transfer failed', { timeout: 30_000 })
  await expect(guest.locator('#transfer-panel')).toContainText('SHA-256')
  await expect(host.locator('#transfer-title')).toHaveText('Transfer failed', { timeout: 15_000 })
})

test('received bytes stream into the picked file as chunks arrive', async ({ paired }) => {
  const { host, guest } = paired
  await guest.evaluate(() => {
    window.__writes = []
    window.__closed = false
    window.showSaveFilePicker = async () => ({
      name: 'streamed.bin',
      createWritable: async () => ({
        write: async (chunk) => {
          window.__writes.push(chunk.byteLength)
        },
        close: async () => {
          window.__closed = true
        },
        abort: async () => {},
      }),
    })
  })

  await openTransfer(host)
  await openTransfer(guest)
  await host.locator('#file-input').setInputFiles({ name: 'stream.bin', mimeType: 'application/octet-stream', buffer: randomBytes(PAYLOAD) })
  await guest.locator('[data-action="accept"]').click()

  await expect(guest.locator('#transfer-title')).toHaveText('Transfer complete', { timeout: 30_000 })
  const saved = await guest.evaluate(() => ({ writes: window.__writes, closed: window.__closed }))
  expect(saved.writes.length).toBeGreaterThan(1)
  expect(saved.writes.reduce((sum, size) => sum + size, 0)).toBe(PAYLOAD)
  expect(saved.closed).toBe(true)
  await expect(guest.getByRole('button', { name: 'Save to device' })).toHaveCount(0)
})
