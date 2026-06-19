package com.jnb.edox;

import com.jnb.edox.health.JavaBackendHealthController;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
class EdoxJnbApiApplicationTests {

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
}
