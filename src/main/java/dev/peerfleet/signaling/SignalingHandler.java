package dev.peerfleet.signaling;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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

  public SignalingHandler(
      SessionStore sessions,
      ObjectMapper mapper,
      QrCodeService qrCodes,
      @Value("${BASE_URL:}") String baseUrl) {
    this.sessions = sessions;
    this.mapper = mapper;
    this.qrCodes = qrCodes;
    this.baseUrl = baseUrl;
  }

  @Override
  public void handleTextMessage(WebSocketSession ws, TextMessage message) {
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
    Session session = sessions.create();
    sessions.addPeer(session, ws);
    ws.getAttributes().put(SESSION_ATTRIBUTE, session.id());

    String inviteUrl = inviteBase(ws) + "/?s=" + session.id();
    ObjectNode created = mapper.createObjectNode()
        .put("type", "created")
        .put("sessionId", session.id())
        .put("inviteUrl", inviteUrl)
        .put("expiresAt", session.expiresAt().toEpochMilli());
    String qrDataUrl = qrCodes.toDataUrl(inviteUrl);
    if (qrDataUrl == null) {
      created.putNull("qrDataUrl");
    } else {
      created.put("qrDataUrl", qrDataUrl);
    }
    send(ws, created);
  }

  private void handleJoin(WebSocketSession ws, JsonNode node) {
    if (currentSession(ws).isPresent()) {
      sendError(ws, "bad-request", "Already in a session.");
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
    for (Session session : sessions.sweep()) {
      for (WebSocketSession peer : session.peers()) {
        sendError(peer, "expired", "Session expired.");
        peer.getAttributes().remove(SESSION_ATTRIBUTE);
        try {
          peer.close(CloseStatus.POLICY_VIOLATION.withReason("session expired"));
        } catch (IOException e) {
          log.debug("Failed to close expired session", e);
        }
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
    }
  }
}
