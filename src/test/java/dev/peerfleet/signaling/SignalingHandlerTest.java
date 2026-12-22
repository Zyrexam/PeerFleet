package dev.peerfleet.signaling;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.peerfleet.limits.IpConnectionLimiter;
import dev.peerfleet.limits.IpRateLimiter;
import dev.peerfleet.limits.PeerFleetHandshakeInterceptor;
import dev.peerfleet.limits.ServerLimits;
import dev.peerfleet.support.MutableClock;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;

class SignalingHandlerTest {

  private static final Instant NOW = Instant.parse("2026-01-01T00:00:00Z");
  private static final String IP = "10.0.0.1";

  private final ObjectMapper mapper = new ObjectMapper();
  private final QrCodeService qrCodes = new QrCodeService();
  private final MutableClock clock = new MutableClock(NOW);
  private final SessionStore sessions = new SessionStore(Duration.ofMinutes(10), 2, 100, clock);
  private final IpConnectionLimiter connections = new IpConnectionLimiter(20);
  private final IpRateLimiter joinRateLimiter = new IpRateLimiter(60, Duration.ofMinutes(1), clock);
  private final ServerLimits limits = new ServerLimits(262144, 100, 20, 60);
  private final SignalingHandler handler = handler(sessions, limits, joinRateLimiter);

  @Test
  void malformedJsonReturnsBadRequest() {
    FakeWebSocketSession ws = socket("a");

    send(ws, "{not json");

    assertError(ws, "bad-request");
  }

  @Test
  void nonObjectFrameReturnsBadRequest() {
    FakeWebSocketSession ws = socket("a");

    send(ws, "[1,2]");

    assertError(ws, "bad-request");
  }

  @Test
  void missingTypeReturnsBadRequest() {
    FakeWebSocketSession ws = socket("a");

    send(ws, "{\"payload\":{}}");

    assertError(ws, "bad-request");
  }

  @Test
  void unknownTypeReturnsBadRequest() {
    FakeWebSocketSession ws = socket("a");

    send(ws, "{\"type\":\"nope\"}");

    assertError(ws, "bad-request");
  }

  @Test
  void createReturnsSessionDetails() {
    FakeWebSocketSession ws = socket("host");

    send(ws, "{\"type\":\"create\"}");

    JsonNode message = last(ws);
    String sessionId = message.get("sessionId").asText();
    assertThat(message.get("type").asText()).isEqualTo("created");
    assertThat(sessionId).hasSize(12);
    assertThat(message.get("inviteUrl").asText()).isEqualTo("https://peerfleet.test/?s=" + sessionId);
    assertThat(message.get("qrDataUrl").asText()).startsWith("data:image/png;base64,");
    assertThat(message.get("expiresAt").asLong()).isEqualTo(NOW.plus(Duration.ofMinutes(10)).toEpochMilli());
  }

  @Test
  void inviteUrlFallsBackToRequestAuthority() {
    SignalingHandler local = new SignalingHandler(
        sessions, mapper, qrCodes, "", limits, connections, joinRateLimiter);
    FakeWebSocketSession ws = socket("host");

    send(local, ws, "{\"type\":\"create\"}");

    assertThat(last(ws).get("inviteUrl").asText()).startsWith("http://localhost:3000/?s=");
  }

  @Test
  void secondCreateOnSameSocketIsBadRequest() {
    FakeWebSocketSession ws = socket("host");
    send(ws, "{\"type\":\"create\"}");

    send(ws, "{\"type\":\"create\"}");

    assertError(ws, "bad-request");
  }

  @Test
  void joinWaitsForTheHostToApprove() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");

    String requestId = join(guest, id);

    JsonNode request = last(host);
    assertThat(request.get("type").asText()).isEqualTo("join-request");
    assertThat(request.get("requestId").asText()).isEqualTo(requestId);
    assertThat(request.get("name").asText()).isEqualTo("A device");
    assertThat(last(guest).get("type").asText()).isEqualTo("join-pending");
    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(1);

    approve(host, requestId);

