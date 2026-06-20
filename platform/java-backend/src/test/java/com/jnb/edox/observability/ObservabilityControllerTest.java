package com.jnb.edox.observability;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import javax.sql.DataSource;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class ObservabilityControllerTest {

    @Test
    void reportsRuntimeDatasourceAndRecordedRequestMetricsWithoutSecrets() throws Exception {
        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
        RequestMetricsFilter filter = new RequestMetricsFilter(meterRegistry, 60_000);
        filter.doFilter(
                new MockHttpServletRequest("GET", "/api/tracker/health"),
                new MockHttpServletResponse(),
                (servletRequest, servletResponse) -> {
                }
        );

        ObservabilityController controller = new ObservabilityController(
                meterRegistry,
                noDataSourceProvider(),
                2_000
        );

        ResponseEntity<Map<String, Object>> response = controller.observability();

        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody())
                .containsEntry("status", "ok")
                .containsEntry("slow_request_threshold_ms", 2_000L)
                .containsKeys("runtime", "datasource", "request_metrics");
        assertThat(response.getBody().toString())
                .doesNotContain("password")
                .doesNotContain("jdbc:postgresql");
    }

    private ObjectProvider<DataSource> noDataSourceProvider() {
        return new ObjectProvider<>() {
            @Override
            public DataSource getObject(Object... args) {
                return null;
            }

            @Override
            public DataSource getIfAvailable() {
                return null;
            }

            @Override
            public DataSource getIfUnique() {
                return null;
            }

            @Override
            public DataSource getObject() {
                return null;
            }
        };
    }
}
