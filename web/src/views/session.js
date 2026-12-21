import { announce, chip, copyText, escapeHtml, icon } from '../ui.js'
import { leave, pair, pairingState, retry, subscribe } from '../lib/pairing.js'
import { getSession, inviteLink, sessionRemaining, takePendingJoin } from '../state.js'

const COPY = {
  waiting: {
    title: 'Pair this device.',
    lede: 'Share the link or the code. The first browser to open it joins, and the room holds two peers for ten minutes.',
    status: ['Waiting for the other device', 'warn'],
    qrState: 'QR pending',
    qrCaption:
      'The QR code is issued by the signaling server once the session is connected. Until then, share the link or the code.',
  },
  expired: {
    title: 'This session has ended.',
    lede: 'Ten minutes passed, the session was cancelled, or the invite code does not open a session. Start a fresh one to get a new code and a new ten-minute window.',
    status: ['Expired', 'danger'],
    qrState: 'Session closed',
    qrCaption: 'This code no longer opens a room. Start a new session to get a fresh one.',
  },
  full: {
    title: 'This room is full.',
    lede: 'Two peers are already in this session. PeerFleet keeps rooms at two, so this invite cannot be used.',
    status: ['Room full', 'danger'],
    qrState: 'Room full',
    qrCaption: 'The room already has two peers. Start a new session to get a code of your own.',
  },
}

const STATUS = {
  idle: ['Not connected', 'neutral'],
  waiting: ['Waiting for the other device', 'warn'],
  connecting: ['Connecting', 'warn'],
  connected: ['Connected', 'ok'],
  paired: ['Paired', 'ok'],
  reconnecting: ['Reconnecting', 'warn'],
  failed: ['Connection failed', 'danger'],
  offline: ['Signaling server offline', 'danger'],
  expired: ['Expired', 'danger'],
  'pairing-expired': ['Pairing session expired', 'danger'],
  full: ['Room full', 'danger'],
}

