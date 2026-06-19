package com.jnb.edox.health;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/java-backend")
public class DatabaseReadinessController {

    private final ObjectProvider<DataSource> dataSourceProvider;
    private final ObjectProvider<Flyway> flywayProvider;

    public DatabaseReadinessController(
            ObjectProvider<DataSource> dataSourceProvider,
            ObjectProvider<Flyway> flywayProvider
    ) {
        this.dataSourceProvider = dataSourceProvider;
        this.flywayProvider = flywayProvider;
    }

    @GetMapping("/db-readiness")
    public ResponseEntity<Map<String, Object>> dbReadiness() {
        DataSource dataSource = dataSourceProvider.getIfAvailable();
        if (dataSource == null) {
            return ResponseEntity.ok(Map.of(
                    "status", "not_configured",
                    "configured", false,
                    "database", Map.of("connected", false),
                    "flyway", Map.of("enabled", false),
                    "timestamp", OffsetDateTime.now().toString()
            ));
        }

        try (Connection connection = dataSource.getConnection();
             Statement statement = connection.createStatement();
             ResultSet resultSet = statement.executeQuery("SELECT 1")) {
            boolean connected = resultSet.next() && resultSet.getInt(1) == 1;

            Map<String, Object> flyway = new LinkedHashMap<>();
            Flyway flywayBean = flywayProvider.getIfAvailable();
            if (flywayBean == null) {
                flyway.put("enabled", false);
            } else {
                MigrationInfo current = flywayBean.info().current();
                flyway.put("enabled", true);
                flyway.put("currentVersion", current == null ? null : String.valueOf(current.getVersion()));
                flyway.put("currentState", current == null ? "none" : String.valueOf(current.getState()));
            }

            return ResponseEntity.ok(Map.of(
                    "status", connected ? "ready" : "unavailable",
                    "configured", true,
                    "database", Map.of("connected", connected),
                    "flyway", flyway,
                    "timestamp", OffsetDateTime.now().toString()
            ));
        } catch (Exception exc) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(Map.of(
                    "status", "unavailable",
                    "configured", true,
                    "database", Map.of("connected", false),
                    "flyway", Map.of("enabled", flywayProvider.getIfAvailable() != null),
                    "error", exc.getClass().getSimpleName(),
                    "timestamp", OffsetDateTime.now().toString()
            ));
        }
    }
}
