import { createHash, randomBytes } from 'node:crypto'
import { createSha256, toHex } from '../src/lib/sha256.js'

const SIZE = Number(process.env.BENCH_HASH_BYTES ?? 64 * 1024 * 1024)
const CHUNK = 64 * 1024
const bytes = randomBytes(SIZE)
const mib = SIZE / 1024 / 1024

function time(label, fn) {
  const start = performance.now()
  const digest = fn()
  const ms = performance.now() - start
  console.log(`${label}: ${ms.toFixed(0)} ms, ${(mib / (ms / 1000)).toFixed(1)} MiB/s, ${digest.slice(0, 16)}…`)
  return digest
}

const js = time('web/src/lib/sha256.js, 64 KiB chunks', () => {
  const hasher = createSha256()
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    hasher.update(bytes.subarray(offset, offset + CHUNK))
  }
  return toHex(hasher.digest())
})

const native = time('node:crypto (machine reference)', () => createHash('sha256').update(bytes).digest('hex'))

if (js !== native) {
  console.error('digests differ')
  process.exitCode = 1
}
