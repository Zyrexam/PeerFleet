export function receiveChunk(state, length) {
  if (state.phase !== 'receiving') return state
  const received = state.received + length
  if (received > state.size) return { ...state, phase: 'failed', reason: 'size-mismatch' }
  return { ...state, received }
}

export function verifyOutcome(state) {
  if (state.phase !== 'receiving' || state.received !== state.size) {
    throw new Error('Not ready to verify')
  }
  if (state.completeSize !== state.received) return { phase: 'failed', reason: 'size-mismatch' }
  if (state.hash !== state.digest) return { phase: 'failed', reason: 'hash-mismatch' }
  return { phase: 'verified', reason: null }
}
