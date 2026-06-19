package com.jnb.edox;

import com.jnb.edox.api.ApiErrorResponse;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.api.ApiFallbackController;
import com.jnb.edox.auth.AuthService;
import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.auth.RegisterRequest;
import com.jnb.edox.context.EdoxRequestContextFilter;
import com.jnb.edox.context.RequestContext;
import com.jnb.edox.context.RequestContextController;
import com.jnb.edox.context.RequestContextHolder;
import com.jnb.edox.health.JavaBackendHealthController;
import com.jnb.edox.health.DatabaseReadinessController;
import com.jnb.edox.masteradmin.MasterAdminService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import java.util.List;
import java.util.Map;
import java.util.Optional;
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
    private EdoxRequestContextFilter requestContextFilter;

    @Autowired
    private RequestContextController requestContextController;

    @Autowired
    private AuthService authService;

    @Autowired
    private MasterAdminService masterAdminService;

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
    void masterAdminLifecycleWorksWhenSmokeDatabaseIsExplicitlyEnabled() {
        if (!Boolean.parseBoolean(System.getenv("EDOX_JAVA_MASTER_ADMIN_SMOKE"))) {
            return;
        }

        String suffix = Long.toString(System.nanoTime());
        Map<String, Object> license = masterAdminService.createLicense(Map.of(
                "license_name", "Java MA Smoke " + suffix,
                "owner_username", "owner_" + suffix,
                "is_active", true
        ));
        long licenseId = ((Number) license.get("id")).longValue();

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

        masterAdminService.setUserRole(userId, Map.of("role", "ADMIN"));
        masterAdminService.setUserStatus(userId, Map.of("is_active", false));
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
}
