package com.jnb.edox.browseragent;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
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
            defaults.setProperty("api_base_url", config.apiBaseUrl());
            defaults.setProperty("browser_channel", config.browserChannel());
            defaults.setProperty("visible_browser", Boolean.toString(config.visibleBrowser()));
            defaults.setProperty("default_headless", Boolean.toString(config.defaultHeadless()));
            defaults.setProperty("poll_interval_ms", Long.toString(config.pollInterval().toMillis()));
            defaults.setProperty("download_dir", config.downloadDir().toString());
            storeProperties(AgentPaths.configPath(), defaults, "Edox Java Browser Automation Agent config");
        }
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
}
