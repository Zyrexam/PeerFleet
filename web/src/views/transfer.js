import {
  announce,
  chip,
  escapeHtml,
  formatBytes,
  formatRate,
  icon,
  safeFilename,
  toHex,
} from '../ui.js'
import {
  SAMPLE_DIGEST,
  chooseFile,
  currentOffer,
  recordVerified,
  resetTransfer,
  transfer,
  useSample,
} from '../state.js'
import { pairingState, subscribe } from '../lib/pairing.js'

const SIM_MS = 2000
const TICK_MS = 80

const STATES = {
  idle: {
    h1: 'Transfer',
    lede: 'Pick a file and walk it through the receiver side: offer, approval, then size and SHA-256 verification. This preview keeps everything in your browser.',
    title: 'PeerFleet: transfer',
    announce: 'Transfer. Choose a file to begin.',
  },
  incoming: {
    h1: 'Incoming offer',
    lede: 'The other device wants to send this file. Nothing has moved yet.',
    title: 'PeerFleet: incoming offer',
    announce: 'Incoming offer. Waiting for your approval.',
  },
  sending: {
    h1: 'Sending',
    lede: 'Streaming in 64 KiB chunks over the data channel in preview mode.',
    title: 'PeerFleet: sending',
    announce: 'Sending. Progress is simulated.',
  },
  verifying: {
    h1: 'Verifying SHA-256',
    lede: 'The receiver reads the bytes and compares the digest with the sender value.',
    title: 'PeerFleet: verifying',
    announce: 'Verifying SHA-256.',
  },
  verified: {
    h1: 'Transfer complete',
    lede: 'Size and SHA-256 match. The file is ready to save.',
    title: 'PeerFleet: transfer complete',
    announce: 'Transfer complete. Size and SHA-256 match.',
  },
  failed: {
    h1: 'Verification failed',
    lede: 'The received bytes did not match the offer. Nothing was saved or reported as successful.',
    title: 'PeerFleet: verification failed',
    announce: 'Verification failed.',
  },
  declined: {
    h1: 'Offer declined',
    lede: 'No bytes were sent. The other device is told the offer was declined.',
    title: 'PeerFleet: offer declined',
    announce: 'Offer declined. No bytes were sent.',
  },
  disconnected: {
    h1: 'Connection lost',
    lede: 'The other device left or the data channel closed. The partial file was discarded.',
    title: 'PeerFleet: connection lost',
    announce: 'Connection lost. The transfer was stopped.',
  },
  'relay-failed': {
    h1: 'Could not connect',
    lede: 'A direct path failed and no relay is available on this network.',
    title: 'PeerFleet: could not connect',
    announce: 'Could not connect. No relay is available.',
  },
  'save-failed': {
    h1: 'Could not save',
    lede: 'The file was verified, but the browser refused the write. Free some space or allow the download, then try again.',
    title: 'PeerFleet: could not save',
    announce: 'Could not save the verified file.',
  },
  'rate-limited': {
    h1: 'Too many requests',
    lede: 'The signaling server asked this device to slow down. Wait a moment and start again.',
    title: 'PeerFleet: too many requests',
    announce: 'Too many requests. Try again in a moment.',
  },
}

function barValues(pairing = pairingState()) {
  const route =
    pairing.route === 'relay' ? 'Relay' : pairing.route === 'direct' ? 'Direct P2P' : null
  const remote = pairing.protocol?.remote
  const live = pairing.peerState === 'paired'
  return {
    peer: remote?.name ?? 'Other device',
    path: route ?? 'Checking',
    demo: !route,
    protocol:
      pairing.protocol?.status === 'ready'
        ? [`Control v${remote?.version ?? 1}`, 'ok']
        : pairing.protocol?.status === 'unsupported'
          ? ['Unsupported version', 'danger']
          : live
            ? ['Control channel open', 'warn']
            : ['Preview mode', 'warn'],
  }
}

