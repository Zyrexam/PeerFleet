import { formatBytes, mark } from './ui.js'
import { getSession, readStats, sessionRemaining } from './state.js'

function boardState() {
  const session = getSession()
  if (!session) return { state: 'NO SESSION', window: '10:00', seats: '0 / 2' }
  const remaining = sessionRemaining(session)
  if (remaining <= 0) return { state: 'SESSION EXPIRED', window: '00:00', seats: '—' }
  const total = Math.ceil(remaining / 1000)
  const clock = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
  return { state: `SESSION ${session.id}`, window: clock, seats: '1 / 2' }
}

export function boardStrip(extra = '') {
  const { state, window: clock, seats } = boardState()
  return `
    <div class="board" aria-label="Session board">
      <div class="container board__inner">
        <div class="board__cell">
          <span class="board__label">State</span>
          <span class="board__value" id="board-state">${state}</span>
        </div>
        <div class="board__cell">
          <span class="board__label">Window</span>
          <span class="board__value mono" id="board-window">${clock}</span>
        </div>
        <div class="board__cell">
          <span class="board__label">Seats</span>
          <span class="board__value mono" id="board-seats">${seats}</span>
        </div>
        ${extra}
      </div>
    </div>
  `
}

export function siteHeader() {
  return `
    <a class="skip-link" href="#main">Skip to content</a>
    <header class="ledger">
      <div class="container ledger__inner">
        <a class="wordmark" href="#/">
          ${mark}
          <span class="wordmark__name">PeerFleet</span>
          <span class="wordmark__field">Direct file transfer · browser only</span>
        </a>
        <nav class="ledger__nav" aria-label="Primary">
          <a href="#how-it-works">How it works</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">FAQ</a>
        </nav>
      </div>
    </header>
  `
}

export function siteFooter() {
  const stats = readStats()
  return `
    <footer class="counterfoil">
      <div class="container">
        <div class="counterfoil__fields">
          <div class="counterfoil__field">
            <span class="field-label">Issued</span>
            <p>Browser only. Nothing to install, no account.</p>
          </div>
          <div class="counterfoil__field">
            <span class="field-label">Sessions</span>
            <p>Held in memory, two peers, a ten-minute window.</p>
          </div>
          <div class="counterfoil__field">
            <span class="field-label">This browser</span>
            <p class="mono">${stats.transfers} transfers · ${formatBytes(stats.bytes)} verified</p>
          </div>
        </div>
        <div class="counterfoil__base">
          <div class="counterfoil__id">
            ${mark}
            <span>PeerFleet</span>
            <span class="counterfoil__tag">Send files straight between browsers.</span>
          </div>
          <p class="counterfoil__note">
            Chrome, Edge, Firefox and Safari, desktop and Android. iOS Safari is
            best effort. The signaling server introduces peers; it never carries
            file bytes.
          </p>
        </div>
        <div class="barcode" aria-hidden="true"></div>
        <p class="counterfoil__code mono" aria-hidden="true">PF · PEERFLEET · TWO PEERS · ONE DEPARTURE · VERIFIED ON ARRIVAL</p>
      </div>
    </footer>
  `
}
