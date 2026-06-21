package com.jnb.edox.browseragent;

public final class BrowserAutomationAgentApplication {
    private BrowserAutomationAgentApplication() {
    }

    public static void main(String[] args) {
        AgentConfig config = AgentConfig.fromEnvironment();
        config.validate();

        System.out.println("Edox Java Browser Automation Agent");
        System.out.println("status=bootstrap");
        System.out.println("api_base_url=" + config.apiBaseUrl());
        System.out.println("agent_id=" + config.agentId());
        System.out.println("browser_channel=" + config.browserChannel());
        System.out.println("visible_browser=" + config.visibleBrowser());
        System.out.println("poll_interval_ms=" + config.pollInterval().toMillis());
        System.out.println("work_dir=" + AgentPaths.rootDir());
        System.out.println("logs_dir=" + AgentPaths.logsDir());
        System.out.println("next=Go 2 will add persisted local state and config files.");
    }
}
