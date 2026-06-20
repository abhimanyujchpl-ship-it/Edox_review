package com.jnb.edox;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class JavaFrontendParityReadinessTest {

    private static final Path SOURCE_ROOT = Path.of("src/main/java/com/jnb/edox");
    private static final List<String> SIDECAR_PORTS = List.of("3310", "4105", "5102", "5106", "5201", "5514", "5574", "8117");

    @Test
    void highRiskFrontendRoutePrefixesAreMappedByJavaControllers() throws Exception {
        String source = javaSource();

        Map<String, String> requiredPrefixes = Map.ofEntries(
                Map.entry("auth", "\"/api/auth\""),
                Map.entry("master admin login", "\"/master-admin/login\""),
                Map.entry("master admin", "\"/api/master-admin\""),
                Map.entry("tracker", "\"/api/tracker\""),
                Map.entry("payroll", "\"/api/payroll\""),
                Map.entry("26AS", "\"/api/compliance_26as\""),
                Map.entry("Compliance GST", "\"/api/compliance/gst\""),
                Map.entry("GST Portal", "\"/api/gst-portal\""),
                Map.entry("external connectors", "\"/api/external-connectors\""),
                Map.entry("Compliance TDS", "\"/api/compliance/tds\""),
                Map.entry("automation agent", "\"/api/automation-agent\""),
                Map.entry("sync", "\"/api/sync\""),
                Map.entry("books", "\"/api/books\""),
                Map.entry("reports", "\"/api/reports\""),
                Map.entry("kyc", "\"/api/kyc\"")
        );

        requiredPrefixes.forEach((label, mapping) -> assertThat(source)
                .as(label + " route prefix")
                .contains(mapping));
    }

    @Test
    void javaBackendKeepsSidecarBrowserAutomationAsExplicitBoundary() throws Exception {
        String source = javaSource();

        assertThat(source)
                .contains("workstation/browser automation boundary")
                .contains("workstation_browser_automation")
                .contains("ApiFallbackController")
                .contains("Not Found");
    }

    @Test
    void javaBackendDoesNotHardcodeLegacySidecarPorts() throws Exception {
        String source = javaSource();

        for (String port : SIDECAR_PORTS) {
            assertThat(source)
                    .as("legacy sidecar port " + port)
                    .doesNotContain("localhost:" + port)
                    .doesNotContain("127.0.0.1:" + port);
        }
    }

    @Test
    void javaBackendDoesNotLaunchLocalAutomationProcesses() throws Exception {
        String source = javaSource();

        List<String> forbiddenLaunchApis = List.of(
                "new ProcessBuilder",
                "Runtime.getRuntime()",
                ".exec(",
                "Playwright.create",
                "Desktop.getDesktop",
                "new Robot("
        );

        for (String forbidden : forbiddenLaunchApis) {
            assertThat(source)
                    .as("local automation launch guard: " + forbidden)
                    .doesNotContain(forbidden);
        }
    }

    @Test
    void javaProductionSourceDoesNotCreateSchemaAtRuntime() throws Exception {
        List<String> forbiddenRuntimeDdl = List.of(
                "create table",
                "alter table",
                "create index",
                "create unique index",
                "drop table",
                "metadata.create_all",
                "create_all("
        );

        try (Stream<Path> files = Files.walk(SOURCE_ROOT)) {
            for (Path file : files.filter(path -> path.toString().endsWith(".java")).toList()) {
                String source = Files.readString(file).toLowerCase(Locale.ROOT);
                for (String forbidden : forbiddenRuntimeDdl) {
                    assertThat(source)
                            .as("runtime DDL guard for " + file)
                            .doesNotContain(forbidden);
                }
            }
        }
    }

    private String javaSource() throws IOException {
        try (Stream<Path> files = Files.walk(SOURCE_ROOT)) {
            StringBuilder source = new StringBuilder();
            for (Path file : files.filter(path -> path.toString().endsWith(".java")).toList()) {
                source.append(Files.readString(file)).append('\n');
            }
            return source.toString();
        }
    }
}
