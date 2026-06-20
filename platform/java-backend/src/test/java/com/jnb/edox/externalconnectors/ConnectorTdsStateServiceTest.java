package com.jnb.edox.externalconnectors;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.platform.CorePlatformService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ConnectorTdsStateServiceTest {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final TypeReference<Map<String, Object>> STATE_TYPE = new TypeReference<>() {
    };

    @Test
    void tracesRoutesExposeStateAndKeepBrowserAutomationAtBoundary() {
        Store store = new Store();
        ConnectorTdsStateService service = service(store);
        UsernamePasswordAuthenticationToken authentication = authentication();

        Object connectors = service.listExternalConnectors(authentication);
        assertThat(connectors.toString()).contains("traces", "income_tax", "gst");

        Map<String, Object> status = map(service.handleTraces(authentication, "GET", "/status/20", Map.of("sessionType", "deductor"), Map.of()));
        assertThat(status).containsEntry("sessionStatus", "INACTIVE").containsEntry("hasValidSession", false);

        Map<String, Object> boundary = map(service.handleTraces(authentication, "POST", "/open-login", Map.of(), Map.of("entity_id", 20, "sessionType", "deductor")));
        assertThat(boundary).containsEntry("status", "boundary_pending").containsEntry("boundary", "python_browser_automation_agent");

        Map<String, Object> selected = map(service.handleTraces(authentication, "POST", "/select-row", Map.of(), Map.of(
                "entity_id", 20,
                "requestNumber", "REQ-1",
                "row", Map.of("form_type", "26Q", "traces_status", "Available")
        )));
        assertThat(map(selected.get("row"))).containsEntry("request_number", "REQ-1");

        Map<String, Object> history = map(service.handleTraces(authentication, "GET", "/downloads/history", Map.of("entity_id", "20"), Map.of()));
        assertThat((List<?>) history.get("rows")).hasSize(1);

        Object file = service.handleTraces(authentication, "GET", "/downloads/history/download/REQ-1", Map.of("entity_id", "20"), Map.of());
        assertThat(file).isInstanceOf(ConnectorTdsStateService.FileResponse.class);
        assertThat(new String(((ConnectorTdsStateService.FileResponse) file).content(), StandardCharsets.UTF_8)).contains("TRACES");
    }

    @Test
    void incomeTaxRoutesUseFrontendEnvelopeAndBoundaryJobs() {
        Store store = new Store();
        ConnectorTdsStateService service = service(store);
        UsernamePasswordAuthenticationToken authentication = authentication();

        Map<String, Object> years = map(service.handleIncomeTax(authentication, "GET", "/years", Map.of("company_id", "20", "workflowType", "deductor"), Map.of()));
        assertThat(years).containsEntry("success", true);
        assertThat(map(years.get("data")).get("years").toString()).contains("2025-26");

        Map<String, Object> login = map(service.handleIncomeTax(authentication, "POST", "/session/login", Map.of(), Map.of("company_id", 20, "workflowType", "deductor")));
        Map<String, Object> loginData = map(login.get("data"));
        assertThat(loginData).containsEntry("status", "boundary_pending").containsEntry("boundary", "python_browser_automation_agent");
        assertThat(loginData.get("jobId")).isNotNull();

        Map<String, Object> prepare = map(service.handleIncomeTax(authentication, "POST", "/26as/prepare", Map.of(), Map.of("company_id", 20)));
        assertThat((List<?>) map(prepare.get("data")).get("assessmentYears")).isNotEmpty();

        Map<String, Object> jobs = map(service.handleIncomeTax(authentication, "GET", "/jobs", Map.of("company_id", "20"), Map.of()));
        assertThat((List<?>) map(jobs.get("data")).get("items")).hasSize(1);
    }

    @Test
    void complianceTdsRoutesPersistRowsExposeListsAndRejectAutomationBoundary() {
        Store store = new Store();
        ConnectorTdsStateService service = service(store);
        UsernamePasswordAuthenticationToken authentication = authentication();

        Map<String, Object> landing = map(service.handleComplianceTds(authentication, "GET", "/landing", Map.of(), Map.of()));
        assertThat(landing).containsEntry("module", "compliance_tds");

        Map<String, Object> bootstrap = map(service.handleComplianceTds(authentication, "GET", "/bootstrap", Map.of(), Map.of()));
        assertThat(bootstrap.get("quarters").toString()).contains("Q1", "Q4");

        Map<String, Object> upsert = map(service.handleComplianceTds(authentication, "POST", "/records/upsert", Map.of(), Map.of(
                "record_type", "transaction",
                "record_key", "TX-1",
                "payload", Map.of("party_name", "ABC Vendor", "party_pan", "ABCDE1234F", "tds_amount", 1200)
        )));
        assertThat(map(upsert.get("row"))).containsEntry("record_key", "TX-1");

        Map<String, Object> compute = map(service.handleComplianceTds(authentication, "POST", "/compute/run", Map.of(), Map.of("tolerance", 1)));
        assertThat((List<?>) compute.get("rows")).hasSize(1);
        assertThat(map(compute.get("summary"))).containsEntry("total_tds", 1200.0);

        Map<String, Object> transactions = map(service.handleComplianceTds(authentication, "GET", "/compute/transactions", Map.of(), Map.of()));
        assertThat((List<?>) transactions.get("rows")).hasSize(1);

        Object template = service.handleComplianceTds(authentication, "GET", "/ingestion/transactions/template", Map.of(), Map.of());
        assertThat(template).isInstanceOf(ConnectorTdsStateService.FileResponse.class);

        Map<String, Object> boundary = map(service.handleComplianceTds(authentication, "POST", "/deductees/traces/playwright/start", Map.of(), Map.of()));
        assertThat(boundary).containsEntry("status", "boundary_pending").containsEntry("boundary", "python_browser_automation_agent");
    }

    @Test
    void filingAndForm3cdCompatibilityRoutesAreJavaOwned() {
        Store store = new Store();
        ConnectorTdsStateService service = service(store);
        UsernamePasswordAuthenticationToken authentication = authentication();

        Map<String, Object> manifest = map(service.handleComplianceTds(authentication, "GET", "/filing/manifest", Map.of(), Map.of()));
        assertThat(manifest.get("forms").toString()).contains("24Q", "26Q");

        Map<String, Object> setup = map(service.handleComplianceTds(authentication, "POST", "/filing/setup/save", Map.of(), Map.of("filing_id", "F-1", "form", "26Q")));
        assertThat(setup).containsEntry("filing_id", "F-1");

        Map<String, Object> setupList = map(service.handleComplianceTds(authentication, "GET", "/filing/setup/list", Map.of(), Map.of()));
        assertThat((List<?>) setupList.get("rows")).hasSize(1);

        Map<String, Object> form3cd = map(service.handleComplianceTds(authentication, "GET", "/form-3cd/manifest", Map.of(), Map.of()));
        assertThat(form3cd.get("clauses").toString()).contains("21B");

        Map<String, Object> tracesSession = map(service.handleTracesSession(authentication, "POST", "/start", Map.of(), Map.of("tan", "BLRT12345A")));
        assertThat(tracesSession).containsEntry("status", "boundary_pending");
    }

    @SuppressWarnings("unchecked")
    private ConnectorTdsStateService service(Store store) {
        JdbcTemplate jdbcTemplate = new JdbcTemplate() {
            @Override
            public List<Map<String, Object>> queryForList(String sql, Object... args) {
                if (sql.contains("external_connector_state")) {
                    return store.external.get().isEmpty() ? List.of() : List.of(Map.of("data", store.external.get()));
                }
                if (sql.contains("compliance_tds_state")) {
                    return store.tds.get().isEmpty() ? List.of() : List.of(Map.of("data", store.tds.get()));
                }
                return List.of();
            }

            @Override
            public int update(String sql, Object... args) {
                try {
                    Map<String, Object> parsed = OBJECT_MAPPER.readValue(String.valueOf(args[1]), STATE_TYPE);
                    if (sql.contains("external_connector_state")) {
                        store.external.set(parsed);
                    } else if (sql.contains("compliance_tds_state")) {
                        store.tds.set(parsed);
                    }
                    return 1;
                } catch (Exception exc) {
                    throw new IllegalStateException(exc);
                }
            }
        };
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(jdbcTemplate);
        CorePlatformService corePlatformService = mock(CorePlatformService.class);
        when(corePlatformService.requireAuthenticated(any())).thenReturn(user());
        return new ConnectorTdsStateService(provider, corePlatformService);
    }

    private UsernamePasswordAuthenticationToken authentication() {
        AuthenticatedUser user = user();
        return new UsernamePasswordAuthenticationToken(user, null);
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
        private final AtomicReference<Map<String, Object>> external = new AtomicReference<>(new LinkedHashMap<>());
        private final AtomicReference<Map<String, Object>> tds = new AtomicReference<>(new LinkedHashMap<>());
    }
}
