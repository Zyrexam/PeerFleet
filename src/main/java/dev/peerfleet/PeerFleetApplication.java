package dev.peerfleet;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class PeerFleetApplication {

  public static void main(String[] args) {
    SpringApplication.run(PeerFleetApplication.class, args);
  }
}
