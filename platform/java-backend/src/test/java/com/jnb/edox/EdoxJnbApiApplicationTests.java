package com.jnb.edox;

import com.jnb.edox.api.ApiErrorResponse;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.api.ApiFallbackController;
import com.jnb.edox.api.GlobalApiExceptionHandler;
import com.jnb.edox.accounting.AccountingService;
import com.jnb.edox.accounting.RetailMisController;
import com.jnb.edox.accounting.RetailMisService;
import com.jnb.edox.auth.AuthService;
import com.jnb.edox.auth.AuthController;
import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.auth.ResetPasswordRequest;
import com.jnb.edox.auth.RegisterRequest;
import com.jnb.edox.config.SecurityConfig;
import com.jnb.edox.context.EdoxRequestContextFilter;
import com.jnb.edox.context.RequestContext;
import com.jnb.edox.context.RequestContextController;
import com.jnb.edox.context.RequestContextHolder;
import com.jnb.edox.files.FileStorageService;
import com.jnb.edox.files.FileResponseSupport;
import com.jnb.edox.files.ReportExportService;
import com.jnb.edox.files.StoredUpload;
import com.jnb.edox.form26as.Form26asService;
import com.jnb.edox.gstportal.GstPortalService;
import com.jnb.edox.health.JavaBackendHealthController;
import com.jnb.edox.health.DatabaseReadinessController;
import com.jnb.edox.masteradmin.MasterAdminService;
import com.jnb.edox.payroll.PayrollService;
import com.jnb.edox.platform.CorePlatformService;
import com.jnb.edox.platform.TeamAttachmentService;
import com.jnb.edox.tracker.TrackerService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
class EdoxJnbApiApplicationTests {

    @Autowired
    private DatabaseReadinessController databaseReadinessController;

    @Autowired
    private ApiFallbackController apiFallbackController;

    @Autowired
    private GlobalApiExceptionHandler globalApiExceptionHandler;

    @Autowired
    private AuthController authController;

    @Autowired
    private EdoxRequestContextFilter requestContextFilter;

    @Autowired
    private RequestContextController requestContextController;

    @Autowired
    private AuthService authService;

    @Autowired
    private MasterAdminService masterAdminService;

    @Autowired
    private CorePlatformService corePlatformService;

    @Autowired
    private FileStorageService fileStorageService;

    @Autowired
    private ReportExportService reportExportService;

    @Autowired
    private TeamAttachmentService teamAttachmentService;

    @Autowired
    private TrackerService trackerService;

    @Autowired
    private AccountingService accountingService;

    @Autowired
    private RetailMisController retailMisController;

    @Autowired
    private RetailMisService retailMisService;

    @Autowired
    private PayrollService payrollService;

    @Autowired
    private Form26asService form26asService;

    @Autowired
    private GstPortalService gstPortalService;

    @Autowired
    private ObjectProvider<JdbcTemplate> jdbcTemplateProvider;

    @Test
    void contextLoads() {
    }

