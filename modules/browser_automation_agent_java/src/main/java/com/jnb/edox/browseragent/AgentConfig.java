package com.jnb.edox.browseragent;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

public record AgentConfig(
        String version,
        String apiBaseUrl,
        String agentId,
        String agentToken,
        String browserChannel,
        boolean visibleBrowser,
        boolean defaultHeadless,
        Duration pollInterval,
        Duration requestTimeout,
        int visibleConcurrency,
        int headlessConcurrency,
        List<String> moduleKeys,
        Path downloadDir
) {
    private static final String DEFAULT_VERSION = "0.1.0-java";
    private static final String DEFAULT_API_BASE_URL = "http://127.0.0.1:8126/api";
    private static final String DEFAULT_BROWSER_CHANNEL = "msedge";
    private static final Duration DEFAULT_POLL_INTERVAL = Duration.ofSeconds(5);
    private static final Duration DEFAULT_REQUEST_TIMEOUT = Duration.ofSeconds(30);

    public static AgentConfig load(LocalAgentStore store) {
        String version = clean(store.configValue("EDOX_AGENT_VERSION", "version", DEFAULT_VERSION));
        String apiBaseUrl = normalizeApiBase(store.configValue("EDOX_AGENT_API_BASE", "api_base_url", DEFAULT_API_BASE_URL));
        String agentId = clean(store.agentId().orElseGet(AgentConfig::newAgentId));
        String agentToken = clean(store.configValue("EDOX_AGENT_TOKEN", "agent_token", store.stateValue("agent_token").orElse("")));
        String browserChannel = clean(store.configValue("EDOX_AGENT_BROWSER_CHANNEL", "browser_channel", DEFAULT_BROWSER_CHANNEL));
        boolean visibleBrowser = bool(store.configValue("EDOX_AGENT_VISIBLE_BROWSER", "visible_browser", "true"));
        boolean defaultHeadless = bool(store.configValue("EDOX_AGENT_DEFAULT_HEADLESS", "default_headless", "false"));
        Duration pollInterval = durationMillis(store.configValue("EDOX_AGENT_POLL_INTERVAL_MS", "poll_interval_ms", ""));
        Duration requestTimeout = durationMillis(store.configValue("EDOX_AGENT_REQUEST_TIMEOUT_MS", "request_timeout_ms", Long.toString(DEFAULT_REQUEST_TIMEOUT.toMillis())));
        int visibleConcurrency = positiveInt(store.configValue("EDOX_AGENT_VISIBLE_CONCURRENCY", "visible_concurrency", "1"), 1);
        int headlessConcurrency = positiveInt(store.configValue("EDOX_AGENT_HEADLESS_CONCURRENCY", "headless_concurrency", "2"), 2);
        List<String> moduleKeys = moduleKeys(store.configValue("EDOX_AGENT_MODULES", "modules", "gst,traces,income_tax"));
        Path downloadDir = Path.of(store.configValue("EDOX_AGENT_DOWNLOAD_DIR", "download_dir", AgentPaths.downloadsDir().toString()))
                .toAbsolutePath()
                .normalize();
        return new AgentConfig(version, apiBaseUrl, agentId, agentToken, browserChannel, visibleBrowser, defaultHeadless, pollInterval, requestTimeout, visibleConcurrency, headlessConcurrency, moduleKeys, downloadDir);
    }

    public void validate() {
        requireText(version, "EDOX_AGENT_VERSION");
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
        if (requestTimeout.compareTo(Duration.ofSeconds(5)) < 0) {
            throw new IllegalArgumentException("EDOX_AGENT_REQUEST_TIMEOUT_MS must be at least 5000.");
        }
        if (visibleConcurrency < 1 || headlessConcurrency < 1) {
            throw new IllegalArgumentException("Browser concurrency values must be at least 1.");
        }
        if (moduleKeys == null || moduleKeys.isEmpty()) {
            throw new IllegalArgumentException("EDOX_AGENT_MODULES must include at least one module.");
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

    public Map<String, Object> machinePayload() {
        return Map.of(
                "hostname", machineName(),
                "os_name", clean(System.getProperty("os.name")),
                "os_arch", clean(System.getProperty("os.arch")),
                "java_version", clean(System.getProperty("java.version"))
        );
    }

    public Map<String, Object> capabilitiesPayload() {
        List<String> actions = List.of(
                "smoke_open_portal",
                "open_login",
                "prepare_login",
                "login_wait",
                "download_wait",
                "gst_returns_dashboard",
                "gst_ims_download_wait",
                "traces_requested_downloads",
                "traces_download_wait",
                "income_tax_form26as",
                "income_tax_form26as_download_wait"
        );
        return Map.of(
                "visible_concurrency", visibleConcurrency,
                "headless_concurrency", headlessConcurrency,
                "browser_channel", browserChannel,
                "default_headless", defaultHeadless,
                "modules", moduleKeys.stream()
                        .map(module -> Map.of("key", module, "actions", actions))
                        .toList()
        );
    }

    public Map<String, Object> fullCapacity() {
        return Map.of(
                "visible", visibleConcurrency,
                "headless", headlessConcurrency
        );
    }

    public Map<String, Object> agentPayload() {
        return Map.of(
                "agent_id", agentId,
                "version", version,
                "machine", machinePayload(),
                "capabilities", capabilitiesPayload()
        );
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

    private static int positiveInt(String value, int fallback) {
        String cleaned = clean(value);
        if (cleaned.isBlank()) {
            return fallback;
        }
        try {
            int parsed = Integer.parseInt(cleaned);
            return parsed < 1 ? fallback : parsed;
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }

    private static List<String> moduleKeys(String value) {
        List<String> keys = new java.util.ArrayList<>();
        for (String item : clean(value).split(",")) {
            String key = clean(item).toLowerCase(Locale.ROOT).replace("-", "_");
            if (!key.isBlank() && !keys.contains(key)) {
                keys.add(key);
            }
        }
        return keys;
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
