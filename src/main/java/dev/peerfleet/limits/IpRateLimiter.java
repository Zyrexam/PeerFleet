package dev.peerfleet.limits;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

public class IpRateLimiter {

  private final int permits;
  private final Duration window;
  private final Clock clock;
  private final ConcurrentHashMap<String, Window> windows = new ConcurrentHashMap<>();

  public IpRateLimiter(int permits, Duration window, Clock clock) {
    this.permits = permits;
    this.window = window;
    this.clock = clock;
  }

  public boolean tryAcquire(String ip) {
    Instant now = clock.instant();
    AtomicBoolean allowed = new AtomicBoolean();
    windows.compute(ip, (key, current) -> {
      if (current == null || !now.isBefore(current.start().plus(window))) {
        allowed.set(true);
        return new Window(now, 1);
      }
      if (current.used() >= permits) {
        return current;
      }
      allowed.set(true);
      return new Window(current.start(), current.used() + 1);
    });
    return allowed.get();
  }

  public int purgeExpired() {
    Instant now = clock.instant();
    int before = windows.size();
    windows.entrySet().removeIf(entry -> !now.isBefore(entry.getValue().start().plus(window)));
    return before - windows.size();
  }

  private record Window(Instant start, int used) {
  }
}
