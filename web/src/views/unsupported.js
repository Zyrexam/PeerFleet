import { escapeHtml } from '../ui.js'

export function unsupportedView(missing = []) {
  const lacks = missing.length
    ? `<p class="unsupported__note">This browser is missing: ${missing.map(escapeHtml).join(', ')}.</p>`
    : ''

  return {
    title: 'PeerFleet: browser not supported',
    announce: 'Browser not supported',
    html: `
      <div class="page">
        <div class="container">
          <div class="unsupported">
            <h1>This browser can't run PeerFleet.</h1>
            <p class="unsupported__lede">
              PeerFleet needs WebRTC data channels and the Web Crypto API. When either is
              missing or disabled, a transfer cannot be offered, approved, or verified.
            </p>
            ${lacks}
            <div class="unsupported__list">
              <p class="unsupported__label">Works in current versions of</p>
              <p>Chrome, Edge, Firefox and Safari on desktop. iOS Safari is best effort.</p>
            </div>
            <a class="btn btn--primary" href="#/">Back to home</a>
          </div>
        </div>
      </div>
    `,
  }
}
