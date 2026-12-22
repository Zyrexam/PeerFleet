import { safeFilename } from '../ui.js'
import { recordVerified } from '../state.js'
import { createHasher } from './hash.js'
import { createSender } from './sender.js'
import { receiveChunk, verifyOutcome } from './transfer-rules.js'
import {
  pairingControl,
  pairingDataChannel,
  pairingMaxMessageSize,
  subscribe as subscribePairing,
  subscribeControl,
} from './pairing.js'

const ACTIVE = new Set(['offering', 'incoming', 'sending', 'receiving', 'awaiting-verified', 'verifying'])
const listeners = new Set()

const state = {
  phase: 'idle',
  direction: null,
  offer: null,
  sent: 0,
  total: 0,
  rate: 0,
  eta: 0,
  digest: '',
  canSave: false,
  savedName: '',
  saveMode: null,
  error: null,
  elapsedMs: 0,
  averageRate: 0,
}

let file = null
let sender = null
let hasher = null
let channel = null
let sink = null
let received = 0
let completeInfo = null
let chain = Promise.resolve()
let saveBlob = null
let startedAt = 0

function snapshot() {
  return {
    ...state,
    offer: state.offer ? { ...state.offer } : null,
    error: state.error ? { ...state.error } : null,
  }
}

const STALL_MS = 60_000
const VERIFY_MS = 120_000
const STALLABLE = new Set(['sending', 'receiving', 'awaiting-verified', 'verifying'])
let stallTimer = null

function clearStall() {
  if (stallTimer) clearTimeout(stallTimer)
  stallTimer = null
}

function armStall() {
  clearStall()
  const id = state.offer?.id
  if (!id) return
  const wait = state.phase === 'verifying' ? VERIFY_MS : STALL_MS
  stallTimer = setTimeout(() => {
    stallTimer = null
    if (STALLABLE.has(state.phase)) void failTransfer(id, 'stalled')
  }, wait)
}

function update(patch) {
  Object.assign(state, patch)
  const current = snapshot()
  for (const listener of listeners) listener(current)
  if (STALLABLE.has(state.phase)) armStall()
  else clearStall()
}

export function subscribeTransfer(listener) {
  listeners.add(listener)
  listener(snapshot())
  return () => listeners.delete(listener)
}

export function transferState() {
  return snapshot()
}

function isActive() {
  return ACTIVE.has(state.phase)
}

function progress(done) {
  const elapsed = Math.max(performance.now() - startedAt, 1) / 1000
  const rate = done / elapsed
  return {
    sent: done,
    rate,
    eta: rate > 0 ? Math.max(0, (state.total - done) / rate) : 0,
  }
}

function memorySink() {
  const chunks = []
  return {
    kind: 'memory',
    name: '',
    write: async (chunk) => {
      chunks.push(chunk)
    },
    finish: async () => {
      saveBlob = new Blob(chunks, { type: state.offer?.mime || 'application/octet-stream' })
    },
    abort: async () => {
      chunks.length = 0
    },
  }
}

function diskSink(writable, name) {
  return {
    kind: 'disk',
    name,
    write: (chunk) => writable.write(chunk),
    finish: () => writable.close(),
    abort: async () => {
      try {
        await writable.abort()
      } catch {}
    },
  }
}

async function createSink(name) {
  if (!globalThis.showSaveFilePicker) return memorySink()
  try {
    const handle = await globalThis.showSaveFilePicker({ suggestedName: safeFilename(name) })
    return diskSink(await handle.createWritable(), handle.name)
  } catch {
    return memorySink()
  }
}

globalThis.window?.addEventListener('pagehide', () => {
  void sink?.abort()
})

async function teardown() {
  clearStall()
  sender?.cancel()
  sender = null
  hasher?.dispose()
  hasher = null
  if (channel) channel.onmessage = null
  channel = null
  await sink?.abort()
  sink = null
  received = 0
  completeInfo = null
  chain = Promise.resolve()
}

