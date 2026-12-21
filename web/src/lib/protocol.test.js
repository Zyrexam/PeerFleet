import { describe, expect, it } from 'vitest'
import { PROTOCOL_VERSION, createControl } from './protocol.js'

class FakeChannel {
  constructor() {
    this.readyState = 'open'
    this.sent = []
    this.handlers = {}
  }

  addEventListener(type, handler) {
    ;(this.handlers[type] ??= []).push(handler)
  }

  fire(type, event) {
    for (const handler of this.handlers[type] ?? []) handler(event)
  }

  send(value) {
    this.sent.push(JSON.parse(value))
  }

  receive(message) {
    this.fire('message', { data: JSON.stringify(message) })
  }
}

function setup(options = {}) {
  const channel = new FakeChannel()
  const events = []
  const control = createControl({ channel, self: { name: 'Test', peerId: 'self-id' }, onEvent: (event) => events.push(event), ...options })
  control.start()
  return { channel, control, events }
}

describe('createControl', () => {
  it('sends hello with the protocol version on start', () => {
    const { channel } = setup()
    expect(channel.sent).toEqual([{ type: 'hello', v: PROTOCOL_VERSION, name: 'Test', peerId: 'self-id' }])
  })

  it('marks the protocol ready when versions match', () => {
    const { channel, control, events } = setup()
    channel.receive({ type: 'hello', v: PROTOCOL_VERSION, name: 'Other', peerId: 'remote-id' })

    expect(control.status).toBe('ready')
    expect(control.remote).toEqual({ version: PROTOCOL_VERSION, name: 'Other', peerId: 'remote-id' })
    expect(events).toEqual([{ type: 'hello', remote: control.remote }])
  })

  it('rejects an unknown protocol version with a failed hello', () => {
    const { channel, control, events } = setup()
    channel.receive({ type: 'hello', v: PROTOCOL_VERSION + 1, name: 'Old', peerId: 'x' })

    expect(control.status).toBe('unsupported')
    expect(channel.sent.at(-1)).toEqual({ type: 'failed', id: 'hello', reason: 'unsupported-version' })
    expect(events).toEqual([{ type: 'unsupported', version: PROTOCOL_VERSION + 1 }])
  })

  it('carries an offer through accept with a transfer id', () => {
    const { channel, control, events } = setup()
    const id = control.offer({ name: 'a.pdf', size: 12, type: 'application/pdf' })

    expect(id).toBeTruthy()
    expect(channel.sent.at(-1)).toEqual({ type: 'offer', id, name: 'a.pdf', size: 12, mime: 'application/pdf' })

    channel.receive({ type: 'accept', id, offset: 0 })

    expect(control.active).toEqual({ id, direction: 'outgoing', offer: { name: 'a.pdf', size: 12, mime: 'application/pdf' } })
    expect(events.at(-1)).toEqual({ type: 'accepted', id })
  })

  it('receives an offer and accepts it', () => {
    const { channel, control, events } = setup()
    channel.receive({ type: 'offer', id: 't1', name: 'b.txt', size: 4, mime: 'text/plain' })

    expect(events.at(-1)).toEqual({ type: 'offer', id: 't1', name: 'b.txt', size: 4, mime: 'text/plain' })
    expect(control.accept('t1')).toBe(true)
    expect(channel.sent.at(-1)).toEqual({ type: 'accept', id: 't1', offset: 0 })
    expect(control.active).toEqual({ id: 't1', direction: 'incoming', offer: { name: 'b.txt', size: 4, mime: 'text/plain' } })
  })

  it('declines an incoming offer', () => {
    const { channel, control } = setup()
    channel.receive({ type: 'offer', id: 't1', name: 'b.txt', size: 4 })

    expect(control.decline('t1')).toBe(true)
    expect(channel.sent.at(-1)).toEqual({ type: 'decline', id: 't1', reason: 'user-declined' })
  })

  it('lets the host keep its offer when both sides offer at once', () => {
    const { channel, control } = setup({ isHost: true })
    const id = control.offer({ name: 'host.pdf', size: 1 })
    channel.receive({ type: 'offer', id: 'theirs', name: 'guest.pdf', size: 2 })

    expect(channel.sent.at(-1)).toEqual({ type: 'decline', id: 'theirs', reason: 'busy' })
    expect(control.active).toBeNull()
  })

  it('drops the joiner offer when both sides offer at once', () => {
    const { channel, control, events } = setup({ isHost: false })
    const id = control.offer({ name: 'guest.pdf', size: 1 })
    channel.receive({ type: 'offer', id: 'theirs', name: 'host.pdf', size: 2 })

    expect(events).toContainEqual({ type: 'declined', id, reason: 'busy', remote: true })
    expect(events.at(-1)).toMatchObject({ type: 'offer', id: 'theirs' })
  })

  it('declines a second offer while a transfer is active', () => {
    const { channel, control } = setup()
    channel.receive({ type: 'offer', id: 't1', name: 'a', size: 1 })
    control.accept('t1')
    channel.receive({ type: 'offer', id: 't2', name: 'b', size: 2 })

    expect(channel.sent.at(-1)).toEqual({ type: 'decline', id: 't2', reason: 'busy' })
  })

  it('ignores malformed messages', () => {
    const { channel, control, events } = setup()
    channel.fire('message', { data: 'not json' })
    channel.receive({ type: 'nope' })
    channel.receive({ type: 'offer' })

    expect(events).toEqual([])
    expect(control.active).toBeNull()
  })

  it('relays complete and cancel for the active transfer', () => {
    const { channel, control, events } = setup()
    channel.receive({ type: 'offer', id: 't1', name: 'a', size: 2 })
    control.accept('t1')

    channel.receive({ type: 'complete', id: 't1', hash: 'abc', size: 2 })
    expect(events.at(-1)).toEqual({ type: 'complete', id: 't1', reason: null, hash: 'abc', size: 2 })

    channel.receive({ type: 'cancel', id: 't1', reason: 'stalled' })
    expect(events.at(-1)).toMatchObject({ type: 'cancel', id: 't1', reason: 'stalled' })
    expect(control.active).toBeNull()
  })

  it('ignores terminal messages for unknown transfer ids', () => {
    const { channel, events } = setup()
    channel.receive({ type: 'verified', id: 'ghost' })
    channel.receive({ type: 'cancel', id: 'ghost' })
    expect(events).toEqual([])
  })

  it('sends verified and clears the active transfer', () => {
    const { channel, control } = setup()
    channel.receive({ type: 'offer', id: 't1', name: 'a', size: 1 })
    control.accept('t1')

    expect(control.verified('t1')).toBe(true)
    expect(channel.sent.at(-1)).toEqual({ type: 'verified', id: 't1' })
    expect(control.active).toBeNull()
  })
})