function connectionBar() {
  const bar = barValues()
  return `
    <div class="connbar" role="group" aria-label="Connection details">
      <div class="connbar__item">
        <span class="connbar__label">Peer</span>
        <span class="connbar__value" id="connbar-peer">${escapeHtml(bar.peer)}</span>
      </div>
      <div class="connbar__item">
        <span class="connbar__label">Path</span>
        <span class="connbar__value" id="connbar-path">${bar.path}${bar.demo ? ' <span class="connbar__qual">(demo)</span>' : ''}</span>
      </div>
      <div class="connbar__item">
        <span class="connbar__label">Encryption</span>
        <span class="connbar__value">DTLS</span>
      </div>
      <div class="connbar__item connbar__item--chip" id="connbar-chip">${chip(bar.protocol[0], bar.protocol[1])}</div>
    </div>
  `
}

function fineprint(text) {
  return `<p class="fineprint transfer-panel__fine">${text}</p>`
}

function sendingPanel(offer) {
  return `
    <section class="transfer-panel" aria-label="Transfer details">
      <div class="fileline fileline--transfer">
        <span class="offer__icon">${icon('file', 20)}</span>
        <span class="fileline__name">${escapeHtml(offer.name)}</span>
        <span class="fileline__size mono">${formatBytes(offer.size)}</span>
      </div>
      <div class="progressblock">
        <div class="progressblock__top">
          <label class="visually-hidden" for="progress">Sending ${escapeHtml(offer.name)}</label>
          <span class="mono" id="pct">0%</span>
          <span class="mono" id="sent">0 B of ${formatBytes(offer.size)}</span>
        </div>
        <progress id="progress" max="100" value="0">0%</progress>
        <div class="progressblock__meta">
          <span class="mono" id="speed">0 B/s</span>
          <span class="mono" id="eta">ETA —</span>
        </div>
      </div>
      <div class="actions">
        <button class="btn btn--ghost" type="button" data-action="cancel">Cancel transfer</button>
      </div>
      ${fineprint('Preview mode: progress is simulated over roughly two seconds. No bytes leave this tab.')}
    </section>
  `
}

function verifyingPanel(offer) {
  return `
    <section class="transfer-panel" aria-label="Transfer details">
      <div class="fileline fileline--transfer">
        <span class="offer__icon">${icon('file', 20)}</span>
        <span class="fileline__name">${escapeHtml(offer.name)}</span>
        <span class="fileline__size mono">${formatBytes(offer.size)}</span>
      </div>
      <div class="progressblock">
        <progress max="100" value="100" aria-label="Bytes received"></progress>
        <p class="state-line">${icon('check', 16)}<span>All bytes received. Comparing length and SHA-256 digest.</span></p>
      </div>
      ${fineprint(
        offer.mock
          ? 'No real bytes were offered, so the sample digest is used.'
          : 'Hashing the received bytes locally. This usually takes a moment.',
      )}
    </section>
  `
}

function verifiedPanel(offer, digest, canSave) {
  const exactBytes = Number(offer.size).toLocaleString('en-US')
  return `
    <section class="transfer-panel" aria-label="Transfer details">
      <p class="statusline statusline--ok">${icon('check', 18)}<span>Size and SHA-256 match</span></p>
      <div class="fileline fileline--transfer">
        <span class="offer__icon">${icon('file', 20)}</span>
        <span class="fileline__name">${escapeHtml(offer.name)}</span>
        <span class="fileline__size mono">${formatBytes(offer.size)}</span>
      </div>
      <dl class="result">
        <div class="result__row">
          <dt>Size</dt>
          <dd class="mono">${exactBytes} bytes</dd>
        </div>
        <div class="result__row">
          <dt>SHA-256</dt>
          <dd><span class="digest mono">${escapeHtml(digest)}</span></dd>
        </div>
      </dl>
      <div class="actions">
        <button class="btn btn--primary" type="button" data-action="save"${canSave ? '' : ' disabled'}>Save file</button>
        <button class="btn btn--ghost" type="button" data-action="reset">Send another file</button>
      </div>
      ${
        canSave
          ? fineprint('Save writes the same bytes to your downloads folder. Nothing is uploaded.')
          : fineprint('Save is enabled after you accept a real file from your device. This sample has no bytes to save.')
      }
      <p class="session__feedback" id="save-note" aria-live="polite"></p>
    </section>
  `
}

