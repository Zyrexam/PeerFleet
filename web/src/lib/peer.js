const CHANNELS = { control: 'peerfleet-control', data: 'peerfleet-data' }
const CONNECT_TIMEOUT_MS = 30_000

let cachedIceServers = null

async function loadIceServers() {
  if (cachedIceServers) return cachedIceServers
  try {
    const response = await fetch('/config')
    const config = response.ok ? await response.json() : null
    cachedIceServers = (config?.iceServers ?? []).map(({ urls, username, credential }) => ({
      urls,
      ...(username == null ? {} : { username }),
      ...(credential == null ? {} : { credential }),
    }))
  } catch {
    cachedIceServers = []
  }
  return cachedIceServers
}

export function createPeer({ signaling, initiator = false, onState, onRoute } = {}) {
  let pc = null
  let control = null
  let data = null
  let remoteReady = false
  let pendingCandidates = []
  let timeout = null
  let closed = false
  let ready = null

  const report = (state, detail) => onState?.(state, detail)

  function send(payload) {
    signaling?.signal(payload)
  }

  function start() {
    ready ??= open()
    return ready
  }

  async function open() {
    try {
      const iceServers = await loadIceServers()
      if (closed) return
      pc = new RTCPeerConnection({ iceServers, iceTransportPolicy: 'all' })
      pc.onicecandidate = (event) => {
        if (event.candidate && !closed) send({ kind: 'ice', candidate: event.candidate.toJSON() })
      }
      pc.ondatachannel = (event) => attach(event.channel)
      pc.onconnectionstatechange = () => {
        if (closed || !pc) return
        switch (pc.connectionState) {
          case 'connected':
            clearTimeout(timeout)
            report('connected')
            detectRoute()
            break
          case 'disconnected':
            report('disconnected')
            break
          case 'failed':
            fail('failed')
            break
        }
      }

      if (initiator) {
        attach(pc.createDataChannel(CHANNELS.control, { ordered: true }))
        attach(pc.createDataChannel(CHANNELS.data, { ordered: true }))
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        if (closed) return
        report('connecting')
        armTimeout()
        send({ kind: 'offer', sdp: pc.localDescription })
      }
    } catch {
      fail('start')
    }
  }

  function attach(channel) {
    if (channel.label === CHANNELS.control) control = channel
    else if (channel.label === CHANNELS.data) data = channel
    else {
      channel.close()
      return
    }
    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      if (control?.readyState === 'open' && data?.readyState === 'open') report('paired')
    }
    channel.onclose = () => {
      if (channel === control && !closed) fail('control-closed')
    }
  }

  async function handleSignal(payload) {
    if (!payload || typeof payload !== 'object') return
    if (ready) await ready
    if (!pc || closed) return
    try {
      switch (payload.kind) {
        case 'offer': {
          await pc.setRemoteDescription(payload.sdp)
          remoteReady = true
          await flushCandidates()
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          if (closed) return
          report('connecting')
          armTimeout()
          send({ kind: 'answer', sdp: pc.localDescription })
          break
        }
        case 'answer':
          await pc.setRemoteDescription(payload.sdp)
          remoteReady = true
          await flushCandidates()
          break
        case 'ice':
          if (remoteReady) await pc.addIceCandidate(payload.candidate)
          else pendingCandidates.push(payload.candidate)
          break
      }
    } catch {
      fail('signal')
    }
  }

  async function flushCandidates() {
    const queued = pendingCandidates
    pendingCandidates = []
    for (const candidate of queued) {
      await pc.addIceCandidate(candidate).catch(() => {})
    }
  }

  function armTimeout() {
    clearTimeout(timeout)
    timeout = setTimeout(() => fail('timeout'), CONNECT_TIMEOUT_MS)
  }

  function fail(reason) {
    if (closed) return
    dispose()
    report('failed', reason)
  }

  async function detectRoute() {
    if (!pc) return
    try {
      const stats = await pc.getStats()
      let pair = null
      stats.forEach((report) => {
        if (report.type === 'transport' && report.selectedCandidatePairId) {
          pair = stats.get(report.selectedCandidatePairId) ?? pair
        }
      })
      if (!pair) {
        stats.forEach((item) => {
          if (!pair && item.type === 'candidate-pair' && item.state === 'succeeded' && item.nominated) {
            pair = item
          }
        })
      }
      const type = pair ? stats.get(pair.localCandidateId)?.candidateType : null
      onRoute?.(type === 'relay' ? 'relay' : type ? 'direct' : null, type ?? null)
    } catch {
      onRoute?.(null, null)
    }
  }

  function dispose() {
    closed = true
    clearTimeout(timeout)
    pendingCandidates = []
    control?.close()
    data?.close()
    control = null
    data = null
    pc?.close()
    pc = null
  }

  return { start, handleSignal, close: dispose, channels: () => ({ control, data }), maxMessageSize: () => pc?.sctp?.maxMessageSize ?? null }
}
