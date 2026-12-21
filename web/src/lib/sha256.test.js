import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createHasher } from './hash.js'
import { createSha256, toHex } from './sha256.js'

const nodeHex = (bytes) => createHash('sha256').update(bytes).digest('hex')

function mulberry32(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomBytes(length, random) {
  const bytes = new Uint8Array(length)
  for (let i = 0; i < length; i++) bytes[i] = Math.floor(random() * 256)
  return bytes
}

function hashInChunks(bytes, random, maxChunk = 97) {
  const hasher = createSha256()
  let offset = 0
  while (offset < bytes.length) {
    const size = 1 + Math.floor(random() * maxChunk)
    hasher.update(bytes.subarray(offset, offset + size))
    offset += size
  }
  return toHex(hasher.digest())
}

describe('createSha256', () => {
  it('hashes empty input', () => {
    expect(toHex(createSha256().digest())).toBe(nodeHex(new Uint8Array(0)))
  })

  it.each([1, 55, 56, 63, 64, 65, 127, 128, 129])('matches Node at boundary length %i', (length) => {
    const bytes = randomBytes(length, mulberry32(length))
    const oneShot = createSha256()
    oneShot.update(bytes)
    expect(toHex(oneShot.digest())).toBe(nodeHex(bytes))
    expect(hashInChunks(bytes, mulberry32(length + 100), 1)).toBe(nodeHex(bytes))
  })

  it('matches Node for 1 MiB + 3 bytes with random and 64 KiB splits', () => {
    const random = mulberry32(42)
    const bytes = randomBytes(1024 * 1024 + 3, random)
    const expected = nodeHex(bytes)
    expect(hashInChunks(bytes, random)).toBe(expected)
    expect(hashInChunks(bytes, random, 64 * 1024)).toBe(expected)
  })

  it('accepts an ArrayBuffer', () => {
    const bytes = randomBytes(1000, mulberry32(7))
    const hasher = createSha256()
    hasher.update(bytes.buffer)
    expect(toHex(hasher.digest())).toBe(nodeHex(bytes))
  })

  it('returns a 32-byte Uint8Array', () => {
    const digest = createSha256().digest()
    expect(digest).toBeInstanceOf(Uint8Array)
    expect(digest).toHaveLength(32)
  })

  it('finalizes on digest and throws on further use', () => {
    const hasher = createSha256()
    hasher.update(Uint8Array.of(1, 2, 3))
    hasher.digest()
    expect(() => hasher.update(Uint8Array.of(4))).toThrow(/finalized/)
    expect(() => hasher.digest()).toThrow(/finalized/)
  })

  it.each(Array.from({ length: 100 }, (_, index) => index))('matches Node for random length and split %i', (seed) => {
    const random = mulberry32(seed + 1)
    const bytes = randomBytes(Math.floor(random() * 70_000), random)
    expect(hashInChunks(bytes, random, 1 + Math.floor(random() * 500))).toBe(nodeHex(bytes))
  })
})

class ManualWorker {
  static instances = []

  constructor() {
    this.listeners = {}
    this.sent = []
    ManualWorker.instances.push(this)
  }

  addEventListener(type, handler) {
    ;(this.listeners[type] ??= []).push(handler)
  }

  postMessage(message) {
    this.sent.push(message)
  }

  emit(data) {
    for (const handler of this.listeners.message ?? []) handler({ data })
  }

  terminate() {}
}

describe('createHasher', () => {
  it('hashes chunks in order and resolves the Node hex digest', async () => {
    const bytes = randomBytes(10_003, mulberry32(11))
    const hasher = createHasher()
    for (let offset = 0; offset < bytes.length; offset += 997) {
      await hasher.update(bytes.slice(offset, offset + 997).buffer)
    }
    await expect(hasher.digest()).resolves.toBe(nodeHex(bytes))
  })

  it('returns the same digest once finalized', async () => {
    const hasher = createHasher()
    await hasher.update(Uint8Array.of(9, 9).buffer)
    const first = await hasher.digest()
    await expect(hasher.digest()).resolves.toBe(first)
  })

  it('waits for the worker to acknowledge updates and the digest', async () => {
    vi.stubGlobal('Worker', ManualWorker)
    try {
      const hasher = createHasher()
      const worker = ManualWorker.instances.at(-1)
      const bytes = Uint8Array.of(1, 2, 3)
      let updated = false
      const update = hasher.update(bytes.buffer).then(() => {
        updated = true
      })
      expect(worker.sent[0]).toMatchObject({ type: 'update', id: 1 })
      expect(worker.sent[0].data).toBe(bytes.buffer)
      await Promise.resolve()
      expect(updated).toBe(false)
      worker.emit({ type: 'update', id: 1 })
      await update
      expect(updated).toBe(true)

      const digest = hasher.digest()
      expect(worker.sent.at(-1)).toEqual({ type: 'digest', id: 2 })
      worker.emit({ type: 'digest', id: 2, hex: nodeHex(bytes) })
      await expect(digest).resolves.toBe(nodeHex(bytes))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('rejects updates after digest', async () => {
    const hasher = createHasher()
    await hasher.update(Uint8Array.of(1, 2, 3).buffer)
    await expect(hasher.digest()).resolves.toBe(nodeHex(Uint8Array.of(1, 2, 3)))
    await expect(hasher.update(Uint8Array.of(4).buffer)).rejects.toThrow(/disposed|finalized/)
  })
})