export function sendFile(selected) {
  const control = pairingControl()
  if (!control || state.phase !== 'idle') return false
  const id = control.offer(selected)
  if (!id) return false
  file = selected
  startedAt = performance.now()
  update({
    phase: 'offering',
    direction: 'sender',
    offer: { id, name: selected.name, size: selected.size, mime: selected.type },
    sent: 0,
    total: selected.size,
    rate: 0,
    eta: 0,
    digest: '',
    error: null,
    canSave: false,
    savedName: '',
  })
  return true
}

async function startSending() {
  const id = state.offer.id
  const dataChannel = pairingDataChannel()
  if (!dataChannel || dataChannel.readyState !== 'open') {
    await failTransfer(id, 'channel-missing')
    return
  }
  startedAt = performance.now()
  hasher = createHasher()
  const maxMessageSize = pairingMaxMessageSize()
  sender = createSender({
    channel: dataChannel,
    file,
    hasher,
    chunkSize: maxMessageSize
      ? Math.min(256 * 1024, Math.max(16 * 1024, maxMessageSize))
      : undefined,
    onProgress(event) {
      update({ sent: event.sent, rate: event.rate, eta: event.eta })
    },
  })
  update({ phase: 'sending' })
  try {
    const digest = await sender.start()
    if (digest == null) return
    update({ phase: 'awaiting-verified', digest })
    pairingControl()?.complete(id, digest, file.size)
  } catch {
    if (state.phase === 'sending' || state.phase === 'awaiting-verified') {
      await failTransfer(id, 'channel-closed')
    }
  }
}

let accepting = false

export async function acceptOffer() {
  if (accepting) return
  const control = pairingControl()
  const offer = state.offer
  if (!control || state.phase !== 'incoming' || !offer) return
  accepting = true
  try {
    const dataChannel = pairingDataChannel()
    if (!dataChannel) {
      await failTransfer(offer.id, 'channel-missing')
      return
    }

    sink = await createSink(offer.name)
    if (!control.accept(offer.id)) {
      await sink.abort()
      sink = null
      return
    }

    received = 0
    completeInfo = null
    chain = Promise.resolve()
    hasher = createHasher()
    startedAt = performance.now()
    channel = dataChannel
    channel.onmessage = (event) => {
      chain = chain
        .then(() => handleChunk(event.data))
        .catch(() => (state.phase === 'receiving' ? failTransfer(offer.id, 'save-failed') : undefined))
    }
    update({ phase: 'receiving', direction: 'receiver', sent: 0, rate: 0, eta: 0, saveMode: sink.kind })
  } finally {
    accepting = false
  }
}

async function handleChunk(data) {
  if (state.phase !== 'receiving') return
  const chunk =
    ArrayBuffer.isView(data)
      ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
      : data
  const next = receiveChunk(
    { phase: state.phase, received, size: state.offer.size },
    chunk.byteLength,
  )
  received = next.received
  if (next.phase === 'failed') {
    await failTransfer(state.offer.id, next.reason)
    return
  }
  await sink.write(chunk)
  await hasher.update(chunk)
  update(progress(received))
  await maybeVerify()
}

async function maybeVerify() {
  if (state.phase !== 'receiving' || !completeInfo || received !== state.offer.size) return
  const id = state.offer.id
  update({ phase: 'verifying' })
  let digest
  try {
    digest = await hasher.digest()
  } catch {
    await failTransfer(id, 'hash-failed')
    return
  }
  hasher = null
  const outcome = verifyOutcome({
    phase: 'receiving',
    received,
    size: state.offer.size,
    completeSize: completeInfo.size,
    hash: completeInfo.hash,
    digest,
  })
  if (outcome.phase === 'failed') {
    await failTransfer(id, outcome.reason)
    return
  }
  const savedName = sink.name
  const canSave = sink.kind === 'memory'
  try {
    await sink.finish()
  } catch {
    await failTransfer(id, 'save-failed')
    return
  }
  sink = null
  pairingControl()?.verified(id)
  recordVerified(received)
  const elapsedMs = Math.max(0, performance.now() - startedAt)
  update({
    phase: 'verified',
    digest,
    canSave,
    savedName,
    elapsedMs,
    averageRate: elapsedMs > 0 ? received / (elapsedMs / 1000) : 0,
  })
}

