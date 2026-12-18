import { escapeHtml, formatBytes, icon, parseInvite } from '../ui.js'
import { readStats, startSession } from '../state.js'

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
    a: 'Current Chrome, Edge, Firefox and Safari on desktop. iOS Safari works on a best-effort basis because the system can suspend a background tab and interrupt the connection.',
  },
  {
    q: 'Do I need an account?',
    a: 'No. A session is a room with a twelve-character code, two peers and a ten-minute lifetime. There is nothing to sign into, nothing to install, and no profile to keep.',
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
    n: '01',
    title: 'Open &amp; pair',
    text: 'One device starts a session and shares the link or code. The other opens it, and the room holds exactly two peers for ten minutes.',
    concern: 'Pairing',
  },
  {
    n: '02',
    title: 'Choose &amp; approve',
    text: 'The sender offers a file. The receiver sees its name, size and type, and nothing moves until they accept.',
    concern: 'Receiver approval',
  },
  {
    n: '03',
    title: 'Send &amp; verify',
    text: 'Bytes cross the data channel in 64 KiB chunks. The receiver compares size and SHA-256 before calling it done.',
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

function previewPanel() {
  return `
    <figure class="preview" aria-labelledby="preview-caption">
      <figcaption class="preview__head">
        <span class="preview__label" id="preview-caption">Preview</span>
        <span class="preview__note">Illustrative data, not a live session</span>
      </figcaption>
      <div class="preview__uri">
        <span class="mono preview__uri-text">peerfleet://session-7KQ2M4X9P1A6</span>
        <span class="chip chip--ok"><span class="chip__dot" aria-hidden="true"></span>Connected</span>
      </div>
      <div class="preview__peers">
        <div class="peer">
          <span class="peer__label">This device</span>
          <span class="peer__role">Sender</span>
        </div>
        <span class="preview__link" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16"/><path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/></svg>
        </span>
        <div class="peer peer--right">
          <span class="peer__label">Other device</span>
          <span class="peer__role">Receiver</span>
        </div>
      </div>
      <div class="preview__file">
        <div class="fileline">
          <span class="fileline__name">field-notes.pdf</span>
          <span class="fileline__size mono">4.2 MB</span>
          <span class="fileline__hash mono">sha-256 pending</span>
        </div>
        <div class="bar" aria-hidden="true"><span class="bar__fill"></span></div>
        <div class="preview__meta">
          <span class="mono">38%</span>
          <span class="mono">1.6 MB/s</span>
          <span>ETA 3s</span>
        </div>
      </div>
      <dl class="preview__specs">
        <div>
          <dt>Channel</dt>
          <dd class="mono">peerfleet-control | ordered=true | reliable</dd>
        </div>
        <div>
          <dt>Route</dt>
          <dd>Direct P2P · encrypted relay fallback</dd>
        </div>
      </dl>
    </figure>
  `
}

export function homeView() {
  const stats = readStats()

  const steps = STEPS.map(
    (step) => `
      <li class="step">
        <span class="step__num mono">${step.n}</span>
        <h3>${step.title}</h3>
        <p>${step.text}</p>
        <p class="step__concern"><span>Concern</span> ${step.concern}</p>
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
    title: 'PeerFleet — Send files straight between browsers',
    announce: 'PeerFleet home',
    html: `
      <section class="hero">
        <div class="container">
          <div class="hero__intro">
            <h1>Send files straight between browsers.</h1>
            <p class="hero__lede">
              Two people open this page. One shares a link, the other approves, and the file
              crosses an encrypted connection that closes with the tab. Nothing is uploaded,
              nothing is stored, and there is no account to create.
            </p>
            <div class="hero__actions">
              <a class="btn btn--primary btn--lg" href="#/session">Start a transfer</a>
              <form class="join" id="join-form" novalidate>
                <label for="invite">Or join with an invite</label>
                <div class="join__row">
                  <input
                    id="invite"
                    name="invite"
                    type="text"
                    inputmode="text"
                    autocomplete="off"
                    autocapitalize="characters"
                    spellcheck="false"
                    placeholder="Invite link or 12-character code"
                    aria-describedby="invite-error"
                  />
                  <button class="btn btn--secondary btn--lg" type="submit">Join</button>
                </div>
                <p class="join__error" id="invite-error" aria-live="polite" hidden></p>
              </form>
            </div>
            <p class="proof">
              <span>No upload</span><span>No account</span><span>Verified by SHA-256</span>
            </p>
          </div>
          ${previewPanel()}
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
          <div class="split">
            <div class="split__col">
              <h2 id="privacy-title">Privacy is the architecture.</h2>
              <p class="split__lede">There is no server-side copy because there is no server-side step.</p>
              <ul class="claims">${claims}</ul>
            </div>
            <div class="split__col">
              <h2 id="hood-title">Under the hood.</h2>
              <p class="split__lede">The parts that make the claims above hold.</p>
              <dl class="specs-list">${specs}</dl>
            </div>
          </div>
        </div>
      </section>

      <section class="stats" aria-labelledby="stats-title">
        <div class="container stats__inner">
          <div>
            <h2 id="stats-title">This browser</h2>
            <p class="stats__note">Completed transfers recorded locally. Nothing here leaves the device.</p>
          </div>
          <dl class="stat">
            <dt>Completed transfers</dt>
            <dd class="mono">${stats.transfers}</dd>
          </dl>
          <dl class="stat">
            <dt>Verified bytes</dt>
            <dd class="mono">${formatBytes(stats.bytes)}</dd>
          </dl>
        </div>
      </section>

      <section class="section section--tight" id="faq" aria-labelledby="faq-title">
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
          <a class="btn btn--primary btn--lg" href="#/session">Launch PeerFleet</a>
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
        startSession(code)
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
