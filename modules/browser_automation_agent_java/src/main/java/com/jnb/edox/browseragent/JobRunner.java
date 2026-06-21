package com.jnb.edox.browseragent;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

public final class JobRunner {
    private final AgentConfig config;
    private final AutomationAgentClient client;
    private final BrowserRuntime browserRuntime;

    public JobRunner(AgentConfig config, AutomationAgentClient client) {
        this.config = config;
        this.client = client;
        this.browserRuntime = new BrowserRuntime(config);
    }

    public boolean pollAndRunOnce() throws IOException, InterruptedException {
        Map<String, Object> next = client.nextJob(config, config.fullCapacity());
        Object jobValue = next.get("job");
        if (!(jobValue instanceof Map<?, ?> rawJob)) {
            System.out.println("status=no_job");
            return false;
        }

        Map<String, Object> job = normalizeMap(rawJob);
        String jobId = firstText(job.get("id"));
        String module = firstText(job.get("module"));
        String action = firstText(job.get("action"));
        System.out.println("status=job_claimed");
        System.out.println("job_id=" + jobId);
        System.out.println("job_module=" + module);
        System.out.println("job_action=" + action);

        client.updateJob(jobId, Map.of(
                "agent_id", config.agentId(),
                "state", "starting",
                "message", "Starting " + module + ":" + action + " on Java browser agent.",
                "details", Map.of(
                        "runtime", "java-playwright",
                        "go", "9",
                        "timestamp", OffsetDateTime.now().toString()
                )
        ));

        try {
            client.updateJob(jobId, Map.of(
                    "agent_id", config.agentId(),
                    "state", "browser_opened",
                    "message", "Opening " + module + " portal for " + action + ".",
                    "details", Map.of(
                            "module", module,
                            "action", action,
                            "runtime", "java-playwright",
                            "go", "9",
                            "timestamp", OffsetDateTime.now().toString()
                    )
            ));
            Map<String, Object> result = browserRuntime.runPortalSmoke(job);
            client.completeJob(jobId, Map.of(
                    "agent_id", config.agentId(),
                    "state", "completed",
                    "result", result
            ));
            System.out.println("status=job_completed");
            System.out.println("screenshot_path=" + firstText(result.get("screenshot_path")));
        } catch (BrowserRuntimeException ex) {
            client.failJob(jobId, Map.of(
                    "agent_id", config.agentId(),
                    "code", ex.code(),
                    "message", ex.getMessage(),
                    "details", ex.details()
            ));
            System.out.println("status=job_failed");
            System.out.println("error_code=" + ex.code());
            System.out.println("error=" + ex.getMessage());
        }
        return true;
    }

    public void completePlaceholder(String jobId, Map<String, Object> result) throws IOException, InterruptedException {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("agent_id", config.agentId());
        payload.put("state", "completed");
        payload.put("result", result);
        client.completeJob(jobId, payload);
    }

    private static Map<String, Object> normalizeMap(Map<?, ?> raw) {
        Map<String, Object> normalized = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : raw.entrySet()) {
            normalized.put(String.valueOf(entry.getKey()), entry.getValue());
        }
        return normalized;
    }

    private static String firstText(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }
}
