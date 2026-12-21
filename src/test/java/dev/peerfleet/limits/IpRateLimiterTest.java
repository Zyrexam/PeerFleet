package dev.peerfleet.limits;

import static org.assertj.core.api.Assertions.assertThat;

import dev.peerfleet.support.MutableClock;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class IpRateLimiterTest {

  private final MutableClock clock = new MutableClock(Instant.parse("2026-01-01T00:00:00Z"));

  @Test
  void allowsPermitsWithinWindow() {
    IpRateLimiter limiter = new IpRateLimiter(2, Duration.ofMinutes(1), clock);

    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.1")).isFalse();
  }

  @Test
  void resetsAfterWindow() {
    IpRateLimiter limiter = new IpRateLimiter(1, Duration.ofMinutes(1), clock);

    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.1")).isFalse();
    clock.advance(Duration.ofMinutes(1));
    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
  }

  @Test
  void limitsEachIpSeparately() {
    IpRateLimiter limiter = new IpRateLimiter(1, Duration.ofMinutes(1), clock);

    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.2")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.1")).isFalse();
  }

  @Test
  void purgesExpiredWindows() {
    IpRateLimiter limiter = new IpRateLimiter(1, Duration.ofMinutes(1), clock);
    limiter.tryAcquire("10.0.0.1");
    limiter.tryAcquire("10.0.0.2");

    assertThat(limiter.purgeExpired()).isZero();
    clock.advance(Duration.ofMinutes(2));
    assertThat(limiter.purgeExpired()).isEqualTo(2);
  }
}
