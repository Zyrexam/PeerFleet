package dev.peerfleet.signaling;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.security.Principal;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.springframework.http.HttpHeaders;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketExtension;
import org.springframework.web.socket.WebSocketMessage;
import org.springframework.web.socket.WebSocketSession;

class FakeWebSocketSession implements WebSocketSession {

  private final String id;
  private final URI uri;
  private final Map<String, Object> attributes = new ConcurrentHashMap<>();
  private final List<TextMessage> sent = new CopyOnWriteArrayList<>();
  private volatile boolean open = true;
  private volatile boolean sendFails;
  private volatile CloseStatus closeStatus;

  FakeWebSocketSession(String id) {
    this(id, URI.create("ws://localhost:3000/ws"));
  }

  FakeWebSocketSession(String id, URI uri) {
    this.id = id;
    this.uri = uri;
  }

  List<String> sentPayloads() {
    return sent.stream().map(TextMessage::getPayload).toList();
  }

  CloseStatus closeStatus() {
    return closeStatus;
  }

  void failSends() {
    this.sendFails = true;
  }

  @Override
  public String getId() {
    return id;
  }

  @Override
  public URI getUri() {
    return uri;
  }

  @Override
  public HttpHeaders getHandshakeHeaders() {
    return new HttpHeaders();
  }

  @Override
  public Map<String, Object> getAttributes() {
    return attributes;
  }

  @Override
  public Principal getPrincipal() {
    return null;
  }

  @Override
  public InetSocketAddress getLocalAddress() {
    return null;
  }

  @Override
  public InetSocketAddress getRemoteAddress() {
    return null;
  }

  @Override
  public String getAcceptedProtocol() {
    return null;
  }

  @Override
  public void setTextMessageSizeLimit(int messageSizeLimit) {
  }

  @Override
  public int getTextMessageSizeLimit() {
    return 262144;
  }

  @Override
  public void setBinaryMessageSizeLimit(int messageSizeLimit) {
  }

  @Override
  public int getBinaryMessageSizeLimit() {
    return 262144;
  }

  @Override
  public List<WebSocketExtension> getExtensions() {
    return List.of();
  }

  @Override
  public boolean isOpen() {
    return open;
  }

  @Override
  public void sendMessage(WebSocketMessage<?> message) throws IOException {
    if (sendFails) {
      throw new IllegalStateException("Deflater has been closed");
    }
    if (!open) {
      throw new IOException("session closed");
    }
    if (message instanceof TextMessage text) {
      sent.add(text);
    }
  }

  @Override
  public void close() {
    close(CloseStatus.NORMAL);
  }

  @Override
  public void close(CloseStatus status) {
    this.closeStatus = status;
    this.open = false;
  }
}
