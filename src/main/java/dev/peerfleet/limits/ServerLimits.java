package dev.peerfleet.limits;

public record ServerLimits(int maxMessageBytes, int maxSessions, int maxConnectionsPerIp, int joinRatePerMin) {
}
