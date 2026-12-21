export const PROTOCOL_VERSION = 1

const KNOWN = new Set(['hello', 'offer', 'accept', 'decline', 'complete', 'verified', 'failed', 'cancel'])

export function deviceName() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser'
  const platform = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return platform ? `${browser} on ${platform}` : browser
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
          return
        }
        handleTransferMessage(message)
        return
      }
      case 'complete':
      case 'verified':
      case 'cancel':
        handleTransferMessage(message)
        return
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

  function handleTransferMessage(message) {
    const id = typeof message.id === 'string' ? message.id : null
    if (!id) return
    if (active?.id !== id && outgoing?.id !== id && incoming?.id !== id) return
    if (message.type !== 'complete') {
      if (active?.id === id) active = null
      if (outgoing?.id === id) outgoing = null
      if (incoming?.id === id) incoming = null
    }
    emit({
      type: message.type,
      id,
      reason: message.reason == null ? null : String(message.reason),
      hash: message.hash == null ? null : String(message.hash),
      size: Number.isFinite(Number(message.size)) ? Number(message.size) : null,
    })
  }

  function complete(id, hash, size) {
    return send({ type: 'complete', id, hash, size })
  }

  function verified(id) {
    const sent = send({ type: 'verified', id })
    if (active?.id === id) active = null
    return sent
  }

  function failed(id, reason) {
    const sent = send({ type: 'failed', id, reason })
    if (active?.id === id) active = null
    if (outgoing?.id === id) outgoing = null
    if (incoming?.id === id) incoming = null
    return sent
  }

  function cancel(id, reason = 'cancelled') {
    const sent = send({ type: 'cancel', id, reason })
    if (active?.id === id) active = null
    if (outgoing?.id === id) outgoing = null
    if (incoming?.id === id) incoming = null
    return sent
  }

  return {
    start,
    receive,
    offer,
    accept,
    decline,
    complete,
    verified,
    failed,
    cancel,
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
