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
    if (currentSession(ws).isPresent()) {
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
    if (!sessions.addPeer(session, ws)) {
      sendError(ws, "full", "This session already has two devices.");
      return;
    }
    ws.getAttributes().put(SESSION_ATTRIBUTE, session.id());
    send(ws, mapper.createObjectNode()
        .put("type", "joined")
        .put("sessionId", session.id())
        .put("expiresAt", session.expiresAt().toEpochMilli()));
    broadcast(session, mapper.createObjectNode().put("type", "peer-joined"), ws);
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
    currentSession(ws).ifPresent(session -> {
      sessions.removePeer(session, ws);
      ws.getAttributes().remove(SESSION_ATTRIBUTE);
      broadcast(session, mapper.createObjectNode().put("type", "peer-left"), ws);
    });
  }

  @Override
  public void afterConnectionClosed(WebSocketSession ws, CloseStatus status) {
    connections.release(clientIp(ws));
    Optional<Session> found = currentSession(ws);
    if (found.isEmpty()) {
      return;
    }
    Session session = found.get();
    sessions.removePeer(session, ws);
    ws.getAttributes().remove(SESSION_ATTRIBUTE);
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
    }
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
