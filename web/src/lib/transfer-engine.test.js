import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => {
  const listeners = { pairing: [], control: [] }
  const hasher = {
    update: vi.fn(async () => {}),
    digest: vi.fn(async () => 'aaaa'),
    dispose: vi.fn(),
  }
  const control = {
    offer: vi.fn(() => 'out-1'),
    accept: vi.fn(() => true),
    decline: vi.fn(),
    complete: vi.fn(),
    verified: vi.fn(),
    failed: vi.fn(),
    cancel: vi.fn(),
  }
  const dataChannel = { readyState: 'open', onmessage: null, send: vi.fn(), bufferedAmount: 0 }
  return { listeners, hasher, control, dataChannel }
})

vi.mock('./pairing.js', () => ({
  pairingControl: () => env.control,
  pairingDataChannel: () => env.dataChannel,
  pairingMaxMessageSize: () => env.maxMessageSize ?? null,
  subscribe: (listener) => {
    env.listeners.pairing.push(listener)
    return () => {}
  },
  subscribeControl: (listener) => {
    env.listeners.control.push(listener)
    return () => {}
  },
}))

vi.mock('./hash.js', () => ({ createHasher: () => env.hasher }))
vi.mock('../state.js', () => ({ recordVerified: vi.fn() }))
vi.mock('../ui.js', () => ({ safeFilename: (name) => name }))

import { acceptOffer, resetTransfer, sendFile, transferState } from './transfer-engine.js'

