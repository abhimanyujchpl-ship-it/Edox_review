package com.jnb.edox;

import com.jnb.edox.health.JavaBackendHealthController;
import com.jnb.edox.health.DatabaseReadinessController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
class EdoxJnbApiApplicationTests {

    @Autowired
    private DatabaseReadinessController databaseReadinessController;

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
}