function panelFor(state, offer) {
  const name = offer ? escapeHtml(offer.name) : ''
  const size = offer ? formatBytes(offer.size) : ''
  const type = offer ? escapeHtml(offer.type || 'unknown type') : ''
  const sample = Boolean(offer?.mock)

  switch (state) {
    case 'incoming':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <div class="offer">
            <span class="offer__icon">${icon('file', 22)}</span>
            <div class="offer__body">
              <p class="offer__name">${name}</p>
              <p class="offer__meta mono">${size}, ${type}</p>
            </div>
            ${sample ? chip('Sample offer', 'warn') : ''}
          </div>
          <p class="offer__note">No bytes move until you accept. Declining tells the sender the offer was turned down.</p>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="accept">Accept file</button>
            <button class="btn btn--ghost" type="button" data-action="decline">Decline</button>
            ${sample ? '<button class="btn btn--ghost" type="button" data-action="pick">Use your own file</button>' : ''}
          </div>
          ${sample ? fineprint('Sample offer shown so this route works on its own. Choose your own file to try Save with real bytes.') : ''}
        </section>
      `
    case 'sending':
      return sendingPanel(offer)
    case 'verifying':
      return verifyingPanel(offer)
    case 'verified': {
      const digest = transfer.digest || (transfer.file ? 'Unavailable' : SAMPLE_DIGEST)
      return verifiedPanel(offer, digest, Boolean(transfer.file))
    }
    case 'failed':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <p class="statusline statusline--danger">${icon('alert', 18)}<span>Size or digest did not match</span></p>
          <p class="state-lede">The receiver rejected the file and did not report success. Nothing was saved.</p>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="retry">Try again</button>
            <button class="btn btn--ghost" type="button" data-action="reset">Start over</button>
          </div>
          ${fineprint('Preview route. In a live session this state appears when the byte count or SHA-256 differs from the offer.')}
        </section>
      `
    case 'declined':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <p class="state-lede">The offer was turned down before the sender started. No bytes crossed the channel and the session stays open.</p>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="reset">Choose another file</button>
          </div>
        </section>
      `
    case 'disconnected':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <p class="statusline statusline--danger">${icon('alert', 18)}<span>The transfer stopped</span></p>
          <p class="state-lede">The other device left the session or the data channel closed. Anything received so far was discarded, so there is no half file to save.</p>
          <div class="actions">
            <a class="btn btn--primary" href="#/transfer/incoming">Try again</a>
            <a class="btn btn--ghost" href="#/">Back to home</a>
          </div>
          ${fineprint('Preview route. In a live session this appears when the peer leaves or the channel closes mid-transfer.')}
        </section>
      `
    case 'relay-failed':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <p class="statusline statusline--danger">${icon('alert', 18)}<span>Could not reach the other device</span></p>
          <p class="state-lede">The direct path failed and no relay is configured on this network. A different network, or a TURN server, may be needed.</p>
          <div class="actions">
            <a class="btn btn--primary" href="#/transfer/incoming">Try again</a>
            <a class="btn btn--ghost" href="#/">Back to home</a>
          </div>
          ${fineprint('Preview route. In a live session this appears when ICE fails on both a direct and a relay path.')}
        </section>
      `
    case 'save-failed':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <p class="statusline statusline--danger">${icon('alert', 18)}<span>Save did not finish</span></p>
          <p class="state-lede">The bytes were verified, but writing them was refused: the disk may be full or the download blocked. Free some space, then try the save again.</p>
          <div class="actions">
            <a class="btn btn--primary" href="#/transfer/verified">Try saving again</a>
            <a class="btn btn--ghost" href="#/">Back to home</a>
          </div>
        </section>
      `
    case 'rate-limited':
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <p class="statusline statusline--danger">${icon('alert', 18)}<span>Slow down</span></p>
          <p class="state-lede">The signaling server is rate limiting this device. Nothing was lost; wait a minute and start again.</p>
          <div class="actions">
            <a class="btn btn--primary" href="#/">Back to home</a>
          </div>
        </section>
      `
    default:
      return `
        <section class="transfer-panel" aria-label="Transfer details">
          <div class="dropzone" id="dropzone">
            <span class="dropzone__icon">${icon('upload', 24)}</span>
            <p class="dropzone__title">Drop a file here</p>
            <p class="dropzone__hint">Any type. Stays in this browser.</p>
            <button class="btn btn--secondary" type="button" data-action="choose">Choose a file</button>
            <input id="file-input" type="file" hidden>
          </div>
          ${fineprint('The transfer is simulated. The file you pick is read locally for its size and SHA-256, and its bytes are used only for the local Save download.')}
        </section>
      `
  }
}

export function transferView(state = 'idle') {
  if (!STATES[state]) state = 'idle'

  const needsOffer = state !== 'idle'
  if (needsOffer && !currentOffer()) useSample()

  const rawOffer = currentOffer()
  const offer = rawOffer
    ? {
        name: rawOffer.name,
        size: rawOffer.size,
        type: rawOffer.type,
        mock: !transfer.file,
      }
    : null
  const meta = STATES[state]

  const html = `
    <div class="page page--transfer">
      <div class="container">
        <div class="view-head">
          <h1>${meta.h1}</h1>
          <p>${meta.lede}</p>
        </div>
        ${connectionBar()}
        ${panelFor(state, offer)}
      </div>
    </div>
  `

  return {
    title: meta.title,
    announce: meta.announce,
    html,
    mount(main) {
      const navigate = (hash) => {
        window.location.hash = hash
      }
      let teardown = null

      const unsubscribeBar = subscribe((pairing) => {
        const bar = barValues(pairing)
        const peerEl = main.querySelector('#connbar-peer')
        const pathEl = main.querySelector('#connbar-path')
        const chipEl = main.querySelector('#connbar-chip')
        if (peerEl) peerEl.textContent = bar.peer
        if (pathEl) pathEl.innerHTML = `${bar.path}${bar.demo ? ' <span class="connbar__qual">(demo)</span>' : ''}`
        if (chipEl) chipEl.innerHTML = chip(bar.protocol[0], bar.protocol[1])
      })

      if (state === 'idle') {
        const dropzone = main.querySelector('#dropzone')
        const input = main.querySelector('#file-input')

        main.querySelector('[data-action="choose"]')?.addEventListener('click', () => {
          input?.click()
        })

        input?.addEventListener('change', () => {
          const file = input.files?.[0]
          if (!file) return
          chooseFile(file)
          navigate('#/transfer/incoming')
        })

        const setOver = (over) => {
          dropzone.dataset.over = over ? 'true' : 'false'
        }

        dropzone.addEventListener('dragover', (event) => {
          event.preventDefault()
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
          setOver(true)
        })

        dropzone.addEventListener('dragleave', (event) => {
          if (!dropzone.contains(event.relatedTarget)) setOver(false)
        })

        dropzone.addEventListener('drop', (event) => {
          event.preventDefault()
          setOver(false)
          const file = event.dataTransfer?.files?.[0]
          if (!file) return
          chooseFile(file)
          navigate('#/transfer/incoming')
        })

        const blockDrop = (event) => event.preventDefault()
        document.addEventListener('dragover', blockDrop)
        document.addEventListener('drop', blockDrop)
        teardown = () => {
          document.removeEventListener('dragover', blockDrop)
          document.removeEventListener('drop', blockDrop)
        }
      }

      if (state === 'incoming') {
        main.querySelector('[data-action="accept"]')?.addEventListener('click', () => {
          navigate('#/transfer/sending')
        })
        main.querySelector('[data-action="decline"]')?.addEventListener('click', () => {
          navigate('#/transfer/declined')
        })
        main.querySelector('[data-action="pick"]')?.addEventListener('click', () => {
          resetTransfer()
          navigate('#/transfer')
        })
      }

      if (state === 'sending' && offer) {
        const progress = main.querySelector('#progress')
        const pctEl = main.querySelector('#pct')
        const sentEl = main.querySelector('#sent')
        const speedEl = main.querySelector('#speed')
        const etaEl = main.querySelector('#eta')
        const total = Math.max(1, offer.size)
        const started = performance.now()
        let finished = false

        const update = () => {
          if (finished) return
          const elapsed = performance.now() - started
          const ratio = Math.min(1, elapsed / SIM_MS)
          const pct = Math.round(ratio * 100)
          const sent = Math.round(total * ratio)
          progress.value = pct
          progress.textContent = `${pct}%`
          pctEl.textContent = `${pct}%`
          sentEl.textContent = `${formatBytes(sent)} of ${formatBytes(total)}`
          speedEl.textContent = formatRate(sent / Math.max(elapsed / 1000, 0.05))
          etaEl.textContent =
            ratio >= 1 ? 'Finalizing' : `ETA ${Math.max(1, Math.ceil((SIM_MS - elapsed) / 1000))}s`
          if (ratio >= 1) {
            finished = true
            window.clearInterval(timer)
            navigate('#/transfer/verifying')
          }
        }

        const timer = window.setInterval(update, TICK_MS)
        update()

        main.querySelector('[data-action="cancel"]')?.addEventListener('click', () => {
          finished = true
          window.clearInterval(timer)
          resetTransfer()
          navigate('#/transfer')
        })

        teardown = () => {
          finished = true
          window.clearInterval(timer)
        }
      }

      if (state === 'verifying' && offer) {
        let alive = true
        const timeouts = []
        const wait = (ms) =>
          new Promise((resolve) => {
            timeouts.push(window.setTimeout(resolve, ms))
          })

        const run = async () => {
          if (transfer.recorded) {
            navigate('#/transfer/verified')
            return
          }

          if (transfer.file) {
            if (!globalThis.crypto?.subtle) {
              navigate('#/transfer/failed')
              return
            }
            try {
              const buffer = await transfer.file.arrayBuffer()
              const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer)
              transfer.digest = toHex(digest)
            } catch {
              if (alive) navigate('#/transfer/failed')
              return
            }
          } else {
            transfer.digest = SAMPLE_DIGEST
          }

          await wait(500)
          await wait(400)
          if (!alive) return
          if (transfer.file) {
            transfer.recorded = true
            recordVerified(transfer.file.size)
          }
          navigate('#/transfer/verified')
        }

        run()
        teardown = () => {
          alive = false
          timeouts.forEach((id) => window.clearTimeout(id))
        }
      }

      if (state === 'verified' && offer) {
        main.querySelector('[data-action="save"]')?.addEventListener('click', () => {
          if (!transfer.file) return
          const name = safeFilename(transfer.file.name)
          const url = URL.createObjectURL(transfer.file)
          const link = document.createElement('a')
          link.href = url
          link.download = name
          link.rel = 'noopener'
          document.body.append(link)
          link.click()
          link.remove()
          window.setTimeout(() => URL.revokeObjectURL(url), 1000)
          const note = main.querySelector('#save-note')
          if (note) note.textContent = `Saved ${name} to your downloads.`
          announce(`Saved ${name} to your downloads.`)
        })
        main.querySelector('[data-action="reset"]')?.addEventListener('click', () => {
          resetTransfer()
          navigate('#/transfer')
        })
      }

      if (state === 'failed' || state === 'declined') {
        main.querySelector('[data-action="retry"]')?.addEventListener('click', () => {
          navigate('#/transfer/incoming')
        })
        main.querySelector('[data-action="reset"]')?.addEventListener('click', () => {
          resetTransfer()
          navigate('#/transfer')
        })
      }

      return () => {
        teardown?.()
        unsubscribeBar()
      }
    },
  }
}