const emitControl = (event) => {
  for (const listener of env.listeners.control) listener(event)
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('transfer engine', () => {
  beforeEach(async () => {
    await resetTransfer()
    vi.clearAllMocks()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await resetTransfer()
  })

  it('ignores a second accept while the first one is still running', async () => {
    emitControl({ type: 'offer', id: 't0', name: 'f.bin', size: 2, mime: 'x' })
    await Promise.all([acceptOffer(), acceptOffer()])
    expect(env.control.accept).toHaveBeenCalledTimes(1)
    expect(transferState().phase).toBe('receiving')
  })

  it('fails a transfer that makes no progress for 60 seconds', async () => {
    vi.useFakeTimers()
    emitControl({ type: 'offer', id: 't5', name: 'e.bin', size: 4, mime: 'x' })
    await acceptOffer()
    expect(transferState().phase).toBe('receiving')

    await vi.advanceTimersByTimeAsync(60_000)

    expect(env.control.failed).toHaveBeenCalledWith('t5', 'stalled')
    expect(transferState().phase).toBe('failed')
  })

  it('stops sending when the other device cancels', async () => {
    const file = {
      name: 'big.bin',
      size: 64 * 1024 * 200,
      type: 'x',
      slice: (start, end) => ({ arrayBuffer: async () => new ArrayBuffer(end - start) }),
    }

    expect(sendFile(file)).toBe(true)
    emitControl({ type: 'accepted', id: 'out-1' })
    await Promise.resolve()
    emitControl({ type: 'cancel', id: 'out-1', reason: 'user-cancel' })
    await flush()

    const sent = env.dataChannel.send.mock.calls.length
    await flush()
    expect(env.dataChannel.send.mock.calls.length).toBe(sent)
    expect(sent).toBeLessThan(200)
    expect(transferState().phase).toBe('cancelled')
  })

  it('sends the picked file after the other device accepts', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const file = {
      name: 'd.bin',
      size: bytes.length,
      type: 'application/octet-stream',
      slice: () => ({ arrayBuffer: async () => bytes.slice().buffer }),
    }

    expect(sendFile(file)).toBe(true)
    expect(env.control.offer).toHaveBeenCalledWith(file)
    expect(transferState().phase).toBe('offering')
    expect(env.dataChannel.send).not.toHaveBeenCalled()

    emitControl({ type: 'accepted', id: 'out-1' })
    await flush()

    expect(env.dataChannel.send).toHaveBeenCalled()
    expect(env.control.complete).toHaveBeenCalledWith('out-1', 'aaaa', bytes.length)
    expect(transferState().phase).toBe('awaiting-verified')
  })

  it('rejects a transfer when the received digest does not match', async () => {
    emitControl({ type: 'offer', id: 't1', name: 'a.bin', size: 4, mime: 'x' })
    expect(transferState().phase).toBe('incoming')

    await acceptOffer()
    expect(env.control.accept).toHaveBeenCalledWith('t1')

    emitControl({ type: 'complete', id: 't1', hash: 'bbbb', size: 4 })
    env.dataChannel.onmessage({ data: new Uint8Array([1, 2]).buffer })
    env.dataChannel.onmessage({ data: new Uint8Array([3, 4]).buffer })
    await flush()

    expect(env.control.failed).toHaveBeenCalledWith('t1', 'hash-mismatch')
    expect(transferState().phase).toBe('failed')
  })

  it('verifies a transfer when size and digest match', async () => {
    emitControl({ type: 'offer', id: 't2', name: 'b.bin', size: 2, mime: 'x' })
    await acceptOffer()

    env.hasher.digest.mockResolvedValueOnce('cccc')
    env.dataChannel.onmessage({ data: new Uint8Array([9, 9]).buffer })
    emitControl({ type: 'complete', id: 't2', hash: 'cccc', size: 2 })
    await flush()

    expect(env.control.verified).toHaveBeenCalledWith('t2')
    expect(transferState().phase).toBe('verified')
  })

  it('streams received bytes into the picked file instead of memory', async () => {
    const writable = {
      write: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      abort: vi.fn(async () => {}),
    }
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => ({ name: 'saved.bin', createWritable: async () => writable })),
    )

    emitControl({ type: 'offer', id: 't4', name: 'd.bin', size: 2, mime: 'x' })
    await acceptOffer()
    expect(env.control.accept).toHaveBeenCalledWith('t4')

    env.hasher.digest.mockResolvedValueOnce('dddd')
    env.dataChannel.onmessage({ data: new Uint8Array([5, 6]).buffer })
    await flush()
    expect(writable.write).toHaveBeenCalledTimes(1)

    emitControl({ type: 'complete', id: 't4', hash: 'dddd', size: 2 })
    await flush()
    expect(writable.close).toHaveBeenCalled()
    expect(transferState().phase).toBe('verified')
    expect(transferState().canSave).toBe(false)
    expect(transferState().savedName).toBe('saved.bin')
    vi.unstubAllGlobals()
  })

  it('fails the transfer when the save stream cannot close', async () => {
    const writable = {
      write: vi.fn(async () => {}),
      close: vi.fn(async () => {
        throw new Error('disk full')
      }),
      abort: vi.fn(async () => {}),
    }
    vi.stubGlobal(
      'showSaveFilePicker',
      vi.fn(async () => ({ name: 'x.bin', createWritable: async () => writable })),
    )

    emitControl({ type: 'offer', id: 't7', name: 'f.bin', size: 2, mime: 'x' })
    await acceptOffer()
    env.hasher.digest.mockResolvedValueOnce('eeee')
    env.dataChannel.onmessage({ data: new Uint8Array([7, 8]).buffer })
    emitControl({ type: 'complete', id: 't7', hash: 'eeee', size: 2 })
    await flush()

    expect(env.control.failed).toHaveBeenCalledWith('t7', 'save-failed')
    expect(transferState().phase).toBe('failed')
    vi.unstubAllGlobals()
  })

  it('fails when more bytes arrive than the offer announced', async () => {
    emitControl({ type: 'offer', id: 't3', name: 'c.bin', size: 2, mime: 'x' })
    await acceptOffer()

    env.dataChannel.onmessage({ data: new Uint8Array([1, 2, 3]).buffer })
    await flush()

    expect(env.control.failed).toHaveBeenCalledWith('t3', 'size-mismatch')
    expect(transferState().phase).toBe('failed')
  })
})
