package dev.peerfleet.signaling;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.web.socket.WebSocketSession;

public class Session {

  public record PendingJoin(String id, WebSocketSession socket, String name) {
  }

  public record Approval(PendingJoin join, boolean accepted, List<PendingJoin> declined) {
  }

  private final String id;
  private final Instant createdAt;
  private final Set<WebSocketSession> peers = ConcurrentHashMap.newKeySet();
  private final Map<String, PendingJoin> pending = new ConcurrentHashMap<>();
  private final Object lock = new Object();
  private volatile Instant expiresAt;

  Session(String id, Instant createdAt, Instant expiresAt) {
    this.id = id;
    this.createdAt = createdAt;
    this.expiresAt = expiresAt;
  }

  public String id() {
    return id;
  }

  public Instant createdAt() {
    return createdAt;
  }

  public Instant expiresAt() {
    return expiresAt;
  }

  public Set<WebSocketSession> peers() {
    return peers;
  }

  boolean tryAddPeer(WebSocketSession peer, int maxPeers) {
    synchronized (lock) {
      if (peers.size() >= maxPeers) {
        return false;
      }
      return peers.add(peer);
    }
  }

  void removePeer(WebSocketSession peer) {
    synchronized (lock) {
      peers.remove(peer);
    }
  }

  boolean tryAddPending(PendingJoin join, int maxPeers, int maxPending) {
    synchronized (lock) {
      if (peers.size() >= maxPeers || pending.size() >= maxPending) {
        return false;
      }
      return pending.putIfAbsent(join.id(), join) == null;
    }
  }

  Optional<PendingJoin> removePending(String requestId) {
    if (requestId == null) {
      return Optional.empty();
    }
    synchronized (lock) {
      return Optional.ofNullable(pending.remove(requestId));
    }
  }

  List<PendingJoin> pendingJoins() {
    return List.copyOf(pending.values());
  }

  Approval approve(String requestId, int maxPeers) {
    synchronized (lock) {
      PendingJoin join = requestId == null ? null : pending.remove(requestId);
      if (join == null) {
        return null;
      }
      if (peers.size() >= maxPeers) {
        return new Approval(join, false, List.of());
      }
      peers.add(join.socket());
      List<PendingJoin> declined = List.copyOf(pending.values());
      pending.clear();
      return new Approval(join, true, declined);
    }
  }

  void expireAt(Instant instant) {
    this.expiresAt = instant;
  }

  boolean isExpired(Instant now) {
    return !expiresAt.isAfter(now);
  }
}
