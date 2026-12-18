// Routes: #/ (home), #/session, #/session/expired, #/session/full,
// #/unsupported, #/transfer, #/transfer/incoming, #/transfer/sending,
// #/transfer/verifying, #/transfer/verified, #/transfer/failed,
// #/transfer/declined, #/transfer/disconnected, #/transfer/relay-failed,
// #/transfer/save-failed, #/transfer/rate-limited. Non-route hashes
// (#how-it-works, #privacy, #faq) scroll to a home section and leave the
// current view alone when it is present.
import { siteHeader, siteFooter } from './shell.js'
import { homeView } from './views/home.js'
import { sessionView } from './views/session.js'
import { transferView } from './views/transfer.js'
import { unsupportedView } from './views/unsupported.js'
import { notFoundView } from './views/not-found.js'
import { missingCapabilities } from './ui.js'

const routes = {
  '/': homeView,
  '/session': () => sessionView('waiting'),
  '/session/expired': () => sessionView('expired'),
  '/session/full': () => sessionView('full'),
  '/unsupported': () => unsupportedView(missingCapabilities()),
  '/transfer': () => transferView('idle'),
  '/transfer/incoming': () => transferView('incoming'),
  '/transfer/sending': () => transferView('sending'),
  '/transfer/verifying': () => transferView('verifying'),
  '/transfer/verified': () => transferView('verified'),
  '/transfer/failed': () => transferView('failed'),
  '/transfer/declined': () => transferView('declined'),
  '/transfer/disconnected': () => transferView('disconnected'),
  '/transfer/relay-failed': () => transferView('relay-failed'),
  '/transfer/save-failed': () => transferView('save-failed'),
  '/transfer/rate-limited': () => transferView('rate-limited'),
}

export function startRouter(app) {
  const announcer = document.getElementById('announcer')
  let active = null
  let currentPath = null
  let painted = false

  function paint(path, options = {}) {
    const factory = routes[path] ?? notFoundView
    const view = factory()

    active?.destroy?.()
    active = null

    app.innerHTML = `${siteHeader()}<main id="main" tabindex="-1">${view.html}</main>${siteFooter()}`
    const main = app.querySelector('#main')
    active = { destroy: view.mount?.(main) ?? null }

    document.title = view.title
    if (announcer) announcer.textContent = view.announce ?? ''

    if (painted && options.focus !== false && currentPath !== path) {
      window.scrollTo(0, 0)
      const heading = main.querySelector('h1')
      if (heading) {
        heading.setAttribute('tabindex', '-1')
        heading.focus({ preventScroll: true })
      }
    }

    painted = true
    currentPath = path
    options.after?.()
  }

  function scrollToSection(anchor) {
    const target = document.getElementById(anchor)
    if (target) {
      target.scrollIntoView({ block: 'start' })
      return
    }
    paint('/', { after: () => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }) })
  }

  function route() {
    const hash = window.location.hash
    if (hash === '' || hash === '#') {
      paint('/')
      return
    }
    if (!hash.startsWith('#/')) {
      scrollToSection(decodeURIComponent(hash.slice(1)))
      return
    }
    const path = hash.slice(1).split('?')[0] || '/'
    if ((path.startsWith('/session') || path.startsWith('/transfer')) && missingCapabilities().length > 0) {
      paint('/unsupported')
      return
    }
    paint(path)
  }

  window.addEventListener('hashchange', route)
  route()
}
