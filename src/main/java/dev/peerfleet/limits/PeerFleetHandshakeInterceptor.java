package dev.peerfleet.limits;

import java.net.InetSocketAddress;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

public class PeerFleetHandshakeInterceptor implements HandshakeInterceptor {

  public static final String CLIENT_IP = "peerfleet.clientIp";

  private final OriginPolicy origins;
  private final IpConnectionLimiter connections;

  public PeerFleetHandshakeInterceptor(OriginPolicy origins, IpConnectionLimiter connections) {
    this.origins = origins;
    this.connections = connections;
  }

  @Override
  public boolean beforeHandshake(ServerHttpRequest request, ServerHttpResponse response,
      WebSocketHandler wsHandler, Map<String, Object> attributes) {
    String host = request.getHeaders().getHost() == null ? null : request.getHeaders().getHost().getHostName();
    if (!origins.allows(request.getHeaders().getOrigin(), host)) {
      response.setStatusCode(HttpStatus.FORBIDDEN);
      return false;
    }
    String ip = clientIp(request);
    if (!connections.tryAcquire(ip)) {
      response.setStatusCode(HttpStatus.TOO_MANY_REQUESTS);
      return false;
    }
    attributes.put(CLIENT_IP, ip);
    return true;
  }

  @Override
  public void afterHandshake(ServerHttpRequest request, ServerHttpResponse response,
      WebSocketHandler wsHandler, Exception exception) {
    if (exception != null) {
      connections.release(clientIp(request));
    }
  }

  private static String clientIp(ServerHttpRequest request) {
    InetSocketAddress address = request.getRemoteAddress();
    if (address == null) {
      return "unknown";
    }
    return address.getAddress() != null ? address.getAddress().getHostAddress() : address.getHostString();
  }
}
