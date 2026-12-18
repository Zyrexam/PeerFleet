import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPeer } from './peer.js'

class FakeChannel {
  constructor(label, options = {}) {
    this.label = label
    this.ordered = options.ordered
    this.readyState = 'connecting'
    this.onopen = null
    this.onclose = null
  }

  open() {
    this.readyState = 'open'
    this.onopen?.()
  }

  close() {
    if (this.readyState === 'closed') return
    this.readyState = 'closed'
    this.onclose?.()
  }
}

class FakePeerConnection {
  static instances = []

  constructor(config) {
    this.config = config
    this.channels = []
    this.remoteDescription = null
    this.localDescription = null
    this.candidates = []
    this.closed = false
    this.connectionState = 'new'
    this.stats = new Map()
    FakePeerConnection.instances.push(this)
  }

  createDataChannel(label, options) {
    const channel = new FakeChannel(label, options)
    this.channels.push(channel)
    return channel
  }

  async createOffer() {
    return { type: 'offer', sdp: 'offer-sdp' }
  }

  async createAnswer() {
    return { type: 'answer', sdp: 'answer-sdp' }
  }

  async setLocalDescription(description) {
    this.localDescription = description
  }

  async setRemoteDescription(description) {
    this.remoteDescription = description
  }

  async addIceCandidate(candidate) {
    this.candidates.push(candidate)
  }

  close() {
    this.closed = true
    this.connectionState = 'closed'
    this.channels.forEach((channel) => channel.close())
  }

  getStats() {
    return this.stats
  }

  connect() {
    this.connectionState = 'connected'
    this.onconnectionstatechange?.()
  }
}

function setup() {
  FakePeerConnection.instances = []
  globalThis.RTCPeerConnection = FakePeerConnection
  const sent = []
  return { sent, signaling: { signal: (payload) => sent.push(payload) } }
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ iceServers: [{ urls: 'stun:test' }], sessionTtlSeconds: 600 }),
    })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('createPeer', () => {
  it('offers with the two ordered channels and trickles ICE', async () => {
    const { sent, signaling } = setup()
    const peer = createPeer({ signaling, initiator: true })

    await peer.start()

    const pc = FakePeerConnection.instances[0]
    expect(pc.channels.map((channel) => channel.label)).toEqual(['peerfleet-control', 'peerfleet-data'])
    expect(pc.channels.every((channel) => channel.ordered)).toBe(true)
    expect(pc.config.iceTransportPolicy).toBe('all')
    expect(pc.config.iceServers).toEqual([{ urls: 'stun:test' }])
    expect(sent).toEqual([{ kind: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } }])

    pc.onicecandidate({ candidate: { toJSON: () => ({ candidate: 'candidate:1' }) } })
    expect(sent.at(-1)).toEqual({ kind: 'ice', candidate: { candidate: 'candidate:1' } })
  })

  it('queues ICE until the remote description is set', async () => {
    const { signaling } = setup()
    const peer = createPeer({ signaling, initiator: true })
    await peer.start()
    const pc = FakePeerConnection.instances[0]

    await peer.handleSignal({ kind: 'ice', candidate: { candidate: 'early' } })
    expect(pc.candidates).toEqual([])

    await peer.handleSignal({ kind: 'answer', sdp: { type: 'answer', sdp: 'answer-sdp' } })
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'answer-sdp' })
    expect(pc.candidates).toEqual([{ candidate: 'early' }])

    await peer.handleSignal({ kind: 'ice', candidate: { candidate: 'late' } })
    expect(pc.candidates).toEqual([{ candidate: 'early' }, { candidate: 'late' }])
  })

  it('answers an offer as the joining side', async () => {
    const { sent, signaling } = setup()
    const peer = createPeer({ signaling, initiator: false })
    await peer.start()
    const pc = FakePeerConnection.instances[0]

    await peer.handleSignal({ kind: 'offer', sdp: { type: 'offer', sdp: 'offer-sdp' } })

    expect(pc.remoteDescription).toEqual({ type: 'offer', sdp: 'offer-sdp' })
    expect(pc.localDescription).toEqual({ type: 'answer', sdp: 'answer-sdp' })
    expect(sent).toEqual([{ kind: 'answer', sdp: { type: 'answer', sdp: 'answer-sdp' } }])
  })

  it('fails when the connection is not up within 30 seconds', async () => {
    vi.useFakeTimers()
    const { signaling } = setup()
    const states = []
    const peer = createPeer({ signaling, initiator: true, onState: (state) => states.push(state) })

    await peer.start()
    vi.advanceTimersByTime(30_000)

    expect(states).toEqual(['connecting', 'failed'])
    expect(FakePeerConnection.instances[0].closed).toBe(true)
  })

  it('reports a relay path from the selected candidate pair', async () => {
    const { signaling } = setup()
    const routes = []
    const peer = createPeer({ signaling, initiator: true, onRoute: (route) => routes.push(route) })
    await peer.start()
    const pc = FakePeerConnection.instances[0]

    pc.stats = new Map([
      ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
      ['pair', { type: 'candidate-pair', localCandidateId: 'local', state: 'succeeded', nominated: true }],
      ['local', { type: 'local-candidate', candidateType: 'relay' }],
    ])
    pc.connect()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(routes).toEqual(['relay'])
  })

  it('reports paired once both channels are open', async () => {
    const { signaling } = setup()
    const states = []
    const peer = createPeer({ signaling, initiator: true, onState: (state) => states.push(state) })
    await peer.start()
    const [control, data] = FakePeerConnection.instances[0].channels

    control.open()
    expect(states).not.toContain('paired')
    data.open()

    expect(states).toEqual(['connecting', 'paired'])
  })

  it('tears the connection down when the control channel closes', async () => {
    const { signaling } = setup()
    const states = []
    const peer = createPeer({ signaling, initiator: true, onState: (state) => states.push(state) })
    await peer.start()
    const pc = FakePeerConnection.instances[0]
    const [control] = pc.channels

    control.open()
    control.close()

    expect(states.at(-1)).toBe('failed')
    expect(pc.closed).toBe(true)
  })
})
