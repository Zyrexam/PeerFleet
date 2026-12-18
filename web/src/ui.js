export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const power = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** power
  return `${value >= 100 || power === 0 ? Math.round(value) : value.toFixed(1)} ${units[power]}`
}

export function formatRate(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 B/s'
  return `${formatBytes(bytesPerSecond)}/s`
}

export function safeFilename(name) {
  const base = String(name).split(/[\\/]/).pop() ?? ''
  const cleaned = base
    .replace(/[\u0000-\u001f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  const safe = cleaned || 'peerfleet-file'
  if (safe.length <= 120) return safe
  const dot = safe.lastIndexOf('.')
  const extension = dot > 0 && safe.length - dot <= 12 ? safe.slice(dot) : ''
  return `${safe.slice(0, 120 - extension.length)}${extension}`
}

export function toHex(buffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function announce(message) {
  const region = document.getElementById('announcer')
  if (!region) return
  region.textContent = ''
  window.setTimeout(() => {
    region.textContent = message
  }, 30)
}

export function chip(label, tone = 'neutral') {
  const className = tone === 'neutral' ? 'chip' : `chip chip--${tone}`
  return `<span class="${className}">${escapeHtml(label)}</span>`
}

export function icon(name, size = 20) {
  const paths = {
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    alert: '<path d="M12 8v5"/><path d="M12 16.5h.01"/><path d="M10.3 3.9 2.4 17.6A1.7 1.7 0 0 0 3.9 20h16.2a1.7 1.7 0 0 0 1.5-2.4L13.7 3.9a1.7 1.7 0 0 0-3.4 0Z"/>',
    upload: '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    arrow: '<path d="M4 12h15"/><path d="m14 7 5 5-5 5"/>',
  }

  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] ?? ''}</svg>`
}

export const mark = `<svg class="wordmark__mark" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 8h9"/><path d="M10.5 5.5 13 8l-2.5 2.5"/><path d="M20 16h-9"/><path d="M13.5 13.5 11 16l2.5 2.5"/></svg>`

const CODE_PATTERN = /^[A-Za-z0-9_-]{12}$/

export function parseInvite(raw) {
  const value = String(raw).trim()
  if (!value) return null

  const compact = value.replace(/\s+/g, '')
  if (CODE_PATTERN.test(compact)) return compact

  let url
  try {
    url = new URL(value, window.location.origin)
  } catch {
    return null
  }

  const code = url.searchParams.get('s')
  return code && CODE_PATTERN.test(code) ? code : null
}

export function missingCapabilities() {
  const missing = []
  if (!('RTCPeerConnection' in window)) missing.push('WebRTC data channels')
  if (!globalThis.crypto?.subtle) missing.push('Web Crypto')
  if (!('File' in window)) missing.push('File API')
  return missing
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the legacy path when the clipboard API is blocked
  }

  try {
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    field.style.position = 'fixed'
    field.style.top = '-1000px'
    document.body.append(field)
    field.select()
    const copied = document.execCommand('copy')
    field.remove()
    return copied
  } catch {
    return false
  }
}
