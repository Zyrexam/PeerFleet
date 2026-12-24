import { announce, chip, copyText, escapeHtml, icon } from '../ui.js'
import { approveJoin, declineJoin, leave, pair, pairingState, retry, subscribe } from '../lib/pairing.js'
import { getSession, inviteLink, sessionRemaining, takePendingJoin } from '../state.js'
import { boardStrip } from '../shell.js'

const COPY = {
  waiting: {
    title: 'Pair this device.',
    lede: 'Share the link or the code. A device that opens it waits here until you accept it, and the room holds two peers for ten minutes.',
    status: ['Waiting for the other device', 'warn'],
    qrState: 'QR pending',
    qrCaption: 'The QR code is still issuing. Share the invite link or the code.',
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
  'waiting-approval': ['Waiting for the host', 'warn'],
  connecting: ['Connecting', 'warn'],
  connected: ['Connected', 'ok'],
  paired: ['Paired', 'ok'],
  reconnecting: ['Reconnecting', 'warn'],
  failed: ['Connection failed', 'danger'],
  offline: ['Signaling server offline', 'danger'],
  expired: ['Expired', 'danger'],
  'pairing-expired': ['Pairing session expired', 'danger'],
  full: ['Room full', 'danger'],
  declined: ['Join declined', 'danger'],
  busy: ['Another device joined', 'danger'],
}

const BOARD_STATE = {
  idle: 'NO SESSION',
  waiting: 'WAITING FOR PASSENGER 2',
  'waiting-approval': 'WAITING FOR HOST',
  connecting: 'CONNECTING',
  connected: 'PAIRED',
  paired: 'PAIRED · IN TRANSIT',
  reconnecting: 'RECONNECTING',
  failed: 'CONNECTION FAILED',
  offline: 'SERVER OFFLINE',
  expired: 'SESSION EXPIRED',
  'pairing-expired': 'PAIRING EXPIRED',
  full: 'ROOM FULL',
  declined: 'JOIN DECLINED',
  busy: 'SEAT TAKEN',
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

function flapBoard(main, id, text) {
  const el = main.querySelector(id)
  if (!el || el.textContent === text) return
  el.textContent = text
  el.classList.remove('is-flapped')
  void el.offsetWidth
  el.classList.add('is-flapped')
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
      <button class="btn btn--quiet" type="button" data-action="cancel">Cancel session</button>
    `
    : `
      <button class="btn btn--primary" type="button" data-action="restart">Start a new session</button>
      <a class="btn btn--quiet" href="#/">Back to home</a>
    `

  return {
    title: `PeerFleet: ${copy.title.replace(/\.$/, '')}`,
    announce: isOpen ? 'Session waiting for the other device' : copy.status[0],
    html: `
      ${boardStrip(`
        <div class="board__cell">
          <span class="board__label">Route</span>
          <span class="board__value" id="board-route">${isOpen && live.route ? (live.route === 'relay' ? 'RELAY' : 'DIRECT P2P') : 'STANDBY'}</span>
        </div>
      `)}
      <div class="page page--session">
        <div class="container">
          <div class="view-head">
            <h1>${copy.title}</h1>
            <p>${copy.lede}</p>
          </div>
          <div class="ticket session-ticket">
            <section class="session-ticket__coupon" aria-labelledby="session-title">
              <h2 class="visually-hidden" id="session-title">Session</h2>
              <div class="code-block">
                <span class="field-label">Session code</span>
                <span class="code code--gate mono" id="session-code">${safeCode}</span>
              </div>
              <div class="link-block">
                <span class="field-label">Invite link</span>
                <span class="invite mono" id="session-link">${safeLink}</span>
              </div>
              <dl class="session-meta">
                <div class="session-meta__cell">
                  <dt><span class="field-label">Window</span></dt>
                  <dd><span class="countdown mono" id="countdown">${formatClock(isOpen || variant === 'full' ? initialLeft : 0)}</span></dd>
                </div>
                <div class="session-meta__cell">
                  <dt><span class="field-label">Status</span></dt>
                  <dd class="session-meta__status">
                    <span id="session-status">${chip(statusLabel, statusTone)}</span>
                    <span class="session__route" id="session-route">${isOpen && live.route ? (live.route === 'relay' ? 'Relay path' : 'Direct path') : ''}</span>
                  </dd>
                </div>
              </dl>
              <div class="join-requests" id="join-requests" aria-live="polite" hidden></div>
              <div class="panel__actions">${actions}</div>
              <p class="session__feedback" id="copy-status" aria-live="polite"></p>
            </section>

            <section class="session-ticket__stub" aria-labelledby="qr-title">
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
      const requestsEl = main.querySelector('#join-requests')
      const retryButton = main.querySelector('[data-action="retry"]')
      const copyButton = main.querySelector('[data-action="copy"]')
      const shareButton = main.querySelector('[data-action="share"]')
      const canShare = typeof navigator.share === 'function'
      let lastRequestCount = 0
      let restoreFocus = null

      pair(inviteTarget())

      const render = (next) => {
        if (!alive) return
        const nextCode = next.sessionId
        const inviteReady = Boolean(nextCode && next.inviteUrl)
        const requests = next.joinRequests ?? []

        codeEl.textContent = nextCode ?? 'Connecting…'
        linkEl.textContent = inviteReady ? next.inviteUrl : 'Waiting for the signaling server'
        qrCode.textContent = nextCode ?? '…'
        if (nextCode) qrSlot?.setAttribute('aria-label', `QR code for session ${nextCode}`)

        if (next.qrDataUrl && qrImage.hidden) {
          qrImage.src = next.qrDataUrl
          qrImage.hidden = false
          qrCode.hidden = true
          qrSlot?.setAttribute('aria-label', 'QR code for the invite link')
        }

        const remaining = next.expiresAt ? Math.max(0, next.expiresAt - Date.now()) : 0
        const clockText = formatClock(remaining)
        clock.textContent = clockText
        flapBoard(main, '#board-window', clockText)

        const [label, tone] = STATUS[next.status] ?? STATUS.idle
        statusEl.innerHTML = chip(label, tone)
        flapBoard(main, '#board-state', BOARD_STATE[next.status] ?? 'NOT CONNECTED')
        flapBoard(main, '#board-seats', next.status === 'paired' ? '2 / 2' : '1 / 2')
        flapBoard(
          main,
          '#board-route',
          next.route === 'relay' ? 'RELAY' : next.route === 'direct' ? 'DIRECT P2P' : 'STANDBY',
        )
        routeEl.textContent =
          next.route === 'relay' ? 'Relay path' : next.route === 'direct' ? 'Direct path' : ''

        if (requestsEl) {
          const wasHidden = requestsEl.hidden
          requestsEl.hidden = requests.length === 0
          requestsEl.innerHTML = requests
            .map(
              (request) => `
                <div class="join-request" data-request-id="${escapeHtml(request.id)}">
                  <div class="join-request__copy">
                    <p class="field-label">Arriving passenger</p>
                    <p class="join-request__name">${escapeHtml(request.name || 'A device')}</p>
                    <p class="join-request__meta">wants to join this session</p>
                  </div>
                  <div class="join-request__actions">
                    <button class="btn btn--accept join-request__decision" type="button" data-action="approve">Accept</button>
                    <button class="btn btn--decline join-request__decision" type="button" data-action="decline">Decline</button>
                  </div>
                </div>`,
            )
            .join('')
          if (requests.length > lastRequestCount) {
            announce(requests.length === 1 ? 'A device wants to join' : `${requests.length} devices want to join`)
            if (wasHidden) {
              restoreFocus = document.activeElement
              window.setTimeout(() => {
                if (alive && !requestsEl.hidden) requestsEl.querySelector('[data-action="approve"]')?.focus()
              }, 60)
            }
          } else if (requests.length === 0 && !wasHidden && restoreFocus instanceof HTMLElement) {
            restoreFocus.focus({ preventScroll: true })
            restoreFocus = null
          }
          lastRequestCount = requests.length
        }

        qrState.textContent =
          next.status === 'paired'
            ? 'Paired'
            : next.status === 'waiting-approval'
              ? 'Waiting for approval'
              : next.status === 'declined'
                ? 'Declined'
                : next.status === 'busy'
                  ? 'Room taken'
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
        } else {
          qrImage.hidden = !next.qrDataUrl
          qrCode.hidden = Boolean(next.qrDataUrl)
        }
        const captions = {
          paired: 'You are paired with the other device. Continue to the transfer screen.',
          'waiting-approval': 'The host has to accept this device before it can pair.',
          declined: 'The host declined this device. Ask for a new invite or start your own session.',
          busy: 'Another device was accepted first. Ask for a new invite.',
          expired: 'This invite no longer opens a session. Start a new session to get a fresh one.',
        }
        if (caption && captions[next.status]) caption.textContent = captions[next.status]
        else if (caption && next.role === 'guest' && next.status === 'waiting') {
          caption.textContent = 'Waiting for the host. The host shares the link or shows the QR code.'
        } else if (caption && next.status === 'waiting') {
          caption.textContent = next.qrDataUrl
            ? 'The other device can scan this code, or open the invite link or code you share.'
            : 'The QR code is still issuing. Share the invite link or the code.'
        }

        retryButton?.toggleAttribute('hidden', !['failed', 'reconnecting', 'offline'].includes(next.status))
        copyButton?.toggleAttribute('hidden', !inviteReady)
        shareButton?.toggleAttribute('hidden', !inviteReady || !canShare)

        if (next.status !== lastStatus) {
          if (next.status === 'paired') announce('Paired with the other device')
          if (next.status === 'waiting-approval') announce('Waiting for the host to accept this device')
          if (next.status === 'declined') {
            announce('The host declined this device')
            feedback.textContent = 'The host declined this device. Ask for a new invite.'
          }
          if (next.status === 'busy') {
            announce('Another device was accepted first')
            feedback.textContent = 'Another device was accepted first. Ask for a new invite.'
          }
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

      requestsEl?.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-action]')
        const row = button?.closest('[data-request-id]')
        if (!row) return
        if (button.dataset.action === 'approve') approveJoin(row.dataset.requestId)
        else declineJoin(row.dataset.requestId)
      })

      const clockTimer = window.setInterval(() => {
        const next = pairingState()
        const clockText = formatClock(next.expiresAt ? Math.max(0, next.expiresAt - Date.now()) : 0)
        clock.textContent = clockText
        const boardClock = main.querySelector('#board-window')
        if (boardClock) boardClock.textContent = clockText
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
