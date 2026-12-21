package dev.peerfleet.config;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public class TurnCredentials {

  private static final String ALGORITHM = "HmacSHA1";

  private final String secret;
  private final Duration ttl;
  private final Clock clock;

  public TurnCredentials(String secret, Duration ttl, Clock clock) {
    if (secret == null || secret.isBlank()) {
      throw new IllegalArgumentException("TURN secret must not be blank");
    }
    if (ttl == null || ttl.isZero() || ttl.isNegative()) {
      throw new IllegalArgumentException("TURN credential TTL must be positive");
    }
    this.secret = secret;
    this.ttl = ttl;
    this.clock = clock;
  }

  public IceServer issue(List<String> urls) {
    String username = clock.instant().plus(ttl).getEpochSecond() + ":peerfleet";
    return new IceServer(urls, username, sign(username));
  }

  String sign(String username) {
    try {
      Mac mac = Mac.getInstance(ALGORITHM);
      mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), ALGORITHM));
      return Base64.getEncoder().encodeToString(mac.doFinal(username.getBytes(StandardCharsets.UTF_8)));
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(ALGORITHM + " is unavailable", e);
    }
  }
}
