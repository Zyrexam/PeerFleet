import { announce, chip, copyText, escapeHtml, icon } from '../ui.js'
import { createSignaling } from '../lib/signaling.js'
import { createPeer } from '../lib/peer.js'
import {
  clearSession,
  getSession,
  inviteLink,
  sessionRemaining,
  startSession,
  takePendingJoin,
} from '../state.js'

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
    lede: 'Ten minutes passed, or the session was cancelled. Start a fresh one to get a new code and a new ten-minute window.',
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

function formatClock(ms) {
  const total = Math.ceil(Math.max(0, ms) / 1000)
  const minutes = String(Math.floor(total / 60)).padStart(2, '0')
  const seconds = String(total % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

function openSession() {
  const pending = takePendingJoin()
  if (pending) return { ...startSession(pending, 'guest'), joining: true }

  const existing = getSession()
  if (existing && sessionRemaining(existing) > 0) {
    return { ...existing, joining: existing.role === 'guest' }
  }
  return { ...startSession(), joining: false }
}

export function sessionView(variant = 'waiting') {
  const copy = COPY[variant] ?? COPY.waiting
  const isOpen = variant === 'waiting'
  const session = isOpen ? openSession() : getSession()
  const code = session?.id ?? null
  const link = code ? inviteLink(code) : ''
  const initialLeft = session ? sessionRemaining(session) : 0
  const safeCode = code ? escapeHtml(code) : 'No session'
  const safeLink = link ? escapeHtml(link) : 'No invite link on this device'

  const qrLabel = code
    ? `QR placeholder for session ${escapeHtml(code)}. ${copy.qrState}.`
    : `QR placeholder. ${copy.qrState}.`

  const actions = isOpen
    ? `
      <button class="btn btn--primary" type="button" data-action="copy">
        ${icon('copy', 16)}<span data-copy-label>Copy invite link</span>
      </button>
      <button class="btn btn--ghost" type="button" data-action="retry" hidden>Try again</button>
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
                  <dd><span id="session-status">${chip(copy.status[0], copy.status[1])}</span><span class="session__route" id="session-route"></span></dd>
                </div>
              </dl>
              <div class="panel__actions">${actions}</div>
              <p class="session__feedback" id="copy-status" aria-live="polite"></p>
            </section>

            <section class="qr" aria-labelledby="qr-title">
              <h2 class="visually-hidden" id="qr-title">Session QR code</h2>
              <div class="qr__slot${isOpen ? '' : ' qr__slot--closed'}" id="qr-slot" role="img" aria-label="${qrLabel}">
                <span class="qr__tick qr__tick--tl" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--tr" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--bl" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--br" aria-hidden="true"></span>
                <img class="qr__image" id="qr-image" alt="QR code for the invite link" hidden />
                <span class="qr__code mono" id="qr-code">${safeCode}</span>
                <span class="qr__state" id="qr-state">${copy.qrState}</span>
              </div>
              <p class="qr__caption" id="qr-caption">${copy.qrCaption}</p>
            </section>
          </div>
          ${
            isOpen
              ? `<p class="session__preview"><a href="#/transfer">Preview transfer screens</a>. <span>They run on mock state; following the link leaves this pairing session.</span></p>`
              : ''
          }
        </div>
      </div>
    `,
    mount(main) {
      let timer = null
      let copyTimer = null
      let alive = true
      let expiresAt = null
      let currentLink = link
      let client = null
      let peer = null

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
      const isHost = session?.role !== 'guest'

      const setStatus = (label, tone = 'neutral') => {
        statusEl.innerHTML = chip(label, tone)
      }

      const setCode = (id) => {
        currentLink = inviteLink(id)
        codeEl.textContent = id
        linkEl.textContent = currentLink
        qrCode.textContent = id
        qrSlot?.setAttribute('aria-label', `QR code for session ${id}`)
      }

      const setRoute = (route) => {
        routeEl.textContent = route === 'relay' ? 'Relay path' : route === 'direct' ? 'Direct path' : ''
      }

      const peerState = (state) => {
        switch (state) {
          case 'connecting':
            setStatus('Connecting', 'warn')
            break
          case 'connected':
            setStatus('Connected', 'ok')
            break
          case 'paired':
            setStatus('Paired', 'ok')
            qrState.textContent = 'Paired'
            retryButton?.setAttribute('hidden', '')
            announce('Paired with the other device')
            break
          case 'disconnected':
            setStatus('Reconnecting', 'warn')
            break
          case 'failed':
            setStatus('Connection failed', 'danger')
            feedback.textContent =
              'The peer connection could not be established. Check that both devices are online and try again.'
            retryButton?.removeAttribute('hidden')
            setRoute(null)
            announce('Connection failed')
            break
        }
      }

      const connectPeer = () => {
        peer?.close()
        peer = createPeer({ signaling: client, initiator: isHost, onState: peerState, onRoute: setRoute })
        peer.start()
      }

      const tick = () => {
        const left = expiresAt
          ? Math.max(0, expiresAt - Date.now())
          : session
            ? sessionRemaining(session)
            : 0
        clock.textContent = formatClock(left)
        if (left <= 0 && isOpen) {
          window.location.hash = '#/session/expired'
        }
      }

      if (isOpen) {
        client = createSignaling({
          onMessage(message) {
            if (!alive) return
            switch (message.type) {
              case 'created':
                expiresAt = message.expiresAt
                setCode(message.sessionId)
                if (message.inviteUrl) {
                  currentLink = message.inviteUrl
                  linkEl.textContent = currentLink
                }
                if (message.qrDataUrl) {
                  qrImage.src = message.qrDataUrl
                  qrImage.hidden = false
                  qrCode.hidden = true
                  qrState.textContent = 'Scan to join'
                  qrSlot?.setAttribute('aria-label', 'QR code for the invite link')
                  const caption = main.querySelector('#qr-caption')
                  if (caption) caption.textContent = 'Scan with the other device, or open the invite link on it.'
                }
                startSession(message.sessionId)
                tick()
                break
              case 'joined':
                expiresAt = message.expiresAt
                setCode(message.sessionId)
                startSession(message.sessionId, 'guest')
                qrState.textContent = 'You joined this session'
                tick()
                connectPeer()
                break
              case 'peer-joined':
                connectPeer()
                break
              case 'signal':
                peer?.handleSignal(message.payload)
                break
              case 'peer-left':
                peer?.close()
                peer = null
                setStatus('Waiting for the other device', 'warn')
                setRoute(null)
                retryButton?.setAttribute('hidden', '')
                break
              case 'error':
                if (message.code === 'full') {
                  window.location.hash = '#/session/full'
                  return
                }
                if (message.code === 'expired' || message.code === 'not-found') {
                  window.location.hash = '#/session/expired'
                  return
                }
                setStatus('Request rejected', 'danger')
                feedback.textContent = message.message || 'The server rejected that request.'
                break
            }
          },
          onStatus(status) {
            if (!alive) return
            if (status === 'lost' || status === 'closed') {
              setStatus('Signaling server offline', 'danger')
              qrState.textContent = 'Server offline'
            }
          },
        })

        client.connect()
        if (session?.joining) client.join(session.id)
        else client.create()

        tick()
        timer = window.setInterval(tick, 1000)
      } else if (session && variant === 'full') {
        tick()
        timer = window.setInterval(tick, 1000)
      }

      const copyButton = main.querySelector('[data-action="copy"]')
      copyButton?.addEventListener('click', async () => {
        if (!currentLink) return
        const label = copyButton.querySelector('[data-copy-label]')
        const copied = await copyText(currentLink)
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

      main.querySelector('[data-action="cancel"]')?.addEventListener('click', () => {
        client?.leave()
        client?.close()
        clearSession()
        window.location.hash = '#/'
      })

      main.querySelector('[data-action="restart"]')?.addEventListener('click', () => {
        startSession()
        window.location.hash = '#/session'
      })

      retryButton?.addEventListener('click', () => {
        retryButton.setAttribute('hidden', '')
        feedback.textContent = ''
        setStatus(isHost ? 'Connecting' : 'Waiting for the other device', 'warn')
        connectPeer()
      })

      return () => {
        alive = false
        peer?.close()
        client?.close()
        window.clearInterval(timer)
        window.clearTimeout(copyTimer)
      }
    },
  }
}
