package com.jnb.edox.browseragent;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Locale;
import java.util.UUID;

public record AgentConfig(
        String apiBaseUrl,
        String agentId,
        String agentToken,
        String browserChannel,
        boolean visibleBrowser,
        boolean defaultHeadless,
        Duration pollInterval,
        Path downloadDir
) {
    private static final String DEFAULT_API_BASE_URL = "http://127.0.0.1:8126/api";
    private static final String DEFAULT_BROWSER_CHANNEL = "msedge";
    private static final Duration DEFAULT_POLL_INTERVAL = Duration.ofSeconds(5);

    public static AgentConfig load(LocalAgentStore store) {
        String apiBaseUrl = normalizeApiBase(store.configValue("EDOX_AGENT_API_BASE", "api_base_url", DEFAULT_API_BASE_URL));
        String agentId = clean(store.agentId().orElseGet(AgentConfig::newAgentId));
        String agentToken = clean(store.configValue("EDOX_AGENT_TOKEN", "agent_token", store.stateValue("agent_token").orElse("")));
        String browserChannel = clean(store.configValue("EDOX_AGENT_BROWSER_CHANNEL", "browser_channel", DEFAULT_BROWSER_CHANNEL));
        boolean visibleBrowser = bool(store.configValue("EDOX_AGENT_VISIBLE_BROWSER", "visible_browser", "true"));
        boolean defaultHeadless = bool(store.configValue("EDOX_AGENT_DEFAULT_HEADLESS", "default_headless", "false"));
        Duration pollInterval = durationMillis(store.configValue("EDOX_AGENT_POLL_INTERVAL_MS", "poll_interval_ms", ""));
        Path downloadDir = Path.of(store.configValue("EDOX_AGENT_DOWNLOAD_DIR", "download_dir", AgentPaths.downloadsDir().toString()))
                .toAbsolutePath()
                .normalize();
        return new AgentConfig(apiBaseUrl, agentId, agentToken, browserChannel, visibleBrowser, defaultHeadless, pollInterval, downloadDir);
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
        if (downloadDir == null) {
            throw new IllegalArgumentException("EDOX_AGENT_DOWNLOAD_DIR is required.");
        }
    }

    public String maskedAgentToken() {
        if (agentToken.isBlank()) {
            return "";
        }
        if (agentToken.length() <= 8) {
            return "********";
        }
        return agentToken.substring(0, 4) + "..." + agentToken.substring(agentToken.length() - 4);
    }

    static String normalizeApiBase(String value) {
        String cleaned = clean(value);
        while (cleaned.endsWith("/")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        return cleaned;
    }

    static String clean(String value) {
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

    static String machineName() {
        String machine = clean(System.getenv("COMPUTERNAME"));
        if (machine.isBlank()) {
            machine = clean(System.getenv("HOSTNAME"));
        }
        if (machine.isBlank()) {
            machine = "local";
        }
        return machine;
    }

    private static String newAgentId() {
        return machineName() + "-browser-agent-java-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
    }

    private static void requireText(String value, String name) {
        if (clean(value).isBlank()) {
            throw new IllegalArgumentException(name + " is required.");
        }
    }
}
