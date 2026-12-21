package dev.peerfleet.limits;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class IpConnectionLimiterTest {

  @Test
  void capsConnectionsPerIp() {
    IpConnectionLimiter limiter = new IpConnectionLimiter(2);

    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.1")).isFalse();
    assertThat(limiter.count("10.0.0.1")).isEqualTo(2);
  }

  @Test
  void tracksEachIpSeparately() {
    IpConnectionLimiter limiter = new IpConnectionLimiter(1);

    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.2")).isTrue();
    assertThat(limiter.tryAcquire("10.0.0.1")).isFalse();
  }

  @Test
  void releaseFreesCapacity() {
    IpConnectionLimiter limiter = new IpConnectionLimiter(1);

    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    limiter.release("10.0.0.1");
    assertThat(limiter.tryAcquire("10.0.0.1")).isTrue();
    assertThat(limiter.count("10.0.0.1")).isEqualTo(1);
  }

  @Test
  void concurrentAcquiresNeverExceedCap() throws Exception {
    IpConnectionLimiter limiter = new IpConnectionLimiter(3);
    int threads = 24;
    ExecutorService pool = Executors.newFixedThreadPool(threads);
    CountDownLatch start = new CountDownLatch(1);
    CountDownLatch done = new CountDownLatch(threads);
    AtomicInteger acquired = new AtomicInteger();
    for (int i = 0; i < threads; i++) {
      pool.execute(() -> {
        try {
          start.await();
          if (limiter.tryAcquire("10.0.0.1")) {
            acquired.incrementAndGet();
          }
        } catch (InterruptedException e) {
          Thread.currentThread().interrupt();
        } finally {
          done.countDown();
        }
      });
    }
    start.countDown();
    assertThat(done.await(10, TimeUnit.SECONDS)).isTrue();
    pool.shutdownNow();

    assertThat(acquired.get()).isEqualTo(3);
    assertThat(limiter.count("10.0.0.1")).isEqualTo(3);
  }
}
