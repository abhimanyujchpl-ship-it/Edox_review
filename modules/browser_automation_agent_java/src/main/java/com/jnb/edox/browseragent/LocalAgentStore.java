package com.jnb.edox.browseragent;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;

public final class LocalAgentStore {
    private final Properties configProperties;
    private final Properties stateProperties;

    private LocalAgentStore(Properties configProperties, Properties stateProperties) {
        this.configProperties = configProperties;
        this.stateProperties = stateProperties;
    }

    public static LocalAgentStore load() throws IOException {
        AgentPaths.ensureDirectories();
        Properties config = loadProperties(AgentPaths.configPath());
        Properties state = loadProperties(AgentPaths.statePath());
        return new LocalAgentStore(config, state);
    }

    public String configValue(String envName, String propertyName, String fallback) {
        String envValue = clean(System.getenv(envName));
        if (!envValue.isBlank()) {
            return envValue;
        }
        String configValue = clean(configProperties.getProperty(propertyName));
        return configValue.isBlank() ? fallback : configValue;
    }

    public Optional<String> stateValue(String key) {
        String value = clean(stateProperties.getProperty(key));
        return value.isBlank() ? Optional.empty() : Optional.of(value);
    }

    public Optional<String> pairingCode() {
        return stateValue("pair_code");
    }

    public Optional<String> agentId() {
        String envValue = clean(System.getenv("EDOX_AGENT_ID"));
        if (!envValue.isBlank()) {
            return Optional.of(envValue);
        }
        return stateValue("agent_id").or(() -> Optional.ofNullable(clean(configProperties.getProperty("agent_id"))).filter(value -> !value.isBlank()));
    }

    public void persistBootstrapState(AgentConfig config) throws IOException {
        if (stateValue("agent_id").isEmpty()) {
            stateProperties.setProperty("agent_id", config.agentId());
        }
        if (!config.agentToken().isBlank()) {
            stateProperties.setProperty("agent_token", config.agentToken());
        }
        stateProperties.setProperty("api_base_url", config.apiBaseUrl());
        stateProperties.setProperty("last_started_at", OffsetDateTime.now().toString());
        storeProperties(AgentPaths.statePath(), stateProperties, "Edox Java Browser Automation Agent state");

        if (!Files.exists(AgentPaths.configPath())) {
            Properties defaults = new Properties();
            defaults.setProperty("version", config.version());
            defaults.setProperty("api_base_url", config.apiBaseUrl());
            defaults.setProperty("browser_channel", config.browserChannel());
            defaults.setProperty("visible_browser", Boolean.toString(config.visibleBrowser()));
            defaults.setProperty("default_headless", Boolean.toString(config.defaultHeadless()));
            defaults.setProperty("poll_interval_ms", Long.toString(config.pollInterval().toMillis()));
            defaults.setProperty("request_timeout_ms", Long.toString(config.requestTimeout().toMillis()));
            defaults.setProperty("visible_concurrency", Integer.toString(config.visibleConcurrency()));
            defaults.setProperty("headless_concurrency", Integer.toString(config.headlessConcurrency()));
            defaults.setProperty("modules", String.join(",", config.moduleKeys()));
            defaults.setProperty("download_dir", config.downloadDir().toString());
            storeProperties(AgentPaths.configPath(), defaults, "Edox Java Browser Automation Agent config");
        }
    }

    public void savePairing(Map<String, Object> response) throws IOException {
        stateProperties.setProperty("pair_code", clean(response.get("pair_code")));
        stateProperties.setProperty("pair_status", clean(response.get("status")));
        stateProperties.setProperty("pair_expires_at", clean(response.get("expires_at")));
        stateProperties.setProperty("pair_started_at", OffsetDateTime.now().toString());
        Object pollInterval = response.get("poll_interval_ms");
        if (pollInterval != null) {
            stateProperties.setProperty("poll_interval_ms", clean(pollInterval));
        }
        storeProperties(AgentPaths.statePath(), stateProperties, "Edox Java Browser Automation Agent state");
    }

    public void savePairingPending(Map<String, Object> response) throws IOException {
        stateProperties.setProperty("pair_status", clean(response.get("status")));
        stateProperties.setProperty("pair_expires_at", clean(response.get("expires_at")));
        stateProperties.setProperty("pair_last_polled_at", OffsetDateTime.now().toString());
        storeProperties(AgentPaths.statePath(), stateProperties, "Edox Java Browser Automation Agent state");
    }

    public void saveAgentToken(String token, String apiBaseUrl, Object pollIntervalMs) throws IOException {
        String cleanToken = clean(token);
        if (!cleanToken.isBlank()) {
            stateProperties.setProperty("agent_token", cleanToken);
        }
        String cleanApiBase = AgentConfig.normalizeApiBase(apiBaseUrl);
        if (!cleanApiBase.isBlank()) {
            stateProperties.setProperty("api_base_url", cleanApiBase);
        }
        if (pollIntervalMs != null) {
            stateProperties.setProperty("poll_interval_ms", clean(pollIntervalMs));
        }
        stateProperties.remove("pair_code");
        stateProperties.remove("pair_status");
        stateProperties.remove("pair_expires_at");
        stateProperties.remove("pair_started_at");
        stateProperties.remove("pair_last_polled_at");
        stateProperties.setProperty("paired_at", OffsetDateTime.now().toString());
        storeProperties(AgentPaths.statePath(), stateProperties, "Edox Java Browser Automation Agent state");
    }

    public void ensureRuntimeDirectories(AgentConfig config) throws IOException {
        Files.createDirectories(config.downloadDir());
        Files.createDirectories(AgentPaths.logsDir());
    }

    private static Properties loadProperties(Path path) throws IOException {
        Properties properties = new Properties();
        if (!Files.exists(path)) {
            return properties;
        }
        try (InputStream input = Files.newInputStream(path)) {
            properties.load(input);
        }
        return properties;
    }

    private static void storeProperties(Path path, Properties properties, String comment) throws IOException {
        Files.createDirectories(path.getParent());
        try (OutputStream output = Files.newOutputStream(path)) {
            properties.store(output, comment);
        }
    }

    private static String clean(String value) {
        return value == null ? "" : value.trim();
    }

    private static String clean(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }
}
