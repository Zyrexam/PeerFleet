package dev.peerfleet.signaling;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.peerfleet.limits.IpConnectionLimiter;
import dev.peerfleet.limits.IpRateLimiter;
import dev.peerfleet.limits.PeerFleetHandshakeInterceptor;
import dev.peerfleet.limits.ServerLimits;
import java.io.IOException;
import java.net.URI;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

@Component
public class SignalingHandler extends TextWebSocketHandler {

  private static final Logger log = LoggerFactory.getLogger(SignalingHandler.class);
  private static final String SESSION_ATTRIBUTE = "peerSessionId";
  private static final String PENDING_SESSION_ATTRIBUTE = "pendingSessionId";
  private static final String PENDING_REQUEST_ATTRIBUTE = "pendingRequestId";
  private static final int MAX_DEVICE_NAME = 48;

  private final SessionStore sessions;
  private final ObjectMapper mapper;
  private final QrCodeService qrCodes;
  private final String baseUrl;
  private final ServerLimits limits;
  private final IpConnectionLimiter connections;
  private final IpRateLimiter joinRateLimiter;

  public SignalingHandler(
      SessionStore sessions,
      ObjectMapper mapper,
      QrCodeService qrCodes,
      @Value("${BASE_URL:}") String baseUrl,
      ServerLimits limits,
      IpConnectionLimiter connections,
      IpRateLimiter joinRateLimiter) {
    this.sessions = sessions;
    this.mapper = mapper;
    this.qrCodes = qrCodes;
    this.baseUrl = baseUrl;
    this.limits = limits;
    this.connections = connections;
    this.joinRateLimiter = joinRateLimiter;
  }

  @Override
  public void handleTextMessage(WebSocketSession ws, TextMessage message) {
    if (message.getPayloadLength() > limits.maxMessageBytes()) {
      sendError(ws, "bad-request", "Message too large.");
      close(ws, CloseStatus.TOO_BIG_TO_PROCESS);
      return;
    }
    JsonNode node;
    try {
      node = mapper.readTree(message.getPayload());
    } catch (IOException e) {
      node = null;
    }
    if (node == null || !node.isObject() || !node.hasNonNull("type")) {
      sendError(ws, "bad-request", "Malformed message.");
      return;
    }
    switch (node.get("type").asText()) {
      case "create" -> handleCreate(ws);
      case "join" -> handleJoin(ws, node);
      case "approve" -> handleApprove(ws, node);
      case "decline" -> handleDecline(ws, node);
      case "signal" -> handleSignal(ws, node);
      case "leave" -> handleLeave(ws);
      default -> sendError(ws, "bad-request", "Unknown message type.");
    }
  }

  private void handleCreate(WebSocketSession ws) {
    if (currentSession(ws).isPresent()) {
      sendError(ws, "bad-request", "Already in a session.");
      return;
    }
    Optional<Session> created = sessions.create();
    if (created.isEmpty()) {
      sendError(ws, "full", "Server is at capacity.");
      return;
    }
    Session session = created.get();
    sessions.addPeer(session, ws);
    ws.getAttributes().put(SESSION_ATTRIBUTE, session.id());

    String inviteUrl = inviteBase(ws) + "/?s=" + session.id();
    ObjectNode createdMessage = mapper.createObjectNode()
        .put("type", "created")
        .put("sessionId", session.id())
        .put("inviteUrl", inviteUrl)
        .put("expiresAt", session.expiresAt().toEpochMilli());
    String qrDataUrl = qrCodes.toDataUrl(inviteUrl);
    if (qrDataUrl == null) {
      createdMessage.putNull("qrDataUrl");
    } else {
      createdMessage.put("qrDataUrl", qrDataUrl);
    }
    send(ws, createdMessage);
  }

  private void handleJoin(WebSocketSession ws, JsonNode node) {
    if (currentSession(ws).isPresent() || pendingSession(ws).isPresent()) {
      sendError(ws, "bad-request", "Already in a session.");
      return;
    }
    if (!joinRateLimiter.tryAcquire(clientIp(ws))) {
      sendError(ws, "bad-request", "Too many join attempts. Try again later.");
      return;
    }
    String sessionId = node.hasNonNull("sessionId") ? node.get("sessionId").asText() : null;
    Optional<Session> found = sessions.get(sessionId);
    if (found.isEmpty()) {
      sendError(ws, "not-found", "Session not found or expired.");
      return;
    }
    Session session = found.get();
    if (session.peers().size() >= sessions.maxPeers()) {
      sendError(ws, "full", "This session already has two devices.");
      return;
    }
    Session.PendingJoin join = new Session.PendingJoin(
        UUID.randomUUID().toString(), ws, deviceName(node));
    if (!sessions.addPending(session, join)) {
      if (session.peers().size() >= sessions.maxPeers()) {
        sendError(ws, "full", "This session already has two devices.");
      } else {
        sendError(ws, "busy", "Too many devices are waiting to join.");
      }
      return;
    }
    ws.getAttributes().put(PENDING_SESSION_ATTRIBUTE, session.id());
    ws.getAttributes().put(PENDING_REQUEST_ATTRIBUTE, join.id());
    send(ws, mapper.createObjectNode()
        .put("type", "join-pending")
        .put("requestId", join.id())
        .put("sessionId", session.id())
        .put("expiresAt", session.expiresAt().toEpochMilli()));
    broadcast(session, mapper.createObjectNode()
        .put("type", "join-request")
        .put("requestId", join.id())
        .put("name", join.name())
        .put("expiresAt", session.expiresAt().toEpochMilli()), null);
  }

