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
          <p class="footer__meta">Pairing and file transfer are live. Sessions stay in memory and expire.</p>
        </div>
        <p class="footer__browsers">
          Runs in Chrome and Edge today. Firefox and Safari are best effort, iOS Safari most of all.
        </p>
      </div>
    </footer>
  `
}
