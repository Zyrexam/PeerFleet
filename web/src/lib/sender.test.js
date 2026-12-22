import { describe, expect, it } from 'vitest'
import { CHUNK_SIZE, HIGH_WATER, LOW_WATER, createSender } from './sender.js'

function fakeFile(bytes) {
  return {
    size: bytes.length,
    slice(start, end) {
      const part = bytes.subarray(start, Math.min(end, bytes.length))
      return { arrayBuffer: async () => part.slice().buffer }
    },
  }
}

class FakeChannel {
  constructor() {
    this.readyState = 'open'
    this.bufferedAmount = 0
    this.bufferedAmountLowThreshold = 0
    this.chunks = []
    this.handlers = {}
  }

  addEventListener(type, handler) {
    ;(this.handlers[type] ??= []).push(handler)
  }

  removeEventListener(type, handler) {
    this.handlers[type] = (this.handlers[type] ?? []).filter((item) => item !== handler)
  }

  send(chunk) {
    this.chunks.push(new Uint8Array(chunk))
  }

  fire(type) {
    for (const handler of [...(this.handlers[type] ?? [])]) handler()
  }
}

function joined(chunks) {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

describe('createSender', () => {
  it('sends the file in 64 KiB chunks, in order', async () => {
    const bytes = new Uint8Array(150 * 1024).map((_, index) => index % 251)
    const channel = new FakeChannel()

    await createSender({ channel, file: fakeFile(bytes) }).start()

    expect(channel.chunks.map((chunk) => chunk.length)).toEqual([CHUNK_SIZE, CHUNK_SIZE, bytes.length - 2 * CHUNK_SIZE])
    expect(joined(channel.chunks)).toEqual(bytes)
  })

  it('sends in the chunk size it is given', async () => {
    const bytes = new Uint8Array(100 * 1024)
    const channel = new FakeChannel()

    await createSender({ channel, file: fakeFile(bytes), chunkSize: 32 * 1024 }).start()

    expect(channel.chunks.map((chunk) => chunk.length)).toEqual([32 * 1024, 32 * 1024, 32 * 1024, 4 * 1024])
  })

  it('reports progress with speed and ETA', async () => {
    const bytes = new Uint8Array(200 * 1024)
    const progress = []
    const channel = new FakeChannel()

    await createSender({ channel, file: fakeFile(bytes), onProgress: (event) => progress.push(event) }).start()

    expect(progress.at(-1)).toMatchObject({ sent: bytes.length, total: bytes.length })
    expect(progress.at(-1).rate).toBeGreaterThan(0)
    expect(progress.at(-1).eta).toBeGreaterThanOrEqual(0)
  })

  it('waits while the buffer is above the high-water mark', async () => {
    const bytes = new Uint8Array(100 * 1024)
    const channel = new FakeChannel()
    channel.bufferedAmount = HIGH_WATER + 1
    const run = createSender({ channel, file: fakeFile(bytes) }).start()

    await Promise.resolve()
    expect(channel.chunks).toEqual([])
    expect(channel.bufferedAmountLowThreshold).toBe(LOW_WATER)

    channel.bufferedAmount = LOW_WATER - 1
    channel.fire('bufferedamountlow')
    await run

    expect(channel.chunks).toHaveLength(2)
  })

  it('stops when cancelled, even while waiting for the buffer', async () => {
    const channel = new FakeChannel()
    channel.bufferedAmount = HIGH_WATER + 1
    const hasher = { update: async () => {}, digest: async () => 'unused' }
    const sender = createSender({ channel, file: fakeFile(new Uint8Array(10)), hasher })
    const run = sender.start()

    await Promise.resolve()
    sender.cancel()

    await expect(run).resolves.toBeNull()
    expect(channel.chunks).toEqual([])
  })

  it('rejects when the channel is closed', async () => {
    const channel = new FakeChannel()
    channel.readyState = 'closed'
    const sender = createSender({ channel, file: fakeFile(new Uint8Array(10)) })

    await expect(sender.start()).rejects.toThrow('channel-closed')
  })

  it('hashes every chunk and returns the digest', async () => {
    const channel = new FakeChannel()
    const hashed = []
    const hasher = {
      update: async (chunk) => hashed.push(chunk.byteLength),
      digest: async () => 'deadbeef',
    }

    const digest = await createSender({ channel, file: fakeFile(new Uint8Array(70 * 1024)), hasher }).start()

    expect(digest).toBe('deadbeef')
    expect(hashed).toEqual([CHUNK_SIZE, 70 * 1024 - CHUNK_SIZE])
  })
})
