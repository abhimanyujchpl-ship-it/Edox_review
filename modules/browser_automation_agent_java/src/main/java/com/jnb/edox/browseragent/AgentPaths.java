package com.jnb.edox.browseragent;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

public final class AgentPaths {
    private AgentPaths() {
    }

    public static Path rootDir() {
        String configured = clean(System.getenv("EDOX_AGENT_WORK_DIR"));
        if (!configured.isBlank()) {
            return Path.of(configured).toAbsolutePath().normalize();
        }

        String localAppData = clean(System.getenv("LOCALAPPDATA"));
        if (!localAppData.isBlank()) {
            return Path.of(localAppData, "Edox", "BrowserAutomationAgentJava").toAbsolutePath().normalize();
        }

        String userHome = clean(System.getProperty("user.home"));
        if (!userHome.isBlank()) {
            return Path.of(userHome, ".edox", "browser-automation-agent-java").toAbsolutePath().normalize();
        }

        return Path.of("browser-automation-agent-java").toAbsolutePath().normalize();
    }

    public static Path logsDir() {
        return rootDir().resolve("logs");
    }

    public static Path downloadsDir() {
        return rootDir().resolve("downloads");
    }

    public static Path screenshotsDir() {
        return rootDir().resolve("screenshots");
    }

    public static Path runsDir() {
        return rootDir().resolve("runs");
    }

    public static Path runDir(String jobId) {
        return runsDir().resolve(safePart(jobId));
    }

    public static Path configPath() {
        return rootDir().resolve("agent_config.properties");
    }

    public static Path statePath() {
        return rootDir().resolve("agent_state.properties");
    }

    public static void ensureDirectories() throws IOException {
        Files.createDirectories(rootDir());
        Files.createDirectories(logsDir());
        Files.createDirectories(downloadsDir());
        Files.createDirectories(screenshotsDir());
        Files.createDirectories(runsDir());
    }

    private static String clean(String value) {
        return value == null ? "" : value.trim();
    }

    private static String safePart(String value) {
        String cleaned = clean(value).replaceAll("[^a-zA-Z0-9_.-]+", "_");
        return cleaned.isBlank() ? "job" : cleaned;
    }
}
