# PeerFleet

Send files straight between browsers. PeerFleet pairs two devices with a link or
QR code and streams the file over encrypted WebRTC data channels. No install,
no account, no upload to a server.

The product design lives in [spec.md](./spec.md); the working rules for agents
live in [AGENTS.md](./AGENTS.md).

## Stack

| Layer | Choice |
|-------|--------|
| Server | Java 21, Spring Boot 3.3 (Spring MVC + Spring WebSocket) |
| Build | Maven (`pom.xml`) |
| QR codes | ZXing (`core` + `javase`) |
| Browser client | `web/`: vanilla ES modules, Vite 8 build, no framework |
| Transport | WebRTC data channels (SCTP over DTLS), WebSocket signaling |

## Scaffold

```
pom.xml                        Maven build and dependencies
src/main/java/dev/peerfleet/
  PeerFleetApplication.java    Spring Boot entry point
  config/                      WebSocket, session and ICE-server wiring
  signaling/                   session store, WebSocket handler, QR service
  web/                         config endpoint, security headers
src/main/resources/
  application.properties       port and defaults (env-overridable)
web/                           browser client (Vite)
  index.html, src/             screens, styles and ES modules
  dist/                        build output served by Spring (git-ignored)
src/test/java/dev/peerfleet/   JUnit 5 + Spring Boot test suites (planned)
```

The browser UI is built in `web/` and served from `web/dist/`; Spring no longer
keeps its own copy.

## Commands

```bash
mvn spring-boot:run             # run the server (default port 3000)
mvn test                       # unit and integration tests
mvn package                    # build the executable jar
java -jar target/peerfleet-0.1.0.jar
```

Build the UI first so the server has something to serve:

```bash
cd web
npm install
npm run dev                    # Vite dev server
npm run build                  # writes web/dist, served by the Spring server
```

With a Maven container instead of a local toolchain:

```bash
docker run --rm -v "$PWD":/app -v peerfleet-m2:/root/.m2 \
  -w /app maven:3.9-eclipse-temurin-21 mvn test
```

## Configuration

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | `3000` | HTTP port |
| `SERVER_ADDRESS` | all interfaces | Optional bind address |
| `BASE_URL` | request host | Public base URL used in invite links (set it behind a TLS proxy) |
| `SESSION_TTL_SECONDS` | `600` | Session sliding TTL |
| `STUN_URL` | Google STUN | STUN server(s), comma-separated |
| `TURN_URL` | – | TURN server(s) for relay fallback |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | – | TURN credentials |

## Architecture in one line

Two browsers exchange SDP/ICE through a small Spring WebSocket endpoint, then
move file bytes directly over WebRTC data channels, with a TURN relay only when
the network blocks a direct path. The receiver verifies size and SHA-256 before
offering the download.
