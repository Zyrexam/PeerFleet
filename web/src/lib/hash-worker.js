import { createSha256, toHex } from './sha256.js'

let hasher = createSha256()

self.onmessage = ({ data }) => {
  try {
    switch (data.type) {
      case 'init':
        hasher = createSha256()
        return
      case 'update':
        hasher.update(data.data)
        self.postMessage({ type: 'update', id: data.id })
        return
      case 'digest':
        self.postMessage({ type: 'digest', id: data.id, hex: toHex(hasher.digest()) })
        return
    }
  } catch (error) {
    self.postMessage({ type: 'error', id: data.id, message: error.message })
  }
}
