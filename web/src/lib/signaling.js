export function createSignaling({ onMessage, onStatus } = {}) {
  let socket = null
  let queue = []
  let manualClose = false

  const notify = (status) => onStatus?.(status)

  function url() {
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
    return `${scheme}://${window.location.host}/ws`
  }

  function flush() {
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    const pending = queue
    queue = []
    for (const message of pending) socket.send(JSON.stringify(message))
  }

  function connect() {
    manualClose = false
    notify('connecting')
    socket = new WebSocket(url())
    socket.addEventListener('open', () => {
      notify('open')
      flush()
    })
    socket.addEventListener('message', (event) => {
      let data
      try {
        data = JSON.parse(event.data)
      } catch {
        return
      }
      if (data && typeof data === 'object') onMessage?.(data)
    })
    socket.addEventListener('close', () => {
      socket = null
      queue = []
      notify(manualClose ? 'closed' : 'lost')
    })
    socket.addEventListener('error', () => socket?.close())
  }

  function send(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    else queue.push(message)
  }

  function close() {
    manualClose = true
    queue = []
    socket?.close()
    socket = null
  }

  return {
    connect,
    close,
    create: () => send({ type: 'create' }),
    join: (sessionId, name) => send({ type: 'join', sessionId, name }),
    approve: (requestId) => send({ type: 'approve', requestId }),
    decline: (requestId) => send({ type: 'decline', requestId }),
    signal: (payload) => send({ type: 'signal', payload }),
    leave: () => send({ type: 'leave' }),
  }
}
