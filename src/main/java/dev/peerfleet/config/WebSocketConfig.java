package dev.peerfleet.config;

import dev.peerfleet.limits.PeerFleetHandshakeInterceptor;
import dev.peerfleet.limits.ServerLimits;
import dev.peerfleet.signaling.SignalingHandler;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.standard.ServletServerContainerFactoryBean;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

  private final SignalingHandler handler;
  private final PeerFleetHandshakeInterceptor handshakeInterceptor;
  private final ServerLimits limits;

  public WebSocketConfig(SignalingHandler handler,
      PeerFleetHandshakeInterceptor handshakeInterceptor,
      ServerLimits limits) {
    this.handler = handler;
    this.handshakeInterceptor = handshakeInterceptor;
    this.limits = limits;
  }

  @Override
  public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
    registry.addHandler(handler, "/ws").addInterceptors(handshakeInterceptor);
  }

  @Bean
  ServletServerContainerFactoryBean webSocketContainer(
      @Value("${SESSION_TTL_SECONDS:600}") long ttlSeconds) {
    ServletServerContainerFactoryBean container = new ServletServerContainerFactoryBean();
    container.setMaxTextMessageBufferSize(limits.maxMessageBytes());
    container.setMaxBinaryMessageBufferSize(limits.maxMessageBytes());
    container.setMaxSessionIdleTimeout(Duration.ofSeconds(ttlSeconds).toMillis());
    return container;
  }
}
