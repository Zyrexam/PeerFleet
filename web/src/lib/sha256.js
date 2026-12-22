const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotr = (value, bits) => (value >>> bits) | (value << (32 - bits))

function compress(state, bytes, offset, words) {
  for (let i = 0; i < 16; i++) {
    const at = offset + i * 4
    words[i] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]
  }
  for (let i = 16; i < 64; i++) {
    const x = words[i - 15]
    const y = words[i - 2]
    const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)
    const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)
    words[i] = (words[i - 16] + s0 + words[i - 7] + s1) | 0
  }

  let a = state[0]
  let b = state[1]
  let c = state[2]
  let d = state[3]
  let e = state[4]
  let f = state[5]
  let g = state[6]
  let h = state[7]

  for (let i = 0; i < 64; i++) {
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
    const ch = (e & f) ^ (~e & g)
    const t1 = (h + s1 + ch + K[i] + words[i]) | 0
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
    const maj = (a & b) ^ (a & c) ^ (b & c)
    const t2 = (s0 + maj) | 0
    h = g
    g = f
    f = e
    e = (d + t1) | 0
    d = c
    c = b
    b = a
    a = (t1 + t2) | 0
  }

  state[0] += a
  state[1] += b
  state[2] += c
  state[3] += d
  state[4] += e
  state[5] += f
  state[6] += g
  state[7] += h
}

export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function createSha256() {
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const block = new Uint8Array(64)
  const words = new Uint32Array(64)
  let blockLength = 0
  let totalBytes = 0
  let finalized = false

  function update(data) {
    if (finalized) throw new Error('sha256 is finalized')
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data
    if (!(bytes instanceof Uint8Array)) throw new TypeError('update expects a Uint8Array or ArrayBuffer')
    totalBytes += bytes.length
    let offset = 0
    while (offset < bytes.length) {
      if (blockLength === 0 && bytes.length - offset >= 64) {
        compress(state, bytes, offset, words)
        offset += 64
        continue
      }
      const take = Math.min(64 - blockLength, bytes.length - offset)
      block.set(bytes.subarray(offset, offset + take), blockLength)
      blockLength += take
      offset += take
      if (blockLength === 64) {
        compress(state, block, 0, words)
        blockLength = 0
      }
    }
  }

  function digest() {
    if (finalized) throw new Error('sha256 is finalized')
    finalized = true
    const bitsLow = (totalBytes * 8) >>> 0
    const bitsHigh = Math.floor(totalBytes / 0x20000000)

    block[blockLength++] = 0x80
    if (blockLength > 56) {
      block.fill(0, blockLength)
      compress(state, block, 0, words)
      blockLength = 0
    }
    block.fill(0, blockLength, 56)
    for (let i = 0; i < 4; i++) {
      block[56 + i] = (bitsHigh >>> (24 - 8 * i)) & 0xff
      block[60 + i] = (bitsLow >>> (24 - 8 * i)) & 0xff
    }
    compress(state, block, 0, words)

    const out = new Uint8Array(32)
    for (let i = 0; i < 8; i++) {
      out[4 * i] = state[i] >>> 24
      out[4 * i + 1] = (state[i] >>> 16) & 0xff
      out[4 * i + 2] = (state[i] >>> 8) & 0xff
      out[4 * i + 3] = state[i] & 0xff
    }
    return out
  }

  return { update, digest }
}
