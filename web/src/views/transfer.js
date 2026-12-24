import { announce, chip, escapeHtml, formatBytes, formatRate, icon } from '../ui.js'
import { pairingState, subscribe } from '../lib/pairing.js'
import {
  acceptOffer,
  cancelTransfer,
  declineOffer,
  resetTransfer,
  saveFile,
  sendFile,
  subscribeTransfer,
  transferState,
} from '../lib/transfer-engine.js'

const HEADINGS = {
  idle: ['Transfer', 'Pick a file to offer it to the other device. Nothing moves until they accept.'],
  offering: ['Waiting for approval', 'The offer is with the other device. No bytes move until it accepts.'],
  incoming: ['Incoming offer', 'The other device wants to send this file. Nothing has moved yet.'],
  sending: ['Sending', 'Streaming in 64 KiB chunks over the data channel, pausing when the buffer fills.'],
  receiving: ['Receiving', 'Counting every byte and hashing as it arrives.'],
  'awaiting-verified': ['Waiting for verification', 'All bytes are sent. The other device is checking size and SHA-256.'],
  verifying: ['Verifying SHA-256', 'Comparing the received bytes with the announced size and digest.'],
  verified: ['Transfer complete', 'Size and SHA-256 match.'],
  done: ['Delivered and verified', 'The other device confirmed size and SHA-256.'],
  declined: ['Offer declined', 'No bytes were sent. The session stays open.'],
  failed: ['Transfer failed', 'The transfer stopped and the partial file was discarded.'],
  cancelled: ['Transfer cancelled', 'The partial file was discarded on both sides.'],
  disconnected: ['Connection lost', 'The other device left or the channel closed. The partial file was discarded.'],
  unsupported: ['Protocol version not supported', 'The two browsers speak different PeerFleet protocol versions.'],
}

const REASONS = {
  busy: 'The other device is busy with another transfer. Try again when it finishes.',
  'hash-mismatch': 'The received bytes did not match the announced SHA-256 digest. Nothing was saved.',
  'size-mismatch': 'The received byte count did not match the offer. Nothing was saved.',
  'user-declined': 'The offer was turned down before any bytes moved.',
  'peer-left': 'The other device left the session.',
  'unsupported-version': 'The two browsers speak different protocol versions.',
  'channel-closed': 'The data channel closed mid-transfer.',
  'channel-missing': 'The data channel was not open.',
  'user-cancel': 'The transfer was cancelled.',
  stalled: 'No bytes moved for 60 seconds, so the transfer was stopped.',
  'save-failed': 'The file could not be finished on this device. Nothing was kept.',
  'hash-failed': 'The SHA-256 check could not finish on this device.',
}

function barValues(pairing = pairingState()) {
  const route =
    pairing.route === 'relay' ? 'Relay' : pairing.route === 'direct' ? 'Direct P2P' : null
  const remote = pairing.protocol?.remote
  const live = pairing.peerState === 'paired'
  const tail = remote?.peerId ? ` · ${String(remote.peerId).slice(-4)}` : ''
  return {
    peer: remote?.name ? `${remote.name}${tail}` : 'Other device',
    path: route ?? (live ? 'Checking' : 'Not connected'),
    protocol:
      pairing.protocol?.status === 'ready'
        ? ['Connected', 'ok']
        : pairing.protocol?.status === 'unsupported'
          ? ['Version mismatch', 'danger']
          : live
            ? ['Connecting', 'warn']
            : ['Not paired yet', 'warn'],
  }
}

function manifestBar() {
  const bar = barValues()
  return `
    <div class="connbar" role="group" aria-label="Connection details">
      <div class="connbar__item">
        <span class="connbar__label">Peer</span>
        <span class="connbar__value" id="connbar-peer">${escapeHtml(bar.peer)}</span>
      </div>
      <div class="connbar__item">
        <span class="connbar__label">Path</span>
        <span class="connbar__value" id="connbar-path">${bar.path}</span>
      </div>
      <div class="connbar__item">
        <span class="connbar__label">Encryption</span>
        <span class="connbar__value">DTLS</span>
      </div>
      <div class="connbar__item connbar__item--chip" id="connbar-chip">${chip(bar.protocol[0], bar.protocol[1])}</div>
    </div>
  `
}

function fileLine(offer) {
  return `
    <div class="fileline fileline--transfer">
      <span class="offer__icon">${icon('file', 20)}</span>
      <span class="fileline__name">${escapeHtml(offer.name)}</span>
      <span class="fileline__size mono">${formatBytes(offer.size)}</span>
    </div>
  `
}