    JsonNode joined = last(guest);
    assertThat(joined.get("type").asText()).isEqualTo("joined");
    assertThat(joined.get("sessionId").asText()).isEqualTo(id);
    assertThat(joined.get("expiresAt").asLong()).isEqualTo(NOW.plus(Duration.ofMinutes(10)).toEpochMilli());
    assertThat(last(host).get("type").asText()).isEqualTo("peer-joined");
    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(2);
  }

  @Test
  void joinUnknownSessionReturnsNotFound() {
    FakeWebSocketSession ws = socket("a");

    send(ws, "{\"type\":\"join\",\"sessionId\":\"missing\"}");

    assertError(ws, "not-found");
  }

  @Test
  void thirdPeerGetsFullError() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    pair(host, guest, id);
    FakeWebSocketSession third = socket("third");

    send(third, "{\"type\":\"join\",\"sessionId\":\"" + id + "\"}");

    assertError(third, "full");
    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(2);
  }

  @Test
  void secondJoinOnSameSocketIsBadRequest() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    join(guest, id);

    send(guest, "{\"type\":\"join\",\"sessionId\":\"" + id + "\"}");

    assertError(guest, "bad-request");
  }

  @Test
  void signalRelaysPayloadBetweenPeers() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    pair(host, guest, id);

    send(host, "{\"type\":\"signal\",\"payload\":{\"kind\":\"offer\",\"sdp\":\"v=0\"}}");
    JsonNode relayed = last(guest);
    assertThat(relayed.get("type").asText()).isEqualTo("signal");
    assertThat(relayed.get("payload").get("kind").asText()).isEqualTo("offer");
    assertThat(relayed.get("payload").get("sdp").asText()).isEqualTo("v=0");

    send(guest, "{\"type\":\"signal\",\"payload\":{\"kind\":\"answer\"}}");
    assertThat(last(host).get("payload").get("kind").asText()).isEqualTo("answer");
  }

  @Test
  void signalWithoutSessionIsBadRequest() {
    FakeWebSocketSession ws = socket("a");

    send(ws, "{\"type\":\"signal\",\"payload\":{}}");

    assertError(ws, "bad-request");
  }

  @Test
  void signalWithoutObjectPayloadIsBadRequest() {
    FakeWebSocketSession ws = socket("a");
    createSession(ws);

    send(ws, "{\"type\":\"signal\",\"payload\":\"nope\"}");

    assertError(ws, "bad-request");
  }

  @Test
  void leaveNotifiesPeerAndFreesSlot() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    pair(host, guest, id);

    send(guest, "{\"type\":\"leave\"}");

    assertThat(last(host).get("type").asText()).isEqualTo("peer-left");
    assertThat(guest.getAttributes()).containsOnlyKeys(PeerFleetHandshakeInterceptor.CLIENT_IP);
    FakeWebSocketSession third = socket("third");
    join(third, id);
    assertThat(last(host).get("type").asText()).isEqualTo("join-request");
  }

  @Test
  void disconnectNotifiesPeer() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    pair(host, guest, id);

    handler.afterConnectionClosed(guest, CloseStatus.NORMAL);

    assertThat(last(host).get("type").asText()).isEqualTo("peer-left");
    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(1);
  }

  @Test
  void disconnectSurvivesAPeerThatCannotBeSentTo() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    pair(host, guest, id);
    host.failSends();

    handler.afterConnectionClosed(guest, CloseStatus.NORMAL);

    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(1);
  }

  @Test
  void expiredSessionSendsErrorAndClosesSocket() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    clock.advance(Duration.ofMinutes(11));

    handler.sweepExpired();

    JsonNode message = last(host);
    assertThat(message.get("type").asText()).isEqualTo("error");
    assertThat(message.get("code").asText()).isEqualTo("expired");
    assertThat(host.closeStatus().getCode()).isEqualTo(1008);
    assertThat(sessions.get(id)).isEmpty();
  }

  @Test
  void oversizedMessageIsRejectedAndSocketClosed() {
    SignalingHandler limited = handler(sessions, new ServerLimits(8, 100, 20, 60), joinRateLimiter);
    FakeWebSocketSession ws = socket("a");

    send(limited, ws, "{\"type\":\"create\"}");

    assertError(ws, "bad-request");
    assertThat(ws.closeStatus()).isEqualTo(CloseStatus.TOO_BIG_TO_PROCESS);
  }

  @Test
  void joinRateLimitBlocksExcessAttempts() {
    IpRateLimiter onePerMinute = new IpRateLimiter(1, Duration.ofMinutes(1), clock);
    SignalingHandler limited = handler(sessions, limits, onePerMinute);
    FakeWebSocketSession ws = socket("a");

    send(limited, ws, "{\"type\":\"join\",\"sessionId\":\"missing\"}");
    assertError(ws, "not-found");
    send(limited, ws, "{\"type\":\"join\",\"sessionId\":\"missing\"}");
    assertError(ws, "bad-request");
  }

  @Test
  void createFailsWhenSessionCapIsReached() {
    SessionStore capped = new SessionStore(Duration.ofMinutes(10), 2, 1, clock);
    SignalingHandler limited = new SignalingHandler(
        capped, mapper, qrCodes, "https://peerfleet.test", limits, connections, joinRateLimiter);
    FakeWebSocketSession first = socket("first");
    FakeWebSocketSession second = socket("second");

    send(limited, first, "{\"type\":\"create\"}");
    send(limited, second, "{\"type\":\"create\"}");

    assertThat(last(first).get("type").asText()).isEqualTo("created");
    assertError(second, "full");
  }

  @Test
  void pendingDeviceCannotSignal() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    join(guest, id);

    send(guest, "{\"type\":\"signal\",\"payload\":{}}");

    assertError(guest, "bad-request");
  }

  @Test
  void approveUnknownRequestIsBadRequest() {
    FakeWebSocketSession host = socket("host");
    createSession(host);

    approve(host, "missing");

    assertError(host, "bad-request");
  }

  @Test
  void nonPeerCannotApprove() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    String requestId = join(guest, id);
    FakeWebSocketSession stranger = socket("stranger");

    approve(stranger, requestId);

    assertError(stranger, "bad-request");
    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(1);
  }

  @Test
  void declineTurnsThePendingDeviceAway() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    String requestId = join(guest, id);

    send(host, "{\"type\":\"decline\",\"requestId\":\"" + requestId + "\"}");

    assertError(guest, "declined");
    assertThat(last(host).get("type").asText()).isEqualTo("join-cancelled");
    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(1);
    assertThat(sessions.get(id).orElseThrow().pendingJoins()).isEmpty();
  }

  @Test
  void pendingDisconnectNotifiesHost() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    join(guest, id);

    handler.afterConnectionClosed(guest, CloseStatus.NORMAL);

    assertThat(last(host).get("type").asText()).isEqualTo("join-cancelled");
    assertThat(sessions.get(id).orElseThrow().pendingJoins()).isEmpty();
  }

  @Test
  void hostDisconnectEndsPendingJoin() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    join(guest, id);

    handler.afterConnectionClosed(host, CloseStatus.NORMAL);

    assertError(guest, "not-found");
    assertThat(sessions.get(id)).isEmpty();
  }

  @Test
  void hostLeaveEndsPendingJoin() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    join(guest, id);

    send(host, "{\"type\":\"leave\"}");

    assertError(guest, "not-found");
    assertThat(sessions.get(id)).isEmpty();
  }

  @Test
  void pendingRequestsAreCapped() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    for (int i = 0; i < SessionStore.MAX_PENDING_JOINS; i++) {
      join(socket("guest-" + i), id);
    }
    FakeWebSocketSession extra = socket("extra");

    send(extra, "{\"type\":\"join\",\"sessionId\":\"" + id + "\"}");

    assertError(extra, "busy");
  }

  @Test
  void approveDeclinesOtherPendingDevices() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession first = socket("first");
    FakeWebSocketSession second = socket("second");
    String firstRequest = join(first, id);
    join(second, id);

    approve(host, firstRequest);

    assertThat(last(first).get("type").asText()).isEqualTo("joined");
    assertError(second, "busy");
    assertThat(sessions.get(id).orElseThrow().peers()).hasSize(2);
  }

  @Test
  void expiredSessionClosesPendingDevice() {
    FakeWebSocketSession host = socket("host");
    String id = createSession(host);
    FakeWebSocketSession guest = socket("guest");
    join(guest, id);
    clock.advance(Duration.ofMinutes(11));

    handler.sweepExpired();

    assertError(guest, "expired");
    assertThat(guest.closeStatus().getCode()).isEqualTo(1008);
  }

  private SignalingHandler handler(SessionStore store, ServerLimits serverLimits, IpRateLimiter rateLimiter) {
    return new SignalingHandler(
        store, mapper, qrCodes, "https://peerfleet.test", serverLimits, connections, rateLimiter);
  }

  private FakeWebSocketSession socket(String id) {
    FakeWebSocketSession ws = new FakeWebSocketSession(id);
    ws.getAttributes().put(PeerFleetHandshakeInterceptor.CLIENT_IP, IP);
    return ws;
  }

  private String createSession(FakeWebSocketSession ws) {
    send(ws, "{\"type\":\"create\"}");
    return last(ws).get("sessionId").asText();
  }

  private String join(FakeWebSocketSession guest, String sessionId) {
    send(guest, "{\"type\":\"join\",\"sessionId\":\"" + sessionId + "\"}");
    JsonNode pending = last(guest);
    assertThat(pending.get("type").asText()).isEqualTo("join-pending");
    return pending.get("requestId").asText();
  }

  private void approve(FakeWebSocketSession host, String requestId) {
    send(host, "{\"type\":\"approve\",\"requestId\":\"" + requestId + "\"}");
  }

  private void pair(FakeWebSocketSession host, FakeWebSocketSession guest, String sessionId) {
    String requestId = join(guest, sessionId);
    assertThat(last(host).get("type").asText()).isEqualTo("join-request");
    approve(host, requestId);
    assertThat(last(guest).get("type").asText()).isEqualTo("joined");
  }

  private void send(FakeWebSocketSession ws, String json) {
    send(handler, ws, json);
  }

  private void send(SignalingHandler target, FakeWebSocketSession ws, String json) {
    target.handleTextMessage(ws, new TextMessage(json));
  }

  private JsonNode last(FakeWebSocketSession ws) {
    List<String> sent = ws.sentPayloads();
    try {
      return mapper.readTree(sent.get(sent.size() - 1));
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private void assertError(FakeWebSocketSession ws, String code) {
    JsonNode message = last(ws);
    assertThat(message.get("type").asText()).isEqualTo("error");
    assertThat(message.get("code").asText()).isEqualTo(code);
    assertThat(message.get("message").asText()).isNotBlank();
  }
}
