package dev.peerfleet.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.peerfleet.config.IceServer;
import dev.peerfleet.config.IceServers;
import dev.peerfleet.config.TurnCredentials;
import dev.peerfleet.signaling.SessionStore;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ConfigControllerTest {

  private final SessionStore sessions =
      new SessionStore(Duration.ofMinutes(5), 2, 100, Clock.systemUTC());

  @Test
  void configExposesIceServersAndSessionTtl() {
    IceServer stun = new IceServer(List.of("stun:stun.example:3478"), null, null);
    IceServers iceServers = new IceServers(List.of(stun));

    Map<String, Object> config = new ConfigController(iceServers, sessions).config();

    assertThat(config).containsEntry("sessionTtlSeconds", 300L);
    assertThat(config.get("iceServers")).isEqualTo(List.of(stun));
  }

  @Test
  void configIncludesShortLivedTurnCredentials() {
    Clock clock = Clock.fixed(Instant.parse("2026-01-01T00:00:00Z"), ZoneOffset.UTC);
    IceServer stun = new IceServer(List.of("stun:stun.example:3478"), null, null);
    IceServers iceServers = new IceServers(
        List.of(stun),
        new TurnCredentials("test-secret", Duration.ofMinutes(30), clock),
        List.of("turn:turn.example:3478"));

    Map<String, Object> config = new ConfigController(iceServers, sessions).config();

    @SuppressWarnings("unchecked")
    List<IceServer> servers = (List<IceServer>) config.get("iceServers");
    assertThat(servers).hasSize(2);
    assertThat(servers.get(0)).isEqualTo(stun);
    assertThat(servers.get(1).urls()).containsExactly("turn:turn.example:3478");
    assertThat(servers.get(1).username()).isEqualTo("1767227400:peerfleet");
    assertThat(servers.get(1).credential()).isEqualTo("SgViiaKbXLzvf2nm6MdxPXjOSZU=");
  }
}