function progressBlock(state, label) {
  const total = Math.max(1, state.total)
  const pct = Math.min(100, Math.round((state.sent / total) * 100))
  return `
    <div class="progressblock">
      <label class="visually-hidden" for="progress">${escapeHtml(label)}</label>
      <div class="progressblock__scale" aria-hidden="true">
        <span class="mono" id="pct">${pct}%</span>
        <span class="mono" id="sent">${formatBytes(state.sent)} of ${formatBytes(state.total)}</span>
      </div>
      <progress id="progress" max="100" value="${pct}">${pct}%</progress>
      <div class="progressblock__meta">
        <span class="mono" id="speed">${formatRate(state.rate)}</span>
        <span class="mono" id="eta">${state.eta ? `ETA ${Math.ceil(state.eta)}s` : 'ETA -'}</span>
      </div>
    </div>
  `
}

const MEMORY_SAVE_WARN_BYTES = 512 * 1024 * 1024

function memorySaveWarning(size) {
  if (globalThis.showSaveFilePicker || size < MEMORY_SAVE_WARN_BYTES) return ''
  return '<p class="offer__note">This browser has no file picker, so the whole file waits in memory. For one this large, close other tabs first.</p>'
}

function memoryReceivingWarning(state) {
  if (state.saveMode !== 'memory' || state.total < MEMORY_SAVE_WARN_BYTES) return ''
  return '<p class="offer__note">No save location was picked, so the file is held in memory until it finishes. For one this large, close other tabs first.</p>'
}

function reasonText(state) {
  return REASONS[state.error?.reason] ?? 'The transfer stopped unexpectedly.'
}

function speedRows(state) {
  if (!state.elapsedMs) return ''
  return `
    <div class="result__row">
      <dt>Time</dt>
      <dd class="mono">${(state.elapsedMs / 1000).toFixed(1)} s</dd>
    </div>
    <div class="result__row">
      <dt>Average</dt>
      <dd class="mono">${formatRate(state.averageRate)}</dd>
    </div>
  `
}