  private void handleApprove(WebSocketSession ws, JsonNode node) {
    Optional<Session> found = currentSession(ws);
    if (found.isEmpty()) {
      sendError(ws, "bad-request", "Join a session first.");
      return;
    }
    Session session = found.get();
    Session.Approval approval = sessions.approve(session, text(node, "requestId"));
    if (approval == null) {
      sendError(ws, "bad-request", "No such pending request.");
      return;
    }
    Session.PendingJoin join = approval.join();
    clearPending(join.socket());
    if (!approval.accepted()) {
      sendError(join.socket(), "busy", "Another device was accepted first.");
      return;
    }
    join.socket().getAttributes().put(SESSION_ATTRIBUTE, session.id());
    send(join.socket(), mapper.createObjectNode()
        .put("type", "joined")
        .put("sessionId", session.id())
        .put("expiresAt", session.expiresAt().toEpochMilli()));
    for (Session.PendingJoin declined : approval.declined()) {
      clearPending(declined.socket());
      sendError(declined.socket(), "busy", "Another device was accepted first.");
    }
    broadcast(session, mapper.createObjectNode().put("type", "peer-joined"), join.socket());
  }

  private void handleDecline(WebSocketSession ws, JsonNode node) {
    Optional<Session> found = currentSession(ws);
    if (found.isEmpty()) {
      sendError(ws, "bad-request", "Join a session first.");
      return;
    }
    Session session = found.get();
    Optional<Session.PendingJoin> removed = sessions.removePending(session, text(node, "requestId"));
    if (removed.isEmpty()) {
      sendError(ws, "bad-request", "No such pending request.");
      return;
    }
    Session.PendingJoin join = removed.get();
    clearPending(join.socket());
    sendError(join.socket(), "declined", "The host declined this device.");
    broadcast(session, mapper.createObjectNode()
        .put("type", "join-cancelled")
        .put("requestId", join.id()), null);
  }

  private void handleSignal(WebSocketSession ws, JsonNode node) {
    Optional<Session> found = currentSession(ws);
    if (found.isEmpty()) {
      sendError(ws, "bad-request", "Join a session first.");
      return;
    }
    JsonNode payload = node.get("payload");
    if (payload == null || !payload.isObject()) {
      sendError(ws, "bad-request", "Invalid signal payload.");
      return;
    }
    Session session = found.get();
    sessions.touch(session);
    ObjectNode relay = mapper.createObjectNode().put("type", "signal");
    relay.set("payload", payload);
    broadcast(session, relay, ws);
  }

  private void handleLeave(WebSocketSession ws) {
    Optional<Session> found = currentSession(ws);
    if (found.isEmpty()) {
      cancelPending(ws);
      return;
    }
    Session session = found.get();
    sessions.removePeer(session, ws);
    ws.getAttributes().remove(SESSION_ATTRIBUTE);
    if (sessions.get(session.id()).isEmpty()) {
      releasePending(session, "not-found", "The session ended.");
      return;
    }
    broadcast(session, mapper.createObjectNode().put("type", "peer-left"), ws);
  }

  @Override
  public void afterConnectionClosed(WebSocketSession ws, CloseStatus status) {
    connections.release(clientIp(ws));
    Optional<Session> found = currentSession(ws);
    if (found.isEmpty()) {
      cancelPending(ws);
      return;
    }
    Session session = found.get();
    sessions.removePeer(session, ws);
    ws.getAttributes().remove(SESSION_ATTRIBUTE);
    if (sessions.get(session.id()).isEmpty()) {
      releasePending(session, "not-found", "The session ended.");
      return;
    }
    broadcast(session, mapper.createObjectNode().put("type", "peer-left"), ws);
  }

