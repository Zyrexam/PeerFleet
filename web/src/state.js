const SESSION_KEY = 'peerfleet.session'
const STATS_KEY = 'peerfleet.stats'
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export const SESSION_TTL = 10 * 60 * 1000

export const SAMPLE_FILE = {
  name: 'field-notes.pdf',
  size: 4404019,
  type: 'application/pdf',
}

export const SAMPLE_DIGEST =
  'b6f1c0a4e7d2935a8c4f1b7e0d6a92c3f5e8b1d4a7c0e3f6b9d2a5c8e1f4b7d0'

export const transfer = {
  file: null,
  sample: false,
  digest: '',
  recorded: false,
}

let pendingJoin = null

export function setPendingJoin(code) {
  pendingJoin = code
}

export function takePendingJoin() {
  const code = pendingJoin
  pendingJoin = null
  return code
}

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // storage can be unavailable in private contexts; the UI still works in memory
  }
}

function newId() {
  const bytes = new Uint8Array(12)
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('')
}

export function getSession() {
  const session = read(SESSION_KEY, null)
  if (!session || typeof session.id !== 'string' || !Number.isFinite(session.startedAt)) {
    return null
  }
  return session
}

export function startSession(id = newId(), role = 'host') {
  const session = { id, role, startedAt: Date.now() }
  write(SESSION_KEY, session)
  return session
}

export function ensureSession() {
  const session = getSession()
  if (session && sessionRemaining(session) > 0) return session
  return startSession()
}

export function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    // nothing to clear when storage is unavailable
  }
}

export function sessionRemaining(session) {
  return Math.max(0, session.startedAt + SESSION_TTL - Date.now())
}

export function inviteLink(id) {
  return `${window.location.origin}/?s=${id}`
}

export function readStats() {
  const stats = read(STATS_KEY, null)
  return {
    transfers: Number(stats?.transfers) || 0,
    bytes: Number(stats?.bytes) || 0,
  }
}

export function recordVerified(bytes) {
  const stats = readStats()
  const next = { transfers: stats.transfers + 1, bytes: stats.bytes + bytes }
  write(STATS_KEY, next)
  return next
}

export function chooseFile(file) {
  transfer.file = file
  transfer.sample = false
  transfer.digest = ''
  transfer.recorded = false
}

export function useSample() {
  transfer.file = null
  transfer.sample = true
  transfer.digest = ''
  transfer.recorded = false
}

export function resetTransfer() {
  transfer.file = null
  transfer.sample = false
  transfer.digest = ''
  transfer.recorded = false
}

export function currentOffer() {
  if (transfer.file) return transfer.file
  if (transfer.sample) return SAMPLE_FILE
  return null
}