function panelFor(state) {
  switch (state.phase) {
    case 'offering':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          ${fileLine(state.offer)}
          <p class="state-line">${icon('arrow', 16)}<span>Waiting for the other device to accept.</span></p>
          <div class="actions">
            <button class="btn btn--ghost" type="button" data-action="cancel">Cancel offer</button>
          </div>
        </section>
      `
    case 'incoming':
      return `
        <section class="transfer-panel transfer-panel--slip" aria-label="Transfer details">
          <p class="field-label">Offer slip · nothing has moved</p>
          <div class="offer">
            <span class="offer__icon">${icon('file', 22)}</span>
            <div class="offer__body">
              <p class="offer__name">${escapeHtml(state.offer.name)}</p>
              <p class="offer__meta mono">${formatBytes(state.offer.size)}, ${escapeHtml(state.offer.mime || 'unknown type')}</p>
            </div>
          </div>
          <p class="offer__note">No bytes move until you accept. Declining tells the sender the offer was turned down.</p>
          ${memorySaveWarning(state.offer.size)}
          <div class="actions actions--decision">
            <button class="btn btn--accept" type="button" data-action="accept">Accept file</button>
            <button class="btn btn--decline" type="button" data-action="decline">Decline</button>
          </div>
        </section>
      `
    case 'sending':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <span class="field-label">Outgoing consignment</span>
          ${fileLine(state.offer)}
          ${progressBlock(state, `Sending ${state.offer.name}`)}
          <div class="actions">
            <button class="btn btn--ghost" type="button" data-action="cancel">Cancel transfer</button>
          </div>
        </section>
      `
    case 'receiving':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <span class="field-label">Incoming consignment</span>
          ${fileLine(state.offer)}
          ${progressBlock(state, `Receiving ${state.offer.name}`)}
          ${memoryReceivingWarning(state)}
          <div class="actions">
            <button class="btn btn--ghost" type="button" data-action="cancel">Cancel transfer</button>
          </div>
        </section>
      `
    case 'awaiting-verified':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          ${fileLine(state.offer)}
          <div class="progressblock">
            <progress max="100" value="100" aria-label="Bytes sent"></progress>
            <p class="state-line">${icon('check', 16)}<span>All bytes sent. Waiting for the other device to verify.</span></p>
          </div>
        </section>
      `
    case 'verifying':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          ${fileLine(state.offer)}
          <p class="state-line">${icon('check', 16)}<span>All bytes received. Comparing length and SHA-256 digest.</span></p>
        </section>
      `
    case 'verified':
      return `
        <section class="transfer-panel transfer-panel--receipt" aria-label="Transfer details">
          <div class="receipt__head">
            <span class="field-label">Receipt · receiver copy</span>
            <span class="stamp stamp--valid" aria-hidden="true">Verified</span>
          </div>
          ${fileLine(state.offer)}
          <dl class="result">
            <div class="result__row">
              <dt>Size</dt>
              <dd class="mono">${Number(state.total).toLocaleString('en-US')} bytes</dd>
            </div>
            <div class="result__row">
              <dt>SHA-256</dt>
              <dd><span class="digest mono">${escapeHtml(state.digest)}</span></dd>
            </div>
            ${speedRows(state)}
          </dl>
          <div class="actions">
            ${
              state.canSave
                ? '<button class="btn btn--primary" type="button" data-action="save">Save to device</button>'
                : ''
            }
            <button class="btn btn--ghost" type="button" data-action="reset">Send another file</button>
          </div>
          ${
            state.canSave
              ? '<p class="fineprint transfer-panel__fine">This browser held the file in memory. Save it before closing the tab.</p>'
              : state.savedName
                ? `<p class="fineprint transfer-panel__fine">Saved as ${escapeHtml(state.savedName)}.</p>`
                : ''
          }
        </section>
      `
    case 'done':
      return `
        <section class="transfer-panel transfer-panel--receipt" aria-label="Transfer details">
          <div class="receipt__head">
            <span class="field-label">Receipt · sender copy</span>
            <span class="stamp stamp--valid" aria-hidden="true">Delivered</span>
          </div>
          ${fileLine(state.offer)}
          <p class="state-line">${icon('check', 16)}<span>The other device confirmed size and SHA-256.</span></p>
          <dl class="result">${speedRows(state)}</dl>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="reset">Send another file</button>
          </div>
        </section>
      `
    case 'declined':
    case 'failed':
    case 'cancelled':
    case 'disconnected':
      return `
        <section class="transfer-panel transfer-panel--void" aria-label="Transfer details">
          <div class="receipt__head">
            <span class="field-label">Transfer stopped</span>
            <span class="stamp stamp--void" aria-hidden="true">${state.phase === 'declined' ? 'Declined' : 'Void'}</span>
          </div>
          <p class="state-lede">${escapeHtml(reasonText(state))}</p>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="reset">Start over</button>
            <a class="btn btn--quiet" href="#/">Back to home</a>
          </div>
        </section>
      `
    case 'unsupported':
      return `
        <section class="transfer-panel transfer-panel--void" aria-label="Transfer details">
          <p class="statusline statusline--danger">${icon('alert', 18)}<span>Protocol version not supported</span></p>
          <p class="state-lede">One of the two browsers runs an older PeerFleet build. Update both and pair again.</p>
          <div class="actions">
            <a class="btn btn--primary" href="#/">Back to home</a>
          </div>
        </section>
      `
    default: {
      if (pairingState().status !== 'paired') {
        return `
          <section class="transfer-panel" aria-label="Transfer details">
            <p class="offer__note">Pair with another device before sending or receiving a file.</p>
            <div class="actions">
              <a class="btn btn--primary" href="#/session">Pair a device</a>
            </div>
          </section>
        `
      }
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <div class="dropzone" id="dropzone">
            <span class="dropzone__icon">${icon('upload', 24)}</span>
            <p class="dropzone__title">Drop a file here</p>
            <p class="dropzone__hint">Any type. Stays between your devices.</p>
            <button class="btn btn--secondary" type="button" data-action="choose">Choose a file</button>
            <input id="file-input" type="file" hidden>
          </div>
          <p class="session__feedback" id="transfer-note" aria-live="polite"></p>
        </section>
      `
    }
  }
}

function updateProgress(main, state) {
  const bar = main.querySelector('#progress')
  if (!bar) return
  const total = Math.max(1, state.total)
  const pct = Math.min(100, Math.round((state.sent / total) * 100))
  bar.value = pct
  bar.textContent = `${pct}%`
  const pctEl = main.querySelector('#pct')
  const sentEl = main.querySelector('#sent')
  const speedEl = main.querySelector('#speed')
  const etaEl = main.querySelector('#eta')
  if (pctEl) pctEl.textContent = `${pct}%`
  if (sentEl) sentEl.textContent = `${formatBytes(state.sent)} of ${formatBytes(state.total)}`
  if (speedEl) speedEl.textContent = formatRate(state.rate)
  if (etaEl) etaEl.textContent = state.eta ? `ETA ${Math.ceil(state.eta)}s` : 'ETA -'
}

