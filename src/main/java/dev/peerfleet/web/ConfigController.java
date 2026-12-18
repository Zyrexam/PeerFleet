package dev.peerfleet.web;

import dev.peerfleet.config.IceServers;
import dev.peerfleet.signaling.SessionStore;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class ConfigController {

  private final IceServers iceServers;
  private final SessionStore sessions;

  public ConfigController(IceServers iceServers, SessionStore sessions) {
    this.iceServers = iceServers;
    this.sessions = sessions;
  }

  @GetMapping("/config")
  public Map<String, Object> config() {
    return Map.of(
        "iceServers", iceServers.servers(),
        "sessionTtlSeconds", sessions.ttl().toSeconds());
  }
}
