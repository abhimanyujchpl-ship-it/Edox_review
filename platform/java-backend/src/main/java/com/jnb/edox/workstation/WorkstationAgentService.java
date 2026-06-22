package com.jnb.edox.workstation;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.auth.AuthService;
import com.jnb.edox.auth.AuthenticatedUser;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
public class WorkstationAgentService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final int STATE_ROW_ID = 1;
    private static final String TABLE = "workstation_agent_state";
    private static final int DEFAULT_POLL_INTERVAL_MS = 5000;
    private static final int DEFAULT_SYNC_POLL_INTERVAL_SECONDS = 5;
    private static final String BROWSER_AGENT_PACKAGE_NAME = "EdoxBrowserAgent-0.1.0-win-x64.zip";
    private static final Set<String> BROWSER_MODULES = Set.of("gst", "traces", "income_tax");
    private static final Set<String> BROWSER_ACTIONS = Set.of(
            "smoke_open_portal",
            "open_login",
            "prepare_login",
            "login_wait",
            "download_wait",
            "gst_returns_dashboard",
            "gst_ims_download_wait",
            "traces_requested_downloads",
            "traces_download_wait",
            "income_tax_form26as",
            "income_tax_form26as_download_wait"
    );
    private static final List<String> STATE_KEYS = List.of(
            "syncRuns",
            "syncAgentJobs",
            "syncAgentBatches",
            "syncRegistrations",
            "syncPairings",
            "automationPairings",
            "automationAgents",
            "automationJobs",
            "automationEvents"
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final AuthService authService;
    private final ObjectMapper objectMapper = new ObjectMapper();
    private final SecureRandom secureRandom = new SecureRandom();
    private final String agentSharedToken;
    private final String collectorPublicApiBaseUrl;
    private final String browserAgentPublicApiBaseUrl;
    private final String browserAgentPackagePath;

    public WorkstationAgentService(
            ObjectProvider<JdbcTemplate> jdbcTemplateProvider,
            AuthService authService,
            @Value("${edox.agent.shared-token:change-me-agent-token}") String agentSharedToken,
            @Value("${edox.collector.public-api-base-url:}") String collectorPublicApiBaseUrl,
            @Value("${edox.browser-agent.public-api-base-url:}") String browserAgentPublicApiBaseUrl,
            @Value("${edox.browser-agent.package-path:}") String browserAgentPackagePath
    ) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.authService = authService;
        this.agentSharedToken = firstText(agentSharedToken, "change-me-agent-token");
        this.collectorPublicApiBaseUrl = firstText(collectorPublicApiBaseUrl);
        this.browserAgentPublicApiBaseUrl = firstText(browserAgentPublicApiBaseUrl);
        this.browserAgentPackagePath = firstText(browserAgentPackagePath);
    }

    public record FileResponse(Object content, long contentLength, String contentType, String filename) {
        public FileResponse(byte[] content, String contentType, String filename) {
            this(content, content.length, contentType, filename);
        }
    }

    public Object handleSync(
            Authentication authentication,
            String method,
            String path,
            Map<String, String> params,
            Map<String, Object> payload,
            String xAgentToken,
            String requestApiBaseUrl
    ) {
        String normalized = normalizePath(path);

        if (normalized.isBlank() || "health".equals(normalized)) {
            return map("status", "ok", "service", "sync", "runtime", "java-spring-boot");
        }
        if (normalized.equals("collector/download") || normalized.equals("collector/v2/download")) {
            return new FileResponse(
                    ("Tally Collector V2 executable remains a local Windows agent. Java exposes its backend API contract.\n")
                            .getBytes(StandardCharsets.UTF_8),
                    "text/plain",
                    "collector-agent-v2-external.txt"
            );
        }
        if (normalized.equals("collector/bootstrap") && firstText(xAgentToken).isBlank()) {
            return collectorBootstrap(null, params, payload, xAgentToken, requestApiBaseUrl);
        }

        Map<String, List<Map<String, Object>>> state = loadState();

        if (normalized.equals("collector/bootstrap")) {
            return collectorBootstrap(state, params, payload, xAgentToken, requestApiBaseUrl);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("collector/pair/start")) {
            return collectorPairStart(state, payload);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("collector/pair/poll")) {
            return collectorPairPoll(state, payload, requestApiBaseUrl);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("collector/pair/complete")) {
            return collectorPairComplete(authentication, state, payload);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("collector/pair/reset")) {
            return collectorPairReset(authentication, state, payload);
        }
        if ("GET".equalsIgnoreCase(method) && normalized.equals("history")) {
            requireUser(authentication);
            return listSyncRuns(state, params);
        }
        if ("GET".equalsIgnoreCase(method) && normalized.startsWith("history/")) {
            requireUser(authentication);
            return syncRunOr404(state, asLong(after(normalized, "history/"), 0L));
        }
        if ("GET".equalsIgnoreCase(method) && normalized.equals("workflow-state")) {
            requireUser(authentication);
            return syncWorkflowState(state, params);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("trigger")) {
            return triggerSync(authentication, state, payload);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("offline-source")) {
            requireUser(authentication);
            return map("success", true, "status", "stored", "offline_source", withId(payload, "offline-source"));
        }
        if ("GET".equalsIgnoreCase(method) && normalized.startsWith("enrichment-status/")) {
            requireUser(authentication);
            Map<String, Object> run = syncRunOr404(state, asLong(after(normalized, "enrichment-status/"), 0L));
            return map("run_id", run.get("id"), "status", run.get("status"), "progress_note", run.get("progress_note"));
        }
        if (normalized.equals("agent/register") && "POST".equalsIgnoreCase(method)) {
            return syncAgentRegister(state, params, payload, xAgentToken);
        }
        if (normalized.equals("agent/job") && "GET".equalsIgnoreCase(method)) {
            return syncAgentJob(state, params, xAgentToken);
        }
        if (normalized.equals("agent/job/status") && "GET".equalsIgnoreCase(method)) {
            return syncAgentPollStatus(state, params, xAgentToken);
        }
        if (normalized.startsWith("agent/company/") && normalized.endsWith("/name") && "GET".equalsIgnoreCase(method)) {
            String idText = normalized.substring("agent/company/".length(), normalized.length() - "/name".length());
            return syncCompanyName(asLong(idText, 0L));
        }
        if (normalized.startsWith("agent/job/")) {
            return syncAgentJobAction(state, method, normalized, payload, params, xAgentToken);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.startsWith("cancel/")) {
            requireUser(authentication);
            return updateSyncRunStatus(state, asLong(after(normalized, "cancel/"), 0L), "cancelled", "cancelled", null);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.startsWith("history/") && normalized.endsWith("/accept-partial")) {
            requireUser(authentication);
            String runId = normalized.substring("history/".length(), normalized.length() - "/accept-partial".length());
            return updateSyncRunStatus(state, asLong(runId, 0L), "partial", "success", "Partial sync accepted from Java compatibility route.");
        }
        if ("POST".equalsIgnoreCase(method) && normalized.startsWith("history/") && normalized.endsWith("/resume")) {
            requireUser(authentication);
            String runId = normalized.substring("history/".length(), normalized.length() - "/resume".length());
            return resumeSync(authentication, state, asLong(runId, 0L), payload);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("test-connection")) {
            requireUser(authentication);
            return map("success", true, "status", "ok", "boundary", "external_collector_agent");
        }
        if ("GET".equalsIgnoreCase(method) && normalized.startsWith("company-stats/")) {
            requireUser(authentication);
            return syncCompanyStats(state, asLong(after(normalized, "company-stats/"), 0L));
        }
        if ("GET".equalsIgnoreCase(method) && normalized.startsWith("agent/status/")) {
            requireUser(authentication);
            return syncAgentStatus(state, asLong(after(normalized, "agent/status/"), 0L));
        }

        requireUser(authentication);
        return map("success", true, "status", "ok", "path", normalized, "items", List.of(), "rows", List.of(), "total", 0);
    }

    public Object handleAutomation(
            Authentication authentication,
            String method,
            String path,
            Map<String, String> params,
            Map<String, Object> payload,
            String xAgentId,
            String xAgentToken,
            String requestApiBaseUrl
    ) {
        String normalized = normalizePath(path);

        if (normalized.isBlank() || "health".equals(normalized)) {
            return map("status", "ok", "service", "automation-agent", "runtime", "java-spring-boot");
        }
        if (("GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method)) && normalized.equals("download")) {
            return browserAgentDownload();
        }

        Map<String, List<Map<String, Object>>> state = loadState();

        if ("POST".equalsIgnoreCase(method) && normalized.equals("pair/start")) {
            return automationPairStart(state, payload);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("pair/poll")) {
            return automationPairPoll(state, payload, requestApiBaseUrl);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("pair/complete")) {
            return automationPairComplete(authentication, state, payload);
        }
        if (normalized.startsWith("workflows/") && normalized.endsWith("/manifest") && "GET".equalsIgnoreCase(method)) {
            verifyAutomationAgent(state, xAgentId, xAgentToken, firstText(value(payload, "agent_id")));
            return automationWorkflowManifest(normalized, params);
        }
        if (normalized.startsWith("workflows/") && normalized.endsWith("/source") && "GET".equalsIgnoreCase(method)) {
            verifyAutomationAgent(state, xAgentId, xAgentToken, firstText(value(payload, "agent_id")));
            throw new ApiException(HttpStatus.NOT_FOUND, "No server workflow package is published for this module/action.");
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("register")) {
            return automationRegister(state, payload, xAgentId, xAgentToken);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("heartbeat")) {
            return automationHeartbeat(state, payload, xAgentId, xAgentToken);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("jobs/next")) {
            return automationNextJob(state, payload, xAgentId, xAgentToken);
        }
        if (normalized.startsWith("jobs/") && "POST".equalsIgnoreCase(method)) {
            return automationJobAction(state, normalized, payload, xAgentId, xAgentToken);
        }
        if ("POST".equalsIgnoreCase(method) && normalized.equals("jobs")) {
            return automationCreateJob(authentication, state, payload);
        }
        if ("GET".equalsIgnoreCase(method) && normalized.equals("jobs")) {
            requireUser(authentication);
            return map("items", listRows(state.get("automationJobs"), asInt(params.get("limit"), 20)));
        }
        if ("GET".equalsIgnoreCase(method) && normalized.startsWith("jobs/")) {
            requireUser(authentication);
            return map("job", automationJobDetail(state, asLong(after(normalized, "jobs/"), 0L)));
        }
        if ("GET".equalsIgnoreCase(method) && normalized.equals("agents")) {
            requireUser(authentication);
            return map("items", listRows(state.get("automationAgents"), 100));
        }

        requireUser(authentication);
        return map("success", true, "status", "ok", "path", normalized, "items", List.of(), "rows", List.of(), "total", 0);
    }

    private Object collectorBootstrap(
            Map<String, List<Map<String, Object>>> state,
            Map<String, String> params,
            Map<String, Object> payload,
            String xAgentToken,
            String requestApiBaseUrl
    ) {
        String agentId = firstText(params.get("agent_id"), params.get("agentId"), value(payload, "agent_id"), value(payload, "agentId"));
        Map<String, Object> registration = state == null ? null : findSyncRegistration(state, agentId, xAgentToken);
        boolean hasAgentToken = registration != null && !isSharedToken(xAgentToken);
        return map(
                "api_base_url", syncApiBaseUrl(requestApiBaseUrl),
                "pairing_required", !hasAgentToken,
                "has_agent_token", hasAgentToken,
                "pair_start_path", "/api/sync/collector/pair/start",
                "pair_poll_path", "/api/sync/collector/pair/poll",
                "verify_hint", "Use the pair code in Connectors > Sync > Pair Collector.",
                "poll_interval_seconds", 8
        );
    }

    private Object collectorPairStart(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        String agentId = firstText(value(payload, "agent_id"), value(payload, "agentId"));
        if (agentId.length() < 3 || agentId.length() > 120) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid agent_id");
        }
        expirePairings(state.get("syncPairings"));
        Map<String, Object> existing = state.get("syncPairings").stream()
                .filter(row -> Objects.equals(agentId, firstText(row.get("agent_id"))))
                .filter(row -> "pending".equals(firstText(row.get("status"))))
                .filter(row -> !isExpired(row.get("expires_at")))
                .max(Comparator.comparing(row -> asLong(row.get("id"), 0L)))
                .orElse(null);
        if (existing != null) {
            saveState(state);
            return collectorPairStartOut(existing);
        }
        Map<String, Object> pairing = new LinkedHashMap<>();
        pairing.put("id", nextId(state.get("syncPairings")));
        pairing.put("pair_code", uniquePairCode(state.get("syncPairings")));
        pairing.put("agent_id", agentId);
        pairing.put("collector_version", firstText(value(payload, "collector_version"), value(payload, "collectorVersion")));
        pairing.put("machine_name", firstText(value(payload, "machine_name"), value(payload, "machineName")));
        pairing.put("requested_api_base_url", firstText(value(payload, "requested_api_base_url"), value(payload, "requestedApiBaseUrl")));
        pairing.put("status", "pending");
        pairing.put("expires_at", now().plusMinutes(15).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME));
        state.get("syncPairings").add(pairing);
        saveState(state);
        return collectorPairStartOut(pairing);
    }

    private Object collectorPairPoll(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, String requestApiBaseUrl) {
        expirePairings(state.get("syncPairings"));
        String pairCode = normalizePairCode(value(payload, "pair_code"));
        String agentId = firstText(value(payload, "agent_id"), value(payload, "agentId"));
        Map<String, Object> pairing = state.get("syncPairings").stream()
                .filter(row -> Objects.equals(pairCode, firstText(row.get("pair_code"))))
                .filter(row -> Objects.equals(agentId, firstText(row.get("agent_id"))))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Pairing code not found"));
        String status = firstText(pairing.get("status"));
        if ("pending".equals(status)) {
            saveState(state);
            return map(
                    "status", pairing.get("status"),
                    "expires_at", pairing.get("expires_at"),
                    "poll_interval_seconds", DEFAULT_SYNC_POLL_INTERVAL_SECONDS,
                    "detail", "Waiting for approval in web app"
            );
        }
        if ("completed".equals(status)) {
            String token = firstText(pairing.get("issued_agent_token"));
            if (token.isBlank()) {
                throw new ApiException(HttpStatus.CONFLICT, "Pairing completed without token");
            }
            pairing.put("status", "claimed");
            pairing.put("claimed_at", nowString());
            pairing.remove("issued_agent_token");
            saveState(state);
            return map(
                    "status", "paired",
                    "expires_at", pairing.get("expires_at"),
                    "api_base_url", syncApiBaseUrl(requestApiBaseUrl),
                    "agent_token", token,
                    "poll_interval_seconds", DEFAULT_SYNC_POLL_INTERVAL_SECONDS,
                    "detail", "Pairing complete"
            );
        }
        saveState(state);
        return map(
                "status", status,
                "expires_at", pairing.get("expires_at"),
                "poll_interval_seconds", DEFAULT_SYNC_POLL_INTERVAL_SECONDS,
                "detail", "Pairing is no longer active"
        );
    }

    private Object collectorPairComplete(Authentication authentication, Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        AuthenticatedUser user = requireUser(authentication);
        expirePairings(state.get("syncPairings"));
        String pairCode = normalizePairCode(value(payload, "pair_code"));
        Map<String, Object> pairing = state.get("syncPairings").stream()
                .filter(row -> Objects.equals(pairCode, firstText(row.get("pair_code"))))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Pairing code not found"));
        if (!"pending".equals(firstText(pairing.get("status")))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Pairing code is " + firstText(pairing.get("status")));
        }
        if (isExpired(pairing.get("expires_at"))) {
            pairing.put("status", "expired");
            saveState(state);
            throw new ApiException(HttpStatus.BAD_REQUEST, "Pairing code expired");
        }
        long companyId = firstPositiveLong(value(payload, "company_id"), value(payload, "companyId"));
        Long workspaceId = null;
        if (user.workspaceId() != null) {
            workspaceId = user.workspaceId().longValue();
        } else if (user.licenseId() != null) {
            workspaceId = user.licenseId().longValue();
        }
        String token = generateToken();
        Map<String, Object> registration = state.get("syncRegistrations").stream()
                .filter(row -> Objects.equals(firstText(row.get("agent_id")), firstText(pairing.get("agent_id"))))
                .findFirst()
                .orElse(null);
        if (registration == null) {
            registration = new LinkedHashMap<>();
            registration.put("id", nextId(state.get("syncRegistrations")));
            registration.put("agent_id", pairing.get("agent_id"));
            state.get("syncRegistrations").add(registration);
        }
        registration.put("agent_token", token);
        registration.put("status", "active");
        registration.put("collector_version", pairing.get("collector_version"));
        registration.put("machine_name", pairing.get("machine_name"));
        registration.put("workspace_id", workspaceId);
        registration.put("company_id", companyId > 0 ? companyId : null);
        registration.put("paired_by_user_id", user.id());
        registration.put("paired_at", nowString());
        registration.put("last_seen_at", nowString());

        pairing.put("status", "completed");
        pairing.put("workspace_id", workspaceId);
        pairing.put("company_id", companyId > 0 ? companyId : null);
        pairing.put("completed_by_user_id", user.id());
        pairing.put("completed_at", nowString());
        pairing.put("issued_agent_token", token);
        saveState(state);
        return map(
                "pair_code", pairing.get("pair_code"),
                "status", pairing.get("status"),
                "agent_id", pairing.get("agent_id"),
                "workspace_id", workspaceId,
                "company_id", companyId > 0 ? companyId : null,
                "completed_at", pairing.get("completed_at")
        );
    }

    private Object collectorPairReset(Authentication authentication, Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        AuthenticatedUser user = requireUser(authentication);
        long companyId = firstPositiveLong(value(payload, "company_id"), value(payload, "companyId"));
        int revoked = 0;
        for (Map<String, Object> row : state.get("syncRegistrations")) {
            boolean sameUser = asLong(row.get("paired_by_user_id"), -1L) == user.id();
            boolean sameCompany = companyId <= 0 || asLong(row.get("company_id"), companyId) == companyId;
            if (sameUser && sameCompany && "active".equals(firstText(row.get("status")))) {
                row.put("status", "revoked");
                row.put("revoked_at", nowString());
                revoked++;
            }
        }
        int expired = 0;
        for (Map<String, Object> row : state.get("syncPairings")) {
            if (Set.of("pending", "completed", "claimed").contains(firstText(row.get("status")))) {
                row.put("status", "expired");
                expired++;
            }
        }
        saveState(state);
        return map("revoked_registration_count", revoked, "expired_pairing_count", expired, "company_scope_count", companyId > 0 ? 1 : 0);
    }

    private Object triggerSync(Authentication authentication, Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        AuthenticatedUser user = requireUser(authentication);
        long companyId = firstPositiveLong(value(payload, "company_id"), value(payload, "companyId"));
        if (companyId <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "company_id is required");
        }
        long runId = nextId(state.get("syncRuns"));
        String module = firstText(value(payload, "module"), "all").toLowerCase(Locale.ROOT);
        Map<String, Object> run = defaultSyncRun(runId, companyId, module);
        run.put("entity_book_id", nullableLong(value(payload, "entity_book_id"), value(payload, "entityBookId")));
        run.put("sync_type", firstText(value(payload, "sync_type"), value(payload, "syncType"), "manual"));
        run.put("strategy", firstText(value(payload, "strategy"), "offline_only"));
        run.put("load_mode", firstText(value(payload, "load_mode"), value(payload, "loadMode"), "full"));
        run.put("offline_source_id", nullableLong(value(payload, "offline_source_id"), value(payload, "offlineSourceId")));
        run.put("date_from", nullableText(value(payload, "date_from"), value(payload, "dateFrom")));
        run.put("date_to", nullableText(value(payload, "date_to"), value(payload, "dateTo")));
        run.put("triggered_by", "java:" + user.username());
        run.put("requested_by_user_id", user.id());
        run.put("workspace_id", user.workspaceId());
        state.get("syncRuns").add(run);

        Map<String, Object> job = defaultSyncJob(nextId(state.get("syncAgentJobs")), run);
        job.put("requested_by_user_id", user.id());
        job.put("target_agent_id", nullableText(value(payload, "target_agent_id"), value(payload, "targetAgentId")));
        state.get("syncAgentJobs").add(job);
        saveState(state);
        return run;
    }

    private Object resumeSync(Authentication authentication, Map<String, List<Map<String, Object>>> state, long sourceRunId, Map<String, Object> payload) {
        AuthenticatedUser user = requireUser(authentication);
        Map<String, Object> source = syncRunOr404(state, sourceRunId);
        long runId = nextId(state.get("syncRuns"));
        Map<String, Object> run = defaultSyncRun(runId, asLong(source.get("company_id"), 0L), firstText(source.get("module"), "all"));
        run.put("sync_type", "resume");
        run.put("strategy", firstText(source.get("strategy"), "offline_only"));
        run.put("load_mode", firstText(source.get("load_mode"), "full"));
        run.put("date_from", nullableText(value(payload, "date_from"), source.get("date_from")));
        run.put("date_to", nullableText(value(payload, "date_to"), source.get("date_to")));
        run.put("triggered_by", "resume:" + sourceRunId);
        run.put("requested_by_user_id", user.id());
        state.get("syncRuns").add(run);
        state.get("syncAgentJobs").add(defaultSyncJob(nextId(state.get("syncAgentJobs")), run));
        saveState(state);
        return run;
    }

    private Object syncAgentRegister(
            Map<String, List<Map<String, Object>>> state,
            Map<String, String> params,
            Map<String, Object> payload,
            String xAgentToken
    ) {
        String agentId = firstText(params.get("agent_id"), params.get("agentId"), value(payload, "agent_id"), value(payload, "agentId"));
        if (agentId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "agent_id is required");
        }
        String version = firstText(params.get("version"), value(payload, "version"), "1.0");
        Map<String, Object> registration = state.get("syncRegistrations").stream()
                .filter(row -> Objects.equals(agentId, firstText(row.get("agent_id"))))
                .findFirst()
                .orElse(null);
        if (registration == null) {
            registration = new LinkedHashMap<>();
            registration.put("id", nextId(state.get("syncRegistrations")));
            registration.put("agent_id", agentId);
            registration.put("agent_token", firstText(xAgentToken, agentSharedToken, generateToken()));
            registration.put("status", "active");
            state.get("syncRegistrations").add(registration);
        }
        registration.put("collector_version", version);
        registration.put("last_seen_at", nowString());
        saveState(state);
        return map("agent_id", agentId, "version", version, "registered", true);
    }

    private Object syncAgentJob(Map<String, List<Map<String, Object>>> state, Map<String, String> params, String xAgentToken) {
        String agentId = firstText(params.get("agent_id"), params.get("agentId"));
        if (agentId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "agent_id is required");
        }
        Map<String, Object> registration = findSyncRegistration(state, agentId, xAgentToken);
        if (registration != null) {
            registration.put("last_seen_at", nowString());
        }
        Set<String> requestedCaps = requestedCapabilities(params.get("capabilities"));
        Map<String, Object> job = selectQueuedSyncJob(state, agentId, requestedCaps);
        if (job == null) {
            saveState(state);
            return null;
        }
        Map<String, Object> run = findByLong(state.get("syncRuns"), "id", asLong(job.get("sync_run_id"), 0L));
        if (run == null || "cancelled".equals(firstText(run.get("status")))) {
            job.put("status", "cancelled");
            saveState(state);
            return null;
        }
        job.put("status", "running");
        job.put("agent_id", agentId);
        job.put("assigned_at", nowString());
        job.put("heartbeat_at", nowString());
        run.put("status", "running");
        run.put("finished_at", null);
        run.put("stage", "dates".equals(firstText(run.get("module"))) ? "dates" : "offline_import");
        run.put("stage_status", "running");
        run.put("progress_note", "Agent " + agentId + " picked job #" + job.get("id"));
        run.put("last_activity_at", nowString());
        saveState(state);
        return agentJobOut(job, run);
    }

    private Object syncAgentPollStatus(Map<String, List<Map<String, Object>>> state, Map<String, String> params, String xAgentToken) {
        String agentId = firstText(params.get("agent_id"), params.get("agentId"));
        Map<String, Object> registration = findSyncRegistration(state, agentId, xAgentToken);
        if (registration != null) {
            registration.put("last_seen_at", nowString());
        }
        Set<String> requestedCaps = requestedCapabilities(params.get("capabilities"));
        long queued = state.get("syncAgentJobs").stream().filter(row -> "queued".equals(firstText(row.get("status")))).count();
        long compatible = state.get("syncAgentJobs").stream()
                .filter(row -> "queued".equals(firstText(row.get("status"))))
                .filter(row -> agentTargetMatches(row, agentId))
                .filter(row -> capabilityMatches(firstText(row.get("module")), requestedCaps))
                .count();
        saveState(state);
        return map(
                "paired_workspace_id", registration == null ? null : registration.get("workspace_id"),
                "queued_job_count", queued,
                "compatible_job_count", compatible,
                "skipped_workspace_count", 0,
                "skipped_target_count", Math.max(0, queued - compatible),
                "skipped_capability_count", 0,
                "skipped_cancelled_count", 0,
                "detail", compatible > 0 ? "Compatible job is available." : "No compatible queued job."
        );
    }

    private Object syncAgentJobAction(
            Map<String, List<Map<String, Object>>> state,
            String method,
            String normalized,
            Map<String, Object> payload,
            Map<String, String> params,
            String xAgentToken
    ) {
        String tail = after(normalized, "agent/job/");
        String[] parts = tail.split("/");
        if (parts.length < 2 || !"POST".equalsIgnoreCase(method)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        long jobId = asLong(parts[0], 0L);
        String action = parts[1];
        Map<String, Object> job = findByLong(state.get("syncAgentJobs"), "id", jobId);
        if (job == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Agent job not found");
        }
        Map<String, Object> run = findByLong(state.get("syncRuns"), "id", asLong(job.get("sync_run_id"), 0L));
        if (run == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Sync run not found");
        }
        findSyncRegistration(state, firstText(job.get("agent_id"), params.get("agent_id"), value(payload, "agent_id")), xAgentToken);
        if ("heartbeat".equals(action)) {
            job.put("heartbeat_at", nowString());
            run.put("status", "running");
            run.put("last_activity_at", nowString());
            saveState(state);
            return map("ok", true);
        }
        if (Set.of("batch", "xml-batch", "masters-batch", "tally-dates").contains(action)) {
            return syncAgentBatch(state, job, run, action, payload);
        }
        if ("complete".equals(action)) {
            job.put("status", "success");
            job.put("completed_at", nowString());
            run.put("status", asLong(run.get("records_failed"), 0L) == 0 ? "success" : "partial");
            run.put("stage_status", "success");
            run.put("finished_at", nowString());
            run.put("last_activity_at", nowString());
            run.put("progress_note", "Agent import completed (" + asLong(run.get("records_processed"), 0L) + " processed)");
            saveState(state);
            return map("ok", true);
        }
        if ("fail".equals(action)) {
            String error = firstText(params.get("error_summary"), value(payload, "error_summary"), value(payload, "message"), "Agent failed");
            job.put("status", "failed");
            job.put("error_summary", truncate(error, 1000));
            job.put("completed_at", nowString());
            run.put("status", "failed");
            run.put("stage_status", "failed");
            run.put("error_summary", truncate(error, 1000));
            run.put("finished_at", nowString());
            run.put("last_activity_at", nowString());
            saveState(state);
            return map("ok", true);
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private FileResponse browserAgentDownload() {
        Path packagePath = resolveBrowserAgentPackagePath();
        if (packagePath == null) {
            String message = """
                    Edox Java Browser Agent package is not available on this backend.

                    Build it from modules/browser_automation_agent_java:
                    powershell -ExecutionPolicy Bypass -File .\\build_package.ps1

                    Then set edox.browser-agent.package-path to the generated zip, or place the generated package at:
                    modules/browser_automation_agent_java/target/dist/EdoxBrowserAgent-0.1.0-win-x64.zip
                    """;
            return new FileResponse(message.getBytes(StandardCharsets.UTF_8), "text/plain", "EdoxBrowserAgent-package-not-built.txt");
        }
        try {
            return new FileResponse(
                    new FileSystemResource(packagePath),
                    Files.size(packagePath),
                    "application/zip",
                    packagePath.getFileName().toString()
            );
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Unable to read Java browser agent package: " + exc.getMessage());
        }
    }

    private Path resolveBrowserAgentPackagePath() {
        List<Path> candidates = new ArrayList<>();
        if (!browserAgentPackagePath.isBlank()) {
            candidates.add(Path.of(browserAgentPackagePath));
        }

        Path userDir = Path.of(System.getProperty("user.dir", ".")).toAbsolutePath().normalize();
        Path relativePackage = Path.of("modules", "browser_automation_agent_java", "target", "dist", BROWSER_AGENT_PACKAGE_NAME);
        Path current = userDir;
        for (int i = 0; i < 6 && current != null; i++) {
            candidates.add(current.resolve(relativePackage));
            current = current.getParent();
        }

        for (Path candidate : candidates) {
            Path normalized = candidate.toAbsolutePath().normalize();
            if (Files.isRegularFile(normalized)) {
                return normalized;
            }
        }
        return null;
    }

    private Object syncAgentBatch(
            Map<String, List<Map<String, Object>>> state,
            Map<String, Object> job,
            Map<String, Object> run,
            String action,
            Map<String, Object> payload
    ) {
        long processed = switch (action) {
            case "batch" -> listValue(value(payload, "vouchers")).size();
            case "xml-batch" -> firstText(value(payload, "xml_text"), value(payload, "xmlText")).isBlank() ? 0 : 1;
            case "masters-batch" -> firstText(value(payload, "xml_text"), value(payload, "xmlText")).isBlank() ? 0 : 1;
            case "tally-dates" -> 1;
            default -> 0;
        };
        if ("tally-dates".equals(action)) {
            run.put("date_from", nullableText(value(payload, "date_from"), value(payload, "dateFrom")));
            run.put("date_to", nullableText(value(payload, "date_to"), value(payload, "dateTo")));
            run.put("stage", "dates");
        } else if ("masters-batch".equals(action)) {
            run.put("stage", "masters");
        } else {
            run.put("stage", "offline_import");
        }
        long totalProcessed = asLong(run.get("records_processed"), 0L) + processed;
        long totalFailed = asLong(run.get("records_failed"), 0L);
        run.put("records_processed", totalProcessed);
        run.put("records_failed", totalFailed);
        run.put("status", "running");
        run.put("stage_status", "running");
        run.put("last_activity_at", nowString());
        run.put("progress_note", "Agent import running (" + totalProcessed + " done)");
        job.put("heartbeat_at", nowString());
        state.get("syncAgentBatches").add(map(
                "id", nextId(state.get("syncAgentBatches")),
                "job_id", job.get("id"),
                "sync_run_id", run.get("id"),
                "batch_type", action,
                "processed", processed,
                "failed", 0,
                "created_at", nowString()
        ));
        saveState(state);
        return map("processed", processed, "failed", 0, "total_processed", totalProcessed, "total_failed", totalFailed);
    }

    private Object automationPairStart(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        String agentId = firstText(value(payload, "agent_id"), value(payload, "agentId"));
        if (agentId.length() < 3 || agentId.length() > 120) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid agent_id");
        }
        expirePairings(state.get("automationPairings"));
        Map<String, Object> existing = state.get("automationPairings").stream()
                .filter(row -> Objects.equals(agentId, firstText(row.get("agent_id"))))
                .filter(row -> "pending".equals(firstText(row.get("status"))))
                .filter(row -> !isExpired(row.get("expires_at")))
                .max(Comparator.comparing(row -> asLong(row.get("id"), 0L)))
                .orElse(null);
        if (existing != null) {
            saveState(state);
            return automationPairStartOut(existing);
        }
        Map<String, Object> pairing = new LinkedHashMap<>();
        pairing.put("id", nextId(state.get("automationPairings")));
        pairing.put("pair_code", uniquePairCode(state.get("automationPairings")));
        pairing.put("agent_id", agentId);
        pairing.put("version", nullableText(value(payload, "version")));
        pairing.put("machine", mapValue(value(payload, "machine")));
        pairing.put("capabilities", mapValue(value(payload, "capabilities")));
        pairing.put("status", "pending");
        pairing.put("expires_at", now().plusMinutes(15).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME));
        state.get("automationPairings").add(pairing);
        saveState(state);
        return automationPairStartOut(pairing);
    }

    private Object automationPairPoll(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, String requestApiBaseUrl) {
        expirePairings(state.get("automationPairings"));
        String pairCode = normalizePairCode(value(payload, "pair_code"));
        String agentId = firstText(value(payload, "agent_id"), value(payload, "agentId"));
        Map<String, Object> pairing = state.get("automationPairings").stream()
                .filter(row -> Objects.equals(pairCode, firstText(row.get("pair_code"))))
                .filter(row -> Objects.equals(agentId, firstText(row.get("agent_id"))))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Pairing code not found"));
        String status = firstText(pairing.get("status"));
        if ("pending".equals(status)) {
            saveState(state);
            return map("success", true, "status", status, "expires_at", pairing.get("expires_at"), "poll_interval_ms", DEFAULT_POLL_INTERVAL_MS, "detail", "Waiting for approval in web app");
        }
        if ("completed".equals(status)) {
            String token = firstText(pairing.get("issued_agent_token"));
            if (token.isBlank()) {
                throw new ApiException(HttpStatus.CONFLICT, "Pairing completed without token");
            }
            pairing.put("status", "claimed");
            pairing.put("claimed_at", nowString());
            pairing.remove("issued_agent_token");
            saveState(state);
            return map("success", true, "status", "paired", "expires_at", pairing.get("expires_at"), "api_base_url", automationApiBaseUrl(requestApiBaseUrl), "agent_token", token, "poll_interval_ms", DEFAULT_POLL_INTERVAL_MS, "detail", "Pairing complete");
        }
        saveState(state);
        return map("success", true, "status", status, "expires_at", pairing.get("expires_at"), "poll_interval_ms", DEFAULT_POLL_INTERVAL_MS, "detail", "Pairing is no longer active");
    }

    private Object automationPairComplete(Authentication authentication, Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        AuthenticatedUser user = requireUser(authentication);
        String pairCode = normalizePairCode(value(payload, "pair_code"));
        Map<String, Object> pairing = state.get("automationPairings").stream()
                .filter(row -> Objects.equals(pairCode, firstText(row.get("pair_code"))))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Pairing code not found"));
        if (!"pending".equals(firstText(pairing.get("status")))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Pairing code is " + firstText(pairing.get("status")));
        }
        if (isExpired(pairing.get("expires_at"))) {
            pairing.put("status", "expired");
            saveState(state);
            throw new ApiException(HttpStatus.BAD_REQUEST, "Pairing code expired");
        }
        String token = generateToken();
        Map<String, Object> agent = upsertAutomationAgent(state, firstText(pairing.get("agent_id")), token);
        agent.put("version", pairing.get("version"));
        agent.put("machine", mapValue(pairing.get("machine")));
        agent.put("capabilities", mapValue(pairing.get("capabilities")));
        agent.put("workspace_id", user.workspaceId());
        agent.put("paired_by_user_id", user.id());
        agent.put("last_seen_at", nowString());

        pairing.put("status", "completed");
        pairing.put("issued_agent_token", token);
        pairing.put("workspace_id", user.workspaceId());
        pairing.put("completed_by_user_id", user.id());
        pairing.put("completed_at", nowString());
        saveState(state);
        return map("success", true, "pairing", pairingOut(pairing));
    }

    private Object automationRegister(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, String xAgentId, String xAgentToken) {
        String agentId = firstText(xAgentId, value(payload, "agent_id"), value(payload, "agentId"));
        if (agentId.isBlank()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Missing x-agent-id");
        }
        String pairingCode = firstText(value(payload, "pairing_code"), value(payload, "pairingCode"));
        Map<String, Object> existing = findAutomationAgent(state, agentId);
        String issuedToken = firstText(xAgentToken);
        if (!issuedToken.isBlank() && !isSharedToken(issuedToken)) {
            if (existing == null || !Objects.equals(issuedToken, firstText(existing.get("agent_token")))) {
                throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid browser automation agent token");
            }
        } else if (issuedToken.isBlank() && !pairingCode.isBlank()) {
            issuedToken = generateToken();
        } else if (issuedToken.isBlank()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Pairing code or x-agent-token is required");
        }
        Map<String, Object> agent = upsertAutomationAgent(state, agentId, issuedToken);
        agent.put("version", nullableText(value(payload, "version")));
        agent.put("machine", mapValue(value(payload, "machine")));
        agent.put("capabilities", mapValue(value(payload, "capabilities")));
        agent.put("last_seen_at", nowString());
        saveState(state);
        return map("success", true, "agent_token", issuedToken, "poll_interval_ms", DEFAULT_POLL_INTERVAL_MS);
    }

    private Object automationHeartbeat(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, String xAgentId, String xAgentToken) {
        Map<String, Object> agent = verifyAutomationAgent(state, xAgentId, xAgentToken, firstText(value(payload, "agent_id"), value(payload, "agentId")));
        agent.put("version", firstText(value(payload, "version"), agent.get("version")));
        if (value(payload, "machine") instanceof Map<?, ?> machine) {
            agent.put("machine", normalizeMap(machine));
        }
        if (value(payload, "capabilities") instanceof Map<?, ?> capabilities) {
            agent.put("capabilities", normalizeMap(capabilities));
        }
        agent.put("last_seen_at", nowString());
        for (Object idValue : listValue(value(payload, "running_jobs"))) {
            Map<String, Object> job = findByLong(state.get("automationJobs"), "id", asLong(idValue, 0L));
            if (job != null && "running".equals(firstText(job.get("status")))) {
                job.put("last_heartbeat_at", nowString());
            }
        }
        saveState(state);
        return map("success", true, "poll_interval_ms", DEFAULT_POLL_INTERVAL_MS);
    }

    private Object automationNextJob(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, String xAgentId, String xAgentToken) {
        Map<String, Object> agent = verifyAutomationAgent(state, xAgentId, xAgentToken, firstText(value(payload, "agent_id"), value(payload, "agentId")));
        Set<String> modules = modulesFromPayload(value(payload, "modules"));
        Map<String, Object> capacity = mapValue(value(payload, "capacity"));
        long visibleCapacity = asLong(capacity.get("visible"), 0L);
        long headlessCapacity = asLong(capacity.get("headless"), 0L);
        if (visibleCapacity <= 0 && headlessCapacity <= 0) {
            return map("job", null);
        }
        Map<String, Object> selected = state.get("automationJobs").stream()
                .filter(row -> "queued".equals(firstText(row.get("status"))))
                .filter(row -> modules.contains(firstText(row.get("module"))))
                .filter(row -> {
                    boolean visible = asBoolean(row.get("requires_user"), true) || !asBoolean(row.get("headless"), false);
                    return visible ? visibleCapacity > 0 : headlessCapacity > 0;
                })
                .min(Comparator.comparing(row -> asLong(row.get("id"), 0L)))
                .orElse(null);
        if (selected == null) {
            return map("job", null);
        }
        String agentId = firstText(agent.get("agent_id"));
        selected.put("status", "running");
        selected.put("assigned_agent_id", agentId);
        selected.put("assigned_at", nowString());
        selected.put("last_heartbeat_at", nowString());
        selected.put("status_message", "Assigned to browser automation agent.");
        addAutomationEvent(state, selected, agentId, "assigned", "Assigned to browser automation agent.", Map.of());
        saveState(state);
        return map("job", automationJobOut(selected));
    }

    private Object automationJobAction(Map<String, List<Map<String, Object>>> state, String normalized, Map<String, Object> payload, String xAgentId, String xAgentToken) {
        String tail = after(normalized, "jobs/");
        String[] parts = tail.split("/");
        if (parts.length < 2) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
        }
        long jobId = asLong(parts[0], 0L);
        String action = parts[1];
        Map<String, Object> job = findByLong(state.get("automationJobs"), "id", jobId);
        if (job == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Browser automation job not found");
        }
        Map<String, Object> agent = verifyAutomationAgent(state, xAgentId, xAgentToken, firstText(value(payload, "agent_id"), value(payload, "agentId")));
        String agentId = firstText(agent.get("agent_id"));
        String assigned = firstText(job.get("assigned_agent_id"));
        if (!assigned.isBlank() && !Objects.equals(assigned, agentId) && !isSharedToken(xAgentToken)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Job is assigned to another agent");
        }
        if ("status".equals(action)) {
            job.put("status", Set.of("queued", "running").contains(firstText(job.get("status"))) ? "running" : job.get("status"));
            job.put("last_heartbeat_at", nowString());
            job.put("status_message", firstText(value(payload, "message"), value(payload, "state"), "running"));
            addAutomationEvent(state, job, agentId, firstText(value(payload, "state"), "running"), firstText(value(payload, "message")), mapValue(value(payload, "details")));
            saveState(state);
            return map("success", true);
        }
        if ("complete".equals(action)) {
            job.put("status", "completed");
            job.put("result", mapValue(value(payload, "result")));
            job.put("status_message", firstText(value(payload, "state"), "completed"));
            job.put("completed_at", nowString());
            job.put("last_heartbeat_at", nowString());
            addAutomationEvent(state, job, agentId, "completed", "Browser automation job completed.", Map.of());
            saveState(state);
            return map("success", true);
        }
        if ("fail".equals(action)) {
            Map<String, Object> error = map("code", firstText(value(payload, "code"), "AGENT_JOB_FAILED"), "message", firstText(value(payload, "message"), "Browser automation job failed."), "details", mapValue(value(payload, "details")));
            job.put("status", "failed");
            job.put("error", error);
            job.put("status_message", error.get("message"));
            job.put("completed_at", nowString());
            job.put("last_heartbeat_at", nowString());
            addAutomationEvent(state, job, agentId, "failed", firstText(error.get("message")), error);
            saveState(state);
            return map("success", true);
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "Not Found");
    }

    private Object automationCreateJob(Authentication authentication, Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        AuthenticatedUser user = requireUser(authentication);
        String module = firstText(value(payload, "module")).toLowerCase(Locale.ROOT).replace("-", "_");
        String action = firstText(value(payload, "action"), "open_login");
        if (!BROWSER_MODULES.contains(module)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported browser automation module: " + module);
        }
        if (!BROWSER_ACTIONS.contains(action)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported browser automation action: " + action);
        }
        Map<String, Object> job = new LinkedHashMap<>();
        job.put("id", nextId(state.get("automationJobs")));
        job.put("module", module);
        job.put("action", action);
        job.put("status", "queued");
        job.put("requires_user", asBoolean(value(payload, "requires_user"), true));
        job.put("headless", asBoolean(value(payload, "headless"), false));
        job.put("payload", mapValue(value(payload, "payload")));
        job.put("workspace_id", nullableLong(value(payload, "workspace_id"), value(payload, "workspaceId"), user.workspaceId()));
        job.put("entity_id", nullableLong(value(payload, "entity_id"), value(payload, "entityId")));
        job.put("created_by_user_id", user.id());
        job.put("created_at", nowString());
        job.put("status_message", "Queued for local browser automation agent.");
        state.get("automationJobs").add(job);
        addAutomationEvent(state, job, null, "queued", "Queued for local browser automation agent.", Map.of());
        saveState(state);
        return map("job", automationJobOut(job));
    }

    private Object automationWorkflowManifest(String normalized, Map<String, String> params) {
        String inner = normalized.substring("workflows/".length(), normalized.length() - "/manifest".length());
        String[] parts = inner.split("/");
        String module = parts.length > 0 ? parts[0].trim().toLowerCase(Locale.ROOT).replace("-", "_") : "";
        String action = parts.length > 1 ? parts[1].trim().toLowerCase(Locale.ROOT) : "";
        return map(
                "available", false,
                "module", module,
                "action", action,
                "current_version", params.get("current_version"),
                "reason", "No server workflow package is published for this module/action.",
                "required", false
        );
    }

    private Object syncWorkflowState(Map<String, List<Map<String, Object>>> state, Map<String, String> params) {
        long companyId = firstPositiveLong(params.get("company_id"), params.get("companyId"));
        List<Map<String, Object>> runs = state.get("syncRuns").stream()
                .filter(row -> companyId <= 0 || asLong(row.get("company_id"), 0L) == companyId)
                .sorted(Comparator.comparing((Map<String, Object> row) -> asLong(row.get("id"), 0L)).reversed())
                .limit(10)
                .map(this::copy)
                .toList();
        return map("running_sync", runs.stream().filter(row -> Set.of("queued", "running").contains(firstText(row.get("status")))).findFirst().orElse(null), "recent_syncs", runs);
    }

    private List<Map<String, Object>> listSyncRuns(Map<String, List<Map<String, Object>>> state, Map<String, String> params) {
        long companyId = firstPositiveLong(params.get("company_id"), params.get("companyId"));
        String status = firstText(params.get("status")).toLowerCase(Locale.ROOT);
        String module = firstText(params.get("module")).toLowerCase(Locale.ROOT);
        int limit = asInt(params.get("limit"), 50);
        return state.get("syncRuns").stream()
                .filter(row -> companyId <= 0 || asLong(row.get("company_id"), 0L) == companyId)
                .filter(row -> status.isBlank() || Objects.equals(status, firstText(row.get("status")).toLowerCase(Locale.ROOT)))
                .filter(row -> module.isBlank() || Objects.equals(module, firstText(row.get("module")).toLowerCase(Locale.ROOT)))
                .sorted(Comparator.comparing((Map<String, Object> row) -> asLong(row.get("id"), 0L)).reversed())
                .limit(Math.max(1, Math.min(limit, 100)))
                .map(this::copy)
                .toList();
    }

    private Map<String, Object> syncRunOr404(Map<String, List<Map<String, Object>>> state, long runId) {
        Map<String, Object> run = findByLong(state.get("syncRuns"), "id", runId);
        if (run == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Sync run not found");
        }
        return copy(run);
    }

    private Map<String, Object> updateSyncRunStatus(
            Map<String, List<Map<String, Object>>> state,
            long runId,
            String status,
            String stageStatus,
            String note
    ) {
        Map<String, Object> run = findByLong(state.get("syncRuns"), "id", runId);
        if (run == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Sync run not found");
        }
        run.put("status", status);
        run.put("stage_status", stageStatus);
        run.put("finished_at", nowString());
        run.put("last_activity_at", nowString());
        if (note != null) {
            run.put("progress_note", note);
        }
        for (Map<String, Object> job : state.get("syncAgentJobs")) {
            if (asLong(job.get("sync_run_id"), 0L) == runId && Set.of("queued", "running").contains(firstText(job.get("status")))) {
                job.put("status", status);
            }
        }
        saveState(state);
        return copy(run);
    }

    private Object syncCompanyStats(Map<String, List<Map<String, Object>>> state, long companyId) {
        long totalRuns = state.get("syncRuns").stream().filter(row -> asLong(row.get("company_id"), 0L) == companyId).count();
        long running = state.get("syncRuns").stream().filter(row -> asLong(row.get("company_id"), 0L) == companyId && Set.of("queued", "running").contains(firstText(row.get("status")))).count();
        long processed = state.get("syncRuns").stream().filter(row -> asLong(row.get("company_id"), 0L) == companyId).mapToLong(row -> asLong(row.get("records_processed"), 0L)).sum();
        return map("company_id", companyId, "total_syncs", totalRuns, "running_syncs", running, "records_processed", processed);
    }

    private Object syncAgentStatus(Map<String, List<Map<String, Object>>> state, long companyId) {
        List<Map<String, Object>> jobs = state.get("syncAgentJobs").stream()
                .filter(row -> asLong(row.get("company_id"), 0L) == companyId)
                .sorted(Comparator.comparing((Map<String, Object> row) -> asLong(row.get("id"), 0L)).reversed())
                .map(this::copy)
                .toList();
        return map(
                "company_id", companyId,
                "active_jobs", jobs.stream().filter(row -> Set.of("queued", "running").contains(firstText(row.get("status")))).toList(),
                "last_job", jobs.isEmpty() ? null : jobs.get(0),
                "paired_agents", state.get("syncRegistrations").stream().filter(row -> "active".equals(firstText(row.get("status")))).map(this::copy).toList()
        );
    }

    private Object syncCompanyName(long companyId) {
        if (companyId <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "company_id is required");
        }
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    "SELECT id, workspace_id, tally_company_name, display_name FROM companies WHERE id = ? LIMIT 1",
                    companyId
            );
            if (!rows.isEmpty()) {
                Map<String, Object> row = rows.get(0);
                return map(
                        "company_id", row.get("id"),
                        "workspace_id", row.get("workspace_id"),
                        "tally_company_name", row.get("tally_company_name"),
                        "display_name", row.get("display_name")
                );
            }
        } catch (DataAccessException ignored) {
            // The Java compatibility route can still answer when only the workstation state table exists.
        }
        return map("company_id", companyId, "workspace_id", null, "tally_company_name", "Company " + companyId, "display_name", "Company " + companyId);
    }

    private Map<String, Object> defaultSyncRun(long runId, long companyId, String module) {
        Map<String, Object> run = new LinkedHashMap<>();
        run.put("id", runId);
        run.put("company_id", companyId);
        run.put("entity_book_id", null);
        run.put("sync_type", "manual");
        run.put("module", firstText(module, "all"));
        run.put("status", "queued");
        run.put("started_at", nowString());
        run.put("finished_at", null);
        run.put("records_processed", 0);
        run.put("records_failed", 0);
        run.put("total_records", 0);
        run.put("error_summary", null);
        run.put("triggered_by", "java");
        run.put("date_from", null);
        run.put("date_to", null);
        run.put("progress_note", "Queued for Collector Agent.");
        run.put("windows_done", 0);
        run.put("strategy", "offline_only");
        run.put("load_mode", "full");
        run.put("offline_source_id", null);
        run.put("stage", "queued");
        run.put("stage_status", "queued");
        run.put("last_activity_at", nowString());
        run.put("fallback_reason", null);
        run.put("checkpoint_token", null);
        return run;
    }

    private Map<String, Object> defaultSyncJob(long jobId, Map<String, Object> run) {
        Map<String, Object> job = new LinkedHashMap<>();
        job.put("id", jobId);
        job.put("sync_run_id", run.get("id"));
        job.put("company_id", run.get("company_id"));
        job.put("workspace_id", run.get("workspace_id"));
        job.put("entity_book_id", run.get("entity_book_id"));
        job.put("module", run.get("module"));
        job.put("status", "queued");
        job.put("agent_id", null);
        job.put("target_agent_id", null);
        job.put("requested_by_user_id", run.get("requested_by_user_id"));
        job.put("date_from", run.get("date_from"));
        job.put("date_to", run.get("date_to"));
        job.put("tally_company_name", null);
        job.put("display_name", "Company " + run.get("company_id"));
        job.put("include_stock", true);
        job.put("include_cost_centres", false);
        job.put("created_at", nowString());
        return job;
    }

    private Map<String, Object> agentJobOut(Map<String, Object> job, Map<String, Object> run) {
        return map(
                "id", job.get("id"),
                "sync_run_id", job.get("sync_run_id"),
                "company_id", job.get("company_id"),
                "workspace_id", job.get("workspace_id"),
                "module", firstText(run.get("module"), job.get("module"), "all"),
                "status", job.get("status"),
                "agent_id", job.get("agent_id"),
                "target_agent_id", job.get("target_agent_id"),
                "requested_by_user_id", job.get("requested_by_user_id"),
                "date_from", job.get("date_from"),
                "date_to", job.get("date_to"),
                "tally_company_name", job.get("tally_company_name"),
                "display_name", job.get("display_name"),
                "include_stock", asBoolean(job.get("include_stock"), true),
                "include_cost_centres", asBoolean(job.get("include_cost_centres"), false)
        );
    }

    private Map<String, Object> selectQueuedSyncJob(Map<String, List<Map<String, Object>>> state, String agentId, Set<String> requestedCaps) {
        return state.get("syncAgentJobs").stream()
                .filter(row -> "queued".equals(firstText(row.get("status"))))
                .filter(row -> agentTargetMatches(row, agentId))
                .filter(row -> capabilityMatches(firstText(row.get("module")), requestedCaps))
                .min(Comparator.comparing(row -> asLong(row.get("id"), 0L)))
                .orElse(null);
    }

    private boolean agentTargetMatches(Map<String, Object> job, String agentId) {
        String target = firstText(job.get("target_agent_id"));
        return target.isBlank() || Objects.equals(target, agentId);
    }

    private boolean capabilityMatches(String module, Set<String> requestedCaps) {
        Set<String> required = switch (firstText(module, "all")) {
            case "dates" -> Set.of("dates");
            case "masters" -> Set.of("masters");
            case "vouchers" -> Set.of("vouchers");
            default -> Set.of("masters", "vouchers");
        };
        return requestedCaps.containsAll(required) || requestedCaps.contains("all");
    }

    private Set<String> requestedCapabilities(String raw) {
        Set<String> values = new LinkedHashSet<>();
        for (String part : firstText(raw, "vouchers").split(",")) {
            String item = part.trim().toLowerCase(Locale.ROOT);
            if (!item.isBlank()) {
                values.add(item);
            }
        }
        return values.isEmpty() ? Set.of("vouchers") : values;
    }

    private Map<String, Object> automationJobDetail(Map<String, List<Map<String, Object>>> state, long jobId) {
        Map<String, Object> job = findByLong(state.get("automationJobs"), "id", jobId);
        if (job == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Browser automation job not found");
        }
        Map<String, Object> data = automationJobOut(job);
        data.put("result", mapValue(job.get("result")));
        data.put("error", mapValue(job.get("error")));
        data.put("status_message", job.get("status_message"));
        data.put("events", state.get("automationEvents").stream()
                .filter(row -> asLong(row.get("job_id"), 0L) == jobId)
                .sorted(Comparator.comparing(row -> asLong(row.get("id"), 0L)))
                .map(this::copy)
                .toList());
        return data;
    }

    private Map<String, Object> automationJobOut(Map<String, Object> job) {
        return map(
                "id", String.valueOf(job.get("id")),
                "module", job.get("module"),
                "action", job.get("action"),
                "workspace_id", job.get("workspace_id") == null ? null : String.valueOf(job.get("workspace_id")),
                "entity_id", job.get("entity_id") == null ? null : String.valueOf(job.get("entity_id")),
                "requires_user", asBoolean(job.get("requires_user"), true),
                "headless", asBoolean(job.get("headless"), false),
                "payload", mapValue(job.get("payload")),
                "created_at", job.get("created_at"),
                "assigned_agent_id", job.get("assigned_agent_id"),
                "status", job.get("status")
        );
    }

    private void addAutomationEvent(Map<String, List<Map<String, Object>>> state, Map<String, Object> job, String agentId, String stateName, String message, Map<String, Object> details) {
        state.get("automationEvents").add(map(
                "id", nextId(state.get("automationEvents")),
                "job_id", job.get("id"),
                "agent_id", agentId,
                "state", stateName,
                "message", message,
                "details", details,
                "created_at", nowString()
        ));
    }

    private Map<String, Object> verifyAutomationAgent(Map<String, List<Map<String, Object>>> state, String xAgentId, String xAgentToken, String fallbackAgentId) {
        String agentId = firstText(xAgentId, fallbackAgentId);
        if (agentId.isBlank()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Missing x-agent-id");
        }
        String token = firstText(xAgentToken);
        if (token.isBlank()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Missing x-agent-token");
        }
        Map<String, Object> agent = findAutomationAgent(state, agentId);
        if (isSharedToken(token)) {
            if (agent == null) {
                agent = upsertAutomationAgent(state, agentId, token);
            }
            agent.put("last_seen_at", nowString());
            return agent;
        }
        if (agent == null || !"active".equals(firstText(agent.get("status"))) || !Objects.equals(token, firstText(agent.get("agent_token")))) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid browser automation agent token");
        }
        agent.put("last_seen_at", nowString());
        return agent;
    }

    private Map<String, Object> findAutomationAgent(Map<String, List<Map<String, Object>>> state, String agentId) {
        return state.get("automationAgents").stream()
                .filter(row -> Objects.equals(agentId, firstText(row.get("agent_id"))))
                .findFirst()
                .orElse(null);
    }

    private Map<String, Object> upsertAutomationAgent(Map<String, List<Map<String, Object>>> state, String agentId, String token) {
        Map<String, Object> agent = findAutomationAgent(state, agentId);
        if (agent == null) {
            agent = new LinkedHashMap<>();
            agent.put("id", nextId(state.get("automationAgents")));
            agent.put("agent_id", agentId);
            agent.put("created_at", nowString());
            state.get("automationAgents").add(agent);
        }
        agent.put("agent_token", token);
        agent.put("status", "active");
        agent.put("updated_at", nowString());
        return agent;
    }

    private Set<String> modulesFromPayload(Object value) {
        Set<String> modules = new LinkedHashSet<>();
        for (Object item : listValue(value)) {
            String module = firstText(item).toLowerCase(Locale.ROOT).replace("-", "_");
            if (!module.isBlank()) {
                modules.add(module);
            }
        }
        return modules.isEmpty() ? BROWSER_MODULES : modules;
    }

    private Object collectorPairStartOut(Map<String, Object> row) {
        return map(
                "pair_code", row.get("pair_code"),
                "status", row.get("status"),
                "expires_at", row.get("expires_at"),
                "poll_interval_seconds", DEFAULT_SYNC_POLL_INTERVAL_SECONDS,
                "verify_hint", "Enter this code in Connectors > Sync > Pair Collector."
        );
    }

    private Object automationPairStartOut(Map<String, Object> row) {
        return map(
                "success", true,
                "pair_code", row.get("pair_code"),
                "status", row.get("status"),
                "expires_at", row.get("expires_at"),
                "poll_interval_ms", DEFAULT_POLL_INTERVAL_MS,
                "verify_hint", "Enter this code in Edox > External Connectors > Browser Agent."
        );
    }

    private Map<String, Object> pairingOut(Map<String, Object> row) {
        return map(
                "pair_code", row.get("pair_code"),
                "agent_id", row.get("agent_id"),
                "status", row.get("status"),
                "version", row.get("version"),
                "machine", mapValue(row.get("machine")),
                "capabilities", mapValue(row.get("capabilities")),
                "expires_at", row.get("expires_at"),
                "completed_at", row.get("completed_at"),
                "claimed_at", row.get("claimed_at")
        );
    }

    private Map<String, Object> findSyncRegistration(Map<String, List<Map<String, Object>>> state, String agentId, String token) {
        String cleanToken = firstText(token);
        return state.get("syncRegistrations").stream()
                .filter(row -> agentId == null || agentId.isBlank() || Objects.equals(agentId, firstText(row.get("agent_id"))))
                .filter(row -> cleanToken.isBlank() || isSharedToken(cleanToken) || Objects.equals(cleanToken, firstText(row.get("agent_token"))))
                .filter(row -> !"revoked".equals(firstText(row.get("status"))))
                .findFirst()
                .orElse(null);
    }

    private void expirePairings(List<Map<String, Object>> rows) {
        for (Map<String, Object> row : rows) {
            if ("pending".equals(firstText(row.get("status"))) && isExpired(row.get("expires_at"))) {
                row.put("status", "expired");
            }
        }
    }

    private boolean isExpired(Object value) {
        String text = firstText(value);
        if (text.isBlank()) {
            return false;
        }
        try {
            return OffsetDateTime.parse(text).isBefore(now());
        } catch (Exception exc) {
            return false;
        }
    }

    private String uniquePairCode(List<Map<String, Object>> rows) {
        for (int attempt = 0; attempt < 20; attempt++) {
            String code = generatePairCode();
            boolean used = rows.stream().anyMatch(row -> Objects.equals(code, firstText(row.get("pair_code"))));
            if (!used) {
                return code;
            }
        }
        throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "Failed to allocate pair code");
    }

    private String generatePairCode() {
        String alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
        StringBuilder code = new StringBuilder();
        for (int index = 0; index < 8; index++) {
            code.append(alphabet.charAt(secureRandom.nextInt(alphabet.length())));
        }
        return code.toString();
    }

    private String generateToken() {
        return UUID.randomUUID().toString().replace("-", "") + UUID.randomUUID().toString().replace("-", "");
    }

    private String normalizePairCode(Object value) {
        return firstText(value).toUpperCase(Locale.ROOT).replace("-", "").replace(" ", "");
    }

    private boolean isSharedToken(String token) {
        String clean = firstText(token);
        return !clean.isBlank() && Objects.equals(clean, agentSharedToken);
    }

    private String syncApiBaseUrl(String requestApiBaseUrl) {
        return firstText(collectorPublicApiBaseUrl, requestApiBaseUrl, "/api").replaceAll("/+$", "");
    }

    private String automationApiBaseUrl(String requestApiBaseUrl) {
        return firstText(browserAgentPublicApiBaseUrl, collectorPublicApiBaseUrl, requestApiBaseUrl, "/api").replaceAll("/+$", "");
    }

    private AuthenticatedUser requireUser(Authentication authentication) {
        return authService.requireAuthenticated(authentication);
    }

    private Map<String, List<Map<String, Object>>> loadState() {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT data FROM " + TABLE + " WHERE id = ? LIMIT 1", STATE_ROW_ID);
            if (rows.isEmpty()) {
                Map<String, List<Map<String, Object>>> state = emptyState();
                saveState(state);
                return state;
            }
            return normalizeState(rows.get(0).get("data"));
        } catch (DataAccessException exc) {
            if (isMissingStateTable(exc)) {
                return emptyState();
            }
            throw databaseUnavailable(exc);
        }
    }

    private void saveState(Map<String, List<Map<String, Object>>> state) {
        try {
            jdbc().update(
                    "INSERT INTO " + TABLE + " (id, version, saved_at, data) VALUES (?, 1, NOW(), CAST(? AS jsonb)) "
                            + "ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, saved_at = EXCLUDED.saved_at, data = EXCLUDED.data",
                    STATE_ROW_ID,
                    json(normalizeState(state))
            );
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private boolean isMissingStateTable(DataAccessException exc) {
        String message = String.valueOf(exc.getMostSpecificCause().getMessage()).toLowerCase(Locale.ROOT);
        return message.contains(TABLE.toLowerCase(Locale.ROOT)) && (message.contains("does not exist") || message.contains("not found"));
    }

    private Map<String, List<Map<String, Object>>> emptyState() {
        Map<String, List<Map<String, Object>>> state = new LinkedHashMap<>();
        for (String key : STATE_KEYS) {
            state.put(key, new ArrayList<>());
        }
        return state;
    }

    private Map<String, List<Map<String, Object>>> normalizeState(Object raw) {
        Object parsed = raw;
        if (raw instanceof String string) {
            parsed = parseJson(string);
        } else if (!(raw instanceof Map<?, ?>) && raw != null) {
            parsed = parseJson(raw.toString());
        }
        Map<String, List<Map<String, Object>>> state = emptyState();
        if (!(parsed instanceof Map<?, ?> map)) {
            return state;
        }
        for (String key : STATE_KEYS) {
            Object value = map.get(key);
            if (!(value instanceof List<?> list)) {
                continue;
            }
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Object item : list) {
                if (item instanceof Map<?, ?> row) {
                    rows.add(normalizeMap(row));
                }
            }
            state.put(key, rows);
        }
        return state;
    }

    private Object parseJson(String raw) {
        try {
            return objectMapper.readValue(raw, JSON_VALUE);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database profile is not active for Java backend.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not available for Java workstation-agent state table " + TABLE + ": " + exc.getMessage());
    }

    private long nextId(List<Map<String, Object>> rows) {
        return rows.stream().mapToLong(row -> asLong(row.get("id"), 0L)).max().orElse(0L) + 1L;
    }

    private Map<String, Object> findByLong(List<Map<String, Object>> rows, String key, long id) {
        return rows.stream().filter(row -> asLong(row.get(key), 0L) == id).findFirst().orElse(null);
    }

    private List<Map<String, Object>> listRows(List<Map<String, Object>> rows, int limit) {
        return rows.stream()
                .sorted(Comparator.comparing((Map<String, Object> row) -> asLong(row.get("id"), 0L)).reversed())
                .limit(Math.max(1, Math.min(limit, 100)))
                .map(this::copy)
                .toList();
    }

    private Map<String, Object> withId(Map<String, Object> payload, String prefix) {
        Map<String, Object> row = copy(payload);
        row.put("id", firstText(row.get("id"), prefix + "-" + UUID.randomUUID()));
        row.put("created_at", nowString());
        return row;
    }

    private Object value(Map<String, Object> map, String key) {
        return map == null ? null : map.get(key);
    }

    private String after(String value, String prefix) {
        String text = firstText(value);
        return text.startsWith(prefix) ? text.substring(prefix.length()) : "";
    }

    private String normalizePath(String path) {
        String normalized = firstText(path).replace('\\', '/');
        while (normalized.startsWith("/")) {
            normalized = normalized.substring(1);
        }
        while (normalized.endsWith("/") && normalized.length() > 1) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return normalized;
    }

    private Map<String, Object> normalizeMap(Map<?, ?> raw) {
        Map<String, Object> row = new LinkedHashMap<>();
        raw.forEach((key, value) -> row.put(String.valueOf(key), normalizeValue(value)));
        return row;
    }

    private Object normalizeValue(Object value) {
        if (value instanceof Map<?, ?> map) {
            return normalizeMap(map);
        }
        if (value instanceof List<?> list) {
            List<Object> values = new ArrayList<>();
            for (Object item : list) {
                values.add(normalizeValue(item));
            }
            return values;
        }
        return value;
    }

    private Map<String, Object> mapValue(Object value) {
        if (value instanceof Map<?, ?> map) {
            return normalizeMap(map);
        }
        return new LinkedHashMap<>();
    }

    private List<?> listValue(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    private Map<String, Object> copy(Map<String, Object> source) {
        return normalizeMap(source == null ? Map.of() : source);
    }

    private long firstPositiveLong(Object... values) {
        for (Object value : values) {
            long number = asLong(value, 0L);
            if (number > 0) {
                return number;
            }
        }
        return 0L;
    }

    private Long nullableLong(Object... values) {
        long value = firstPositiveLong(values);
        return value > 0 ? value : null;
    }

    private String nullableText(Object... values) {
        String text = firstText(values);
        return text.isBlank() ? null : text;
    }

    private long asLong(Object value, long fallback) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        String text = firstText(value);
        if (text.isBlank()) {
            return fallback;
        }
        try {
            return Long.parseLong(text);
        } catch (NumberFormatException exc) {
            return fallback;
        }
    }

    private int asInt(Object value, int fallback) {
        long number = asLong(value, fallback);
        if (number > Integer.MAX_VALUE) {
            return Integer.MAX_VALUE;
        }
        if (number < Integer.MIN_VALUE) {
            return Integer.MIN_VALUE;
        }
        return (int) number;
    }

    private boolean asBoolean(Object value, boolean fallback) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = firstText(value).toLowerCase(Locale.ROOT);
        if (text.isBlank()) {
            return fallback;
        }
        return Set.of("true", "1", "yes", "y", "on").contains(text);
    }

    private String firstText(Object... values) {
        for (Object value : values) {
            String text = value == null ? "" : String.valueOf(value).trim();
            if (!text.isBlank() && !"null".equalsIgnoreCase(text)) {
                return text;
            }
        }
        return "";
    }

    private String truncate(String value, int maxLength) {
        String text = firstText(value);
        return text.length() <= maxLength ? text : text.substring(0, maxLength);
    }

    private OffsetDateTime now() {
        return OffsetDateTime.now(ZoneOffset.UTC);
    }

    private String nowString() {
        return now().format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    private Map<String, Object> map(Object... values) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (int index = 0; index < values.length - 1; index += 2) {
            row.put(String.valueOf(values[index]), values[index + 1]);
        }
        return row;
    }
}
