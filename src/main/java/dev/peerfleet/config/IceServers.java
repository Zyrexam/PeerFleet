package dev.peerfleet.config;

import java.util.ArrayList;
import java.util.List;

public class IceServers {

  private final List<IceServer> fixed;
  private final TurnCredentials turnCredentials;
  private final List<String> turnUrls;

  public IceServers(List<IceServer> fixed) {
    this(fixed, null, List.of());
  }

  public IceServers(List<IceServer> fixed, TurnCredentials turnCredentials, List<String> turnUrls) {
    this.fixed = List.copyOf(fixed);
    this.turnCredentials = turnCredentials;
    this.turnUrls = List.copyOf(turnUrls);
  }

  public List<IceServer> servers() {
    if (turnCredentials == null || turnUrls.isEmpty()) {
      return fixed;
    }
    List<IceServer> servers = new ArrayList<>(fixed);
    servers.add(turnCredentials.issue(turnUrls));
    return List.copyOf(servers);
  }
}
