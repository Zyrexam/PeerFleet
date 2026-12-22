import { chromium } from 'playwright'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = process.env.BENCH_BASE ?? 'http://localhost:3000'
const SIZES = (process.env.BENCH_SIZES ?? '1024,65536,1048576,5242880,26214400,104857600')
  .split(',')
  .map(Number)
  .filter((size) => Number.isFinite(size) && size > 0)
const RUNS = Number(process.env.BENCH_RUNS ?? 3)
const LARGE_RUNS = Number(process.env.BENCH_LARGE_RUNS ?? 2)
const LARGE = 25 * 1024 * 1024

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const mib = (bytes) => bytes / 1024 / 1024
const fmt = (value, digits = 2) => Number(value.toFixed(digits))

async function waitFor(page, fn, arg, timeout = 120_000) {
  await page.waitForFunction(fn, arg, { timeout })
}

async function pairingCode(host) {
  await host.goto(`${BASE}/#/session`)
  await waitFor(host, () => /^[A-Za-z0-9_-]{12}$/.test(document.querySelector('#session-code')?.textContent ?? ''), null, 30_000)
  return (await host.locator('#session-code').textContent()).trim()
}

async function run(browser, size, filePath) {
  const hostContext = await browser.newContext()
  const guestContext = await browser.newContext({ acceptDownloads: true })
  const host = await hostContext.newPage()
  const guest = await guestContext.newPage()
  try {
    const code = await pairingCode(host)
    const pairingStart = performance.now()
    await guest.goto(`${BASE}/?s=${code}`)
    await host.locator('#join-requests button[data-action="approve"]').click()
    await waitFor(guest, () => document.querySelector('#session-status')?.textContent?.includes('Paired'))
    const pairingMs = performance.now() - pairingStart

    await host.getByRole('link', { name: 'Send a file' }).click()
    await guest.getByRole('link', { name: 'Send a file' }).click()
    await host.locator('#file-input').setInputFiles(filePath)
    await guest.locator('[data-action="accept"]').waitFor({ timeout: 30_000 })

    const start = performance.now()
    await guest.locator('[data-action="accept"]').click()
    await waitFor(guest, () => document.querySelector('#transfer-title')?.textContent === 'Transfer complete', null, 180_000)
    const receiveMs = performance.now() - start
    await waitFor(host, () => document.querySelector('#transfer-title')?.textContent === 'Delivered and verified', null, 180_000)
    const confirmMs = performance.now() - start
    const heap = await guest.evaluate(() => performance.memory?.usedJSHeapSize ?? null)
    return { size, pairingMs, receiveMs, confirmMs, heap }
  } finally {
    await hostContext.close()
    await guestContext.close()
  }
}

const browser = await chromium.launch()
const dir = await mkdtemp(join(tmpdir(), 'peerfleet-bench-'))
const rows = []
try {
  console.log(`PeerFleet transfer benchmark against ${BASE}`)
  console.log(`Chromium ${browser.version()}, ${RUNS} runs per size (${LARGE_RUNS} above 25 MiB)\n`)
  for (const size of SIZES) {
    const filePath = join(dir, `payload-${size}.bin`)
    await writeFile(filePath, randomBytes(size))
    const runs = size >= LARGE ? Math.min(RUNS, LARGE_RUNS) : RUNS
    const samples = []
    for (let i = 0; i < runs; i++) samples.push(await run(browser, size, filePath))
    const receive = median(samples.map((sample) => sample.receiveMs))
    const row = {
      size,
      runs,
      pairingMs: fmt(median(samples.map((sample) => sample.pairingMs)), 0),
      receiveMs: fmt(receive, 0),
      confirmMs: fmt(median(samples.map((sample) => sample.confirmMs)), 0),
      throughputMib: fmt(mib(size) / (receive / 1000)),
      heapMib: samples[0].heap ? fmt(mib(samples[0].heap), 1) : null,
    }
    rows.push(row)
    console.log(
      `${String(size).padStart(10)} B  transfer ${String(row.receiveMs).padStart(6)} ms  ` +
        `${String(row.throughputMib).padStart(8)} MiB/s  pairing ${String(row.pairingMs).padStart(5)} ms  ` +
        `confirm ${String(row.confirmMs).padStart(6)} ms  receiver heap ${row.heapMib ?? '-'} MiB`,
    )
  }
  console.log('\nMarkdown\n')
  console.log('| File | Transfer (median) | Throughput | Pairing (median) | Receiver confirm | Receiver JS heap |')
  console.log('|---|---:|---:|---:|---:|---:|')
  for (const row of rows) {
    const name = row.size >= 1024 * 1024 ? `${fmt(row.size / 1024 / 1024, row.size % (1024 * 1024) ? 2 : 0)} MiB` : `${row.size} B`
    console.log(`| ${name} | ${row.receiveMs} ms | ${row.throughputMib} MiB/s | ${row.pairingMs} ms | ${row.confirmMs} ms | ${row.heapMib ?? '-'} MiB |`)
  }
} finally {
  await browser.close()
  await rm(dir, { recursive: true, force: true })
}
