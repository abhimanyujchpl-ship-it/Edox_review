package com.jnb.edox;

import com.jnb.edox.api.ApiErrorResponse;
import com.jnb.edox.api.ApiFallbackController;
import com.jnb.edox.context.EdoxRequestContextFilter;
import com.jnb.edox.context.RequestContext;
import com.jnb.edox.context.RequestContextController;
import com.jnb.edox.context.RequestContextHolder;
import com.jnb.edox.health.JavaBackendHealthController;
import com.jnb.edox.health.DatabaseReadinessController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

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
}
