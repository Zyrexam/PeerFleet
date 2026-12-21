package dev.peerfleet.config;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class IceServerConfig {

  @Bean
  IceServers iceServers(
      @Value("${STUN_URL:stun:stun.l.google.com:19302}") String stunUrl,
      @Value("${TURN_URL:}") String turnUrl,
      @Value("${TURN_URLS:}") String turnUrls,
      @Value("${TURN_USERNAME:}") String turnUsername,
      @Value("${TURN_CREDENTIAL:}") String turnCredential,
      @Value("${TURN_SECRET:}") String turnSecret,
      @Value("${TURN_CREDENTIAL_TTL_SECONDS:1800}") long turnTtlSeconds) {
    List<IceServer> fixed = new ArrayList<>();
    fixed.add(new IceServer(split(stunUrl), null, null));
    List<String> urls = split(turnUrls.isBlank() ? turnUrl : turnUrls);
    if (turnSecret.isBlank()) {
      if (!urls.isEmpty()) {
        fixed.add(new IceServer(urls, turnUsername, turnCredential));
      }
      return new IceServers(fixed);
    }
    return new IceServers(fixed,
        new TurnCredentials(turnSecret, Duration.ofSeconds(turnTtlSeconds), Clock.systemUTC()),
        urls);
  }

  private static List<String> split(String value) {
    return Arrays.stream(value.split(",")).map(String::trim).filter(part -> !part.isEmpty()).toList();
  }
}
