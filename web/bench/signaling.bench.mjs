import { execFileSync } from 'node:child_process'

const PORT = Number(process.env.BENCH_PORT ?? 3100)
const URL = process.env.BENCH_WS ?? `ws://localhost:${PORT}/ws`
const CLIENTS = Number(process.env.BENCH_CLIENTS ?? 200)

const mib = (bytes) => bytes / 1024 / 1024
const fmt = (value, digits = 2) => Number(value.toFixed(digits))
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
}
const median = (values) => percentile(values, 50)

function serverMemoryMib(port) {
  if (process.platform !== 'win32') return null
  try {
    const script = `$p=(Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -First 1).OwningProcess; if ($p) { (Get-Process -Id $p).WorkingSet64 }`
    const out = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim()
    const bytes = Number(out.split(/\s+/).at(-1))
    return Number.isFinite(bytes) ? mib(bytes) : null
  } catch {
    return null
  }
}

function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const queue = []
    const waiters = []
    const deliver = (message) => {
      const index = waiters.findIndex((waiter) => waiter.predicate(message))
      if (index >= 0) {
        const [waiter] = waiters.splice(index, 1)
        clearTimeout(waiter.timer)
        waiter.resolve(message)
      } else {
        queue.push(message)
      }
    }
    ws.addEventListener('message', (event) => deliver(JSON.parse(event.data)))
    ws.addEventListener('open', () =>
      resolve({
        next(predicate = () => true, timeout = 15_000) {
          const index = queue.findIndex(predicate)
          if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0])
          return new Promise((res, rej) => {
            const waiter = { predicate, resolve: res }
            waiter.timer = setTimeout(() => {
              waiters.splice(waiters.indexOf(waiter), 1)
              rej(new Error('timed out waiting for a signaling message'))
            }, timeout)
            waiters.push(waiter)
          })
        },
        send: (message) => ws.send(JSON.stringify(message)),
        close: () => ws.close(),
      }),
    )
    ws.addEventListener('error', reject)
  })
}

async function pair(host, guest) {
  const start = performance.now()
  host.send({ type: 'create' })
  const created = await host.next((message) => message.type === 'created')
  guest.send({ type: 'join', sessionId: created.sessionId, name: 'Bench guest' })
  const request = await host.next((message) => message.type === 'join-request')
  await guest.next((message) => message.type === 'join-pending')
  host.send({ type: 'approve', requestId: request.requestId })
  await guest.next((message) => message.type === 'joined')
  await host.next((message) => message.type === 'peer-joined')
  return performance.now() - start
}

async function relayRoundTrip(host, guest) {
  const start = performance.now()
  host.send({ type: 'signal', payload: { kind: 'ice', candidate: 'bench' } })
  await guest.next((message) => message.type === 'signal')
  guest.send({ type: 'signal', payload: { kind: 'ice', candidate: 'back' } })
  await host.next((message) => message.type === 'signal')
  return performance.now() - start
}

const before = serverMemoryMib(PORT)
const connectStart = performance.now()
const clients = await Promise.all(Array.from({ length: CLIENTS }, () => openClient(URL)))
const connectMs = performance.now() - connectStart
const afterConnect = serverMemoryMib(PORT)

const hosts = clients.filter((_, index) => index % 2 === 0)
const guests = clients.filter((_, index) => index % 2 === 1)
const pairStart = performance.now()
const pairTimes = await Promise.all(hosts.map((host, index) => pair(host, guests[index])))
const pairWallMs = performance.now() - pairStart
const relayTimes = await Promise.all(hosts.map((host, index) => relayRoundTrip(host, guests[index])))
const afterPairs = serverMemoryMib(PORT)

for (const client of clients) client.send({ type: 'leave' })
for (const client of clients) client.close()
await new Promise((resolve) => setTimeout(resolve, 500))
const afterLeave = serverMemoryMib(PORT)

const sessions = hosts.length
const result = {
  clients: CLIENTS,
  sessions,
  connectMs: fmt(connectMs, 0),
  connectPerSecond: fmt((CLIENTS / connectMs) * 1000, 0),
  pairMedianMs: fmt(median(pairTimes), 1),
  pairP95Ms: fmt(percentile(pairTimes, 95), 1),
  pairWallMs: fmt(pairWallMs, 0),
  relayMedianMs: fmt(median(relayTimes), 2),
  relayP95Ms: fmt(percentile(relayTimes, 95), 2),
  workingSetMib: {
    before: before === null ? null : fmt(before, 1),
    afterConnect: afterConnect === null ? null : fmt(afterConnect, 1),
    afterPairs: afterPairs === null ? null : fmt(afterPairs, 1),
    afterLeave: afterLeave === null ? null : fmt(afterLeave, 1),
  },
}

console.log(`PeerFleet signaling load test against ${URL}`)
console.log(JSON.stringify(result, null, 2))
console.log('\nMarkdown\n')
console.log('| Metric | Result |')
console.log('|---|---:|')
console.log(`| ${CLIENTS} WebSocket handshakes | ${result.connectMs} ms (${result.connectPerSecond}/s) |`)
console.log(`| ${sessions} pairings (join → approve → paired) | p50 ${result.pairMedianMs} ms, p95 ${result.pairP95Ms} ms |`)
console.log(`| Signal relay round trip | p50 ${result.relayMedianMs} ms, p95 ${result.relayP95Ms} ms |`)
if (result.workingSetMib.before !== null) {
  console.log(`| Server working set (before / ${sessions} sessions / after leave) | ${result.workingSetMib.before} / ${result.workingSetMib.afterPairs} / ${result.workingSetMib.afterLeave} MiB |`)
}
