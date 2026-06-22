package com.jnb.edox.workstation;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.auth.AuthService;
import com.jnb.edox.auth.AuthenticatedUser;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class WorkstationAgentServiceTest {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final TypeReference<Map<String, Object>> STATE_TYPE = new TypeReference<>() {
    };

    @Test
    void collectorPairingAndSyncJobLifecyclePreservesAgentContract() {
        Store store = new Store();
        WorkstationAgentService service = service(store);
        UsernamePasswordAuthenticationToken authentication = authentication();

        Map<String, Object> started = map(service.handleSync(authentication, "POST", "/collector/pair/start", Map.of(), Map.of(
                "agent_id", "collector-local-1",
                "collector_version", "4.3",
                "machine_name", "DEVBOX"
        ), null, "http://127.0.0.1:8126/api"));
        String pairCode = String.valueOf(started.get("pair_code"));
        assertThat(started).containsEntry("status", "pending");

        Map<String, Object> completed = map(service.handleSync(authentication, "POST", "/collector/pair/complete", Map.of(), Map.of(
                "pair_code", pairCode,
                "company_id", 20
        ), null, "http://127.0.0.1:8126/api"));
        assertThat(completed).containsEntry("status", "completed").containsEntry("agent_id", "collector-local-1");

        Map<String, Object> polled = map(service.handleSync(null, "POST", "/collector/pair/poll", Map.of(), Map.of(
                "pair_code", pairCode,
                "agent_id", "collector-local-1"
        ), null, "http://127.0.0.1:8126/api"));
        String agentToken = String.valueOf(polled.get("agent_token"));
        assertThat(polled).containsEntry("status", "paired").containsEntry("api_base_url", "http://127.0.0.1:8126/api");
        assertThat(agentToken).isNotBlank();

        Map<String, Object> registered = map(service.handleSync(null, "POST", "/agent/register", Map.of(
                "agent_id", "collector-local-1",
                "version", "4.3"
        ), Map.of(), agentToken, "http://127.0.0.1:8126/api"));
        assertThat(registered).containsEntry("registered", true);

        Map<String, Object> run = map(service.handleSync(authentication, "POST", "/trigger", Map.of(), Map.of(
                "company_id", 20,
                "module", "vouchers",
                "date_from", "2026-04-01",
                "date_to", "2026-04-30"
        ), null, "http://127.0.0.1:8126/api"));
        assertThat(run).containsEntry("status", "queued").containsEntry("company_id", 20L);

        Map<String, Object> job = map(service.handleSync(null, "GET", "/agent/job", Map.of(
                "agent_id", "collector-local-1",
                "capabilities", "vouchers"
        ), Map.of(), agentToken, "http://127.0.0.1:8126/api"));
        assertThat(job).containsEntry("status", "running").containsEntry("module", "vouchers");

        Map<String, Object> batch = map(service.handleSync(null, "POST", "/agent/job/" + job.get("id") + "/batch", Map.of(), Map.of(
                "vouchers", List.of(Map.of("number", "V-1"), Map.of("number", "V-2"))
        ), agentToken, "http://127.0.0.1:8126/api"));
        assertThat(batch).containsEntry("processed", 2L).containsEntry("total_processed", 2L);

        Map<String, Object> done = map(service.handleSync(null, "POST", "/agent/job/" + job.get("id") + "/complete", Map.of(), Map.of(), agentToken, "http://127.0.0.1:8126/api"));
        assertThat(done).containsEntry("ok", true);

        List<?> history = (List<?>) service.handleSync(authentication, "GET", "/history", Map.of("company_id", "20"), Map.of(), null, "http://127.0.0.1:8126/api");
        assertThat(history).hasSize(1);
        Map<String, Object> historyRun = map(history.get(0));
        assertThat(historyRun).containsEntry("status", "success");
        assertThat(((Number) historyRun.get("records_processed")).longValue()).isEqualTo(2L);
    }

    @Test
    void browserAutomationPairingAndJobLifecyclePreservesAgentContract() {
        Store store = new Store();
        WorkstationAgentService service = service(store);
        UsernamePasswordAuthenticationToken authentication = authentication();

        Map<String, Object> started = map(service.handleAutomation(null, "POST", "/pair/start", Map.of(), Map.of(
                "agent_id", "browser-agent-1",
                "version", "1.0",
                "machine", Map.of("hostname", "DEVBOX"),
                "capabilities", Map.of("visible", true)
        ), null, null, "http://127.0.0.1:8126/api"));
        String pairCode = String.valueOf(started.get("pair_code"));
        assertThat(started).containsEntry("success", true).containsEntry("status", "pending");

        Map<String, Object> completed = map(service.handleAutomation(authentication, "POST", "/pair/complete", Map.of(), Map.of(
                "pair_code", pairCode
        ), null, null, "http://127.0.0.1:8126/api"));
        assertThat(completed).containsEntry("success", true);

        Map<String, Object> polled = map(service.handleAutomation(null, "POST", "/pair/poll", Map.of(), Map.of(
                "pair_code", pairCode,
                "agent_id", "browser-agent-1"
        ), null, null, "http://127.0.0.1:8126/api"));
        String agentToken = String.valueOf(polled.get("agent_token"));
        assertThat(polled).containsEntry("status", "paired");
        assertThat(agentToken).isNotBlank();

        Map<String, Object> queued = map(service.handleAutomation(authentication, "POST", "/jobs", Map.of(), Map.of(
                "module", "gst",
                "action", "open_login",
                "requires_user", true,
                "headless", false,
                "payload", Map.of("gstin", "29ABCDE1234F1Z5")
        ), null, null, "http://127.0.0.1:8126/api"));
        Map<String, Object> queuedJob = map(queued.get("job"));
        assertThat(queuedJob).containsEntry("status", "queued").containsEntry("module", "gst");

        Map<String, Object> next = map(service.handleAutomation(null, "POST", "/jobs/next", Map.of(), Map.of(
                "agent_id", "browser-agent-1",
                "modules", List.of("gst"),
                "capacity", Map.of("visible", 1, "headless", 0)
        ), "browser-agent-1", agentToken, "http://127.0.0.1:8126/api"));
        Map<String, Object> nextJob = map(next.get("job"));
        assertThat(nextJob).containsEntry("status", "running").containsEntry("assigned_agent_id", "browser-agent-1");

        Map<String, Object> status = map(service.handleAutomation(null, "POST", "/jobs/" + nextJob.get("id") + "/status", Map.of(), Map.of(
                "state", "running",
                "message", "Portal opened"
        ), "browser-agent-1", agentToken, "http://127.0.0.1:8126/api"));
        assertThat(status).containsEntry("success", true);

        Map<String, Object> complete = map(service.handleAutomation(null, "POST", "/jobs/" + nextJob.get("id") + "/complete", Map.of(), Map.of(
                "result", Map.of("ok", true)
        ), "browser-agent-1", agentToken, "http://127.0.0.1:8126/api"));
        assertThat(complete).containsEntry("success", true);

        Map<String, Object> detail = map(service.handleAutomation(authentication, "GET", "/jobs/" + nextJob.get("id"), Map.of(), Map.of(), null, null, "http://127.0.0.1:8126/api"));
        assertThat(map(detail.get("job"))).containsEntry("status", "completed");
    }

    @Test
    void statelessBootstrapAndDownloadsDoNotRequireWorkstationStateTable() throws Exception {
        WorkstationAgentService service = new WorkstationAgentService(emptyProvider(), mock(AuthService.class), "change-me-agent-token", "", "", "");

        Map<String, Object> bootstrap = map(service.handleSync(null, "GET", "/collector/bootstrap", Map.of(
                "agent_id", "collector-no-db"
        ), Map.of(), null, "http://127.0.0.1:8126/api"));
        assertThat(bootstrap)
                .containsEntry("pairing_required", true)
                .containsEntry("has_agent_token", false);

        Object collectorDownload = service.handleSync(null, "GET", "/collector/v2/download", Map.of(), Map.of(), null, "http://127.0.0.1:8126/api");
        assertThat(collectorDownload).isInstanceOf(WorkstationAgentService.FileResponse.class);

        Path isolatedWorkDir = Files.createTempDirectory("edox-browser-agent-no-package-");
        String previousUserDir = System.getProperty("user.dir");
        try {
            System.setProperty("user.dir", isolatedWorkDir.toString());
            Object browserDownload = service.handleAutomation(null, "GET", "/download", Map.of(), Map.of(), null, null, "http://127.0.0.1:8126/api");
            assertThat(browserDownload).isInstanceOf(WorkstationAgentService.FileResponse.class);
            WorkstationAgentService.FileResponse browserFile = (WorkstationAgentService.FileResponse) browserDownload;
            assertThat(browserFile.filename()).isEqualTo("EdoxBrowserAgent-package-not-built.txt");
            assertThat(new String((byte[]) browserFile.content(), StandardCharsets.UTF_8)).contains("build_package.ps1");
            assertThat(browserFile.contentLength()).isGreaterThan(0);
        } finally {
            System.setProperty("user.dir", previousUserDir);
            Files.deleteIfExists(isolatedWorkDir);
        }
    }

    @Test
    void browserAutomationDownloadServesConfiguredJavaPackage() throws Exception {
        Path packagePath = Files.createTempFile("EdoxBrowserAgent-test-", ".zip");
        byte[] packageBytes = "java-browser-agent-package".getBytes(StandardCharsets.UTF_8);
        Files.write(packagePath, packageBytes);
        try {
            WorkstationAgentService service = new WorkstationAgentService(emptyProvider(), mock(AuthService.class), "change-me-agent-token", "", "", packagePath.toString());

            Object browserDownload = service.handleAutomation(null, "GET", "/download", Map.of(), Map.of(), null, null, "http://127.0.0.1:8126/api");

            assertThat(browserDownload).isInstanceOf(WorkstationAgentService.FileResponse.class);
            WorkstationAgentService.FileResponse browserFile = (WorkstationAgentService.FileResponse) browserDownload;
            assertThat(browserFile.filename()).isEqualTo(packagePath.getFileName().toString());
            assertThat(browserFile.contentType()).isEqualTo("application/zip");
            assertThat(browserFile.contentLength()).isEqualTo(packageBytes.length);
            assertThat(browserFile.content()).isInstanceOf(FileSystemResource.class);
            assertThat(((FileSystemResource) browserFile.content()).getFile().toPath()).isEqualTo(packagePath);

            Object browserHead = service.handleAutomation(null, "HEAD", "/download", Map.of(), Map.of(), null, null, "http://127.0.0.1:8126/api");
            assertThat(browserHead).isInstanceOf(WorkstationAgentService.FileResponse.class);
            WorkstationAgentService.FileResponse browserHeadFile = (WorkstationAgentService.FileResponse) browserHead;
            assertThat(browserHeadFile.filename()).isEqualTo(packagePath.getFileName().toString());
            assertThat(browserHeadFile.contentType()).isEqualTo("application/zip");
            assertThat(browserHeadFile.contentLength()).isEqualTo(packageBytes.length);
            assertThat(browserHeadFile.content()).isInstanceOf(FileSystemResource.class);
        } finally {
            Files.deleteIfExists(packagePath);
        }
    }

    @Test
    void offlineCollectorAndBrowserAutomationRemainQueuedBackendContracts() {
        Store store = new Store();
        WorkstationAgentService service = service(store);
        UsernamePasswordAuthenticationToken authentication = authentication();

        Map<String, Object> syncRun = map(service.handleSync(authentication, "POST", "/trigger", Map.of(), Map.of(
                "company_id", 20,
                "module", "vouchers"
        ), null, "http://127.0.0.1:8126/api"));
        assertThat(syncRun)
                .containsEntry("status", "queued")
                .containsEntry("progress_note", "Queued for Collector Agent.");

        Map<String, Object> syncAgentStatus = map(service.handleSync(authentication, "GET", "/agent/status/20", Map.of(), Map.of(), null, "http://127.0.0.1:8126/api"));
        assertThat((List<?>) syncAgentStatus.get("paired_agents")).isEmpty();
        assertThat((List<?>) syncAgentStatus.get("active_jobs")).hasSize(1);
        assertThat(map(syncAgentStatus.get("last_job"))).containsEntry("status", "queued");

        Map<String, Object> queued = map(service.handleAutomation(authentication, "POST", "/jobs", Map.of(), Map.of(
                "module", "gst",
                "action", "open_login",
                "requires_user", true,
                "headless", false
        ), null, null, "http://127.0.0.1:8126/api"));
        Map<String, Object> queuedJob = map(queued.get("job"));
        assertThat(queuedJob)
                .containsEntry("status", "queued")
                .containsEntry("assigned_agent_id", null);

        Map<String, Object> browserAgents = map(service.handleAutomation(authentication, "GET", "/agents", Map.of(), Map.of(), null, null, "http://127.0.0.1:8126/api"));
        assertThat((List<?>) browserAgents.get("items")).isEmpty();

        Map<String, Object> browserJobDetail = map(service.handleAutomation(authentication, "GET", "/jobs/" + queuedJob.get("id"), Map.of(), Map.of(), null, null, "http://127.0.0.1:8126/api"));
        assertThat(map(browserJobDetail.get("job")))
                .containsEntry("status", "queued")
                .containsEntry("status_message", "Queued for local browser automation agent.");

        Map<String, Object> credentialQueued = map(service.handleAutomation(authentication, "POST", "/jobs", Map.of(), Map.of(
                "module", "income_tax",
                "action", "prepare_login",
                "requires_user", true,
                "headless", false,
                "payload", Map.of("session_key", "uat-pan", "username", "ABCDE1234F")
        ), null, null, "http://127.0.0.1:8126/api"));
        assertThat(map(credentialQueued.get("job")))
                .containsEntry("status", "queued")
                .containsEntry("module", "income_tax")
                .containsEntry("action", "prepare_login");

        Map<String, Object> gstDownloadQueued = map(service.handleAutomation(authentication, "POST", "/jobs", Map.of(), Map.of(
                "module", "gst",
                "action", "gst_ims_download_wait",
                "requires_user", true,
                "headless", false,
                "payload", Map.of("session_key", "29ABCDE1234F1Z5", "gstin", "29ABCDE1234F1Z5")
        ), null, null, "http://127.0.0.1:8126/api"));
        assertThat(map(gstDownloadQueued.get("job")))
                .containsEntry("status", "queued")
                .containsEntry("module", "gst")
                .containsEntry("action", "gst_ims_download_wait");

        Map<String, Object> tracesDownloadQueued = map(service.handleAutomation(authentication, "POST", "/jobs", Map.of(), Map.of(
                "module", "traces",
                "action", "traces_download_wait",
                "requires_user", true,
                "headless", false,
                "payload", Map.of("session_key", "traces-uat", "tan", "ABCDE1234F", "request_number", "REQ123456")
        ), null, null, "http://127.0.0.1:8126/api"));
        assertThat(map(tracesDownloadQueued.get("job")))
                .containsEntry("status", "queued")
                .containsEntry("module", "traces")
                .containsEntry("action", "traces_download_wait");

        Map<String, Object> incomeTaxForm26asQueued = map(service.handleAutomation(authentication, "POST", "/jobs", Map.of(), Map.of(
                "module", "income_tax",
                "action", "income_tax_form26as_download_wait",
                "requires_user", true,
                "headless", false,
                "payload", Map.of("session_key", "uat-pan", "pan", "ABCDE1234F", "assessment_year", "2025-26", "view_as", "PDF")
        ), null, null, "http://127.0.0.1:8126/api"));
        assertThat(map(incomeTaxForm26asQueued.get("job")))
                .containsEntry("status", "queued")
                .containsEntry("module", "income_tax")
                .containsEntry("action", "income_tax_form26as_download_wait");
    }

    @Test
    void collectorPairCompleteAllowsMasterAdminWithoutWorkspaceContext() {
        Store store = new Store();
        WorkstationAgentService service = service(store, new AuthenticatedUser(
                1L,
                "sai",
                "sai@example.test",
                "Sai",
                "MASTER_ADMIN",
                true,
                null,
                null,
                List.of(),
                List.of(),
                Map.of()
        ));

        Map<String, Object> started = map(service.handleSync(authentication(), "POST", "/collector/pair/start", Map.of(), Map.of(
                "agent_id", "collector-global-admin"
        ), null, "http://127.0.0.1:8126/api"));
        Map<String, Object> completed = map(service.handleSync(authentication(), "POST", "/collector/pair/complete", Map.of(), Map.of(
                "pair_code", started.get("pair_code"),
                "company_id", 20
        ), null, "http://127.0.0.1:8126/api"));

        assertThat(completed)
                .containsEntry("status", "completed")
                .containsEntry("workspace_id", null);
    }

    @SuppressWarnings("unchecked")
    private WorkstationAgentService service(Store store) {
        return service(store, user());
    }

    @SuppressWarnings("unchecked")
    private WorkstationAgentService service(Store store, AuthenticatedUser authenticatedUser) {
        JdbcTemplate jdbcTemplate = new JdbcTemplate() {
            @Override
            public List<Map<String, Object>> queryForList(String sql, Object... args) {
                if (sql.contains("workstation_agent_state")) {
                    return store.state.get().isEmpty() ? List.of() : List.of(Map.of("data", store.state.get()));
                }
                return List.of();
            }

            @Override
            public int update(String sql, Object... args) {
                try {
                    Map<String, Object> parsed = OBJECT_MAPPER.readValue(String.valueOf(args[1]), STATE_TYPE);
                    store.state.set(parsed);
                    return 1;
                } catch (Exception exc) {
                    throw new IllegalStateException(exc);
                }
            }
        };
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(jdbcTemplate);
        AuthService authService = mock(AuthService.class);
        when(authService.requireAuthenticated(any())).thenReturn(authenticatedUser);
        return new WorkstationAgentService(provider, authService, "change-me-agent-token", "", "", "");
    }

    @SuppressWarnings("unchecked")
    private ObjectProvider<JdbcTemplate> emptyProvider() {
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(null);
        return provider;
    }

    private UsernamePasswordAuthenticationToken authentication() {
        return new UsernamePasswordAuthenticationToken(user(), null);
    }

    private AuthenticatedUser user() {
        return new AuthenticatedUser(
                1L,
                "sai",
                "sai@example.test",
                "Sai",
                "MASTER_ADMIN",
                true,
                10,
                10,
                List.of(),
                List.of(),
                Map.of()
        );
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object value) {
        return (Map<String, Object>) value;
    }

    private static class Store {
        private final AtomicReference<Map<String, Object>> state = new AtomicReference<>(new LinkedHashMap<>());
    }
}
