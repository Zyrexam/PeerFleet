import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/home.css'
import './styles/session.css'
import './styles/transfer.css'
import { startRouter } from './router.js'
import { setPendingJoin } from './state.js'

const invited = new URLSearchParams(window.location.search).get('s')
if (invited) {
  setPendingJoin(invited)
  window.history.replaceState(null, '', `${window.location.pathname}#/session`)
}

startRouter(document.querySelector('#app'))