    @Test
    void healthEndpointReturnsJavaRuntimePayload() {
        JavaBackendHealthController controller = new JavaBackendHealthController("edox-jnb-api");

        ResponseEntity<Map<String, Object>> response = controller.health();

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody())
                .containsEntry("status", "ok")
                .containsEntry("service", "edox-jnb-api")
                .containsEntry("runtime", "java-spring-boot");
    }

    @Test
    void databaseReadinessReflectsActiveProfile() {
        ResponseEntity<Map<String, Object>> response = databaseReadinessController.dbReadiness();
        Map<String, Object> body = response.getBody();

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(body).isNotNull();

        if (Boolean.TRUE.equals(body.get("configured"))) {
            Object flywayPayload = body.get("flyway");

            assertThat(body)
                    .containsEntry("status", "ready")
                    .containsEntry("configured", true);
            assertThat(flywayPayload).isInstanceOf(Map.class);
            assertThat(((Map<?, ?>) flywayPayload).get("enabled")).isEqualTo(true);
        } else {
            assertThat(body)
                    .containsEntry("status", "not_configured")
                    .containsEntry("configured", false);
        }
    }

    @Test
    void requestContextUsesRequestHeaders() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/java-backend/request-context");
        request.addHeader("X-Request-Id", "req-java-go4");
        request.addHeader("X-License-Id", "42");
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<RequestContext> captured = new AtomicReference<>();

        requestContextFilter.doFilter(request, response, (servletRequest, servletResponse) -> {
            captured.set(requestContextController.requestContext());
        });

        RequestContext context = captured.get();
        assertThat(response.getHeader("X-Request-Id")).isEqualTo("req-java-go4");
        assertThat(context.requestId()).isEqualTo("req-java-go4");
        assertThat(context.userId()).isNull();
        assertThat(context.username()).isNull();
        assertThat(context.role()).isNull();
        assertThat(context.licenseId()).isEqualTo(42);
        assertThat(context.workspaceId()).isEqualTo(42);
        assertThat(context.method()).isEqualTo("GET");
        assertThat(context.path()).isEqualTo("/api/java-backend/request-context");
        assertThat(RequestContextHolder.current().requestId()).isNull();
    }

    @Test
    void requestContextFallsBackToWorkspaceQueryParameter() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/java-backend/request-context");
        request.addHeader("X-Request-Id", "req-workspace-query");
        request.addHeader("X-License-Id", "-1");
        request.setParameter("workspace_id", "77");
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<RequestContext> captured = new AtomicReference<>();

        requestContextFilter.doFilter(request, response, (servletRequest, servletResponse) -> {
            captured.set(requestContextController.requestContext());
        });

        RequestContext context = captured.get();
        assertThat(response.getHeader("X-Request-Id")).isEqualTo("req-workspace-query");
        assertThat(context.requestId()).isEqualTo("req-workspace-query");
        assertThat(context.licenseId()).isNull();
        assertThat(context.workspaceId()).isEqualTo(77);
    }

    @Test
    void apiFallbackReturnsPlatformNotFoundPayload() {
        RequestContextHolder.set(new RequestContext("req-not-found", null, null, null, null, null, null, "GET", "/api/tracker/legacy-sidecar"));
        try {
            MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/tracker/legacy-sidecar");
            ResponseEntity<ApiErrorResponse> response = apiFallbackController.apiNotFound(request);

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(response.getBody()).isNotNull();
            assertThat(response.getBody().detail()).isEqualTo("Not Found");
            assertThat(response.getBody().requestId()).isEqualTo("req-not-found");
            assertThat(response.getBody().path()).isEqualTo("/api/tracker/legacy-sidecar");
        } finally {
            RequestContextHolder.clear();
        }
    }

    @Test
    void serverErrorsAreSanitizedByGlobalHandler() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/payroll/company-details");
        ApiException exception = new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database password=secret jdbc:postgresql://db-host failed");

        ResponseEntity<ApiErrorResponse> response = globalApiExceptionHandler.handleApiException(exception, request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().detail()).isEqualTo("Service temporarily unavailable. Please retry.");
        assertThat(String.valueOf(response.getBody().detail()))
                .doesNotContain("password")
                .doesNotContain("jdbc:postgresql");
    }

    @Test
    void publicResetPasswordIsDisabledByDefault() {
        assertThatThrownBy(() -> authController.resetPassword(new ResetPasswordRequest("user@example.test", "Sai2.0Test")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void corsConfigurationSupportsExplicitOriginAllowlist() {
        SecurityConfig securityConfig = new SecurityConfig(
                "http://127.0.0.1:5513",
                "https://app.edox.example, https://admin.edox.example",
                authService
        );
        CorsConfigurationSource source = securityConfig.corsConfigurationSource();
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/auth/me");
        CorsConfiguration configuration = source.getCorsConfiguration(request);

        assertThat(configuration).isNotNull();
        assertThat(configuration.getAllowedOrigins())
                .containsExactly("https://app.edox.example", "https://admin.edox.example");
        assertThat(configuration.getAllowCredentials()).isTrue();
    }

    @Test
    void authFailsSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        assertThatThrownBy(() -> authService.login("sai", "Sai2.0", false))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void authLifecycleWorksWhenSmokeDatabaseIsExplicitlyEnabled() {
        if (!Boolean.parseBoolean(System.getenv("EDOX_JAVA_AUTH_SMOKE"))) {
            return;
        }

        String suffix = Long.toString(System.nanoTime());
        String username = "java_smoke_" + suffix;
        String email = username + "@local.test";
        String password = "Sai2.0Test";

        Map<String, Object> registered = authService.register(
                new RegisterRequest(username, email, "Java Smoke", password, null)
        );
        assertThat(registered)
                .containsEntry("token_type", "bearer")
                .containsKey("access_token")
                .containsKey("expires_at")
                .containsKey("user");

        Map<String, Object> login = authService.login(username, password, false);
        String token = String.valueOf(login.get("access_token"));
        Optional<AuthenticatedUser> authenticated = authService.authenticateBearer(token, null);

        assertThat(authenticated).isPresent();
        assertThat(authenticated.get().username()).isEqualTo(username);

        authService.logout(authenticated.get().id(), "Bearer " + token);
        assertThat(authService.authenticateBearer(token, null)).isEmpty();
    }

    @Test
    void masterAdminRoleGuardRejectsNonMasterUsers() {
        AuthenticatedUser user = new AuthenticatedUser(
                7L,
                "admin",
                "admin@example.test",
                "Admin",
                "ADMIN",
                true,
                null,
                null,
                List.of(),
                List.of(),
                Map.of()
        );

        assertThatThrownBy(() -> masterAdminService.requireMasterAdmin(new UsernamePasswordAuthenticationToken(user, null)))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void masterAdminRoleGuardAllowsMasterAdminUsers() {
        AuthenticatedUser user = new AuthenticatedUser(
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
        );

        AuthenticatedUser resolved = masterAdminService.requireMasterAdmin(new UsernamePasswordAuthenticationToken(user, null));

        assertThat(resolved.id()).isEqualTo(1L);
        assertThat(resolved.isMasterAdmin()).isTrue();
    }

    @Test
    void masterAdminModuleCatalogMatchesPlatformContract() {
        Map<String, Object> payload = masterAdminService.listModules();

        assertThat(payload).containsKey("items");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> items = (List<Map<String, Object>>) payload.get("items");
        assertThat(items)
                .anySatisfy(item -> assertThat(item).containsEntry("key", "admin").containsEntry("label", "Admin"))
                .anySatisfy(item -> assertThat(item).containsEntry("key", "gst_portal").containsEntry("label", "GST Portal"))
                .anySatisfy(item -> assertThat(item).containsEntry("key", "team").containsEntry("label", "TEAM"));
    }

    @Test
    void masterAdminRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        assertThatThrownBy(() -> masterAdminService.dashboard())
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void corePlatformWorkspaceHintPrefersExplicitValue() {
        assertThat(CorePlatformService.workspaceHint(10L, 20L, 30L)).isEqualTo(10L);
        assertThat(CorePlatformService.workspaceHint(null, 20L, 30L)).isEqualTo(20L);
        assertThat(CorePlatformService.workspaceHint(null, null, 30L)).isEqualTo(30L);
        assertThat(CorePlatformService.workspaceHint(null, -1L, 0L)).isNull();
    }

    @Test
    void corePlatformAdminGuardAllowsGlobalAdminWithoutWorkspaceLookup() {
        AuthenticatedUser user = new AuthenticatedUser(
                2L,
                "admin",
                "admin@example.test",
                "Admin",
                "ADMIN",
                true,
                null,
                null,
                List.of(),
                List.of(),
                Map.of()
        );

        AuthenticatedUser resolved = corePlatformService.requireWorkspaceAdmin(new UsernamePasswordAuthenticationToken(user, null), null);

        assertThat(resolved.id()).isEqualTo(2L);
    }

    @Test
    void corePlatformRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        AuthenticatedUser user = new AuthenticatedUser(
                3L,
                "user",
                "user@example.test",
                "User",
                "USER",
                true,
                null,
                null,
                List.of(),
                List.of(),
                Map.of()
        );

        assertThatThrownBy(() -> corePlatformService.license(new UsernamePasswordAuthenticationToken(user, null), null))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void fileStorageSanitizesAndStoresUploadsInsideConfiguredRoot() throws Exception {
        StoredUpload stored = fileStorageService.storeUpload(
                "team",
                new MockMultipartFile("files", "..\\Unsafe Name!.txt", "text/plain", "hello".getBytes(StandardCharsets.UTF_8)),
                Set.of(".txt"),
                Set.of("text/plain"),
                1024
        );

        try {
            assertThat(stored.originalFileName())
                    .doesNotContain("..")
                    .contains("Unsafe Name_")
                    .endsWith(".txt");
            assertThat(stored.path().normalize()).startsWith(fileStorageService.uploadRoot());
            assertThat(Files.readString(stored.path(), StandardCharsets.UTF_8)).isEqualTo("hello");
        } finally {
            Files.deleteIfExists(stored.path());
        }
    }

    @Test
    void fileStorageRejectsTraversalDownloadPaths() {
        assertThatThrownBy(() -> fileStorageService.resolveStoredPath("..\\outside.txt"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
    }

    @Test
    void fileStorageRejectsOversizeUploadsWithConfiguredLimit() {
        assertThatThrownBy(() -> fileStorageService.storeUpload(
                "team",
                new MockMultipartFile("files", "large.txt", "text/plain", "too-large".getBytes(StandardCharsets.UTF_8)),
                Set.of(".txt"),
                Set.of("text/plain"),
                4
        ))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("4 bytes limit")
                .extracting("status")
                .isEqualTo(HttpStatus.UNPROCESSABLE_CONTENT);
    }

    @Test
    void fileResponseHeadersSanitizeFilenamesAndFallbackContentType() {
        HttpHeaders headers = FileResponseSupport.attachmentHeaders("..\\bad\"\r\nname.csv", "not a content type");

        assertThat(FileResponseSupport.safeFilename("..\\bad\"\r\nname.csv")).isEqualTo("bad___name.csv");
        assertThat(headers.getContentDisposition().toString())
                .contains("attachment")
                .contains("bad___name.csv")
                .doesNotContain("\r")
                .doesNotContain("\n");
        assertThat(headers.getContentType()).isNotNull();
        assertThat(headers.getContentType().toString()).isEqualTo("application/octet-stream");
    }

    @Test
    void reportExportBuildsCsvAttachmentResponse() {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("Name", "Task A");
        row.put("Status", "Open");

        ResponseEntity<byte[]> response = reportExportService.csv("team-analytics.csv", List.of(row));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION))
                .contains("attachment")
                .contains("team-analytics.csv");
        assertThat(response.getHeaders().getContentType()).isNotNull();
        assertThat(response.getHeaders().getContentType().toString()).contains("text/csv");
        assertThat(new String(response.getBody(), StandardCharsets.UTF_8))
                .contains("Name,Status")
                .contains("Task A,Open");
    }

    @Test
    void teamAttachmentRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        AuthenticatedUser user = new AuthenticatedUser(
                8L,
                "team_user",
                "team_user@example.test",
                "Team User",
                "USER",
                true,
                null,
                null,
                List.of(),
                List.of("team"),
                Map.of()
        );

        assertThatThrownBy(() -> teamAttachmentService.listByEntity(new UsernamePasswordAuthenticationToken(user, null), null, "task", 1L))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void trackerHealthAndPingMatchPlatformContract() {
        assertThat(trackerService.health())
                .containsEntry("status", "ok")
                .containsEntry("module", "tracker")
                .containsEntry("port", 8126);
        assertThat(trackerService.ping())
                .containsEntry("message", "Tracker backend reachable via platform backend.");
    }

    @Test
    void trackerFlywayMigrationIsOwnedByJavaPath() {
        assertThat(new ClassPathResource("db/migration/V2__tracker_tables.sql").exists()).isTrue();
    }

    @Test
    void payrollFlywayMigrationIsOwnedByJavaPath() {
        assertThat(new ClassPathResource("db/migration/V3__payroll_tables.sql").exists()).isTrue();
    }

    @Test
    void payrollFlywayMigrationDefersHardCompanyForeignKeysUntilCleanupAuditIsClean() throws Exception {
        String migration = Files.readString(java.nio.file.Path.of("src/main/resources/db/migration/V3__payroll_tables.sql"))
                .toLowerCase();

        assertThat(migration)
                .doesNotContain("foreign key (entity_id)")
                .doesNotContain("references companies")
                .doesNotContain("references public.companies");
    }

    @Test
    void form26asFlywayMigrationIsOwnedByJavaPath() {
        assertThat(new ClassPathResource("db/migration/V7__compliance_26as_state.sql").exists()).isTrue();
    }

    @Test
    void gstPortalFlywayMigrationIsOwnedByJavaPath() {
        assertThat(new ClassPathResource("db/migration/V8__gst_portal_state.sql").exists()).isTrue();
    }

    @Test
    void workstationAgentFlywayMigrationIsOwnedByJavaPath() {
        assertThat(new ClassPathResource("db/migration/V10__workstation_agent_state.sql").exists()).isTrue();
    }

    @Test
    void businessUserAssignmentFlywayMigrationScopesEmailUniquenessToWorkspace() throws Exception {
        assertThat(new ClassPathResource("db/migration/V11__business_user_assignment_workspace_email_scope.sql").exists()).isTrue();
        String migration = Files.readString(java.nio.file.Path.of("src/main/resources/db/migration/V11__business_user_assignment_workspace_email_scope.sql"))
                .toLowerCase();

        assertThat(migration)
                .contains("drop constraint if exists uq_business_assignment_owner_email")
                .contains("uq_business_assignment_workspace_email_active")
                .contains("workspace_id, lower(assigned_email)")
                .contains("status in ('pending', 'invited', 'active')");
    }

    @Test
    void payrollOperationsRoutesAreOwnedByJavaController() throws Exception {
        String controller = Files.readString(java.nio.file.Path.of("src/main/java/com/jnb/edox/payroll/PayrollOperationsController.java"));
        String service = Files.readString(java.nio.file.Path.of("src/main/java/com/jnb/edox/payroll/PayrollService.java"));

        assertThat(controller)
                .contains("/leave-dashboard")
                .contains("/checkin/self")
                .contains("/attendance/bulk-import")
                .contains("/approvals/missed-punch")
                .contains("/payouts/create-from-salary-advice")
                .contains("/salary-advice/monthly-processing/import")
                .contains("/reports/{reportKey}")
                .contains("/notifications")
                .contains("/tickets/{ticketId}/comments");
        assertThat(service)
                .contains("listOperationRecords")
                .contains("syncApprovedOperationSideEffects")
                .contains("syncApprovedLeaveAttendance")
                .contains("syncLeaveBalancesForApplication")
                .contains("recalculateLeaveBalancesForEmployee")
                .contains("writeLeaveApplicationLedger")
                .contains("syncApprovedMissedPunchAttendance")
                .contains("syncApprovedWfhAttendance")
                .contains("generateSalaryAdviceDraft")
                .contains("generateMonthlyPayroll")
                .contains("buildGeneratedMonthlyProcessingRow")
                .contains("resolveAttendanceDuplicateTarget")
                .contains("duplicateAttendanceMessage")
                .contains("selfCheckIsCheckedOut")
                .contains("activePayrollUserRows")
                .contains("Please check in first before check out.")
                .contains("You do not have permission to perform this payroll action.")
                .contains("validateRequiredPayrollMonth")
                .contains("Payroll month is required.")
                .contains("Select a valid payment status.")
                .contains("payrollAttendanceSummary")
                .contains("payrollEarnings")
                .contains("payrollStatutory")
                .contains("recalculateMonthlyValues")
                .contains("recordPayoutPayment")
                .contains("listPayrollTickets");
    }

    @Test
    void form26asFoundationRoutesAreOwnedByJavaController() throws Exception {
        String controller = Files.readString(java.nio.file.Path.of("src/main/java/com/jnb/edox/form26as/Form26asController.java"));
        String service = Files.readString(java.nio.file.Path.of("src/main/java/com/jnb/edox/form26as/Form26asService.java"));

        assertThat(controller)
                .contains("/api/compliance_26as")
                .contains("/health")
                .contains("/dashboard")
                .contains("/clients")
                .contains("/years")
                .contains("/profile/upload-config")
                .contains("/profile/customers")
                .contains("/data-dock/books/template")
                .contains("/data-dock/books/upload-preview")
                .contains("/data-dock/books/preview")
                .contains("/data-dock/books/save-summary")
                .contains("/data-dock/books/commit-summary")
                .contains("/data-dock/books/save")
                .contains("/data-dock/books/saved")
                .contains("/data-dock/books/export/{exportFormat}")
                .contains("/data-dock/26as/upload-zip")
                .contains("/data-dock/26as/preview")
                .contains("/data-dock/26as/preview/{importBatchId}")
                .contains("/data-dock/26as/save")
                .contains("/data-dock/26as/import-batches")
                .contains("/data-dock/26as/download/{importBatchId}/excel")
                .contains("/data-dock/traces/parse")
                .contains("/data-dock/traces/export/xlsx")
                .contains("/recon-hub/saved-table")
                .contains("/credilink/workspace")
                .contains("/credilink/report")
                .contains("/credilink/audit")
                .contains("/credilink/export")
                .contains("/credilink/mappings")
                .contains("/credilink/mappings/{mappingId}")
                .contains("/reconciliation/run")
                .contains("/reconciliation/runs")
                .contains("/reconciliation/metrics/{runId}")
                .contains("/reconciliation/dashboard")
                .contains("/reconciliation/results/{runId}")
                .contains("/reconciliation/match/{matchId}")
                .contains("/reconciliation/match/{matchId}/confirm")
                .contains("/reconciliation/match/{matchId}/reject")
                .contains("/reconciliation/manual-match")
                .contains("/reconciliation/manual-unmatch")
                .contains("/gaps")
                .contains("/gaps/{gapId}/review")
                .contains("/gaps/{gapId}/ignore")
                .contains("/gaps/{gapId}/resolve")
                .contains("/gaps/{gapId}/assign")
                .contains("/gaps/{gapId}/comment")
                .contains("/gaps/bulk")
                .contains("/gaps/export")
                .contains("/portal/form26as/statuses")
                .contains("/portal/form26as/history")
                .contains("/portal/form26as/preview")
                .contains("/portal/form26as/sync/start")
                .contains("/portal/form26as/sync/{sessionId}/step")
                .contains("/portal/form26as/upload/{sessionId}")
                .contains("/portal/form26as/save")
                .contains("/portal/form26as/download/{syncBatchId}/{formatValue}")
                .contains("/portal/form26as/source-file/{syncBatchId}")
                .contains("/portal/form26as/retry/{sessionId}")
                .contains("/portal/form26as/credentials/{sessionId}")
                .contains("/portal/form26as/automation/start")
                .contains("/portal/form26as/automation/{runId}/status")
                .contains("/portal/form26as/automation/{runId}/otp")
                .contains("/portal/form26as/automation/{runId}/captcha")
                .contains("/tds-receivables/chart-of-accounts/saved")
                .contains("/tds-receivables/accounted/transactions")
                .contains("/tds-receivables/accounted/deducted")
                .contains("/tds-receivables/accounted/paid")
                .contains("/tds-receivables/accounted/reconciliation")
                .contains("/tds-receivables/accounted/without-expense-tags/save")
                .contains("/tds-receivables/accounted/section-maps/saved")
                .contains("/tds-receivables/accounted/section-maps/save")
                .contains("/tds-receivables/accounted/final-rows/save")
                .contains("/tds-receivables/accounted/export");
        assertThat(service)
                .contains("compliance_26as_state")
                .contains("TaxLens 26AS")
                .contains("profileUploadConfig")
                .contains("profileCustomers")
                .contains("booksPreview")
                .contains("booksSaveSummary")
                .contains("commitBooksSummary")
                .contains("saveBooksDraft")
                .contains("savedBooks")
                .contains("BOOKS_DATA_COMMIT_SUMMARY")
                .contains("BOOKS_UPLOAD_PREVIEW")
                .contains("uploadForm26asZip")
                .contains("form26asPreview")
                .contains("saveForm26asPreview")
                .contains("form26asImportBatches")
                .contains("downloadForm26asExcel")
                .contains("parseTracesTdsFile")
                .contains("exportTracesTdsFile")
                .contains("parseTracesText")
                .contains("reconHubSavedTable")
                .contains("saveReconHubSavedTable")
                .contains("credilinkWorkspace")
                .contains("credilinkReport")
                .contains("credilinkAudit")
                .contains("exportCredilink")
                .contains("saveCredilinkMapping")
                .contains("deleteCredilinkMapping")
                .contains("TAXBRIDGE_MAPPING_SAVE")
                .contains("TAXBRIDGE_MAPPING_DELETE")
                .contains("runReconciliation")
                .contains("listReconciliationRuns")
                .contains("reconciliationMetrics")
                .contains("reconciliationDashboard")
                .contains("reconciliationResults")
                .contains("reconciliationMatch")
                .contains("confirmReconciliationMatch")
                .contains("rejectReconciliationMatch")
                .contains("createManualMatch")
                .contains("manualUnmatch")
                .contains("RECONCILIATION_RUN")
                .contains("MANUAL_MATCH_OVERRIDE")
                .contains("MANUAL_MATCH_REJECT")
                .contains("MANUAL_MATCH")
                .contains("MANUAL_UNMATCH")
                .contains("listGaps")
                .contains("reviewGap")
                .contains("ignoreGap")
                .contains("resolveGap")
                .contains("assignGap")
                .contains("commentGap")
                .contains("bulkUpdateGaps")
                .contains("exportGaps")
                .contains("GAP_STATUS_CHANGED")
                .contains("GAP_ASSIGNED")
                .contains("REVIEWER_COMMENT_ADDED")
                .contains("GAP_BULK_UPDATED")
                .contains("portalForm26asStatuses")
                .contains("portalForm26asHistory")
                .contains("portalForm26asPreview")
                .contains("startPortalForm26asSync")
                .contains("progressPortalForm26asSync")
                .contains("uploadPortalForm26asFallback")
                .contains("savePortalForm26asBatch")
                .contains("downloadPortalForm26asBatch")
                .contains("portalForm26asSourceFile")
                .contains("retryPortalForm26asSync")
                .contains("deletePortalForm26asCredentials")
                .contains("startPortalForm26asAutomation")
                .contains("portalForm26asAutomationStatus")
                .contains("submitPortalForm26asAutomationOtp")
                .contains("submitPortalForm26asAutomationCaptcha")
                .contains("PORTAL_SYNC_TRIGGER")
                .contains("PORTAL_SYNC_STEP")
                .contains("PORTAL_SYNC_PARSED")
                .contains("FORM26AS_SAVE")
                .contains("PORTAL_SYNC_RETRY")
                .contains("PORTAL_AUTOMATION_STARTED")
                .contains("PORTAL_AUTOMATION_UPDATED")
                .contains("PORTAL_CREDENTIAL_DELETED")
                .contains("tdsReceivablesChartOfAccounts")
                .contains("tdsReceivablesTransactions")
                .contains("tdsReceivablesDeducted")
                .contains("tdsReceivablesPaid")
                .contains("tdsReceivablesReconciliation")
                .contains("saveTdsReceivablesWithoutExpenseTags")
                .contains("tdsReceivablesSectionMaps")
                .contains("saveTdsReceivablesSectionMaps")
                .contains("saveTdsReceivablesFinalRows")
                .contains("exportTdsReceivables")
                .contains("TDS_RECEIVABLES_WITHOUT_EXPENSE_TAGS_SAVE")
                .contains("TDS_RECEIVABLES_FINAL_ROWS_SAVE")
                .contains("RECONHUB_TABLE_SAVE")
                .contains("FORM26AS_FILE_PARSED")
                .contains("FORM26AS_RECORDS_SAVED")
                .contains("FORM26AS_DOWNLOAD_EXCEL")
                .contains("ADD_CLIENT")
                .contains("ADD_YEAR");
    }

    @Test
    void gstPortalRoutesAreOwnedByJavaControllerAndSeparateFromComplianceGst() throws Exception {
        String controller = Files.readString(java.nio.file.Path.of("src/main/java/com/jnb/edox/gstportal/GstPortalController.java"));
        String service = Files.readString(java.nio.file.Path.of("src/main/java/com/jnb/edox/gstportal/GstPortalService.java"));

        assertThat(controller)
                .contains("/api/gst-portal")
                .contains("/platform/context")
                .contains("/platform/entities")
                .contains("/automation/credentials")
                .contains("/session/start-captcha")
                .contains("/session/submit-captcha-and-run")
                .contains("/notices/fetch")
                .contains("/notices/view")
                .contains("/payments/challan-history/fetch")
                .contains("/payments/challan-history/{clientId}")
                .contains("/automation/fetch")
                .contains("/automation/history")
                .contains("/automation/files")
                .contains("/automation/ledgers/fetch")
                .contains("/ledgers/electronic-liability-register/fetch")
                .contains("/payments/module/bootstrap")
                .contains("/payments/module/settings")
                .contains("/payments/module/vendors/quick-create")
                .contains("/payments/module/requests")
                .contains("/payments/approvals")
                .contains("/payments/closing")
                .contains("/payments/module/excel/import")
                .doesNotContain("/api/compliance/gst");
        assertThat(service)
                .contains("gst_portal_state")
                .contains("python_collector_agent")
                .contains("boundary_pending")
                .doesNotContain("/api/compliance/gst");
    }

    @Test
    void form26asRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        assertThat(form26asService.health())
                .containsEntry("module", "TaxLens 26AS")
                .containsEntry("ok", true)
                .containsEntry("backend", "platform");
        assertThatThrownBy(() -> form26asService.clients())
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void gstPortalRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        AuthenticatedUser user = new AuthenticatedUser(
                10L,
                "gst_user",
                "gst_user@example.test",
                "GST User",
                "ADMIN",
                true,
                10,
                10,
                List.of(),
                List.of("gst_portal"),
                Map.of()
        );
        UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

        assertThat(gstPortalService.automationVersion(authentication))
                .containsEntry("success", true);
        assertThatThrownBy(() -> gstPortalService.platformEntities(authentication, Map.of("company_id", "20")))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void trackerRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        AuthenticatedUser user = new AuthenticatedUser(
                9L,
                "tracker_user",
                "tracker_user@example.test",
                "Tracker User",
                "ADMIN",
                true,
                101,
                101,
                List.of(),
                List.of("tracker"),
                Map.of()
        );

        assertThatThrownBy(() -> trackerService.listEntities(new UsernamePasswordAuthenticationToken(user, null), null, "all"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void payrollRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        AuthenticatedUser user = new AuthenticatedUser(
                12L,
                "payroll_user",
                "payroll_user@example.test",
                "Payroll User",
                "ADMIN",
                true,
                101,
                101,
                List.of(),
                List.of("payroll"),
                Map.of()
        );
        UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

        assertThatThrownBy(() -> payrollService.entities(authentication, null))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThatThrownBy(() -> payrollService.dashboard(authentication, 1L, "2026-06"))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void payrollShellsExposeStablePayloads() {
        AuthenticatedUser user = new AuthenticatedUser(
                13L,
                "payroll_admin",
                "payroll_admin@example.test",
                "Payroll Admin",
                "ADMIN",
                true,
                101,
                101,
                List.of(),
                List.of("payroll"),
                Map.of()
        );
        UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

        assertThat(payrollService.health())
                .containsEntry("module", "Payroll")
                .containsEntry("status", "ready")
                .containsEntry("backend", "platform");
        assertThat(payrollService.menu())
                .containsEntry("module", "Payroll")
                .containsKey("primary");
        assertThat(payrollService.overview(authentication, 7L))
                .containsEntry("entity_id", 7L)
                .containsEntry("status", "shell_ready");
        assertThat(payrollService.salaryStructurePreview(authentication, Map.of(
                "components", List.of(
                        Map.of("component_type", "earning", "calculation_value", 50000),
                        Map.of("component_type", "deduction", "calculation_value", 5000)
                )
        )))
                .containsEntry("success", true)
                .containsKey("data");
    }

    @Test
    void accountingRoutesFailSafelyWhenDatabaseIsNotConfigured() {
        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        AuthenticatedUser user = new AuthenticatedUser(
                11L,
                "accounting_user",
                "accounting_user@example.test",
                "Accounting User",
                "ADMIN",
                true,
                101,
                101,
                List.of(),
                List.of("books", "kyc", "finance_reporting", "books_closure", "debtors_followup"),
                Map.of()
        );
        UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

        assertThatThrownBy(() -> accountingService.listSalesInvoices(authentication, null, null, null))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThatThrownBy(() -> accountingService.listKycEntities(authentication, null))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void retailMisJavaRoutesAreRegisteredAndFailSafelyWithoutDatabase() {
        assertThat(retailMisController).isNotNull();
        assertThat(retailMisService).isNotNull();

        if (Boolean.TRUE.equals(databaseReadinessController.dbReadiness().getBody().get("configured"))) {
            return;
        }

        AuthenticatedUser user = new AuthenticatedUser(
                12L,
                "retail_mis_user",
                "retail_mis_user@example.test",
                "Retail MIS User",
                "ADMIN",
                true,
                101,
                101,
                List.of(),
                List.of("finance_reporting"),
                Map.of()
        );
        UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

        assertThatThrownBy(() -> retailMisService.listMasters(authentication, 1L))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void accountingCompatibilityShellsExposeStablePayloads() {
        assertThat(accountingService.debtorsHealth())
                .containsEntry("status", "ok")
                .containsEntry("module", "debtors_followup")
                .containsEntry("runtime", "java-spring-boot");
        assertThat(accountingService.masterTypes())
                .anySatisfy(row -> assertThat(row).containsEntry("key", "bank"));
        assertThat(accountingService.reportShell("stock-valuation", Map.of("company_id", 1)))
                .containsEntry("success", true)
                .containsEntry("report", "stock-valuation")
                .containsKey("items");
        assertThat(accountingService.financeShell("analytics/kpis", Map.of("company_id", 1)))
                .containsEntry("success", true)
                .containsEntry("key", "analytics/kpis")
                .containsKey("items");
    }

    @Test
    void trackerLifecycleWorksWhenSmokeDatabaseIsExplicitlyEnabled() {
        if (!Boolean.parseBoolean(System.getenv("EDOX_JAVA_TRACKER_SMOKE"))) {
            return;
        }

        JdbcTemplate jdbc = jdbcTemplateProvider.getIfAvailable();
        assertThat(jdbc).isNotNull();
        assertThat(tableExists(jdbc, "tracker_entities")).isTrue();
        assertThat(tableExists(jdbc, "tracker_rents")).isTrue();
        assertThat(tableExists(jdbc, "tracker_module_records")).isTrue();
        assertThat(tableExists(jdbc, "fixed_assets")).isTrue();

        String suffix = Long.toString(System.nanoTime());
        long licenseId = ensureSmokeLicense(jdbc, suffix);
        long userId = ensureSmokeUser(jdbc, suffix);
        AuthenticatedUser user = new AuthenticatedUser(
                userId,
                "tracker_admin_" + suffix,
                "tracker_admin_" + suffix + "@local.test",
                "Tracker Smoke Admin",
                "ADMIN",
                true,
                Math.toIntExact(licenseId),
                Math.toIntExact(licenseId),
                List.of(),
                List.of("tracker"),
                Map.of()
        );
        UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

        Map<String, Object> entity = trackerService.createEntity(authentication, licenseId, Map.of(
                "entity_name", "Tracker Entity " + suffix,
                "entity_code", "TRK" + suffix.substring(Math.max(0, suffix.length() - 4)),
                "financial_year", "2026-27"
        ));
        String entityId = String.valueOf(entity.get("id"));
        assertThat(UUID.fromString(entityId)).isNotNull();
        assertThat(trackerService.listEntities(authentication, licenseId, "all"))
                .anySatisfy(row -> assertThat(row).containsEntry("id", entityId));

        Map<String, Object> rent = trackerService.createRent(authentication, licenseId, entityId, Map.of(
                "partyName", "Rent Party " + suffix,
                "address", "MG Road",
                "location", "Bengaluru",
                "agreementDate", "01-01-2026",
                "startDate", "01-01-2026",
                "endDate", "31-12-2026",
                "deposit", 5000,
                "rentPerMonth", 1000,
                "incrementPercent", 5
        ));
        assertThat(rent).containsEntry("partyName", "Rent Party " + suffix);
        assertThat(trackerService.listRents(authentication, licenseId, entityId)).hasSize(1);

        Map<String, Object> insurance = trackerService.createModuleRecord(authentication, licenseId, entityId, "insurance", Map.of(
                "policyNumber", "POL-" + suffix,
                "partyName", "Acme Insurance",
                "premium", 1200,
                "startDate", "2026-01-01",
                "endDate", "2026-12-31"
        ));
        assertThat(insurance).containsEntry("module_key", "insurance");
        assertThat(trackerService.listModuleRecords(authentication, licenseId, entityId, "insurance")).hasSize(1);

        Map<String, Object> assetPayload = new LinkedHashMap<>();
        assetPayload.put("assetNo", "A-" + suffix);
        assetPayload.put("assetCode", "FA-" + suffix);
        assetPayload.put("category", "Plant");
        assetPayload.put("subCategory", "Machinery");
        assetPayload.put("description", "Cutting machine");
        assetPayload.put("location", "Bengaluru");
        assetPayload.put("supplier", "Vendor One");
        assetPayload.put("invoiceNo", "INV-" + suffix);
        assetPayload.put("invoiceDate", "01-01-2026");
        assetPayload.put("cost", 1000);
        assetPayload.put("gst", 180);
        assetPayload.put("totalValue", 1180);
        assetPayload.put("capitalisationDate", "01-01-2026");
        assetPayload.put("usefulLife", 5);
        assetPayload.put("depreciationRate", 19);
        assetPayload.put("status", "Active");
        Map<String, Object> assetResponse = trackerService.createFixedAsset(authentication, licenseId, entityId, assetPayload);
        assertThat(assetResponse).containsEntry("message", "Asset added successfully");
        assertThat(trackerService.listFixedAssets(authentication, licenseId, entityId)).hasSize(1);

        assertThat(trackerService.dashboard(authentication, licenseId, entityId))
                .containsKeys("summary", "activity");
        assertThat(trackerService.validationTbMock(authentication, licenseId, entityId))
                .containsKeys("status", "totals", "note");
    }

    @Test
    void corePlatformLifecycleWorksWhenSmokeDatabaseIsExplicitlyEnabled() {
        if (!Boolean.parseBoolean(System.getenv("EDOX_JAVA_CORE_PLATFORM_SMOKE"))) {
            return;
        }

        JdbcTemplate jdbc = jdbcTemplateProvider.getIfAvailable();
        assertThat(jdbc).isNotNull();
        prepareCorePlatformSmokeSchema(jdbc);

        String suffix = Long.toString(System.nanoTime());
        Long workspaceId = jdbc.queryForObject(
                """
                INSERT INTO workspace_licenses (license_name, owner_username, is_active, created_at, updated_at)
                VALUES (?, ?, TRUE, now(), now())
                RETURNING id
                """,
                Long.class,
                "Java Core Smoke " + suffix,
                "core_owner_" + suffix
        );
        Long userId = jdbc.queryForObject(
                """
                INSERT INTO global_users (username, email, full_name, role, is_active, created_at, updated_at)
                VALUES (?, ?, 'Core Smoke Admin', 'ADMIN', TRUE, now(), now())
                RETURNING id
                """,
                Long.class,
                "core_admin_" + suffix,
                "core_admin_" + suffix + "@local.test"
        );
        jdbc.update("INSERT INTO workspace_user_access (user_id, workspace_id, is_active, created_at, updated_at) VALUES (?, ?, TRUE, now(), now())", userId, workspaceId);
        Long businessLicenseId = jdbc.queryForObject(
                """
                INSERT INTO licenses (workspace_id, user_id, plan_name, max_collaborators, status, is_active, allowed_features, created_at, updated_at)
                VALUES (?, ?, 'Smoke', 5, 'active', TRUE, CAST(? AS json), now(), now())
                RETURNING id
                """,
                Long.class,
                workspaceId,
                userId,
                "[\"admin\",\"team\",\"connectors\"]"
        );
        jdbc.update(
                "INSERT INTO license_allowed_access (license_id, allowed_access, created_at, updated_at) VALUES (?, CAST(? AS json), now(), now())",
                businessLicenseId,
                "{\"modules\":[\"admin\",\"team\",\"connectors\"],\"entities\":{}}"
        );

        AuthenticatedUser user = new AuthenticatedUser(
                userId,
                "core_admin_" + suffix,
                "core_admin_" + suffix + "@local.test",
                "Core Smoke Admin",
                "ADMIN",
                true,
                businessLicenseId.intValue(),
                workspaceId.intValue(),
                List.of(),
                List.of("admin", "team", "connectors"),
                Map.of("modules", List.of("admin", "team", "connectors"), "entities", Map.of())
        );
        UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(user, null);

        Map<String, Object> group = corePlatformService.createGroup(authentication, workspaceId, Map.of(
                "name", "Core Group " + suffix,
                "series_code", "CG" + suffix.substring(Math.max(0, suffix.length() - 4))
        ));
        Map<String, Object> company = corePlatformService.createCompany(authentication, workspaceId, Map.of(
                "group_id", group.get("id"),
                "display_name", "Core Company " + suffix,
                "tally_company_name", "Core Company Tally " + suffix
        ));
        Map<String, Object> financialYear = corePlatformService.createFinancialYear(authentication, workspaceId, Map.of(
                "name", "FY Smoke",
                "start_date", "2026-04-01",
                "end_date", "2027-03-31"
        ));
        Map<String, Object> client = corePlatformService.createTeamClient(authentication, workspaceId, Map.of(
                "company_id", company.get("id"),
                "client_name", "Core Client " + suffix
        ));
        Map<String, Object> project = corePlatformService.createTeamProject(authentication, workspaceId, Map.of(
                "client_id", ((Map<?, ?>) client.get("client")).get("id"),
                "name", "Core Project " + suffix
        ));
        Map<String, Object> task = corePlatformService.createTeamTask(authentication, workspaceId, Map.of(
                "client_id", ((Map<?, ?>) client.get("client")).get("id"),
                "project_id", project.get("id"),
                "title", "Core Task " + suffix
        ));

        assertThat(group).containsEntry("workspace_id", workspaceId);
        assertThat(company).containsEntry("display_name", "Core Company " + suffix);
        assertThat(financialYear).containsEntry("fy_year", "FY 2026-2027");
        assertThat(((Map<?, ?>) client.get("client")).get("client_name")).isEqualTo("Core Client " + suffix);
        assertThat(project).containsEntry("name", "Core Project " + suffix);
        assertThat(task).containsEntry("title", "Core Task " + suffix);
        assertThat(corePlatformService.teamDashboard(authentication, workspaceId))
                .containsKeys("cards", "recent_projects", "recent_tasks");
    }

    @Test
    void masterAdminLifecycleWorksWhenSmokeDatabaseIsExplicitlyEnabled() {
        if (!Boolean.parseBoolean(System.getenv("EDOX_JAVA_MASTER_ADMIN_SMOKE"))) {
            return;
        }

        String suffix = Long.toString(System.nanoTime());
        AuthenticatedUser masterAdmin = new AuthenticatedUser(
                0L,
                "ma_smoke_master",
                "ma_smoke_master@local.test",
                "Master Admin Smoke",
                "MASTER_ADMIN",
                true,
                null,
                null,
                List.of(),
                List.of("admin"),
                Map.of("modules", List.of("admin"), "entities", Map.of())
        );

        Map<String, Object> user = masterAdminService.createUser(Map.of(
                "username", "ma_user_" + suffix,
                "email", "ma_user_" + suffix + "@local.test",
                "full_name", "Master Admin Smoke User",
                "password", "Sai2.0Test",
                "role", "USER",
                "is_active", true,
                "permissions", List.of("admin.view")
        ));
        long userId = ((Number) user.get("id")).longValue();

        Map<String, Object> license = masterAdminService.createLicense(Map.of(
                "license_name", "Java MA Smoke " + suffix,
                "owner_username", "ma_user_" + suffix,
                "is_active", true
        ), masterAdmin);
        long licenseId = ((Number) license.get("id")).longValue();

        Map<String, Object> userDetails = masterAdminService.getUser(userId);
        @SuppressWarnings("unchecked")
        List<String> directPermissions = (List<String>) userDetails.get("permissions");
        assertThat(directPermissions).contains("admin.view");

        Map<String, Object> permissionUpdate = masterAdminService.setUserPermissions(userId, Map.of(
                "permissions", List.of("team.view", "team.open")
        ));
        @SuppressWarnings("unchecked")
        List<String> updatedPermissions = (List<String>) permissionUpdate.get("permissions");
        assertThat(updatedPermissions).contains("team.view", "team.open");

        masterAdminService.setUserRole(userId, Map.of("role", "ADMIN"), masterAdmin);
        masterAdminService.setUserStatus(userId, Map.of("is_active", false), masterAdmin);
        assertThat(masterAdminService.getUser(userId))
                .containsEntry("role", "ADMIN")
                .containsEntry("is_active", false);

        Map<String, Object> organization = masterAdminService.createOrganization(Map.of(
                "name", "Java MA Org " + suffix,
                "display_name", "Java MA Org Display " + suffix
        ));
        long organizationId = ((Number) organization.get("id")).longValue();
        assertThat(masterAdminService.assignOrganizationLicense(organizationId, Map.of("workspace_id", licenseId)))
                .containsEntry("message", "Organization license assigned.");

        assertThat(masterAdminService.dashboard())
                .containsKeys("total_licenses", "active_users", "organizations", "expiring_licenses", "empty_state");
    }

    private void prepareCorePlatformSmokeSchema(JdbcTemplate jdbc) {
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS workspace_licenses (
                    id BIGSERIAL PRIMARY KEY,
                    license_name VARCHAR(255) NOT NULL,
                    owner_username VARCHAR(120),
                    is_active BOOLEAN DEFAULT TRUE,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS global_users (
                    id BIGSERIAL PRIMARY KEY,
                    username VARCHAR(120),
                    email VARCHAR(255),
                    phone VARCHAR(40),
                    full_name VARCHAR(255),
                    role VARCHAR(40),
                    is_active BOOLEAN DEFAULT TRUE,
                    password_hash TEXT,
                    last_login_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS workspace_user_access (
                    id BIGSERIAL PRIMARY KEY,
                    user_id BIGINT,
                    workspace_id BIGINT,
                    is_active BOOLEAN DEFAULT TRUE,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS workspace_user_links (
                    id BIGSERIAL PRIMARY KEY,
                    user_id BIGINT,
                    workspace_id BIGINT,
                    role VARCHAR(40),
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS tenant_groups (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    name VARCHAR(255),
                    series_code VARCHAR(80),
                    is_active BOOLEAN DEFAULT TRUE,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS companies (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    group_id BIGINT,
                    entity_code VARCHAR(80),
                    has_multiple_branches BOOLEAN DEFAULT FALSE,
                    display_name VARCHAR(255),
                    tally_company_name VARCHAR(255),
                    tally_host VARCHAR(255),
                    tally_port INTEGER,
                    is_active BOOLEAN DEFAULT TRUE,
                    sync_frequency_minutes INTEGER,
                    sync_from_date VARCHAR(10),
                    default_timezone VARCHAR(50),
                    voucher_types_include JSON,
                    voucher_types_exclude JSON,
                    voucher_type_category_map JSON,
                    ledger_tax_tag_map JSON,
                    raw_xml_retention_days INTEGER,
                    enable_einvoice BOOLEAN,
                    enable_ewaybill BOOLEAN,
                    enable_stock BOOLEAN,
                    enable_cost_centre_extraction BOOLEAN,
                    pan VARCHAR(15),
                    gstin VARCHAR(20),
                    branch_name VARCHAR(255),
                    notes TEXT,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS entity_branches (
                    id BIGSERIAL PRIMARY KEY,
                    entity_id BIGINT,
                    branch_name VARCHAR(255),
                    branch_code VARCHAR(80),
                    is_primary BOOLEAN DEFAULT FALSE,
                    is_active BOOLEAN DEFAULT TRUE,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS entity_books (
                    id BIGSERIAL PRIMARY KEY,
                    entity_id BIGINT,
                    book_name VARCHAR(255),
                    source_type VARCHAR(30),
                    tally_company_name VARCHAR(255),
                    tally_host VARCHAR(255),
                    tally_port INTEGER,
                    zoho_client_id VARCHAR(255),
                    zoho_client_secret_encrypted TEXT,
                    zoho_refresh_token_encrypted TEXT,
                    zoho_accounts_domain VARCHAR(255),
                    zoho_api_domain VARCHAR(255),
                    zoho_organization_id VARCHAR(80),
                    zoho_organization_name VARCHAR(255),
                    zoho_token_status VARCHAR(30),
                    zoho_last_token_verified_at TIMESTAMPTZ,
                    is_primary BOOLEAN DEFAULT FALSE,
                    is_active BOOLEAN DEFAULT TRUE,
                    notes TEXT,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS entity_gstins (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    entity_id BIGINT,
                    gstin VARCHAR(20),
                    pan VARCHAR(15),
                    state_code VARCHAR(2),
                    state_name VARCHAR(100),
                    registration_type VARCHAR(50),
                    gstn_username VARCHAR(150),
                    gstn_password_encrypted TEXT,
                    book_id BIGINT,
                    e_invoice_applicable BOOLEAN DEFAULT TRUE,
                    is_active BOOLEAN DEFAULT TRUE,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS branch_gstin_mappings (
                    id BIGSERIAL PRIMARY KEY,
                    entity_id BIGINT,
                    branch_id BIGINT,
                    gstin_id BIGINT,
                    effective_from DATE,
                    effective_to DATE,
                    is_active BOOLEAN DEFAULT TRUE,
                    notes TEXT,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS branch_book_mappings (
                    id BIGSERIAL PRIMARY KEY,
                    entity_id BIGINT,
                    branch_id BIGINT,
                    book_id BIGINT,
                    effective_from DATE,
                    effective_to DATE,
                    is_active BOOLEAN DEFAULT TRUE,
                    notes TEXT,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS admin_financial_years (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    name VARCHAR(255),
                    fy_year VARCHAR(20),
                    start_date DATE,
                    end_date DATE,
                    is_active BOOLEAN DEFAULT FALSE,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS licenses (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    user_id BIGINT,
                    plan_name VARCHAR(120),
                    max_collaborators INTEGER DEFAULT 1,
                    status VARCHAR(40),
                    is_active BOOLEAN DEFAULT TRUE,
                    expires_at TIMESTAMPTZ,
                    allowed_features JSON,
                    permission_version INTEGER,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS license_allowed_access (
                    id BIGSERIAL PRIMARY KEY,
                    license_id BIGINT,
                    allowed_access JSON,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS business_user_assignments (
                    id BIGSERIAL PRIMARY KEY,
                    admin_user_id BIGINT,
                    license_id BIGINT,
                    workspace_id BIGINT,
                    assigned_email VARCHAR(255),
                    assigned_name VARCHAR(255),
                    assigned_user_id BIGINT,
                    status VARCHAR(20),
                    workspace_role VARCHAR(40),
                    module_keys JSON,
                    module_entities JSON,
                    group_ids JSON,
                    entity_ids JSON,
                    permissions JSON,
                    created_by BIGINT,
                    activated_at TIMESTAMPTZ,
                    disabled_at TIMESTAMPTZ,
                    removed_at TIMESTAMPTZ,
                    last_login_at TIMESTAMPTZ,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS team_clients (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    company_id BIGINT,
                    client_code VARCHAR(80),
                    client_name VARCHAR(255),
                    legal_name VARCHAR(255),
                    gstin VARCHAR(20),
                    pan VARCHAR(15),
                    email VARCHAR(255),
                    phone VARCHAR(40),
                    billing_address TEXT,
                    shipping_address TEXT,
                    payment_terms VARCHAR(255),
                    client_group VARCHAR(120),
                    series_no INTEGER,
                    tags JSON,
                    owner_user_id BIGINT,
                    status VARCHAR(40),
                    notes TEXT,
                    created_by BIGINT,
                    updated_by BIGINT,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ,
                    deleted_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS team_projects (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    company_id BIGINT,
                    client_id BIGINT,
                    primary_client_id BIGINT,
                    code VARCHAR(80),
                    project_code VARCHAR(80),
                    name VARCHAR(255),
                    project_name VARCHAR(255),
                    description TEXT,
                    icon VARCHAR(80),
                    color VARCHAR(40),
                    status VARCHAR(40),
                    priority VARCHAR(40),
                    owner_user_id BIGINT,
                    start_date DATE,
                    due_date DATE,
                    target_date DATE,
                    settings_json JSON,
                    attachments_json JSON,
                    created_by BIGINT,
                    updated_by BIGINT,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ,
                    archived_at TIMESTAMPTZ,
                    deleted_at TIMESTAMPTZ
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS team_tasks (
                    id BIGSERIAL PRIMARY KEY,
                    workspace_id BIGINT,
                    company_id BIGINT,
                    client_id BIGINT,
                    project_id BIGINT,
                    task_code VARCHAR(80),
                    title VARCHAR(255),
                    name VARCHAR(255),
                    description TEXT,
                    assignee_id BIGINT,
                    stage VARCHAR(40),
                    status VARCHAR(40),
                    priority VARCHAR(40),
                    due_date DATE,
                    target_date DATE,
                    start_date DATE,
                    completed_at TIMESTAMPTZ,
                    approved_at TIMESTAMPTZ,
                    category VARCHAR(120),
                    section VARCHAR(120),
                    estimated_hours DOUBLE PRECISION,
                    actual_hours DOUBLE PRECISION,
                    completion_percentage INTEGER,
                    tags JSON,
                    external_id VARCHAR(120),
                    notes TEXT,
                    task_type VARCHAR(40),
                    approval_status VARCHAR(40),
                    recurrence_rule VARCHAR(120),
                    assignee_name VARCHAR(255),
                    attachments_json JSON,
                    created_by BIGINT,
                    updated_by BIGINT,
                    created_at TIMESTAMPTZ,
                    updated_at TIMESTAMPTZ,
                    archived_at TIMESTAMPTZ,
                    deleted_at TIMESTAMPTZ
                )
                """);
    }

    private boolean tableExists(JdbcTemplate jdbc, String tableName) {
        Boolean exists = jdbc.queryForObject(
                """
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.tables
                    WHERE table_schema = 'public'
                      AND table_name = ?
                )
                """,
                Boolean.class,
                tableName
        );
        return Boolean.TRUE.equals(exists);
    }

    private long ensureSmokeLicense(JdbcTemplate jdbc, String suffix) {
        if (!tableExists(jdbc, "workspace_licenses")) {
            return 101L;
        }
        Long id = jdbc.queryForObject(
                """
                INSERT INTO workspace_licenses (license_name, owner_username, is_active, created_at, updated_at)
                VALUES (?, ?, TRUE, now(), now())
                RETURNING id
                """,
                Long.class,
                "Java Tracker Smoke " + suffix,
                "tracker_owner_" + suffix
        );
        return id == null ? 101L : id;
    }

    private long ensureSmokeUser(JdbcTemplate jdbc, String suffix) {
        if (!tableExists(jdbc, "global_users")) {
            return 9L;
        }
        Long id = jdbc.queryForObject(
                """
                INSERT INTO global_users (username, email, full_name, role, is_active, created_at, updated_at)
                VALUES (?, ?, 'Tracker Smoke Admin', 'ADMIN', TRUE, now(), now())
                RETURNING id
                """,
                Long.class,
                "tracker_admin_" + suffix,
                "tracker_admin_" + suffix + "@local.test"
        );
        return id == null ? 9L : id;
    }
}
