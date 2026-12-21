package dev.peerfleet.signaling;

import static org.assertj.core.api.Assertions.assertThat;

import dev.peerfleet.support.MutableClock;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class SessionStoreTest {

  private static final Duration TTL = Duration.ofMinutes(10);
  private static final Instant NOW = Instant.parse("2026-01-01T00:00:00Z");

  private final MutableClock clock = new MutableClock(NOW);
  private final SessionStore store = new SessionStore(TTL, 2, 100, clock);

  @Test
  void createGeneratesTwelveCharacterUrlSafeId() {
    Session session = store.create().orElseThrow();

    assertThat(session.id()).hasSize(12).matches("[A-Za-z0-9_-]+");
    assertThat(session.createdAt()).isEqualTo(NOW);
    assertThat(session.expiresAt()).isEqualTo(NOW.plus(TTL));
    assertThat(store.get(session.id())).containsSame(session);
  }

  @Test
  void getWithNullOrUnknownIdIsEmpty() {
    assertThat(store.get(null)).isEmpty();
    assertThat(store.get("missing")).isEmpty();
  }

  @Test
  void addPeerCapsSessionAtMaxPeers() {
    Session session = store.create().orElseThrow();

    assertThat(store.addPeer(session, new FakeWebSocketSession("a"))).isTrue();
    assertThat(store.addPeer(session, new FakeWebSocketSession("b"))).isTrue();
    assertThat(store.addPeer(session, new FakeWebSocketSession("c"))).isFalse();
    assertThat(session.peers()).hasSize(2);
  }

  @Test
  void removeLastPeerDestroysSession() {
    Session session = store.create().orElseThrow();
    FakeWebSocketSession peer = new FakeWebSocketSession("a");
    store.addPeer(session, peer);

    store.removePeer(session, peer);

    assertThat(store.get(session.id())).isEmpty();
  }

  @Test
  void removeOneOfTwoPeersKeepsSession() {
    Session session = store.create().orElseThrow();
    FakeWebSocketSession first = new FakeWebSocketSession("a");
    FakeWebSocketSession second = new FakeWebSocketSession("b");
    store.addPeer(session, first);
    store.addPeer(session, second);

    store.removePeer(session, first);

    assertThat(store.get(session.id())).containsSame(session);
    assertThat(session.peers()).containsExactly(second);
  }

  @Test
  void expiredSessionIsUnreachableBeforeSweep() {
    Session session = store.create().orElseThrow();
    clock.advance(TTL);

    assertThat(store.get(session.id())).isEmpty();
  }

  @Test
  void touchExtendsExpiry() {
    Session session = store.create().orElseThrow();
    clock.advance(Duration.ofMinutes(9));

    store.touch(session);
    clock.advance(Duration.ofMinutes(2));

    assertThat(store.get(session.id())).containsSame(session);
  }

  @Test
  void sweepRemovesOnlyExpiredSessions() {
    Session stale = store.create().orElseThrow();
    clock.advance(TTL.plusSeconds(1));
    Session fresh = store.create().orElseThrow();

    assertThat(store.sweep()).containsExactly(stale);
    assertThat(store.get(stale.id())).isEmpty();
    assertThat(store.get(fresh.id())).containsSame(fresh);
    assertThat(store.sweep()).isEmpty();
  }

  @Test
  void createStopsAtSessionCap() {
    SessionStore capped = new SessionStore(TTL, 2, 2, clock);

    assertThat(capped.create()).isPresent();
    assertThat(capped.create()).isPresent();
    assertThat(capped.create()).isEmpty();
  }

  @Test
  void sessionCapFreesUpAfterSessionIsDestroyed() {
    SessionStore capped = new SessionStore(TTL, 2, 1, clock);
    Session session = capped.create().orElseThrow();
    FakeWebSocketSession peer = new FakeWebSocketSession("a");
    capped.addPeer(session, peer);

    assertThat(capped.create()).isEmpty();
    capped.removePeer(session, peer);
    assertThat(capped.create()).isPresent();
  }

  @Test
  void concurrentJoinsNeverExceedPeerCap() throws Exception {
    int threads = 16;
    for (int round = 0; round < 3; round++) {
      Session session = store.create().orElseThrow();
      ExecutorQueue queue = new ExecutorQueue(threads);
      CyclicBarrier start = new CyclicBarrier(threads);
      CyclicBarrier inAdd = new CyclicBarrier(threads);
      AtomicInteger accepted = new AtomicInteger();
      List<Exception> failures = Collections.synchronizedList(new ArrayList<>());
      for (int i = 0; i < threads; i++) {
        // The peer's hashCode runs between the cap check and the set insert; holding it
        // at a barrier makes the check-then-add window wide enough to be deterministic.
        FakeWebSocketSession peer = new FakeWebSocketSession("peer-" + round + "-" + i) {
          @Override
          public int hashCode() {
            awaitQuietly(inAdd);
            return super.hashCode();
          }
        };
        queue.submit(() -> {
          try {
            start.await();
            if (store.addPeer(session, peer)) {
              accepted.incrementAndGet();
            }
          } catch (Exception e) {
            failures.add(e);
          }
        });
      }
      assertThat(queue.awaitCompletion(10, TimeUnit.SECONDS)).isTrue();
      assertThat(failures).isEmpty();
      assertThat(session.peers().size()).isLessThanOrEqualTo(2);
      assertThat(accepted.get()).isEqualTo(2);
    }
  }

  @Test
  void concurrentCreatesNeverExceedSessionCap() throws Exception {
    SessionStore capped = new SessionStore(TTL, 2, 5, Clock.fixed(NOW, Clock.systemUTC().getZone()));
    int threads = 16;
    ExecutorQueue queue = new ExecutorQueue(threads);
    CyclicBarrier start = new CyclicBarrier(threads);
    AtomicInteger created = new AtomicInteger();
    for (int i = 0; i < threads; i++) {
      queue.submit(() -> {
        try {
          start.await();
          if (capped.create().isPresent()) {
            created.incrementAndGet();
          }
        } catch (Exception ignored) {
        }
      });
    }

    assertThat(queue.awaitCompletion(10, TimeUnit.SECONDS)).isTrue();
    assertThat(created.get()).isEqualTo(5);
  }

  private static void awaitQuietly(CyclicBarrier barrier) {
    try {
      barrier.await(100, TimeUnit.MILLISECONDS);
    } catch (Exception ignored) {
    }
  }

  private static final class ExecutorQueue {

    private final ExecutorService pool;
    private final CountDownLatch done;

    ExecutorQueue(int tasks) {
      this.pool = Executors.newFixedThreadPool(tasks);
      this.done = new CountDownLatch(tasks);
    }

    void submit(Runnable task) {
      pool.execute(() -> {
        try {
          task.run();
        } finally {
          done.countDown();
        }
      });
    }

    boolean awaitCompletion(long timeout, TimeUnit unit) throws InterruptedException {
      try {
        return done.await(timeout, unit);
      } finally {
        pool.shutdownNow();
      }
    }
  }
}
