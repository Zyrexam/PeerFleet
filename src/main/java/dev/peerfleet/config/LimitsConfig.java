package dev.peerfleet.config;

import dev.peerfleet.limits.IpConnectionLimiter;
import dev.peerfleet.limits.IpRateLimiter;
import dev.peerfleet.limits.OriginPolicy;
import dev.peerfleet.limits.PeerFleetHandshakeInterceptor;
import dev.peerfleet.limits.ServerLimits;
import java.time.Clock;
import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class LimitsConfig {

  @Bean
  ServerLimits serverLimits(
      @Value("${PEERFLEET_MAX_MESSAGE_BYTES:262144}") int maxMessageBytes,
      @Value("${PEERFLEET_MAX_SESSIONS:10000}") int maxSessions,
      @Value("${PEERFLEET_MAX_CONNECTIONS_PER_IP:20}") int maxConnectionsPerIp,
      @Value("${PEERFLEET_JOIN_RATE_PER_MIN:60}") int joinRatePerMin) {
    return new ServerLimits(maxMessageBytes, maxSessions, maxConnectionsPerIp, joinRatePerMin);
  }

  @Bean
  IpConnectionLimiter connectionLimiter(ServerLimits limits) {
    return new IpConnectionLimiter(limits.maxConnectionsPerIp());
  }

  @Bean
  IpRateLimiter joinRateLimiter(ServerLimits limits) {
    return new IpRateLimiter(limits.joinRatePerMin(), Duration.ofMinutes(1), Clock.systemUTC());
  }

  @Bean
  OriginPolicy originPolicy(@Value("${PEERFLEET_ALLOWED_ORIGINS:}") String allowedOrigins) {
    List<String> origins = Arrays.stream(allowedOrigins.split(","))
        .map(String::trim)
        .filter(origin -> !origin.isEmpty())
        .toList();
    return new OriginPolicy(origins);
  }

  @Bean
  PeerFleetHandshakeInterceptor handshakeInterceptor(OriginPolicy originPolicy,
      IpConnectionLimiter connectionLimiter) {
    return new PeerFleetHandshakeInterceptor(originPolicy, connectionLimiter);
  }
}
