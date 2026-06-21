package com.jnb.edox.browseragent;

import java.io.IOException;

public final class BrowserAutomationAgentApplication {
    private BrowserAutomationAgentApplication() {
    }

    public static void main(String[] args) {
        try {
            LocalAgentStore store = LocalAgentStore.load();
            AgentConfig config = AgentConfig.load(store);
            config.validate();
            store.ensureRuntimeDirectories(config);
            store.persistBootstrapState(config);

            System.out.println("Edox Java Browser Automation Agent");
            System.out.println("status=bootstrap");
            System.out.println("api_base_url=" + config.apiBaseUrl());
            System.out.println("agent_id=" + config.agentId());
            System.out.println("agent_token=" + config.maskedAgentToken());
            System.out.println("browser_channel=" + config.browserChannel());
            System.out.println("visible_browser=" + config.visibleBrowser());
            System.out.println("default_headless=" + config.defaultHeadless());
            System.out.println("poll_interval_ms=" + config.pollInterval().toMillis());
            System.out.println("work_dir=" + AgentPaths.rootDir());
            System.out.println("config_path=" + AgentPaths.configPath());
            System.out.println("state_path=" + AgentPaths.statePath());
            System.out.println("logs_dir=" + AgentPaths.logsDir());
            System.out.println("download_dir=" + config.downloadDir());
            System.out.println("next=Go 3 will add backend pairing/register contract calls.");
        } catch (IllegalArgumentException ex) {
            System.err.println("Edox Java Browser Automation Agent");
            System.err.println("status=config_error");
            System.err.println("error=" + ex.getMessage());
            System.exit(2);
        } catch (IOException ex) {
            System.err.println("Edox Java Browser Automation Agent");
            System.err.println("status=io_error");
            System.err.println("error=" + ex.getMessage());
            System.exit(3);
        }
    }
}
