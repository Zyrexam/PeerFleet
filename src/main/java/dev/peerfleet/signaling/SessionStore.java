package dev.peerfleet.signaling;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.web.socket.WebSocketSession;

public class SessionStore {

  static final int MAX_PENDING_JOINS = 4;

  private final Duration ttl;
  private final int maxPeers;
  private final int maxSessions;
  private final Clock clock;
  private final SecureRandom random = new SecureRandom();
  private final Map<String, Session> sessions = new ConcurrentHashMap<>();

  public SessionStore(Duration ttl, int maxPeers, int maxSessions, Clock clock) {
    this.ttl = ttl;
    this.maxPeers = maxPeers;
    this.maxSessions = maxSessions;
    this.clock = clock;
  }

  public Optional<Session> create() {
    synchronized (sessions) {
      if (sessions.size() >= maxSessions) {
        return Optional.empty();
      }
      byte[] bytes = new byte[9];
      random.nextBytes(bytes);
      String id = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
      Instant now = clock.instant();
      Session session = new Session(id, now, now.plus(ttl));
      sessions.put(id, session);
      return Optional.of(session);
    }
  }

  public Optional<Session> get(String id) {
    if (id == null) {
      return Optional.empty();
    }
    Session session = sessions.get(id);
    if (session == null) {
      return Optional.empty();
    }
    if (session.isExpired(clock.instant())) {
      sessions.remove(id, session);
      return Optional.empty();
    }
    return Optional.of(session);
  }

  public boolean addPeer(Session session, WebSocketSession peer) {
    if (!session.tryAddPeer(peer, maxPeers)) {
      return false;
    }
    touch(session);
    return true;
  }

  public void removePeer(Session session, WebSocketSession peer) {
    session.removePeer(peer);
    if (session.peers().isEmpty()) {
      sessions.remove(session.id(), session);
    }
  }

  public boolean addPending(Session session, Session.PendingJoin join) {
    return session.tryAddPending(join, maxPeers, MAX_PENDING_JOINS);
  }

  public Optional<Session.PendingJoin> removePending(Session session, String requestId) {
    return session.removePending(requestId);
  }

  public Session.Approval approve(Session session, String requestId) {
    Session.Approval approval = session.approve(requestId, maxPeers);
    if (approval != null && approval.accepted()) {
      touch(session);
    }
    return approval;
  }

  public void touch(Session session) {
    session.expireAt(clock.instant().plus(ttl));
  }

  public List<Session> sweep() {
    Instant now = clock.instant();
    List<Session> expired = new ArrayList<>();
    for (Session session : sessions.values()) {
      if (session.isExpired(now) && sessions.remove(session.id(), session)) {
        expired.add(session);
      }
    }
    return expired;
  }

  public Duration ttl() {
    return ttl;
  }

  public int maxPeers() {
    return maxPeers;
  }
}
