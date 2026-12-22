import { createSignaling } from './signaling.js'
import { createPeer } from './peer.js'
import { createControl, deviceName, newPeerId } from './protocol.js'
import { SESSION_TTL, clearSession, inviteLink, startSession } from '../state.js'

const listeners = new Set()
const REUSABLE = new Set(['waiting', 'waiting-approval', 'connecting', 'connected', 'paired', 'reconnecting', 'failed'])
const SELF = { name: deviceName(), peerId: newPeerId() }

const state = {
  role: 'host',
  status: 'idle',
  route: null,
  sessionId: null,
  inviteUrl: '',
  qrDataUrl: null,
  expiresAt: null,
  ttl: null,
  peerState: null,
  protocol: null,
  error: null,
  joinRequests: [],
  pendingRequestId: null,
}

let client = null
let peer = null
let control = null
let timer = null
let generation = 0
let pairingExpired = false

function snapshot() {
  return {
    ...state,
    joinRequests: state.joinRequests.map((request) => ({ ...request })),
    protocol: state.protocol
      ? { ...state.protocol, remote: state.protocol.remote ? { ...state.protocol.remote } : null }
      : null,
  }
}

function update(patch) {
  Object.assign(state, patch)
  const current = snapshot()
  for (const listener of listeners) listener(current)
}

export function subscribe(listener) {
  listeners.add(listener)
  listener(snapshot())
  return () => listeners.delete(listener)
}

export function pairingState() {
  return snapshot()
}

export function pairingControl() {
  return control
}

export function pairingDataChannel() {
  return peer?.channels().data ?? null
}

export function pairingMaxMessageSize() {
  return peer?.maxMessageSize() ?? null
}

export function approveJoin(requestId) {
  client?.approve(requestId)
}

export function declineJoin(requestId) {
  client?.decline(requestId)
}

const controlListeners = new Set()

export function subscribeControl(listener) {
  controlListeners.add(listener)
  return () => controlListeners.delete(listener)
}

function paired() {
  return state.peerState === 'connected' || state.peerState === 'paired'
}

function extend() {
  if (state.ttl) update({ expiresAt: Date.now() + state.ttl })
}

function setExpiry(value) {
  update({ expiresAt: value, ttl: Math.max(1000, value - Date.now()) })
}

function tick() {
  if (!state.expiresAt || pairingExpired) return
  if (state.expiresAt - Date.now() > 0) return
  pairingExpired = true
  update({ status: paired() ? 'pairing-expired' : 'expired' })
}

function stop() {
  generation += 1
  window.clearInterval(timer)
  timer = null
  control = null
  peer?.close()
  peer = null
  client?.close()
  client = null
  pairingExpired = false
}

export function leave() {
  client?.leave()
  stop()
  clearSession()
  update({
    status: 'idle',
    route: null,
    sessionId: null,
    inviteUrl: '',
    qrDataUrl: null,
    expiresAt: null,
    ttl: null,
    peerState: null,
    protocol: null,
    error: null,
    joinRequests: [],
    pendingRequestId: null,
  })
}

export function pair({ sessionId = null, role = 'host' } = {}) {
  const guest = role === 'guest'
  if (client && state.role === role && (!guest || state.sessionId === sessionId) && REUSABLE.has(state.status)) {
    return
  }

  stop()
  update({
    role,
    status: 'waiting',
    route: null,
    peerState: null,
    protocol: null,
    error: null,
    qrDataUrl: null,
    sessionId: guest ? sessionId : null,
    inviteUrl: guest && sessionId ? inviteLink(sessionId) : '',
    expiresAt: Date.now() + SESSION_TTL,
    ttl: SESSION_TTL,
    joinRequests: [],
    pendingRequestId: null,
  })

  const gen = generation
  client = createSignaling({
    onMessage(message) {
      if (gen === generation) handleMessage(message)
    },
    onStatus(status) {
      if (gen === generation) handleStatus(status)
    },
  })
  client.connect()
  if (guest) client.join(sessionId, SELF.name)
  else client.create()
  timer = window.setInterval(tick, 1000)
}

export function retry() {
  if (!client) return
  if (state.status === 'offline' || state.status === 'expired' || state.status === 'pairing-expired') {
    pair({ sessionId: state.sessionId, role: state.role })
    return
  }
  connectPeer()
}

function handleStatus(status) {
  if (status !== 'lost' && status !== 'closed') return
  if (pairingExpired) return
  pairingExpired = true
  update({ status: paired() ? 'pairing-expired' : 'offline' })
}

function handleMessage(message) {
  if (message.type !== 'error') extend()

  switch (message.type) {
    case 'created':
      setExpiry(message.expiresAt)
      update({
        sessionId: message.sessionId,
        inviteUrl: message.inviteUrl || inviteLink(message.sessionId),
        qrDataUrl: message.qrDataUrl ?? null,
      })
      startSession(message.sessionId)
      break
    case 'joined':
      setExpiry(message.expiresAt)
      update({ sessionId: message.sessionId, inviteUrl: inviteLink(message.sessionId), pendingRequestId: null })
      startSession(message.sessionId, 'guest')
      connectPeer()
      break
    case 'join-pending':
      setExpiry(message.expiresAt)
      update({ pendingRequestId: message.requestId, status: 'waiting-approval' })
      break
    case 'join-request':
      update({
        joinRequests: [
          ...state.joinRequests,
          { id: message.requestId, name: message.name, expiresAt: message.expiresAt },
        ],
      })
      break
    case 'join-cancelled':
      update({ joinRequests: state.joinRequests.filter((request) => request.id !== message.requestId) })
      break
    case 'peer-joined':
      update({ joinRequests: [] })
      connectPeer()
      break
    case 'signal':
      peer?.handleSignal(message.payload)
      break
    case 'peer-left':
      peer?.close()
      peer = null
      control = null
      update({ status: 'waiting', route: null, peerState: null, protocol: null })
      break
    case 'error':
      if (message.code === 'full') update({ status: 'full' })
      else if (message.code === 'declined') update({ status: 'declined' })
      else if (message.code === 'busy') update({ status: 'busy' })
      else if (message.code === 'expired' || message.code === 'not-found') {
        pairingExpired = true
        update({ status: paired() ? 'pairing-expired' : 'expired' })
      } else update({ error: { code: message.code, message: message.message } })
      break
  }
}

function connectPeer() {
  peer?.close()
  control = null
  update({ status: 'connecting', peerState: null, protocol: null })
  peer = createPeer({
    signaling: {
      signal(payload) {
        extend()
        client?.signal(payload)
      },
    },
    initiator: state.role === 'host',
    onState(peerState) {
      const status =
        peerState === 'failed'
          ? 'failed'
          : peerState === 'paired'
            ? 'paired'
            : peerState === 'connected'
              ? 'connected'
              : peerState === 'disconnected'
                ? 'reconnecting'
                : 'connecting'
      update({ peerState, status, ...(peerState === 'failed' ? { route: null } : {}) })
      if (peerState === 'paired') setupControl()
    },
    onRoute(route) {
      update({ route })
    },
  })
  peer.start()
}

function setupControl() {
  const channels = peer?.channels()
  if (!channels?.control || control) return
  control = createControl({
    channel: channels.control,
    isHost: state.role === 'host',
    self: SELF,
    onEvent(event) {
      if (event.type === 'hello') {
        update({ protocol: { status: 'ready', remote: event.remote } })
      } else if (event.type === 'unsupported') {
        update({ protocol: { status: 'unsupported', remote: null } })
      }
      for (const listener of controlListeners) listener(event)
    },
  })
  control.start()
}