function formatClock(ms) {
  const total = Math.ceil(Math.max(0, ms) / 1000)
  const minutes = String(Math.floor(total / 60)).padStart(2, '0')
  const seconds = String(total % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

function inviteTarget() {
  const pending = takePendingJoin()
  if (pending) return { sessionId: pending, role: 'guest' }

  const existing = getSession()
  if (existing && sessionRemaining(existing) > 0) {
    return { sessionId: existing.id, role: existing.role === 'guest' ? 'guest' : 'host' }
  }
  return { sessionId: null, role: 'host' }
}

export function sessionView(variant = 'waiting') {
  const copy = COPY[variant] ?? COPY.waiting
  const isOpen = variant === 'waiting'
  const live = isOpen ? pairingState() : null
  const stored = getSession()

  const code = isOpen ? live.sessionId : stored?.id ?? null
  const link = isOpen ? live.inviteUrl : code ? inviteLink(code) : ''
  const hasInvite = Boolean(code && link)
  const initialLeft = isOpen
    ? live.expiresAt
      ? Math.max(0, live.expiresAt - Date.now())
      : 0
    : stored
      ? sessionRemaining(stored)
      : 0
  const safeCode = code ? escapeHtml(code) : isOpen ? 'Connecting…' : 'No session'
  const safeLink = hasInvite
    ? escapeHtml(link)
    : isOpen
      ? 'Waiting for the signaling server'
      : 'No invite link on this device'

  const qrLabel = code
    ? `QR code for session ${escapeHtml(code)}`
    : isOpen
      ? 'QR code pending'
      : `QR placeholder. ${copy.qrState}.`

  const [statusLabel, statusTone] = isOpen ? STATUS[live.status] ?? STATUS.idle : copy.status

  const actions = isOpen
    ? `
      <a class="btn btn--primary" id="transfer-cta" href="#/transfer"${live?.status === 'paired' ? '' : ' hidden'}>Send a file</a>
      <button class="btn btn--ghost" type="button" data-action="copy"${hasInvite ? '' : ' hidden'}>
        ${icon('copy', 16)}<span data-copy-label>Copy invite link</span>
      </button>
      <button class="btn btn--ghost" type="button" data-action="share" hidden>Share invite</button>
      <button class="btn btn--ghost" type="button" data-action="retry"${['failed', 'reconnecting', 'offline'].includes(live.status) ? '' : ' hidden'}>Try again</button>
      <button class="btn btn--ghost" type="button" data-action="cancel">Cancel session</button>
    `
    : `
      <button class="btn btn--primary" type="button" data-action="restart">Start a new session</button>
      <a class="btn btn--ghost" href="#/">Back to home</a>
    `

  return {
    title: `PeerFleet: ${copy.title.replace(/\.$/, '')}`,
    announce: isOpen ? 'Session waiting for the other device' : copy.status[0],
    html: `
      <div class="page page--session">
        <div class="container">
          <div class="view-head">
            <h1>${copy.title}</h1>
            <p>${copy.lede}</p>
          </div>
          <div class="session-grid">
            <section class="panel" aria-labelledby="session-title">
              <h2 class="panel__title" id="session-title">Session</h2>
              <dl class="kv">
                <div class="kv__row">
                  <dt>Code</dt>
                  <dd><span class="code mono" id="session-code">${safeCode}</span></dd>
                </div>
                <div class="kv__row">
                  <dt>Invite link</dt>
                  <dd><span class="invite mono" id="session-link">${safeLink}</span></dd>
                </div>
                <div class="kv__row">
                  <dt>Time left</dt>
                  <dd><span class="countdown mono" id="countdown">${formatClock(isOpen || variant === 'full' ? initialLeft : 0)}</span></dd>
                </div>
                <div class="kv__row">
                  <dt>Status</dt>
                  <dd><span id="session-status">${chip(statusLabel, statusTone)}</span><span class="session__route" id="session-route">${isOpen && live.route ? (live.route === 'relay' ? 'Relay path' : 'Direct path') : ''}</span></dd>
                </div>
              </dl>
              <div class="panel__actions">${actions}</div>
              <p class="session__feedback" id="copy-status" aria-live="polite"></p>
            </section>

            <section class="qr" aria-labelledby="qr-title">
              <h2 class="visually-hidden" id="qr-title">Session QR code</h2>
              <div class="qr__slot${live?.status === 'paired' ? ' qr__slot--paired' : isOpen ? '' : ' qr__slot--closed'}" id="qr-slot" role="img" aria-label="${qrLabel}">
                <span class="qr__tick qr__tick--tl" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--tr" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--bl" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--br" aria-hidden="true"></span>
                <img class="qr__image" id="qr-image" alt="QR code for the invite link"${isOpen && live.qrDataUrl ? '' : ' hidden'}${isOpen && live.qrDataUrl ? ` src="${live.qrDataUrl}"` : ''} />
                <span class="qr__code mono" id="qr-code"${isOpen && live.qrDataUrl ? ' hidden' : ''}>${safeCode}</span>
                <span class="qr__state" id="qr-state">${isOpen ? (live.qrDataUrl ? 'Scan to join' : copy.qrState) : copy.qrState}</span>
              </div>
              <p class="qr__caption" id="qr-caption">${copy.qrCaption}</p>
            </section>
          </div>
        </div>
      </div>
    `,
    mount(main) {
      if (!isOpen) {
        let timer = null
        const clock = main.querySelector('#countdown')
        if (stored && variant === 'full' && clock) {
          const tick = () => {
            clock.textContent = formatClock(sessionRemaining(stored))
          }
          tick()
          timer = window.setInterval(tick, 1000)
        }
        main.querySelector('[data-action="restart"]')?.addEventListener('click', () => {
          leave()
          window.location.hash = '#/session'
        })
        return () => window.clearInterval(timer)
      }

      let alive = true
      let copyTimer = null
      let lastStatus = null
      let lastError = null

      const clock = main.querySelector('#countdown')
      const statusEl = main.querySelector('#session-status')
      const codeEl = main.querySelector('#session-code')
      const linkEl = main.querySelector('#session-link')
      const qrImage = main.querySelector('#qr-image')
      const qrCode = main.querySelector('#qr-code')
      const qrState = main.querySelector('#qr-state')
      const qrSlot = main.querySelector('#qr-slot')
      const feedback = main.querySelector('#copy-status')
      const routeEl = main.querySelector('#session-route')
      const retryButton = main.querySelector('[data-action="retry"]')
      const copyButton = main.querySelector('[data-action="copy"]')
      const shareButton = main.querySelector('[data-action="share"]')
      const canShare = typeof navigator.share === 'function'

      pair(inviteTarget())

      const render = (next) => {
        if (!alive) return
        const nextCode = next.sessionId
        const inviteReady = Boolean(nextCode && next.inviteUrl)

        codeEl.textContent = nextCode ?? 'Connecting…'
        linkEl.textContent = inviteReady ? next.inviteUrl : 'Waiting for the signaling server'
        qrCode.textContent = nextCode ?? '…'
        if (nextCode) qrSlot?.setAttribute('aria-label', `QR code for session ${nextCode}`)

        if (next.qrDataUrl && qrImage.hidden) {
          qrImage.src = next.qrDataUrl
          qrImage.hidden = false
          qrCode.hidden = true
          qrSlot?.setAttribute('aria-label', 'QR code for the invite link')
          const caption = main.querySelector('#qr-caption')
          if (caption) caption.textContent = 'Scan with the other device, or open the invite link on it.'
        }

        clock.textContent = formatClock(next.expiresAt ? Math.max(0, next.expiresAt - Date.now()) : 0)

        const [label, tone] = STATUS[next.status] ?? STATUS.idle
        statusEl.innerHTML = chip(label, tone)
        routeEl.textContent =
          next.route === 'relay' ? 'Relay path' : next.route === 'direct' ? 'Direct path' : ''

        qrState.textContent =
          next.status === 'paired'
            ? 'Paired'
            : next.status === 'pairing-expired' || next.status === 'expired'
              ? 'Expired'
              : next.status === 'offline'
                ? 'Server offline'
                : next.qrDataUrl
                  ? 'Scan to join'
                  : 'QR pending'

        const caption = main.querySelector('#qr-caption')
        qrSlot?.classList.toggle('qr__slot--paired', next.status === 'paired')
        main.querySelector('#transfer-cta')?.toggleAttribute('hidden', next.status !== 'paired')
        if (next.status === 'paired') {
          qrImage.hidden = true
          qrCode.hidden = true
          if (caption) caption.textContent = 'You are paired with the other device. Continue to the transfer screen.'
        } else if (next.role === 'guest' && !next.qrDataUrl && caption) {
          caption.textContent = 'You joined the host session. The host shares the link or shows the QR code.'
        }

        retryButton?.toggleAttribute('hidden', !['failed', 'reconnecting', 'offline'].includes(next.status))
        copyButton?.toggleAttribute('hidden', !inviteReady)
        shareButton?.toggleAttribute('hidden', !inviteReady || !canShare)

        if (next.status !== lastStatus) {
          if (next.status === 'paired') announce('Paired with the other device')
          if (next.status === 'failed') {
            announce('Connection failed')
            feedback.textContent =
              'The peer connection could not be established. Check that both devices are online and try again.'
          }
          if (next.status === 'pairing-expired') {
            announce('Pairing session expired')
            feedback.textContent =
              'The pairing window closed. The connection between the two devices stays up, but no new device can pair.'
          }
          lastStatus = next.status
        }
        if (next.error && next.error !== lastError) {
          feedback.textContent = next.error.message || 'The server rejected that request.'
          lastError = next.error
        }

        if (next.status === 'expired') window.location.hash = '#/session/expired'
        else if (next.status === 'full') window.location.hash = '#/session/full'
      }

      const unsubscribe = subscribe(render)

      const clockTimer = window.setInterval(() => {
        const next = pairingState()
        clock.textContent = formatClock(next.expiresAt ? Math.max(0, next.expiresAt - Date.now()) : 0)
      }, 1000)

      copyButton?.addEventListener('click', async () => {
        const { inviteUrl } = pairingState()
        if (!inviteUrl) return
        const label = copyButton.querySelector('[data-copy-label]')
        const copied = await copyText(inviteUrl)
        if (!alive) return
        label.textContent = copied ? 'Copied' : 'Copy failed'
        feedback.textContent = copied
          ? 'Invite link copied to the clipboard.'
          : 'Could not copy automatically. Select the link and copy it manually.'
        window.clearTimeout(copyTimer)
        copyTimer = window.setTimeout(() => {
          label.textContent = 'Copy invite link'
          feedback.textContent = ''
        }, 2200)
      })

      shareButton?.addEventListener('click', async () => {
        const { inviteUrl } = pairingState()
        if (!inviteUrl) return
        try {
          await navigator.share({ title: 'PeerFleet', text: 'Join my PeerFleet session', url: inviteUrl })
          feedback.textContent = 'Invite shared.'
        } catch (error) {
          if (error?.name !== 'AbortError') {
            feedback.textContent = 'Could not open the share sheet. Copy the link instead.'
          }
        }
      })

      retryButton?.addEventListener('click', () => retry())

      main.querySelector('[data-action="cancel"]')?.addEventListener('click', () => {
        leave()
        window.location.hash = '#/'
      })

      return () => {
        alive = false
        unsubscribe()
        window.clearInterval(clockTimer)
        window.clearTimeout(copyTimer)
      }
    },
  }
}
