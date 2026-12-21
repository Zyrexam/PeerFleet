package dev.peerfleet.limits;

import java.net.URI;
import java.util.List;

public class OriginPolicy {

  private static final String ALLOW_ALL = "*";

  private final List<String> allowedOrigins;

  public OriginPolicy(List<String> allowedOrigins) {
    this.allowedOrigins = List.copyOf(allowedOrigins);
  }

  public boolean allows(String origin, String requestHost) {
    if (origin == null || origin.isBlank()) {
      return true;
    }
    String normalized = stripTrailingSlash(origin.trim());
    if (allowedOrigins.contains(ALLOW_ALL)) {
      return true;
    }
    if (!allowedOrigins.isEmpty()) {
      return allowedOrigins.contains(normalized);
    }
    URI uri;
    try {
      uri = URI.create(normalized);
    } catch (IllegalArgumentException e) {
      return false;
    }
    String originHost = uri.getHost();
    if (originHost == null) {
      return false;
    }
    if (isLoopback(originHost)) {
      return true;
    }
    return requestHost != null && originHost.equalsIgnoreCase(requestHost);
  }

  private static boolean isLoopback(String host) {
    return "localhost".equalsIgnoreCase(host)
        || "127.0.0.1".equals(host)
        || "::1".equals(host)
        || "[::1]".equals(host);
  }

  private static String stripTrailingSlash(String value) {
    return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
  }
}
