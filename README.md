# PeerFleet

Send files straight between browsers. PeerFleet pairs two devices with a link or
QR code and streams the file over encrypted WebRTC data channels. No install,
no account, no upload to a server.

## Quick start

You need Java 21 or newer, and Node 20 or newer with npm.

Serve the built app:

```bash
cd web
npm install
npm run build
cd ..
mvn spring-boot:run
```

Open http://localhost:3000. The browser UI is built in `web/` and served from
`web/dist/`.

To develop with live reload, run the server and the Vite dev server in two
terminals:

```bash
mvn spring-boot:run
```

```bash
cd web
npm install
npm run dev
```

Open http://localhost:5173. Vite proxies `/ws` and `/config` to port 3000.

## How it works

Two browsers exchange SDP and ICE through a small Spring WebSocket endpoint.
Then the file bytes move directly over WebRTC data channels, which are SCTP
over DTLS. A TURN relay is used only when the network blocks a direct path.

The receiver checks the byte count and the SHA-256 digest before it saves
anything. The signaling server relays session messages only. It never sees file
data, and sessions live in memory until they expire.

## Configuration

Every value has a default and can be set as an environment variable.

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | `3000` | HTTP port |
| `SERVER_ADDRESS` | all interfaces | Optional bind address |
| `BASE_URL` | request host | Public base URL used in invite links. Set it behind a TLS proxy. |
| `SESSION_TTL_SECONDS` | `600` | Session sliding TTL |
| `STUN_URL` | Google STUN | Comma-separated STUN servers |
| `TURN_URL` | – | TURN servers for relay fallback |
| `TURN_URLS` | – | Comma-separated TURN servers. Overrides `TURN_URL`. |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | – | Static TURN credentials, for local development |
| `TURN_SECRET` | – | Shared TURN secret. Enables short-lived HMAC credentials. |
| `TURN_CREDENTIAL_TTL_SECONDS` | `1800` | Lifetime of short-lived TURN credentials |
| `PEERFLEET_MAX_MESSAGE_BYTES` | `262144` | Maximum WebSocket text frame |
| `PEERFLEET_MAX_SESSIONS` | `10000` | Cap on live sessions |
| `PEERFLEET_MAX_CONNECTIONS_PER_IP` | `20` | Per-IP WebSocket connection cap |
| `PEERFLEET_JOIN_RATE_PER_MIN` | `60` | Per-IP join attempts per minute |
| `PEERFLEET_ALLOWED_ORIGINS` | same origin plus localhost | Comma-separated WebSocket `Origin` allowlist. `*` allows every origin. |

When you set `TURN_SECRET` (coturn `use-auth-secret`), `/config` hands out
time-limited TURN credentials instead of the static ones. The username is
`<expiry-epoch>:peerfleet` and the credential is
`base64(HMAC-SHA1(secret, username))`, valid for `TURN_CREDENTIAL_TTL_SECONDS`
(30 minutes by default). Without `TURN_SECRET`, the server serves
`TURN_USERNAME` and `TURN_CREDENTIAL` as they are. Use those only for local
development.

## Testing

Run the backend suite:

```bash
mvn test
```

Run the web unit tests and the browser tests:

```bash
cd web
npm test
npx playwright install chromium
npm run test:e2e
```

The browser tests need the signaling server on port 3000.

With a Maven container instead of a local toolchain:

```bash
docker run --rm -v "$PWD":/app -v peerfleet-m2:/root/.m2 \
  -w /app maven:3.9-eclipse-temurin-21 mvn test
```

CI runs the web build and tests, the backend tests and the browser tests on
every push (`.github/workflows/ci.yml`).

## Project layout

```
pom.xml                        Maven build and dependencies
src/main/java/dev/peerfleet/
  PeerFleetApplication.java    Spring Boot entry point
  config/                      WebSocket, session, limits, ICE and TURN wiring
  signaling/                   session store, WebSocket handler, QR service
  limits/                      per-IP connections and joins, origin policy
  web/                         config endpoint, security headers
src/main/resources/
  application.properties       port and defaults (env-overridable)
src/test/java/dev/peerfleet/   JUnit 5 and Spring Boot test suites
web/                           browser client (Vite)
  index.html, src/             screens, styles and ES modules
  e2e/                         Playwright browser tests
  dist/                        build output served by Spring (git-ignored)
verify/                        property model and ledger for the integrity gate
.github/                       CI workflow
```

## Stack

| Layer | Choice |
|-------|--------|
| Server | Java 21, Spring Boot 3.3 (Spring MVC + Spring WebSocket) |
| Build | Maven (`pom.xml`) |
| QR codes | ZXing (`core` + `javase`) |
| Browser client | `web/`: vanilla ES modules, Vite 8 build, no framework |
| Transport | WebRTC data channels (SCTP over DTLS), WebSocket signaling |

Chrome and Edge are tested. Firefox and Safari are best effort, and iOS Safari
most of all.

## Docs

The product design lives in [spec.md](./spec.md), and the working rules for
agents live in [AGENTS.md](./AGENTS.md).
