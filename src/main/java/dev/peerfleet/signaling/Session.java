package dev.peerfleet.signaling;

import java.time.Instant;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.web.socket.WebSocketSession;

public class Session {

  private final String id;
  private final Instant createdAt;
  private final Set<WebSocketSession> peers = ConcurrentHashMap.newKeySet();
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
    synchronized (peers) {
      if (peers.size() >= maxPeers) {
        return false;
      }
      return peers.add(peer);
    }
  }

  void expireAt(Instant instant) {
    this.expiresAt = instant;
  }

  boolean isExpired(Instant now) {
    return !expiresAt.isAfter(now);
  }
}
