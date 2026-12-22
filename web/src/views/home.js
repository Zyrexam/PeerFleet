import { escapeHtml, formatBytes, icon, parseInvite } from '../ui.js'
import { readStats, setPendingJoin } from '../state.js'

const FAQ = [
  {
    q: 'Where do my files go?',
    a: 'From one browser to the other over the data channel. The signaling server only helps the two browsers find each other, so there is no upload bucket and no stored copy to delete later.',
  },
  {
    q: 'Is there a size limit?',
    a: 'There is no server-side cap because no server carries the file. In practice the limits are your device and the receiver\'s disk. PeerFleet streams in 64 KiB chunks, and saves to disk as it arrives where the browser allows, so a large file does not have to fit in memory.',
  },
  {
    q: 'Which browsers are supported?',
    a: 'Current Chrome, Edge, Firefox and Safari on desktop and Android. iOS Safari works on a best-effort basis because the system can suspend a background tab and interrupt the connection.',
  },
  {
    q: 'Do I need an account?',
    a: 'No. A session is a room with a twelve-character code, two peers and a ten-minute lifetime. The device that starts the room accepts each device that asks to join. There is nothing to sign into, nothing to install, and no profile to keep.',
  },
  {
    q: 'What happens when a direct connection fails?',
    a: 'PeerFleet falls back to an encrypted relay. The relay forwards DTLS traffic it cannot decrypt, and a direct peer-to-peer path is always tried first.',
  },
  {
    q: 'How do I know the file arrived intact?',
    a: 'The receiver checks the byte count and the SHA-256 digest against the sender\'s values before it reports success. If either differs, the transfer is reported as failed.',
  },
]

const STEPS = [
  {
    title: 'Open and pair',
    text: 'One device starts a session and shares the link. The other opens it, and the first device accepts it before pairing. The room holds two peers for ten minutes.',
    concern: 'Pairing',
  },
  {
    title: 'Choose and approve',
    text: 'The sender offers a file. The receiver sees its name, size and type, and nothing moves until they accept.',
    concern: 'Receiver approval',
  },
  {
    title: 'Send and verify',
    text: 'The file crosses the data channel in 64 KiB chunks. The receiver checks size and SHA-256 before calling it done.',
    concern: 'Integrity',
  },
]

const CLAIMS = [
  {
    title: 'Direct connection',
    text: 'File data travels peer to peer. The signaling server only introduces the two browsers.',
  },
  {
    title: 'Short-lived sessions',
    text: 'Rooms live in memory, hold at most two peers, and expire after ten minutes.',
  },
  {
    title: 'Encrypted in transit',
    text: 'The data channel runs over DTLS. Even the relay fallback forwards ciphertext it cannot read.',
  },
  {
    title: 'Files stay between devices',
    text: 'No cloud bucket, no transfer history, no server-side copy to delete later.',
  },
]

const SPECS = [
  {
    term: 'Transport',
    text: 'SCTP over DTLS on a WebRTC data channel, ordered and reliable.',
  },
  {
    term: 'Signaling',
    text: 'A Spring Boot service over WebSocket that exchanges session and connection details only.',
  },
  {
    term: 'Flow control',
    text: '64 KiB chunks, held back while <code>bufferedAmount</code> is high.',
  },
  {
    term: 'Integrity',
    text: 'SHA-256 computed end to end. The receiver compares digest and size before reporting success.',
  },
]

const CHUNKS = 40
const SENT = 15

function transferCard() {
  const stats = readStats()
  const ticks = Array.from(
    { length: CHUNKS },
    (_, index) => `<span class="chunks__tick${index < SENT ? ' is-sent' : ''}"></span>`,
  ).join('')

  return `
    <figure class="xfer" aria-labelledby="xfer-title">
      <figcaption class="xfer__head">
        <span id="xfer-title">Transfer preview</span>
        <span class="xfer__state">Connected</span>
      </figcaption>
      <p class="xfer__uri mono">peerfleet://session-7KQ2M4X9P1A6</p>
      <div class="xfer__file">
        <div class="xfer__file-main">
          <p class="xfer__name">field-notes.pdf</p>
          <p class="xfer__meta mono">4.2 MB, SHA-256 pending</p>
        </div>
        <p class="xfer__pct mono">38%</p>
      </div>
      <div class="chunks" aria-hidden="true">${ticks}</div>
      <div class="xfer__rate mono"><span>1.6 MB/s</span><span>ETA 2s</span></div>
      <dl class="xfer__peers">
        <div><dt>From</dt><dd>This device</dd></div>
        <div><dt>To</dt><dd>Other device</dd></div>
      </dl>
      <dl class="xfer__specs">
        <div><dt>Channel</dt><dd class="mono">peerfleet-control, ordered, reliable</dd></div>
        <div><dt>Route</dt><dd>Direct P2P, relay fallback</dd></div>
        <div><dt>Encryption</dt><dd>DTLS</dd></div>
      </dl>
      <p class="xfer__note">
        Illustrative values, not a live session. This browser:
        <span class="mono">${stats.transfers}</span> transfers,
        <span class="mono">${formatBytes(stats.bytes)}</span> verified.
      </p>
    </figure>
  `
}

