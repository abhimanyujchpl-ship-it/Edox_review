package com.jnb.edox.health;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.OffsetDateTime;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class JavaBackendHealthController {

    private final String applicationName;

    public JavaBackendHealthController(@Value("${spring.application.name:edox-jnb-api}") String applicationName) {
        this.applicationName = applicationName;
    }

    @GetMapping({"/health", "/java-backend/health"})
    public ResponseEntity<Map<String, Object>> health() {
        return ResponseEntity.ok(Map.of(
                "status", "ok",
                "service", applicationName,
                "runtime", "java-spring-boot",
                "timestamp", OffsetDateTime.now().toString()
        ));
    }
}
