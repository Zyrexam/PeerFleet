const SESSION_KEY = 'peerfleet.session'
const STATS_KEY = 'peerfleet.stats'
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export const SESSION_TTL = 10 * 60 * 1000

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
