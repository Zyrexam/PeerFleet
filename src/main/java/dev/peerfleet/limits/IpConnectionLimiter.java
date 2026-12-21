package dev.peerfleet.limits;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

public class IpConnectionLimiter {

  private final int maxPerIp;
  private final ConcurrentHashMap<String, Integer> counts = new ConcurrentHashMap<>();

  public IpConnectionLimiter(int maxPerIp) {
    this.maxPerIp = maxPerIp;
  }

  public boolean tryAcquire(String ip) {
    AtomicBoolean acquired = new AtomicBoolean();
    counts.compute(ip, (key, current) -> {
      int count = current == null ? 0 : current;
      if (count >= maxPerIp) {
        return current;
      }
      acquired.set(true);
      return count + 1;
    });
    return acquired.get();
  }

  public void release(String ip) {
    counts.computeIfPresent(ip, (key, count) -> count <= 1 ? null : count - 1);
  }

  public int count(String ip) {
    return counts.getOrDefault(ip, 0);
  }
}
