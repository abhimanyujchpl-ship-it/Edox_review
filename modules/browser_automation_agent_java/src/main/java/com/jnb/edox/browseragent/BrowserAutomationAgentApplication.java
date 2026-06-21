package com.jnb.edox.browseragent;

import java.io.IOException;
import java.util.List;
import java.util.Map;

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
            printBootstrap(config);

            if (hasArg(args, "--bootstrap-only")) {
                System.out.println("status=bootstrap_only");
                return;
            }
            if (hasArg(args, "--browser-self-test")) {
                Map<String, Object> result = new BrowserRuntime(config).selfTest();
                System.out.println("status=browser_self_test_ok");
                System.out.println("title=" + firstText(result.get("title")));
                System.out.println("final_url=" + firstText(result.get("final_url")));
                System.out.println("screenshot_path=" + firstText(result.get("screenshot_path")));
                return;
            }
            if (hasArg(args, "--gst-ims-self-test")) {
                Map<String, Object> result = new BrowserRuntime(config).gstImsSelfTest();
                System.out.println("status=gst_ims_self_test_ok");
                System.out.println("download_file_count=" + firstText(result.get("download_file_count")));
                System.out.println("downloads_dir=" + firstText(result.get("downloads_dir")));
                System.out.println("result=" + JsonSupport.toJson(result));
                return;
            }
            if (hasArg(args, "--traces-download-self-test")) {
                Map<String, Object> result = new BrowserRuntime(config).tracesDownloadSelfTest();
                System.out.println("status=traces_download_self_test_ok");
                System.out.println("download_file_count=" + firstText(result.get("download_file_count")));
                System.out.println("downloads_dir=" + firstText(result.get("downloads_dir")));
                System.out.println("result=" + JsonSupport.toJson(result));
                return;
            }
            if (hasArg(args, "--income-tax-26as-self-test")) {
                Map<String, Object> result = new BrowserRuntime(config).incomeTaxForm26asSelfTest();
                System.out.println("status=income_tax_26as_self_test_ok");
                System.out.println("download_file_count=" + firstText(result.get("download_file_count")));
                System.out.println("downloads_dir=" + firstText(result.get("downloads_dir")));
                System.out.println("result=" + JsonSupport.toJson(result));
                return;
            }

            AutomationAgentClient client = new AutomationAgentClient(config);
            if (!config.agentToken().isBlank()) {
                register(config, store, client);
                runIfRequested(args, config, client);
                return;
            }

            boolean paired = pair(config, store, client, hasArg(args, "--pair-wait"));
            if (paired) {
                runIfRequested(args, config, client);
            }
        } catch (IllegalArgumentException ex) {
            System.err.println("Edox Java Browser Automation Agent");
            System.err.println("status=config_error");
            System.err.println("error=" + ex.getMessage());
            System.exit(2);
        } catch (BackendApiException ex) {
            System.err.println("Edox Java Browser Automation Agent");
            System.err.println("status=backend_error");
            System.err.println("http_status=" + ex.statusCode());
            System.err.println("error=" + ex.getMessage());
            System.exit(4);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            System.err.println("Edox Java Browser Automation Agent");
            System.err.println("status=interrupted");
            System.exit(5);
        } catch (IOException ex) {
            System.err.println("Edox Java Browser Automation Agent");
            System.err.println("status=io_error");
            System.err.println("error=" + ex.getMessage());
            System.exit(3);
        }
    }

    private static void printBootstrap(AgentConfig config) {
        System.out.println("Edox Java Browser Automation Agent");
        System.out.println("status=bootstrap");
        System.out.println("version=" + config.version());
        System.out.println("api_base_url=" + config.apiBaseUrl());
        System.out.println("agent_id=" + config.agentId());
        System.out.println("agent_token=" + config.maskedAgentToken());
        System.out.println("browser_channel=" + config.browserChannel());
        System.out.println("visible_browser=" + config.visibleBrowser());
        System.out.println("default_headless=" + config.defaultHeadless());
        System.out.println("poll_interval_ms=" + config.pollInterval().toMillis());
        System.out.println("request_timeout_ms=" + config.requestTimeout().toMillis());
        System.out.println("visible_concurrency=" + config.visibleConcurrency());
        System.out.println("headless_concurrency=" + config.headlessConcurrency());
        System.out.println("modules=" + String.join(",", config.moduleKeys()));
        System.out.println("work_dir=" + AgentPaths.rootDir());
        System.out.println("config_path=" + AgentPaths.configPath());
        System.out.println("state_path=" + AgentPaths.statePath());
        System.out.println("logs_dir=" + AgentPaths.logsDir());
        System.out.println("download_dir=" + config.downloadDir());
    }

    private static void register(AgentConfig config, LocalAgentStore store, AutomationAgentClient client) throws IOException, InterruptedException {
        Map<String, Object> response = client.register(config);
        String token = firstText(response.get("agent_token"), config.agentToken());
        store.saveAgentToken(token, client.apiBaseUrl(), response.get("poll_interval_ms"));
        System.out.println("status=registered");
        System.out.println("poll_interval_ms=" + firstText(response.get("poll_interval_ms"), config.pollInterval().toMillis()));
        Map<String, Object> heartbeat = client.heartbeat(config, List.of(), config.fullCapacity());
        System.out.println("status=heartbeat_ok");
        System.out.println("heartbeat_poll_interval_ms=" + firstText(heartbeat.get("poll_interval_ms"), config.pollInterval().toMillis()));
    }

    private static boolean pair(AgentConfig config, LocalAgentStore store, AutomationAgentClient client, boolean waitForPairing) throws IOException, InterruptedException {
        String pairCode = store.pairingCode().orElse("");
        if (pairCode.isBlank()) {
            Map<String, Object> start = client.pairStart(config);
            store.savePairing(start);
            pairCode = firstText(start.get("pair_code"));
            System.out.println("status=pairing_required");
            System.out.println("pair_code=" + pairCode);
            System.out.println("expires_at=" + firstText(start.get("expires_at")));
            System.out.println("verify_hint=" + firstText(start.get("verify_hint"), "Enter this code in Edox > External Connectors > Browser Agent."));
            if (!waitForPairing) {
                System.out.println("next=Complete this code in the frontend, then run the agent again to claim the token.");
                return false;
            }
        }

        while (true) {
            Map<String, Object> poll = client.pairPoll(pairCode);
            String status = firstText(poll.get("status")).toLowerCase();
            if ("paired".equals(status) && !firstText(poll.get("agent_token")).isBlank()) {
                String token = firstText(poll.get("agent_token"));
                String apiBaseUrl = firstText(poll.get("api_base_url"), config.apiBaseUrl());
                client.setAgentToken(token);
                client.setApiBaseUrl(apiBaseUrl);
                store.saveAgentToken(token, apiBaseUrl, poll.get("poll_interval_ms"));
                System.out.println("status=paired");
                System.out.println("api_base_url=" + apiBaseUrl);
                register(config, store, client);
                return true;
            }
            if ("pending".equals(status)) {
                store.savePairingPending(poll);
                System.out.println("status=pairing_pending");
                System.out.println("pair_code=" + pairCode);
                System.out.println("expires_at=" + firstText(poll.get("expires_at")));
                if (!waitForPairing) {
                    System.out.println("next=Complete this code in the frontend, then run the agent again to claim the token.");
                    return false;
                }
                Thread.sleep(Math.max(1000L, millis(poll.get("poll_interval_ms"), config.pollInterval().toMillis())));
                continue;
            }
            System.out.println("status=pairing_" + (status.isBlank() ? "unknown" : status));
            System.out.println("detail=" + firstText(poll.get("detail")));
            return false;
        }
    }

    private static void runIfRequested(String[] args, AgentConfig config, AutomationAgentClient client) throws IOException, InterruptedException {
        boolean once = hasArg(args, "--once");
        boolean loop = hasArg(args, "--loop");
        if (!once && !loop) {
            System.out.println("next=Run with --once to poll one job, --loop to keep polling, or --browser-self-test to validate the local browser runtime.");
            return;
        }

        JobRunner runner = new JobRunner(config, client);
        do {
            runner.pollAndRunOnce();
            if (!loop) {
                return;
            }
            Thread.sleep(config.pollInterval().toMillis());
            client.heartbeat(config, List.of(), config.fullCapacity());
        } while (true);
    }

    private static boolean hasArg(String[] args, String expected) {
        for (String arg : args) {
            if (expected.equalsIgnoreCase(arg)) {
                return true;
            }
        }
        return false;
    }

    private static String firstText(Object... values) {
        for (Object value : values) {
            String text = value == null ? "" : String.valueOf(value).trim();
            if (!text.isBlank()) {
                return text;
            }
        }
        return "";
    }

    private static long millis(Object value, long fallback) {
        try {
            return Long.parseLong(firstText(value));
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }
}
