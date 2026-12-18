import { beforeAll, describe, expect, it } from 'vitest'
import {
  escapeHtml,
  formatBytes,
  formatRate,
  parseInvite,
  safeFilename,
  toHex,
} from './ui.js'

beforeAll(() => {
  globalThis.window = { location: { origin: 'http://localhost:5173' } }
})

describe('parseInvite', () => {
  it('accepts a bare twelve-character code', () => {
    expect(parseInvite('7KQ2M4X9P1A6')).toBe('7KQ2M4X9P1A6')
  })

  it('keeps case and base64url symbols', () => {
    expect(parseInvite('aB3_-xY9Qw2Z')).toBe('aB3_-xY9Qw2Z')
  })

  it('accepts an invite link', () => {
    expect(parseInvite('http://localhost:5173/?s=7KQ2M4X9P1A6')).toBe('7KQ2M4X9P1A6')
  })

  it('ignores whitespace inside a pasted code', () => {
    expect(parseInvite(' 7KQ2 M4X9 P1A6 ')).toBe('7KQ2M4X9P1A6')
  })

  it('rejects junk', () => {
    expect(parseInvite('not an invite')).toBeNull()
  })

  it('rejects a link without a code', () => {
    expect(parseInvite('http://localhost:5173/')).toBeNull()
  })
})

describe('safeFilename', () => {
  it('drops path separators', () => {
    expect(safeFilename('..\\evil/name.txt')).toBe('name.txt')
  })

  it('drops control and reserved characters', () => {
    expect(safeFilename('a\u0000b<>:"|?*.txt')).toBe('ab.txt')
  })

  it('strips trailing dots and spaces', () => {
    expect(safeFilename('report. ')).toBe('report')
  })

  it('falls back when nothing is left', () => {
    expect(safeFilename('...')).toBe('peerfleet-file')
  })

  it('caps the length and keeps the extension', () => {
    const name = safeFilename(`${'x'.repeat(300)}.pdf`)
    expect(name.length).toBeLessThanOrEqual(120)
    expect(name.endsWith('.pdf')).toBe(true)
  })
})

describe('formatBytes', () => {
  it('formats zero', () => {
    expect(formatBytes(0)).toBe('0 B')
  })

  it('formats plain bytes', () => {
    expect(formatBytes(512)).toBe('512 B')
  })

  it('formats megabytes with one decimal', () => {
    expect(formatBytes(4404019)).toBe('4.2 MB')
  })
})

describe('formatRate', () => {
  it('formats a rate', () => {
    expect(formatRate(1048576)).toBe('1.0 MB/s')
  })

  it('formats zero', () => {
    expect(formatRate(0)).toBe('0 B/s')
  })
})

describe('toHex', () => {
  it('pads each byte', () => {
    expect(toHex(new Uint8Array([0, 15, 255]).buffer)).toBe('000fff')
  })
})

describe('escapeHtml', () => {
  it('escapes markup characters', () => {
    expect(escapeHtml('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;')
  })
})
