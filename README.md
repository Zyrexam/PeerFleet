# PeerFleet

Send files straight between browsers.

PeerFleet pairs two devices with a link or QR code and streams the file over an
encrypted WebRTC data channel. The signaling server helps the browsers find
each other and never carries file bytes. Nothing is uploaded, installed or
stored.

- **Admission, not just a link.** The host accepts each device that asks to
  join. A leaked invite cannot put a stranger in the room.
- **Verified, not assumed.** The receiver checks the byte count and the
  SHA-256 digest before it reports success.
- **Short-lived by design.** Sessions live in memory, hold two peers, and
  expire after ten minutes of inactivity.
- **Direct first.** ICE prefers a peer-to-peer path. An encrypted TURN relay is
  used only when the network blocks it.
- **Built for large files.** Adaptive 64 to 256 KiB chunks, `bufferedAmount`
  backpressure, incremental hashing in a worker, and streaming save where the
  browser allows it.

## Quick start

You need Java 21 or newer, and Node 20 or newer with npm.

```bash
cd web
npm install
npm run build
cd ..
mvn spring-boot:run
```

Open http://localhost:3000.

For live reload, run the server and the Vite dev server in two terminals:

```bash
mvn spring-boot:run
```

```bash
cd web
npm install
npm run dev
```

Open http://localhost:5173. Vite proxies `/ws` and `/config` to port 3000.

## Architecture

```mermaid
flowchart LR
  A["Browser A<br/>web/ (Vite)"] <-->|"WebSocket /ws (JSON)"| S["Spring Boot<br/>signaling server<br/>serves web/dist<br/>relays SDP and ICE<br/>in-memory sessions<br/>ZXing QR codes<br/>/config"]
  A <-->|"WebRTC data channels"| B["Browser B<br/>web/ (Vite)"]
  A -. "relay fallback" .-> T["TURN relay<br/>encrypted forwarding only<br/>no storage, no plaintext"]
  B -. "relay fallback" .-> T
```

The server is Java 21 on Spring Boot 3.3 with Spring WebSocket. The client is
vanilla ES modules built by Vite 8. There is no database and no file storage.

## Pairing and admission

```mermaid
sequenceDiagram
  participant H as Host browser
  participant S as Signaling server
  participant G as Joining device
  H->>S: create
  S-->>H: created (sessionId, inviteUrl, QR)
  G->>S: join (sessionId, device label)
  S-->>G: join-pending
  S-->>H: join-request
  alt host accepts
    H->>S: approve (requestId)
    S-->>G: joined
    S-->>H: peer-joined
    H->>G: WebRTC offer (relayed)
    G->>H: answer and ICE candidates (relayed)
  else host declines
    H->>S: decline (requestId)
    S-->>G: error declined
  end
```

A `join` never adds a peer. It creates a pending request, and the host accepts
or declines it from the session screen. Pending devices get no signaling and
take no peer slot. A session accepts at most four pending requests, so a
leaked invite cannot pile up unbounded sockets or approval cards. Only the
existing peer can approve, and accepting one request declines the rest with
`busy`.

Invite URLs are `<base>/?s=<sessionId>`. A session ID is 9 random bytes,
base64url, 12 characters. Knowing it is the only capability needed to
*request* a join.

## Transfer and integrity

```mermaid
sequenceDiagram
  participant Sender
  participant Receiver
  Sender->>Receiver: offer (name, size, mime)
  Receiver->>Sender: accept (offset 0)
  loop bounded binary chunks
    Sender->>Receiver: chunk
  end
  Sender->>Receiver: complete (SHA-256, size)
  Receiver->>Receiver: compare size and digest
  Receiver->>Sender: verified or failed (reason)
```

- No file bytes move before the receiver accepts the offer.
- The sender reads in chunks sized to the SCTP maximum message size, clamped
  to 16 KiB to 256 KiB, with a 64 KiB default. It pauses above 4 MiB of
  `bufferedAmount` and resumes below 1 MiB.
- Both sides hash incrementally in a Web Worker while the bytes move.
- The receiver counts exactly the offered size and compares the digest. Extra
  bytes fail the transfer.
- Success appears only when both match. Every failure path discards the
  partial file.
- If the browser has the File System Access API, the receiver streams chunks
  into a user-picked file. Otherwise it assembles a Blob, warns before very
  large files, and offers a download.
- One transfer at a time. If both peers offer at once, the host's offer wins
  and the other side gets `busy`.

## Signaling protocol

The WebSocket at `/ws` carries JSON text frames with a `type` field, up to
256 KiB each.

| Direction | Messages |
|---|---|
| Client to server | `create`, `join` (`sessionId`, `name`), `approve` (`requestId`), `decline` (`requestId`), `signal` (`payload`), `leave` |
| Server to client | `created`, `join-pending`, `join-request`, `joined`, `peer-joined`, `join-cancelled`, `signal`, `peer-left`, `error` (`code`, `message`) |

