package com.jnb.edox.browseragent;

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

    private static String clean(String value) {
        return value == null ? "" : value.trim();
    }
}
