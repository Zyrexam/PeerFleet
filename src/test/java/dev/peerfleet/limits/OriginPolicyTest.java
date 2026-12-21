package dev.peerfleet.limits;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

class OriginPolicyTest {

  private final OriginPolicy defaults = new OriginPolicy(List.of());

  @Test
  void allowsSameOrigin() {
    assertThat(defaults.allows("https://peerfleet.example", "peerfleet.example")).isTrue();
  }

  @Test
  void rejectsCrossOrigin() {
    assertThat(defaults.allows("https://evil.example", "peerfleet.example")).isFalse();
  }

  @Test
  void allowsLocalhostDevelopmentOnAnyPort() {
    assertThat(defaults.allows("http://localhost:5173", "localhost:3000")).isTrue();
    assertThat(defaults.allows("http://127.0.0.1:5173", "127.0.0.1:3000")).isTrue();
  }

  @Test
  void allowsClientsWithoutOriginHeader() {
    assertThat(defaults.allows(null, "peerfleet.example")).isTrue();
    assertThat(defaults.allows(" ", "peerfleet.example")).isTrue();
  }

  @Test
  void rejectsMalformedOrigin() {
    assertThat(defaults.allows("not a uri", "peerfleet.example")).isFalse();
  }

  @Test
  void configuredAllowlistReplacesDefaults() {
    OriginPolicy policy = new OriginPolicy(List.of("https://app.example"));

    assertThat(policy.allows("https://app.example", "peerfleet.example")).isTrue();
    assertThat(policy.allows("https://app.example/", "peerfleet.example")).isTrue();
    assertThat(policy.allows("https://other.example", "peerfleet.example")).isFalse();
    assertThat(policy.allows("http://localhost:5173", "localhost:3000")).isFalse();
  }

  @Test
  void wildcardAllowsEveryOrigin() {
    OriginPolicy policy = new OriginPolicy(List.of("*"));

    assertThat(policy.allows("https://anything.example", "peerfleet.example")).isTrue();
  }
}