export function homeView() {
  const steps = STEPS.map(
    (step) => `
      <li class="step">
        <h3>${step.title}</h3>
        <p>${step.text}</p>
        <p class="step__concern">${step.concern}</p>
      </li>
    `,
  ).join('')

  const claims = CLAIMS.map(
    (claim) => `
      <li class="claim">
        <h3>${claim.title}</h3>
        <p>${claim.text}</p>
      </li>
    `,
  ).join('')

  const specs = SPECS.map(
    (spec) => `
      <div class="spec-row">
        <dt>${spec.term}</dt>
        <dd>${spec.text}</dd>
      </div>
    `,
  ).join('')

  const faq = FAQ.map(
    (item, index) => `
      <div class="faq__item">
        <h3>
          <button class="faq__trigger" type="button" id="faq-btn-${index}" aria-expanded="false" aria-controls="faq-panel-${index}" data-faq>
            <span>${escapeHtml(item.q)}</span>
            ${icon('plus', 18)}
          </button>
        </h3>
        <div class="faq__panel" id="faq-panel-${index}" role="region" aria-labelledby="faq-btn-${index}" hidden>
          <p>${escapeHtml(item.a)}</p>
        </div>
      </div>
    `,
  ).join('')

  return {
    title: 'PeerFleet: send files straight between browsers',
    announce: 'PeerFleet home',
    html: `
      <section class="hero">
        <div class="container hero__grid">
          <div class="hero__copy">
            <h1>Send files straight between browsers.</h1>
            <p class="hero__lede">
              Pair two devices with a link, approve the file, and let it travel
              encrypted and direct.
            </p>
            <div class="hero__actions">
              <a class="btn btn--primary btn--lg" href="#/session">Start a transfer</a>
              <form class="join" id="join-form" novalidate>
                <label class="visually-hidden" for="invite">Invite link or session code</label>
                <div class="join__row">
                  <input
                    id="invite"
                    name="invite"
                    type="text"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    placeholder="Paste an invite link or code"
                    aria-describedby="invite-error"
                  />
                  <button class="btn btn--secondary" type="submit">Join</button>
                </div>
                <p class="join__error" id="invite-error" aria-live="polite" hidden></p>
              </form>
            </div>
          </div>
          ${transferCard()}
        </div>
      </section>

      <section class="section" id="how-it-works" aria-labelledby="how-title">
        <div class="container">
          <div class="section__head">
            <h2 id="how-title">Three steps, then the file moves.</h2>
            <p>No queue and no upload step. The receiver decides before anything is sent.</p>
          </div>
          <ol class="steps">${steps}</ol>
        </div>
      </section>

      <section class="section" id="privacy" aria-labelledby="privacy-title">
        <div class="container">
          <div class="section__head">
            <h2 id="privacy-title">Privacy is the architecture.</h2>
            <p>There is no server-side copy because there is no server-side step.</p>
          </div>
          <ul class="claims">${claims}</ul>
        </div>
      </section>

      <section class="section" id="under-the-hood" aria-labelledby="hood-title">
        <div class="container">
          <div class="section__head">
            <h2 id="hood-title">Under the hood.</h2>
            <p>The parts that make the claims above hold.</p>
          </div>
          <dl class="specs-list">${specs}</dl>
        </div>
      </section>

      <section class="section" id="runs" aria-labelledby="runs-title">
        <div class="container runs">
          <h2 id="runs-title">Runs in the browser you already have.</h2>
          <p>
            Chrome, Edge, Firefox and Safari, on desktop and Android. iOS Safari
            is best effort: the system can suspend a background tab and interrupt
            the connection.
          </p>
          <p class="runs__note">No installer, no account, no app store.</p>
        </div>
      </section>

      <section class="section" id="faq" aria-labelledby="faq-title">
        <div class="container">
          <div class="faq">
            <div class="faq__intro">
              <h2 id="faq-title">Questions worth asking.</h2>
              <p>Short answers, no fine print.</p>
            </div>
            <div class="faq__list">${faq}</div>
          </div>
        </div>
      </section>

      <section class="closing">
        <div class="container closing__inner">
          <div>
            <h2>Ready to drop?</h2>
            <p>Start a session, share one link, and send the file the short way.</p>
          </div>
          <a class="btn btn--primary btn--lg" href="#/session">Start a transfer</a>
        </div>
      </section>
    `,
    mount(main) {
      const form = main.querySelector('#join-form')
      const input = form.querySelector('#invite')
      const error = form.querySelector('#invite-error')

      const clearError = () => {
        error.hidden = true
        error.textContent = ''
        input.removeAttribute('aria-invalid')
      }

      input.addEventListener('input', () => {
        if (!error.hidden) clearError()
      })

      form.addEventListener('submit', (event) => {
        event.preventDefault()
        const code = parseInvite(input.value)
        if (!code) {
          error.textContent =
            'That does not look like a PeerFleet invite. Paste the link the other device shared, or its 12-character code.'
          error.hidden = false
          input.setAttribute('aria-invalid', 'true')
          input.focus()
          return
        }
        clearError()
        setPendingJoin(code)
        window.location.hash = '#/session'
      })

      main.querySelectorAll('[data-faq]').forEach((trigger) => {
        trigger.addEventListener('click', () => {
          const expanded = trigger.getAttribute('aria-expanded') === 'true'
          const panel = document.getElementById(trigger.getAttribute('aria-controls'))
          trigger.setAttribute('aria-expanded', String(!expanded))
          if (panel) panel.hidden = expanded
        })
      })
    },
  }
}