Error codes are stable: `not-found`, `full`, `expired`, `bad-request`,
`declined`, `busy`. On expiry the server sends `error expired` and closes the
socket with code 1008. The server checks message shape and size only. It never
parses or logs SDP contents.

## Session lifecycle

```mermaid
stateDiagram-v2
  [*] --> Waiting: create
  Waiting --> Pending: join (no slot taken)
  Pending --> Paired: approve
  Pending --> Waiting: decline or close
  Paired --> Waiting: leave or disconnect
  Waiting --> Destroyed: last peer leaves
  Pending --> Destroyed: last peer leaves
  Paired --> Destroyed: last peer leaves
  Waiting --> Expired: TTL elapsed
  Pending --> Expired: TTL elapsed
  Paired --> Expired: TTL elapsed
  Expired --> Destroyed
  Destroyed --> [*]
```

The TTL is sliding and refreshes on create, join acceptance, and signal. When
both peers leave, the session is destroyed immediately. Expired sessions are
swept every 30 seconds.

Invariants:

1. A session never holds more than two peers, even under simultaneous joins.
2. A socket is a peer or pending, never both.
3. Two simultaneous approvals can fill at most one slot.
4. An expired session is unreachable, whether or not the sweep has run yet.

## Benchmarks

These were measured on one machine. They describe this environment, not a
network.

Environment: Windows 11 Home, AMD Ryzen 7 5800H, 15.4 GB RAM, Java 26.0.1
runtime (source level 21), Spring Boot 3.3.5, Node 24.19.0, Chromium
161.0.8219.4 driven headless by Playwright. The server and both browser
contexts ran on the same host over loopback.

### Transfer speed

Median of 3 runs per size, 2 runs at 25 MiB and above. Time runs from the
receiver pressing Accept to the receiver showing *Transfer complete*.

| File | Transfer | Throughput | Pairing | Receiver JS heap |
|---|---:|---:|---:|---:|
| 1 KiB | 104 ms | 0.01 MiB/s | 278 ms | 9.5 MiB |
| 64 KiB | 109 ms | 0.57 MiB/s | 216 ms | 9.5 MiB |
| 1 MiB | 211 ms | 4.73 MiB/s | 216 ms | 9.5 MiB |
| 5 MiB | 2367 ms | 2.11 MiB/s | 221 ms | 9.5 MiB |
| 25 MiB | 3982 ms | 6.28 MiB/s | 213 ms | 29.8 MiB |
| 100 MiB | 11087 ms | 9.02 MiB/s | 214 ms | 104 MiB |

Files up to 1 MiB are dominated by fixed costs, so their MiB/s is low. A
startup stall of roughly two seconds in this headless setup still weighs on
the 5 MiB row. The 100 MiB transfer runs at 9 MiB/s end to end, including
verification. With hashing disabled in the same setup, a 25 MiB transfer moved
at 6.8 MiB/s against 6.3 to 6.5 MiB/s with hashing on, so the data channel, not
hashing, is the limit here. Real network throughput will differ, in both
directions.

### Signaling load

200 WebSocket clients forming 100 sessions, with the per-IP caps raised for
the test. Latency is p50 unless stated.

| Metric | 1 session | 100 concurrent sessions |
|---|---:|---:|
| Pairing (create, join, approve, paired) | 20.5 ms | 538 ms (p95 544 ms) |
| Signal relay round trip | 1.85 ms | 44 ms (p95 48 ms) |
| WebSocket handshakes | 137 ms for 2 | 607 ms for 200 (330/s) |

For the 100-session run, the JVM working set was 131 MiB before any client,
398 MiB after 100 pairs, and 377 MiB after every client left. That is the whole
process, not heap, and it grows with JIT and GC as well as sessions. Latency
rises under 100 simultaneous pairings because they share one server and one
Node client process. A single session stays under 2 ms per relay.

### Hash, bundle and startup

| Measurement | Result |
|---|---:|
| SHA-256 in `web/src/lib/sha256.js`, 64 MiB | 58.0 MiB/s |
| Node native SHA-256, same data | 903.9 MiB/s |
| App JS | 66.21 kB (21.02 kB gzip) |
| App CSS | 22.79 kB (5.43 kB gzip) |
| Hash worker JS | 2.64 kB |
| Server startup | about 3.3 s |

The worker keeps hashing off the UI thread. On a very fast link the JS hasher
is the ceiling; the data channel was the ceiling here.

### Reproduce

Start the server, then:

```bash
cd web
node bench/transfer.bench.mjs    # transfers, 1 KiB to 100 MiB
node bench/hash.bench.mjs        # SHA-256 against Node crypto
node bench/signaling.bench.mjs   # load; needs a server on port 3100
```

