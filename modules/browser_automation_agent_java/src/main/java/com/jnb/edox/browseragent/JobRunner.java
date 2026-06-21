package com.jnb.edox.browseragent;

import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

public final class JobRunner {
    private final AgentConfig config;
    private final AutomationAgentClient client;

    public JobRunner(AgentConfig config, AutomationAgentClient client) {
        this.config = config;
        this.client = client;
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
                "message", "Java browser agent accepted the job; browser runtime will be enabled in Go 5.",
                "details", Map.of(
                        "runtime", "java",
                        "go", "4",
                        "timestamp", OffsetDateTime.now().toString()
                )
        ));

        client.failJob(jobId, Map.of(
                "agent_id", config.agentId(),
                "code", "BROWSER_RUNTIME_PENDING",
                "message", "Java browser runtime is not enabled yet. Go 4 verifies queue/status plumbing; Go 5 adds visible browser execution.",
                "details", Map.of(
                        "module", module,
                        "action", action,
                        "runtime", "java-browser-agent",
                        "next_go", "Go 5 visible browser runtime"
                )
        ));

        System.out.println("status=job_failed_runtime_pending");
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
