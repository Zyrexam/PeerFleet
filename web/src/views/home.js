import { escapeHtml, formatBytes, icon, parseInvite } from '../ui.js'
import { readStats, setPendingJoin } from '../state.js'
import { boardStrip } from '../shell.js'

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
    proof: 'route',
    caption: 'Illustrative — how a route is chosen',
  },
  {
    title: 'Nothing moves unapproved',
    text: 'The receiver sees the offer first: name, size and type. No byte crosses until they accept.',
    proof: 'offer',
    caption: 'Illustrative — the offer slip',
  },
  {
    title: 'Verified on arrival',
    text: 'The receiver compares byte count and SHA-256 against the sender\'s values before it reports success.',
    proof: 'receipt',
    caption: 'Illustrative — the verification receipt',
  },
  {
    title: 'Short-lived sessions',
    text: 'Rooms live in memory, hold at most two peers, and expire after ten minutes. No bucket, no history, no copy to delete later.',
    proof: 'waybill',
    caption: 'Illustrative — what the server holds',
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

const PROOFS = {
  route: `
    <div class="mock mock--route" aria-hidden="true">
      <div class="mock__row"><span class="mock__label">Signaling</span><span class="mock__tick">introduces only</span></div>
      <div class="mock__arrow">↓</div>
      <div class="mock__row mock__row--live"><span class="mock__label">Direct P2P</span><span class="mock__tick">file bytes</span></div>
      <div class="mock__arrow">else ↓</div>
      <div class="mock__row"><span class="mock__label">Relay</span><span class="mock__tick">ciphertext only</span></div>
    </div>
  `,
  offer: `
    <div class="mock mock--offer" aria-hidden="true">
      <div class="mock__head"><span>Offer slip</span><span>no bytes yet</span></div>
      <div class="mock__file"><span class="mock__fname">field-notes.pdf</span><span class="mono">4.2 MB</span></div>
      <div class="mock__actions">
        <span class="mock__btn mock__btn--accept">Accept file</span>
        <span class="mock__btn mock__btn--decline">Decline</span>
      </div>
    </div>
  `,
  receipt: `
    <div class="mock mock--receipt" aria-hidden="true">
      <div class="mock__head"><span>Receipt</span><span>receiver-side</span></div>
      <div class="mock__check"><span class="mock__label">Size</span><span class="mono">4,404,016 B</span><span class="mock__match">match</span></div>
      <div class="mock__check"><span class="mock__label">SHA-256</span><span class="mono">a1b2…c94f</span><span class="mock__match">match</span></div>
      <span class="mock__stamp">Verified</span>
    </div>
  `,
  waybill: `
    <div class="mock mock--waybill" aria-hidden="true">
      <div class="mock__head"><span>Server waybill</span><span>signaling service</span></div>
      <div class="mock__check"><span class="mock__label">Carries</span><span class="mono">session + SDP</span></div>
      <div class="mock__check"><span class="mock__label">File bytes</span><span class="mono">0</span></div>
      <div class="mock__check"><span class="mock__label">Stored after</span><span class="mono">nothing</span></div>
    </div>
  `,
}

function board() {
  const stats = readStats()
  return boardStrip(`
    <div class="board__cell">
      <span class="board__label">This browser</span>
      <span class="board__value mono">${stats.transfers} transfers · ${formatBytes(stats.bytes)} verified</span>
    </div>
  `)
}

export function homeView() {
  const stats = readStats()

  const steps = STEPS.map(
    (step, index) => `
      <li class="leg">
        <span class="leg__no mono" aria-hidden="true">0${index + 1}</span>
        <div class="leg__body">
          <h3>${step.title}</h3>
          <p>${step.text}</p>
        </div>
        <span class="leg__tag">${step.concern}</span>
      </li>
    `,
  ).join('')

  const claims = CLAIMS.map(
    (claim) => `
      <li class="proof">
        <div class="proof__copy">
          <h3>${claim.title}</h3>
          <p>${claim.text}</p>
        </div>
        <figure class="proof__figure">
          ${PROOFS[claim.proof]}
          <figcaption class="proof__cap">${claim.caption}</figcaption>
        </figure>
      </li>
    `,
  ).join('')

  const specs = SPECS.map(
    (spec) => `
      <div class="waybill__row">
        <dt>${spec.term}</dt>
        <span class="leader" aria-hidden="true"></span>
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
      ${board()}

      <section class="desk" aria-labelledby="desk-title">
        <div class="container">
          <div class="ticket desk__ticket">
            <div class="desk__coupon">
              <h1 id="desk-title">Send files straight between browsers.</h1>
              <p class="desk__lede">
                Pair two devices with a link, approve the file, and let it travel
                encrypted and direct.
              </p>
              <div class="desk__actions">
                <a class="btn btn--primary btn--lg" href="#/session">Start a session</a>
                <p class="desk__note">
                  No byte moves before the receiver approves. Size and SHA-256 are
                  checked on arrival.
                </p>
              </div>
              <dl class="desk__fields">
                <div class="desk__field"><dt>Seats</dt><dd>2 peers</dd></div>
                <div class="desk__field"><dt>Window</dt><dd>10 minutes</dd></div>
                <div class="desk__field"><dt>Fare</dt><dd>0 — no account</dd></div>
                <div class="desk__field"><dt>Route</dt><dd>Direct, relay fallback</dd></div>
              </dl>
            </div>
            <div class="desk__stub">
              <form class="join" id="join-form" novalidate>
                <span class="field-label">Passenger two — hold an invite?</span>
                <label class="visually-hidden" for="invite">Invite link or session code</label>
                <input
                  id="invite"
                  name="invite"
                  type="text"
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck="false"
                  placeholder="PASTE LINK OR 12-CODE"
                  aria-describedby="invite-error"
                />
                <button class="btn btn--secondary join__go" type="submit">Join session</button>
                <p class="join__error" id="invite-error" aria-live="polite" hidden></p>
                <p class="join__hint">
                  Open the link the other device shared, or type its twelve-character
                  code.
                </p>
              </form>
              <div class="join__aside">
                <span class="field-label">Travelling alone?</span>
                <p>Start a session on this device and share the code.</p>
                <a class="btn btn--quiet" href="#/session">Start a session →</a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="section" id="how-it-works" aria-labelledby="how-title">
        <div class="container">
          <div class="section__head">
            <h2 id="how-title">Three steps, then the file moves.</h2>
            <p>No queue and no upload step. The receiver decides before anything is sent.</p>
          </div>
          <ol class="itinerary">${steps}</ol>
        </div>
      </section>

      <section class="section" id="privacy" aria-labelledby="privacy-title">
        <div class="container">
          <div class="section__head">
            <h2 id="privacy-title">The server introduces. It never carries.</h2>
            <p>There is no server-side copy because there is no server-side step.</p>
          </div>
          <ul class="proofs">${claims}</ul>
        </div>
      </section>

      <section class="section" id="under-the-hood" aria-labelledby="hood-title">
        <div class="container">
          <div class="section__head">
            <h2 id="hood-title">What carries the file.</h2>
            <p>The parts that make the claims above hold.</p>
          </div>
          <dl class="waybill">${specs}</dl>
        </div>
      </section>

      <section class="section runs" id="runs" aria-labelledby="runs-title">
        <div class="container runs__inner">
          <div class="runs__copy">
            <h2 id="runs-title">Runs in the browser you already have.</h2>
            <p>
              Chrome, Edge, Firefox and Safari, on desktop and Android. iOS Safari
              is best effort: the system can suspend a background tab and interrupt
              the connection.
            </p>
            <p class="runs__note">No installer, no account, no app store.</p>
          </div>
          <ul class="runs__list" aria-label="Supported browsers">
            <li class="runs__tag">Chrome</li>
            <li class="runs__tag">Edge</li>
            <li class="runs__tag">Firefox</li>
            <li class="runs__tag">Safari</li>
          </ul>
        </div>
      </section>

      <section class="section" id="faq" aria-labelledby="faq-title">
        <div class="container faq">
          <div class="faq__intro">
            <h2 id="faq-title">Questions worth asking.</h2>
            <p>Short answers, no fine print.</p>
          </div>
          <div class="faq__list">${faq}</div>
        </div>
      </section>

      <section class="closing">
        <div class="container">
          <div class="ticket closing__stub">
            <div class="closing__body">
              <h2>Ready to drop?</h2>
              <p>Start a session, share one link, and send the file the short way.</p>
              <a class="btn btn--primary btn--lg" href="#/session">Start a transfer</a>
            </div>
            <div class="closing__side">
              <div class="closing__stat">
                <span class="field-label">This browser</span>
                <p class="mono">${stats.transfers} transfers · ${formatBytes(stats.bytes)} verified</p>
              </div>
              <div class="barcode" aria-hidden="true"></div>
              <p class="closing__code mono" aria-hidden="true">PF-DEPARTURE · DIRECT FIRST · VERIFIED ON ARRIVAL</p>
            </div>
          </div>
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
