export const CHUNK_SIZE = 64 * 1024
export const HIGH_WATER = 4 * 1024 * 1024
export const LOW_WATER = 1024 * 1024

const PROGRESS_MS = 100

export function createSender({ channel, file, hasher, onProgress, chunkSize = CHUNK_SIZE } = {}) {
  let cancelled = false
  let drainResolve = null

  function waitForDrain() {
    return new Promise((resolve) => {
      drainResolve = resolve
      const check = () => {
        if (!cancelled && channel.bufferedAmount > LOW_WATER) return
        drainResolve = null
        channel.removeEventListener('bufferedamountlow', check)
        resolve()
      }
      channel.bufferedAmountLowThreshold = LOW_WATER
      channel.addEventListener('bufferedamountlow', check)
      check()
    })
  }

  async function start() {
    const started = performance.now()
    let sent = 0
    let lastReport = 0

    while (sent < file.size && !cancelled) {
      if (channel.readyState !== 'open') throw new Error('channel-closed')
      if (channel.bufferedAmount > HIGH_WATER) await waitForDrain()
      if (cancelled) break

      const chunk = await file.slice(sent, sent + chunkSize).arrayBuffer()
      if (cancelled) break
      if (hasher) await hasher.update(chunk)
      channel.send(chunk)
      sent += chunk.byteLength

      const now = performance.now()
      if (now - lastReport >= PROGRESS_MS || sent === file.size) {
        lastReport = now
        const elapsed = Math.max(now - started, 1) / 1000
        const rate = sent / elapsed
        onProgress?.({
          sent,
          total: file.size,
          rate,
          eta: rate > 0 ? Math.max(0, (file.size - sent) / rate) : 0,
        })
      }
    }

    if (cancelled) return null
    return hasher ? await hasher.digest() : null
  }

  function cancel() {
    cancelled = true
    drainResolve?.()
  }

  return { start, cancel }
}