  @Scheduled(fixedDelay = 30_000)
  public void sweepExpired() {
    joinRateLimiter.purgeExpired();
    for (Session session : sessions.sweep()) {
      for (WebSocketSession peer : session.peers()) {
        sendError(peer, "expired", "Session expired.");
        peer.getAttributes().remove(SESSION_ATTRIBUTE);
        close(peer, CloseStatus.POLICY_VIOLATION.withReason("session expired"));
      }
      for (Session.PendingJoin join : session.pendingJoins()) {
        clearPending(join.socket());
        sendError(join.socket(), "expired", "Session expired.");
        close(join.socket(), CloseStatus.POLICY_VIOLATION.withReason("session expired"));
      }
    }
  }

  private Optional<String> pendingSession(WebSocketSession ws) {
    Object id = ws.getAttributes().get(PENDING_SESSION_ATTRIBUTE);
    return id instanceof String sessionId ? Optional.of(sessionId) : Optional.empty();
  }

  private void cancelPending(WebSocketSession ws) {
    Optional<String> sessionId = pendingSession(ws);
    Object requestId = ws.getAttributes().get(PENDING_REQUEST_ATTRIBUTE);
    ws.getAttributes().remove(PENDING_SESSION_ATTRIBUTE);
    ws.getAttributes().remove(PENDING_REQUEST_ATTRIBUTE);
    if (sessionId.isEmpty() || !(requestId instanceof String request)) {
      return;
    }
    sessions.get(sessionId.get()).ifPresent(session -> {
      if (sessions.removePending(session, request).isPresent()) {
        broadcast(session, mapper.createObjectNode()
            .put("type", "join-cancelled")
            .put("requestId", request), ws);
      }
    });
  }

  private void releasePending(Session session, String code, String message) {
    for (Session.PendingJoin join : session.pendingJoins()) {
      if (sessions.removePending(session, join.id()).isPresent()) {
        clearPending(join.socket());
        sendError(join.socket(), code, message);
      }
    }
  }

  private static void clearPending(WebSocketSession ws) {
    ws.getAttributes().remove(PENDING_SESSION_ATTRIBUTE);
    ws.getAttributes().remove(PENDING_REQUEST_ATTRIBUTE);
  }

  private Optional<Session> currentSession(WebSocketSession ws) {
    Object id = ws.getAttributes().get(SESSION_ATTRIBUTE);
    if (!(id instanceof String sessionId)) {
      return Optional.empty();
    }
    return sessions.get(sessionId);
  }

  private String inviteBase(WebSocketSession ws) {
    if (!baseUrl.isBlank()) {
      return baseUrl.replaceAll("/+$", "");
    }
    URI uri = ws.getUri();
    String scheme = uri != null && "wss".equals(uri.getScheme()) ? "https" : "http";
    String authority = uri != null && uri.getAuthority() != null ? uri.getAuthority() : "localhost";
    return scheme + "://" + authority;
  }

  private static String text(JsonNode node, String field) {
    return node.hasNonNull(field) ? node.get(field).asText() : null;
  }

  private static String deviceName(JsonNode node) {
    if (!node.hasNonNull("name")) {
      return "A device";
    }
    String name = node.get("name").asText()
        .replaceAll("\\p{Cntrl}", " ")
        .replaceAll("\\s+", " ")
        .trim();
    if (name.isEmpty()) {
      return "A device";
    }
    return name.length() <= MAX_DEVICE_NAME ? name : name.substring(0, MAX_DEVICE_NAME);
  }

  private void broadcast(Session session, JsonNode message, WebSocketSession except) {
    for (WebSocketSession peer : session.peers()) {
      if (except == null || !peer.getId().equals(except.getId())) {
        send(peer, message);
      }
    }
  }

  private void sendError(WebSocketSession ws, String code, String message) {
    send(ws, mapper.createObjectNode().put("type", "error").put("code", code).put("message", message));
  }

  private void send(WebSocketSession ws, JsonNode message) {
    if (!ws.isOpen()) {
      return;
    }
    try {
      String text = mapper.writeValueAsString(message);
      synchronized (ws) {
        if (ws.isOpen()) {
          ws.sendMessage(new TextMessage(text));
        }
      }
    } catch (IOException e) {
      log.warn("Failed to send signaling message", e);
    } catch (IllegalStateException e) {
      log.debug("The peer closed while a signaling message was being sent", e);
    }
  }

  private void close(WebSocketSession ws, CloseStatus status) {
    try {
      ws.close(status);
    } catch (IOException e) {
      log.debug("Failed to close WebSocket", e);
    }
  }

  private static String clientIp(WebSocketSession ws) {
    Object ip = ws.getAttributes().get(PeerFleetHandshakeInterceptor.CLIENT_IP);
    return ip instanceof String value ? value : "unknown";
  }
}
