import { createSha256, toHex } from './sha256.js'

function createMainThreadHasher() {
  const hasher = createSha256()
  let disposed = false
  let digestPromise = null

  return {
    update(chunk) {
      if (disposed) return Promise.reject(new Error('hasher is disposed'))
      try {
        hasher.update(chunk)
        return Promise.resolve()
      } catch (error) {
        return Promise.reject(error)
      }
    },
    digest() {
      if (digestPromise) return digestPromise
      if (disposed) return Promise.reject(new Error('hasher is disposed'))
      disposed = true
      digestPromise = Promise.resolve(toHex(hasher.digest()))
      return digestPromise
    },
    dispose() {
      disposed = true
    },
  }
}

function createWorkerHasher() {
  const worker = new Worker(new URL('./hash-worker.js', import.meta.url), { type: 'module' })
  const pending = new Map()
  let nextId = 1
  let disposed = false
  let digestPromise = null
  let settle = null

  function finish(error, hex) {
    disposed = true
    worker.terminate()
    for (const entry of pending.values()) entry.reject(error ?? new Error('hasher is disposed'))
    pending.clear()
    if (!settle) return
    if (error) settle.reject(error)
    else settle.resolve(hex)
    settle = null
  }

  worker.addEventListener('message', ({ data }) => {
    if (data.type === 'update') {
      pending.get(data.id)?.resolve()
      pending.delete(data.id)
      return
    }
    if (data.type === 'error' && pending.has(data.id)) {
      pending.get(data.id).reject(new Error(data.message))
      pending.delete(data.id)
      return
    }
    finish(data.type === 'error' ? new Error(data.message) : null, data.hex)
  })
  worker.addEventListener('error', (event) => {
    finish(new Error(event.message || 'hash worker failed'))
  })

  return {
    update(chunk) {
      if (disposed) return Promise.reject(new Error('hasher is disposed'))
      const id = nextId++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        worker.postMessage({ type: 'update', data: chunk, id })
      })
    },
    digest() {
      if (digestPromise) return digestPromise
      if (disposed) return Promise.reject(new Error('hasher is disposed'))
      digestPromise = new Promise((resolve, reject) => {
        settle = { resolve, reject }
        worker.postMessage({ type: 'digest', id: nextId++ })
      })
      return digestPromise
    },
    dispose() {
      if (disposed) return
      finish(new Error('hasher is disposed'))
    },
  }
}

export function createHasher() {
  return typeof Worker === 'undefined' ? createMainThreadHasher() : createWorkerHasher()
}
