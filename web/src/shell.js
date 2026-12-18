import { mark } from './ui.js'

export function siteHeader() {
  return `
    <a class="skip-link" href="#main">Skip to content</a>
    <header class="site-header">
      <div class="container header__inner">
        <a class="wordmark" href="#/" aria-label="PeerFleet home">
          ${mark}
          <span>PeerFleet</span>
        </a>
        <nav class="site-nav" aria-label="Primary">
          <a href="#how-it-works">How it works</a>
          <a href="#privacy">Privacy</a>
          <a href="#faq">FAQ</a>
        </nav>
        <a class="btn btn--primary btn--sm header__cta" href="#/session">Start a transfer</a>
      </div>
    </header>
  `
}

export function siteFooter() {
  return `
    <footer class="site-footer">
      <div class="container footer__inner">
        <div>
          <p class="footer__tag">Browser-only. Nothing to install.</p>
          <p class="footer__meta">Interface preview. The WebRTC engine is not attached yet.</p>
        </div>
        <p class="footer__browsers">
          Chrome · Edge · Firefox · Safari. iOS Safari is best effort.
        </p>
      </div>
    </footer>
  `
}
