import { chip, copyText, escapeHtml, icon } from '../ui.js'
import {
  clearSession,
  ensureSession,
  getSession,
  inviteLink,
  sessionRemaining,
  startSession,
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

export function sessionView(variant = 'waiting') {
  const copy = COPY[variant] ?? COPY.waiting
  const isOpen = variant === 'waiting'
  const session = isOpen ? ensureSession() : getSession()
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
      <button class="btn btn--ghost" type="button" data-action="cancel">Cancel session</button>
    `
    : `
      <button class="btn btn--primary" type="button" data-action="restart">Start a new session</button>
      <a class="btn btn--ghost" href="#/">Back to home</a>
    `

  return {
    title: `${copy.title.replace(/\.$/, '')} — PeerFleet`,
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
                  <dd><span class="code mono">${safeCode}</span></dd>
                </div>
                <div class="kv__row">
                  <dt>Invite link</dt>
                  <dd><span class="invite mono">${safeLink}</span></dd>
                </div>
                <div class="kv__row">
                  <dt>Time left</dt>
                  <dd><span class="countdown mono" id="countdown">${formatClock(isOpen || variant === 'full' ? initialLeft : 0)}</span></dd>
                </div>
                <div class="kv__row">
                  <dt>Status</dt>
                  <dd>${chip(copy.status[0], copy.status[1])}</dd>
                </div>
              </dl>
              <div class="panel__actions">${actions}</div>
              <p class="session__feedback" id="copy-status" aria-live="polite"></p>
            </section>

            <section class="qr" aria-labelledby="qr-title">
              <h2 class="visually-hidden" id="qr-title">Session QR code</h2>
              <div class="qr__slot${isOpen ? '' : ' qr__slot--closed'}" role="img" aria-label="${qrLabel}">
                <span class="qr__tick qr__tick--tl" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--tr" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--bl" aria-hidden="true"></span>
                <span class="qr__tick qr__tick--br" aria-hidden="true"></span>
                <span class="qr__code mono">${safeCode}</span>
                <span class="qr__state">${copy.qrState}</span>
              </div>
              <p class="qr__caption">${copy.qrCaption}</p>
            </section>
          </div>
          ${
            isOpen
              ? `<p class="session__preview"><a href="#/transfer">Preview connected state</a> <span>— the WebRTC engine is not built yet, so the transfer screen runs on mock state.</span></p>`
              : ''
          }
        </div>
      </div>
    `,
    mount(main) {
      let timer = null
      let copyTimer = null
      let alive = true

      const clock = main.querySelector('#countdown')
      const feedback = main.querySelector('#copy-status')

      const tick = () => {
        if (!session || !clock) return
        const left = sessionRemaining(session)
        clock.textContent = formatClock(left)
        if (left <= 0 && isOpen) {
          window.clearInterval(timer)
          timer = null
          window.location.hash = '#/session/expired'
        }
      }

      if (session && (isOpen || variant === 'full')) {
        tick()
        timer = window.setInterval(tick, 1000)
      }

      const copyButton = main.querySelector('[data-action="copy"]')
      copyButton?.addEventListener('click', async () => {
        if (!link) return
        const label = copyButton.querySelector('[data-copy-label]')
        const copied = await copyText(link)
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
        clearSession()
        window.location.hash = '#/'
      })

      main.querySelector('[data-action="restart"]')?.addEventListener('click', () => {
        startSession()
        window.location.hash = '#/session'
      })

      return () => {
        alive = false
        window.clearInterval(timer)
        window.clearTimeout(copyTimer)
      }
    },
  }
}
