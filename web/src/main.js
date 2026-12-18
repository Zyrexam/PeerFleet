import './styles/tokens.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/home.css'
import './styles/session.css'
import './styles/transfer.css'
import { startRouter } from './router.js'

startRouter(document.querySelector('#app'))
