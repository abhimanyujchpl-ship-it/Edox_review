package com.jnb.edox.gstportal;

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

class GstPortalServiceTest {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final TypeReference<Map<String, Object>> STATE_TYPE = new TypeReference<>() {
    };

    @Test
    void credentialsPlatformContextAndAutomationBoundaryMatchTopLevelGstPortalContract() {
        AtomicReference<Map<String, Object>> state = stateReference();
        GstPortalService service = service(state);
        UsernamePasswordAuthenticationToken authentication = authentication();
        Map<String, String> params = Map.of("company_id", "20", "entity_gstin_id", "30");

        Map<String, Object> context = service.platformContext(authentication, params);
        Map<String, Object> data = map(context.get("data"));
        assertThat(data)
                .containsEntry("workspaceId", 10L)
                .containsEntry("clientId", 20L)
                .containsEntry("selectedGstin", "29ABCDE1234F1Z5");
        assertThat(list(data.get("financialYears"))).hasSize(1);

        Map<String, Object> savedCredentials = service.saveCredentials(authentication, params, Map.of(
                "username", "gst-user",
                "password", "gst-pass"
        ));
        assertThat(savedCredentials)
                .containsEntry("configured", true)
                .containsEntry("username", "gst-user")
                .containsEntry("password", "gst-pass");
        assertThat(service.getCredentials(authentication, params)).containsEntry("configured", true);

        Map<String, Object> run = service.startAutomation(authentication, params, Map.of(
                "financial_year", "2025-26",
                "return_type", "GSTR1",
                "months", List.of("April")
        ));
        assertThat(run)
                .containsEntry("status", "boundary_pending")
                .containsEntry("automation_kind", "returns")
                .containsEntry("boundary", "python_collector_agent");
        assertThat(list(run.get("messages"))).anySatisfy(message -> assertThat(String.valueOf(message)).contains("Java GST Portal route reached"));

        Map<String, Object> fetchedRun = service.automationRun(authentication, String.valueOf(run.get("id")));
        assertThat(fetchedRun).containsEntry("id", run.get("id"));
        assertThat(list(service.automationHistory(authentication, Map.of()).get("runs"))).hasSize(1);
    }

    @Test
    void paymentWorkflowRoutesPersistDraftsApprovalClosingReportsAndExports() {
        AtomicReference<Map<String, Object>> state = stateReference();
        GstPortalService service = service(state);
        UsernamePasswordAuthenticationToken authentication = authentication();
        Map<String, String> params = Map.of("company_id", "20");

        Map<String, Object> vendorResponse = service.quickCreateVendor(authentication, params, Map.of(
                "vendor_name", "ABC Vendor",
                "ledger_name", "Professional Fees",
                "email", "vendor@example.test"
        ));
        Map<String, Object> vendor = map(vendorResponse.get("vendor"));
        assertThat(vendor).containsEntry("vendor_name", "ABC Vendor");

        Map<String, Object> draft = service.upsertPaymentRequest(authentication, params, Map.of(
                "payload", Map.of(
                        "vendor_name", "ABC Vendor",
                        "payment_type", "Invoice Payment",
                        "ledger_name", "Professional Fees",
                        "gross_amount", 1250,
                        "net_amount", 1250,
                        "payment_mode", "NEFT",
                        "vendor_email", "vendor@example.test"
                )
        ));
        String requestId = String.valueOf(map(draft.get("row")).get("request_id"));
        assertThat(map(draft.get("row"))).containsEntry("status", "Draft");
        assertThat(service.listPaymentRequests(authentication, params)).containsEntry("total", 1);

        Map<String, Object> submitted = service.submitPaymentRequest(authentication, params, requestId, Map.of());
        assertThat(map(submitted.get("row"))).containsEntry("status", "Submitted");
        assertThat(service.approvalList(authentication, params)).containsEntry("total", 1);

        Map<String, Object> approved = service.approvalPathAction(authentication, params, requestId, "approve", Map.of("remarks", "ok"));
        assertThat(map(approved.get("row"))).containsEntry("status", "Approved");
        assertThat(list(service.approvalHistory(authentication, params, requestId).get("rows"))).hasSize(2);

        Map<String, Object> scheduled = service.closingPathAction(authentication, params, requestId, "schedule", Map.of(
                "payload", Map.of("scheduled_date", "2026-06-20")
        ));
        assertThat(map(scheduled.get("row"))).containsEntry("status", "Scheduled");
        assertThat(service.closingList(authentication, params)).containsEntry("total", 1);

        Map<String, Object> reports = service.paymentReports(authentication, params);
        assertThat(map(reports.get("status_summary"))).containsEntry("Scheduled", 1);
        GstPortalService.FileResponse csv = service.bankCsv(authentication, params, Map.of("request_ids", List.of(requestId)));
        assertThat(csv.contentType()).isEqualTo("text/csv");
        assertThat(new String(csv.content(), StandardCharsets.UTF_8)).contains("Request ID,Vendor,Net Amount");
    }

    @SuppressWarnings("unchecked")
    private GstPortalService service(AtomicReference<Map<String, Object>> state) {
        JdbcTemplate jdbcTemplate = new JdbcTemplate() {
            @Override
            public List<Map<String, Object>> queryForList(String sql, Object... args) {
                String normalized = sql.toLowerCase();
                if (normalized.contains("gst_portal_state")) {
                    return List.of(Map.of("data", state.get()));
                }
                if (normalized.contains("workspace_licenses")) {
                    return List.of(row("id", 10L, "license_name", "Smoke Workspace", "name", "Smoke Workspace"));
                }
                if (normalized.contains("admin_financial_years")) {
                    return List.of(row(
                            "id", 100L,
                            "name", "FY 2025-26",
                            "fy_year", "2025-26",
                            "start_date", "2025-04-01",
                            "end_date", "2026-03-31",
                            "is_active", true
                    ));
                }
                if (normalized.contains("entity_gstins")) {
                    return List.of(row("id", 30L, "gstin", "29ABCDE1234F1Z5"));
                }
                if (normalized.contains("companies")) {
                    return List.of(row(
                            "id", 20L,
                            "workspace_id", 10L,
                            "display_name", "Acme India",
                            "tally_company_name", "Acme Books",
                            "gstin", "29ABCDE1234F1Z5",
                            "is_active", true
                    ));
                }
                return List.of();
            }

            @Override
            public int update(String sql, Object... args) {
                try {
                    state.set(OBJECT_MAPPER.readValue(String.valueOf(args[1]), STATE_TYPE));
                } catch (Exception exc) {
                    throw new IllegalStateException(exc);
                }
                return 1;
            }
        };
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(jdbcTemplate);
        CorePlatformService corePlatformService = mock(CorePlatformService.class);
        when(corePlatformService.requireAuthenticated(any())).thenReturn(user());
        return new GstPortalService(provider, corePlatformService);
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

    private AtomicReference<Map<String, Object>> stateReference() {
        return new AtomicReference<>(new LinkedHashMap<>());
    }

    private Map<String, Object> row(Object... values) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (int index = 0; index < values.length - 1; index += 2) {
            row.put(String.valueOf(values[index]), values[index + 1]);
        }
        return row;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object value) {
        return (Map<String, Object>) value;
    }

    private List<?> list(Object value) {
        return (List<?>) value;
    }
}
