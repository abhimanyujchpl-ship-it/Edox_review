package com.jnb.edox.browseragent;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

public final class AutomationAgentClient {
    private final HttpClient httpClient;
    private String apiBaseUrl;
    private final String agentId;
    private String agentToken;
    private final Duration requestTimeout;

    public AutomationAgentClient(AgentConfig config) {
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(config.requestTimeout())
                .build();
        this.apiBaseUrl = config.apiBaseUrl();
        this.agentId = config.agentId();
        this.agentToken = config.agentToken();
        this.requestTimeout = config.requestTimeout();
    }

    public void setAgentToken(String agentToken) {
        this.agentToken = AgentConfig.clean(agentToken);
    }

    public void setApiBaseUrl(String apiBaseUrl) {
        String normalized = AgentConfig.normalizeApiBase(apiBaseUrl);
        if (!normalized.isBlank()) {
            this.apiBaseUrl = normalized;
        }
    }

    public String apiBaseUrl() {
        return apiBaseUrl;
    }

    public Map<String, Object> pairStart(AgentConfig config) throws IOException, InterruptedException {
        return post("/automation-agent/pair/start", config.agentPayload());
    }

    public Map<String, Object> pairPoll(String pairCode) throws IOException, InterruptedException {
        return post("/automation-agent/pair/poll", Map.of(
                "agent_id", agentId,
                "pair_code", pairCode
        ));
    }

    public Map<String, Object> register(AgentConfig config) throws IOException, InterruptedException {
        return post("/automation-agent/register", config.agentPayload());
    }

    public Map<String, Object> heartbeat(AgentConfig config, Iterable<String> runningJobIds, Map<String, Object> capacity) throws IOException, InterruptedException {
        Map<String, Object> payload = new LinkedHashMap<>(config.agentPayload());
        payload.put("running_jobs", runningJobIds);
        payload.put("capacity", capacity);
        return post("/automation-agent/heartbeat", payload);
    }

    public Map<String, Object> nextJob(AgentConfig config, Map<String, Object> capacity) throws IOException, InterruptedException {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("agent_id", config.agentId());
        payload.put("capacity", capacity);
        payload.put("modules", config.moduleKeys());
        return post("/automation-agent/jobs/next", payload);
    }

    public Map<String, Object> updateJob(String jobId, Map<String, Object> payload) throws IOException, InterruptedException {
        return post("/automation-agent/jobs/" + encodePath(jobId) + "/status", payload);
    }

    public Map<String, Object> completeJob(String jobId, Map<String, Object> payload) throws IOException, InterruptedException {
        return post("/automation-agent/jobs/" + encodePath(jobId) + "/complete", payload);
    }

    public Map<String, Object> failJob(String jobId, Map<String, Object> payload) throws IOException, InterruptedException {
        return post("/automation-agent/jobs/" + encodePath(jobId) + "/fail", payload);
    }

    private Map<String, Object> post(String path, Map<String, Object> payload) throws IOException, InterruptedException {
        String body = JsonSupport.toJson(payload);
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(apiBaseUrl + path))
                .timeout(requestTimeout)
                .header("content-type", "application/json")
                .header("x-agent-id", agentId)
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (!agentToken.isBlank()) {
            builder.header("x-agent-token", agentToken);
        }

        HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        Map<String, Object> responseBody = response.body() == null || response.body().isBlank()
                ? new LinkedHashMap<>()
                : JsonSupport.objectFromJson(response.body());
        if (response.statusCode() < 200 || response.statusCode() >= 300) {
            String detail = firstText(responseBody.get("detail"), responseBody.get("message"), "HTTP " + response.statusCode());
            throw new BackendApiException(response.statusCode(), detail);
        }
        return responseBody;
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

    private static String encodePath(String value) {
        return java.net.URLEncoder.encode(value == null ? "" : value, java.nio.charset.StandardCharsets.UTF_8)
                .replace("+", "%20");
    }
}
