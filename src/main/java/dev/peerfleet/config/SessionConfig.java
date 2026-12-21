package dev.peerfleet.config;

import dev.peerfleet.limits.ServerLimits;
import dev.peerfleet.signaling.SessionStore;
import java.time.Clock;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class SessionConfig {

  @Bean
  SessionStore sessionStore(@Value("${SESSION_TTL_SECONDS:600}") long ttlSeconds, ServerLimits limits) {
    return new SessionStore(Duration.ofSeconds(ttlSeconds), 2, limits.maxSessions(), Clock.systemUTC());
  }
}