The transfer benchmark uses the built app at `http://localhost:3000`
(`BENCH_BASE` changes that). The signaling benchmark expects
`http://localhost:3100` with raised caps (`BENCH_PORT`, `BENCH_CLIENTS`):

```bash
PORT=3100 PEERFLEET_MAX_CONNECTIONS_PER_IP=5000 PEERFLEET_JOIN_RATE_PER_MIN=100000 mvn spring-boot:run
```

## Configuration

Every value has a default and can be set as an environment variable.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `SERVER_ADDRESS` | all interfaces | Optional bind address |
| `BASE_URL` | request authority | Public base URL used in invite links. Set it behind a TLS proxy |
| `SESSION_TTL_SECONDS` | `600` | Session sliding TTL |
| `STUN_URL` | `stun:stun.l.google.com:19302` | Comma-separated STUN servers |
| `TURN_URL` | none | TURN servers for relay fallback |
| `TURN_URLS` | none | Comma-separated TURN servers. Overrides `TURN_URL` |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | none | Static TURN credentials, for local development |
| `TURN_SECRET` | none | Shared TURN secret. Enables short-lived HMAC credentials |
| `TURN_CREDENTIAL_TTL_SECONDS` | `1800` | Lifetime of short-lived TURN credentials |
| `PEERFLEET_MAX_MESSAGE_BYTES` | `262144` | Maximum WebSocket text frame |
| `PEERFLEET_MAX_SESSIONS` | `10000` | Cap on live sessions |
| `PEERFLEET_MAX_CONNECTIONS_PER_IP` | `20` | Per-IP WebSocket connection cap |
| `PEERFLEET_JOIN_RATE_PER_MIN` | `60` | Per-IP join attempts per minute |
| `PEERFLEET_ALLOWED_ORIGINS` | same origin plus localhost | Comma-separated WebSocket `Origin` allowlist. `*` allows every origin |

When `TURN_SECRET` is set (coturn `use-auth-secret`), `/config` hands out
time-limited TURN credentials: username `<expiry-epoch>:peerfleet`, credential
`base64(HMAC-SHA1(secret, username))`. Without it, the server serves
`TURN_USERNAME` and `TURN_CREDENTIAL` as they are. Use those only for local
development.

## Security

- Same-origin WebSocket check by default, with an optional allowlist.
- CSP, `X-Content-Type-Options`, `Referrer-Policy` and `X-Frame-Options` on
  static responses. The CSP forbids inline scripts and frames. Add HSTS at the
  TLS proxy.
- File bytes travel only on the DTLS-encrypted WebRTC data channel.
- Session IDs are short-lived bearer capabilities. The host's approval is the
  admission gate.
- Received file names are escaped in the UI and sanitized before saving.
- Server logs never contain SDP, ICE, file names, hashes or session content.

The invite link is a bearer capability until the host accepts the device, and
the device label on the approval card is self-declared and spoofable. The
receiver trusts the sender's digest: it proves integrity in transit, not sender
identity. A malicious signaling server could substitute SDP and DTLS
fingerprints, because there is no out-of-band authentication. TURN operators
and network observers see ciphertext and metadata, not content. See `spec.md`
§14 for the full threat model.

## Testing

```bash
mvn test

cd web
npm test
npx playwright install chromium
npm run test:e2e
```

The browser tests need the signaling server on port 3000.

| Suite | Tool | Count | Covers |
|---|---|---:|---|
| Backend | JUnit 5 + Spring Boot test | 73 | Session store (TTL, sweep, peer cap under concurrent joins, pending approvals), signaling handler, QR, `/config`, security headers, TURN credentials |
| Web units | Vitest | 172 | SHA-256 against Node crypto, protocol messages, sender chunking and backpressure, receiver rules, transfer state machine, UI helpers |
| Browser | Playwright, Chromium | 22 | Host approval, decline, 5 MiB round trip with SHA-256 match, tamper rejection, cancel, third peer, streaming save, axe on every screen, screenshots at 360/768/1440 |
| Property model | `verify/check.mjs` | 132 states, 272 transitions | Receive-and-verify rules: size and digest agreement, failure reasons, no verified file without a match |

CI runs the web build and tests, the backend tests and the browser tests on
every push.

## Known limits

- The TURN relay path is not verified here: no TURN server runs in this
  environment, so only direct connections are tested.
- Mobile browsers are not tested against a desktop browser. Chrome and Edge
  are the tested engines.
- Benchmarks are loopback numbers from headless Chromium, not a prediction of
  Wi-Fi or internet speed.
- No resume, no multi-file queue, no group transfer. `spec.md` §26 lists these
  as future work.