function updateBar(main, pairing) {
  const bar = barValues(pairing)
  const peerEl = main.querySelector('#connbar-peer')
  const pathEl = main.querySelector('#connbar-path')
  const chipEl = main.querySelector('#connbar-chip')
  if (peerEl) peerEl.textContent = bar.peer
  if (pathEl) pathEl.textContent = bar.path
  if (chipEl) chipEl.innerHTML = chip(bar.protocol[0], bar.protocol[1])
}

function bindPanel(main) {
  const note = () => main.querySelector('#transfer-note')

  const offerPicked = (file) => {
    if (sendFile(file)) return
    const target = note()
    if (target) {
      target.textContent = pairingState().sessionId
        ? 'The other device is not paired yet, or another transfer is running.'
        : 'Pair with another device first, then pick a file.'
    }
  }

  main.querySelector('[data-action="choose"]')?.addEventListener('click', () => {
    main.querySelector('#file-input')?.click()
  })

  const input = main.querySelector('#file-input')
  input?.addEventListener('change', () => {
    const file = input.files?.[0]
    if (file) offerPicked(file)
  })

  const dropzone = main.querySelector('#dropzone')
  if (dropzone) {
    main.querySelector('#dropzone')?.addEventListener('dragover', (event) => {
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      dropzone.dataset.over = 'true'
    })
    dropzone.addEventListener('dragleave', (event) => {
      if (!dropzone.contains(event.relatedTarget)) dropzone.dataset.over = 'false'
    })
    dropzone.addEventListener('drop', (event) => {
      event.preventDefault()
      dropzone.dataset.over = 'false'
      const file = event.dataTransfer?.files?.[0]
      if (file) offerPicked(file)
    })
  }

  main.querySelector('[data-action="accept"]')?.addEventListener('click', () => acceptOffer())
  main.querySelector('[data-action="decline"]')?.addEventListener('click', () => declineOffer())
  main.querySelector('[data-action="cancel"]')?.addEventListener('click', () => cancelTransfer())
  main.querySelector('[data-action="reset"]')?.addEventListener('click', () => {
    if (transferState().canSave && !globalThis.confirm('The received file is not saved yet. Discard it?')) return
    resetTransfer()
  })
  main.querySelector('[data-action="save"]')?.addEventListener('click', () => saveFile())
}

export function transferView() {
  const state = transferState()
  const [h1, lede] = HEADINGS[state.phase] ?? HEADINGS.idle

  return {
    title: `PeerFleet: ${h1.toLowerCase()}`,
    announce: lede,
    html: `
      <div class="page page--transfer">
        <div class="container">
          <div class="view-head">
            <h1 id="transfer-title">${h1}</h1>
            <p id="transfer-lede">${lede}</p>
          </div>
          ${manifestBar()}
          <div id="transfer-panel" tabindex="-1">${panelFor(state)}</div>
        </div>
      </div>
    `,
    mount(main) {
      let lastPhase = null
      let lastKey = null
      let lastSaved = ''
      let seen = false
      const titleEl = main.querySelector('#transfer-title')
      const ledeEl = main.querySelector('#transfer-lede')
      const panelEl = main.querySelector('#transfer-panel')

      const blockDrop = (event) => event.preventDefault()
      document.addEventListener('dragover', blockDrop)
      document.addEventListener('drop', blockDrop)

      const keyFor = (next) =>
        [next.phase, next.canSave, next.savedName, next.error?.reason ?? '', next.offer?.id ?? '', next.digest].join('|')

      const unsubscribeTransfer = subscribeTransfer((next) => {
        const key = keyFor(next)
        if (key !== lastKey) {
          lastKey = key
          panelEl.innerHTML = panelFor(next)
          bindPanel(main)
        }
        if (next.phase !== lastPhase) {
          lastPhase = next.phase
          const [heading, text] = HEADINGS[next.phase] ?? HEADINGS.idle
          titleEl.textContent = heading
          ledeEl.textContent = text
          document.title = `PeerFleet: ${heading.toLowerCase()}`
          if (next.phase !== 'idle') announce(heading)
          if (seen && next.phase !== 'idle') panelEl.focus({ preventScroll: true })
        }
        if (next.savedName && next.savedName !== lastSaved) announce(`Saved as ${next.savedName}`)
        lastSaved = next.savedName
        seen = true
        updateProgress(main, next)
      })

      const unsubscribePairing = subscribe((pairing) => updateBar(main, pairing))

      return () => {
        document.removeEventListener('dragover', blockDrop)
        document.removeEventListener('drop', blockDrop)
        unsubscribeTransfer()
        unsubscribePairing()
      }
    },
  }
}
