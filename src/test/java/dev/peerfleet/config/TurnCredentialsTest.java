package dev.peerfleet.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.Test;

class TurnCredentialsTest {

  private static final Instant NOW = Instant.parse("2026-01-01T00:00:00Z");
  private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

  @Test
  void issuesExpiryBasedUsernameAndHmacCredential() {
    TurnCredentials credentials = new TurnCredentials("test-secret", Duration.ofMinutes(30), CLOCK);

    IceServer server = credentials.issue(List.of("turn:turn.example:3478"));

    assertThat(server.urls()).containsExactly("turn:turn.example:3478");
    assertThat(server.username()).isEqualTo("1767227400:peerfleet");
    assertThat(server.credential()).isEqualTo("SgViiaKbXLzvf2nm6MdxPXjOSZU=");
  }

  @Test
  void credentialChangesWithSecret() {
    IceServer first = new TurnCredentials("first", Duration.ofMinutes(30), CLOCK)
        .issue(List.of("turn:turn.example"));
    IceServer second = new TurnCredentials("second", Duration.ofMinutes(30), CLOCK)
        .issue(List.of("turn:turn.example"));

    assertThat(first.username()).isEqualTo(second.username());
    assertThat(first.credential()).isNotEqualTo(second.credential());
  }

  @Test
  void rejectsBlankSecretAndNonPositiveTtl() {
    assertThatIllegalArgumentException()
        .isThrownBy(() -> new TurnCredentials(" ", Duration.ofMinutes(30), CLOCK));
    assertThatIllegalArgumentException()
        .isThrownBy(() -> new TurnCredentials("secret", Duration.ZERO, CLOCK));
  }
}
