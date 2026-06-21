package com.jnb.edox.browseragent;

import java.net.URI;
import java.net.URISyntaxException;
import java.time.Duration;
import java.util.Locale;

public record AgentConfig(
        String apiBaseUrl,
        String agentId,
        String browserChannel,
        boolean visibleBrowser,
        Duration pollInterval
) {
    private static final String DEFAULT_API_BASE_URL = "http://127.0.0.1:8126/api";
    private static final String DEFAULT_BROWSER_CHANNEL = "msedge";
    private static final Duration DEFAULT_POLL_INTERVAL = Duration.ofSeconds(5);

    public static AgentConfig fromEnvironment() {
        String apiBaseUrl = normalizeApiBase(env("EDOX_AGENT_API_BASE", DEFAULT_API_BASE_URL));
        String agentId = clean(env("EDOX_AGENT_ID", defaultAgentId()));
        String browserChannel = clean(env("EDOX_AGENT_BROWSER_CHANNEL", DEFAULT_BROWSER_CHANNEL));
        boolean visibleBrowser = bool(env("EDOX_AGENT_VISIBLE_BROWSER", "true"));
        Duration pollInterval = durationMillis(env("EDOX_AGENT_POLL_INTERVAL_MS", ""));
        return new AgentConfig(apiBaseUrl, agentId, browserChannel, visibleBrowser, pollInterval);
    }

    public void validate() {
        requireText(apiBaseUrl, "EDOX_AGENT_API_BASE");
        requireText(agentId, "EDOX_AGENT_ID");
        try {
            URI uri = new URI(apiBaseUrl);
            if (!uri.isAbsolute() || uri.getHost() == null || uri.getScheme() == null) {
                throw new IllegalArgumentException("EDOX_AGENT_API_BASE must be an absolute HTTP(S) URL.");
            }
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            if (!scheme.equals("http") && !scheme.equals("https")) {
                throw new IllegalArgumentException("EDOX_AGENT_API_BASE must use http or https.");
            }
        } catch (URISyntaxException ex) {
            throw new IllegalArgumentException("EDOX_AGENT_API_BASE is not a valid URL.", ex);
        }
        if (pollInterval.compareTo(Duration.ofSeconds(1)) < 0) {
            throw new IllegalArgumentException("EDOX_AGENT_POLL_INTERVAL_MS must be at least 1000.");
        }
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }

    private static String normalizeApiBase(String value) {
        String cleaned = clean(value);
        while (cleaned.endsWith("/")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        return cleaned;
    }

    private static String clean(String value) {
        return value == null ? "" : value.trim();
    }

    private static boolean bool(String value) {
        String cleaned = clean(value).toLowerCase(Locale.ROOT);
        return cleaned.equals("1") || cleaned.equals("true") || cleaned.equals("yes") || cleaned.equals("y");
    }

    private static Duration durationMillis(String value) {
        String cleaned = clean(value);
        if (cleaned.isBlank()) {
            return DEFAULT_POLL_INTERVAL;
        }
        try {
            long millis = Long.parseLong(cleaned);
            return Duration.ofMillis(millis);
        } catch (NumberFormatException ex) {
            return DEFAULT_POLL_INTERVAL;
        }
    }

    private static String defaultAgentId() {
        String machine = clean(System.getenv("COMPUTERNAME"));
        if (machine.isBlank()) {
            machine = clean(System.getenv("HOSTNAME"));
        }
        if (machine.isBlank()) {
            machine = "local";
        }
        return machine + "-browser-agent-java";
    }

    private static void requireText(String value, String name) {
        if (clean(value).isBlank()) {
            throw new IllegalArgumentException(name + " is required.");
        }
    }
}
