export function unsupportedView() {
  return {
    title: 'Browser not supported — PeerFleet',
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
            <p class="unsupported__note">
              This route stands in for the capability check the app will run before a session
              starts. No file was sent.
            </p>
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
