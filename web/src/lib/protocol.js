export const PROTOCOL_VERSION = 1

const KNOWN = new Set(['hello', 'offer', 'accept', 'decline', 'failed'])

export function deviceName() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (/Edg\//.test(ua)) return 'Edge'
  if (/Firefox\//.test(ua)) return 'Firefox'
  if (/Chrome\//.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'Browser'
}

export function newPeerId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = new Uint8Array(16)
  globalThis.crypto?.getRandomValues?.(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function createControl({ channel, isHost = false, self = {}, onEvent } = {}) {
  let status = 'connecting'
  let remote = null
  let outgoing = null
  let incoming = null
  let active = null

  const emit = (event) => onEvent?.(event)

  function send(message) {
    if (channel?.readyState !== 'open') return false
    try {
      channel.send(JSON.stringify(message))
      return true
    } catch {
      return false
    }
  }

  function sendHello() {
    send({
      type: 'hello',
      v: PROTOCOL_VERSION,
      name: self.name ?? deviceName(),
      peerId: self.peerId ?? newPeerId(),
    })
  }

  function start() {
    channel.addEventListener('message', (event) => receive(event.data))
    if (channel.readyState === 'open') sendHello()
    else channel.addEventListener('open', sendHello)
  }

  function receive(raw) {
    let message
    try {
      message = JSON.parse(raw)
    } catch {
      return
    }
    if (!message || typeof message !== 'object' || !KNOWN.has(message.type)) return

    switch (message.type) {
      case 'hello': {
        const version = Number(message.v)
        if (version !== PROTOCOL_VERSION) {
          status = 'unsupported'
          send({ type: 'failed', id: 'hello', reason: 'unsupported-version' })
          emit({ type: 'unsupported', version })
          return
        }
        remote = {
          version,
          name: String(message.name ?? 'Other device'),
          peerId: String(message.peerId ?? ''),
        }
        status = 'ready'
        emit({ type: 'hello', remote })
        return
      }
      case 'failed': {
        if (message.id === 'hello' && message.reason === 'unsupported-version') {
          status = 'unsupported'
          emit({ type: 'unsupported', version: remote?.version ?? null })
        }
        return
      }
      case 'offer': {
        const id = typeof message.id === 'string' ? message.id : null
        if (!id) return
        if (outgoing) {
          if (isHost) {
            send({ type: 'decline', id, reason: 'busy' })
            return
          }
          const lost = outgoing.id
          outgoing = null
          emit({ type: 'declined', id: lost, reason: 'busy', remote: true })
        }
        if (active || incoming) {
          send({ type: 'decline', id, reason: 'busy' })
          return
        }
        incoming = {
          id,
          offer: {
            name: String(message.name ?? 'file'),
            size: Math.max(0, Number(message.size) || 0),
            mime: String(message.mime ?? 'application/octet-stream'),
          },
        }
        emit({ type: 'offer', id, ...incoming.offer })
        return
      }
      case 'accept': {
        if (outgoing && outgoing.id === message.id) {
          active = { id: outgoing.id, direction: 'outgoing', offer: outgoing.offer }
          outgoing = null
          emit({ type: 'accepted', id: active.id })
        }
        return
      }
      case 'decline': {
        if (outgoing && outgoing.id === message.id) {
          const id = outgoing.id
          outgoing = null
          emit({ type: 'declined', id, reason: String(message.reason ?? 'declined'), remote: true })
        }
        return
      }
    }
  }

  function offer(file) {
    if (outgoing || incoming || active) return null
    const id = newPeerId()
    const details = {
      name: String(file.name),
      size: Math.max(0, Number(file.size) || 0),
      mime: String(file.type || 'application/octet-stream'),
    }
    if (!send({ type: 'offer', id, ...details })) return null
    outgoing = { id, offer: details }
    return id
  }

  function accept(id) {
    if (!incoming || incoming.id !== id) return false
    if (!send({ type: 'accept', id, offset: 0 })) return false
    active = { id, direction: 'incoming', offer: incoming.offer }
    incoming = null
    return true
  }

  function decline(id, reason = 'user-declined') {
    if (!incoming || incoming.id !== id) return false
    send({ type: 'decline', id, reason })
    incoming = null
    return true
  }

  return {
    start,
    receive,
    offer,
    accept,
    decline,
    get status() {
      return status
    },
    get remote() {
      return remote
    },
    get active() {
      return active
    },
  }
}