async function failTransfer(id, reason) {
  pairingControl()?.failed(id, reason)
  await teardown()
  update({ phase: 'failed', error: { reason } })
}

async function stopWith(phase, reason) {
  update({ phase, error: { reason } })
  await teardown()
}

export function declineOffer() {
  const id = state.offer?.id
  if (!id || state.phase !== 'incoming') return
  pairingControl()?.decline(id, 'user-declined')
  update({ phase: 'declined' })
}

export async function cancelTransfer() {
  const id = state.offer?.id
  if (id && isActive()) pairingControl()?.cancel(id, 'user-cancel')
  update({ phase: 'cancelled', error: { reason: 'user-cancel' } })
  await teardown()
}

export async function resetTransfer() {
  await teardown()
  file = null
  saveBlob = null
  update({
    phase: 'idle',
    direction: null,
    offer: null,
    sent: 0,
    total: 0,
    rate: 0,
    eta: 0,
    digest: '',
    canSave: false,
    savedName: '',
    saveMode: null,
    error: null,
    elapsedMs: 0,
    averageRate: 0,
  })
}

export async function saveFile() {
  if (!saveBlob) return
  const name = safeFilename(state.offer?.name ?? 'peerfleet-file')
  if (globalThis.showSaveFilePicker) {
    try {
      const handle = await globalThis.showSaveFilePicker({ suggestedName: name })
      const writable = await handle.createWritable()
      await writable.write(saveBlob)
      await writable.close()
      saveBlob = null
      update({ canSave: false, savedName: handle.name })
      return
    } catch (error) {
      if (error?.name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(saveBlob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.rel = 'noopener'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  saveBlob = null
  update({ canSave: false, savedName: name })
}

function handleControl(event) {
  switch (event.type) {
    case 'offer':
      update({
        phase: 'incoming',
        direction: 'receiver',
        offer: { id: event.id, name: event.name, size: event.size, mime: event.mime },
        sent: 0,
        total: event.size,
        rate: 0,
        eta: 0,
        error: null,
      })
      if (globalThis.location && globalThis.location.hash !== '#/transfer') {
        globalThis.location.hash = '#/transfer'
      }
      break
    case 'accepted':
      if (state.direction === 'sender' && state.offer?.id === event.id) startSending()
      break
    case 'declined':
      if (state.offer?.id === event.id) update({ phase: 'declined', error: { reason: event.reason } })
      break
    case 'complete':
      if (state.phase === 'receiving' && state.offer?.id === event.id) {
        completeInfo = { hash: event.hash, size: event.size }
        maybeVerify()
      }
      break
    case 'verified':
      if (state.direction === 'sender') {
        const elapsedMs = Math.max(0, performance.now() - startedAt)
        update({
          phase: 'done',
          elapsedMs,
          averageRate: elapsedMs > 0 ? state.total / (elapsedMs / 1000) : 0,
        })
      }
      break
    case 'failed':
      if (state.offer?.id === event.id) void stopWith('failed', event.reason)
      break
    case 'cancel':
      if (state.offer?.id === event.id) void stopWith('cancelled', event.reason)
      break
    case 'unsupported':
      update({ phase: 'unsupported', error: { reason: 'unsupported-version' } })
      break
  }
}

subscribeControl(handleControl)

subscribePairing((pairing) => {
  if (!isActive()) return
  if (pairing.peerState === 'failed' || pairing.status === 'waiting' || pairing.status === 'offline') {
    update({ phase: 'disconnected', error: { reason: 'peer-left' } })
    teardown()
  }
})
