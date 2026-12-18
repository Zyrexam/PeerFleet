package dev.peerfleet.config;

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
      @Value("${TURN_USERNAME:}") String turnUsername,
      @Value("${TURN_CREDENTIAL:}") String turnCredential) {
    List<IceServer> servers = new ArrayList<>();
    servers.add(new IceServer(split(stunUrl), null, null));
    if (!turnUrl.isBlank()) {
      servers.add(new IceServer(split(turnUrl), turnUsername, turnCredential));
    }
    return new IceServers(List.copyOf(servers));
  }

  private static List<String> split(String value) {
    return Arrays.stream(value.split(",")).map(String::trim).filter(part -> !part.isEmpty()).toList();
  }
}
