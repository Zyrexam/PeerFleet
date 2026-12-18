package dev.peerfleet.config;

import java.util.List;

public record IceServer(List<String> urls, String username, String credential) {
}
