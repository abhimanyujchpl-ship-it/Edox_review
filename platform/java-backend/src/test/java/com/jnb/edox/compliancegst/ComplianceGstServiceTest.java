package com.jnb.edox.compliancegst;

import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.platform.CorePlatformService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ComplianceGstServiceTest {

    @Test
    void platformContextUsesPlatformCompanyGstinAndFinancialYearScope() {
        FakeJdbcTemplate jdbc = new FakeJdbcTemplate();
        ComplianceGstService service = service(jdbc);

        Map<String, Object> response = cast(service.handle(
                authentication(),
                "GET",
                "/platform/context",
                Map.of("company_id", "20", "entity_gstin_id", "30"),
                Map.of(),
                null
        ));

        Map<String, Object> data = cast(response.get("data"));
        assertThat(data)
                .containsEntry("workspaceId", 10L)
                .containsEntry("clientId", 20L)
                .containsEntry("selectedGstin", "29ABCDE1234F1Z5")
                .containsEntry("activeFinancialYearId", 100L);
        assertThat(cast(data.get("client"))).containsEntry("name", "Acme India");
        assertThat((List<?>) data.get("financialYears")).hasSize(1);
    }

    @Test
    void booksSalesJsonImportWritesRowsAndUploadRecordThroughJava() {
        FakeJdbcTemplate jdbc = new FakeJdbcTemplate();
        ComplianceGstService service = service(jdbc);

        Map<String, Object> response = cast(service.handle(
                authentication(),
                "POST",
                "/books/sales/import",
                Map.of(),
                Map.of(
                        "clientId", 20,
                        "financialYearId", 100,
                        "returnPeriod", "042026",
                        "rows", List.of(Map.of(
                                "invoice_number", "INV-1",
                                "invoice_date", "2026-04-10",
                                "customer_name", "ABC Customer",
                                "taxable_value", 1000,
                                "igst", 180
                        ))
                ),
                null
        ));

        Map<String, Object> data = cast(response.get("data"));
        assertThat(data).containsEntry("imported", 1);
        assertThat(jdbc.updates)
                .anySatisfy(sql -> assertThat(sql).contains("INSERT INTO books_sales"))
                .anySatisfy(sql -> assertThat(sql).contains("INSERT INTO uploads"));
    }

    @Test
    void go18ComplianceGstRoutesAreHandledByJava() {
        ComplianceGstService service = service(new FakeJdbcTemplate());
        Map<String, String> fyParams = Map.of("financialYearId", "100", "returnPeriod", "042026");

        Map<String, Object> dashboard = cast(service.handle(authentication(), "GET", "/reports/dashboard/20", fyParams, Map.of(), null));
        Map<String, Object> dashboardData = cast(dashboard.get("data"));
        assertThat(cast(dashboardData.get("summary"))).containsKeys("gstr1", "gstr2b", "booksSales", "booksPurchases");
        assertThat(cast(dashboardData.get("quality"))).containsEntry("status", "ready");

        Map<String, Object> reconciliation = cast(service.handle(authentication(), "GET", "/reconciliation-v2/sales/summary/20", fyParams, Map.of(), null));
        Map<String, Object> reconciliationData = cast(reconciliation.get("data"));
        assertThat(cast(reconciliationData.get("summary"))).containsEntry("area", "sales");

        Map<String, Object> tagging = cast(service.handle(authentication(), "GET", "/tagging/gstr1-books/summary/20", fyParams, Map.of(), null));
        assertThat(cast(tagging.get("data"))).containsKeys("sourceCount", "targetCount", "taggedCount", "untaggedCount");

        Map<String, Object> imsBoundary = cast(service.handle(authentication(), "POST", "/ims/fetch-portal/20", fyParams, Map.of(), null));
        assertThat(imsBoundary)
                .containsEntry("status", "boundary_pending")
                .containsEntry("boundary", "workstation_browser_automation");

        Map<String, Object> ledger = cast(service.handle(authentication(), "GET", "/ledgers/credit/20/100", Map.of(), Map.of(), null));
        assertThat(cast(ledger.get("summary"))).containsEntry("count", 0);
        assertThat((List<?>) ledger.get("data")).isEmpty();

        Map<String, Object> monthClose = cast(service.handle(authentication(), "GET", "/month-close/20/period/042026", fyParams, Map.of(), null));
        Map<String, Object> monthCloseData = cast(monthClose.get("data"));
        assertThat(monthCloseData)
                .containsEntry("clientId", 20L)
                .containsEntry("financialYearId", 100L)
                .containsEntry("returnPeriod", "042026");
        assertThat(cast(monthCloseData.get("status")))
                .containsEntry("frozen", false)
                .containsEntry("approval_status", "OPEN");
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private ComplianceGstService service(JdbcTemplate jdbcTemplate) {
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(jdbcTemplate);
        CorePlatformService corePlatformService = mock(CorePlatformService.class);
        when(corePlatformService.requireAuthenticated(any())).thenReturn(user());
        when(corePlatformService.currentWorkspaceId(any(), eq(10L))).thenReturn(10L);
        when(corePlatformService.currentWorkspaceId(any(), eq(null))).thenReturn(10L);
        return new ComplianceGstService(provider, corePlatformService);
    }

    private UsernamePasswordAuthenticationToken authentication() {
        return new UsernamePasswordAuthenticationToken(user(), null);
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
                List.of("compliance"),
                Map.of()
        );
    }

    private static final class FakeJdbcTemplate extends JdbcTemplate {
        private final List<String> updates = new ArrayList<>();

        @Override
        public List<Map<String, Object>> queryForList(String sql, Object... args) {
            String normalized = sql.toLowerCase();
            if (normalized.contains("workspace_licenses")) {
                return List.of(row("id", 10L, "license_name", "Smoke Workspace", "name", "Smoke Workspace"));
            }
            if (normalized.contains("from companies")) {
                return List.of(row(
                        "id", 20L,
                        "workspace_id", 10L,
                        "display_name", "Acme India",
                        "tally_company_name", "Acme Books",
                        "gstin", "29ABCDE1234F1Z5",
                        "pan", "ABCDE1234F",
                        "notes", "",
                        "is_active", true
                ));
            }
            if (normalized.contains("from entity_gstins")) {
                return List.of(row(
                        "id", 30L,
                        "workspace_id", 10L,
                        "entity_id", 20L,
                        "gstin", "29ABCDE1234F1Z5",
                        "pan", "ABCDE1234F",
                        "state_code", "29",
                        "state_name", "Karnataka",
                        "registration_type", "Regular",
                        "gstn_username", "gst-user",
                        "e_invoice_applicable", true,
                        "is_active", true
                ));
            }
            if (normalized.contains("from admin_financial_years")) {
                return List.of(row(
                        "id", 100L,
                        "workspace_id", 10L,
                        "name", "FY 2026-27",
                        "fy_year", "2026-27",
                        "start_date", "2026-04-01",
                        "end_date", "2027-03-31",
                        "is_active", true
                ));
            }
            return List.of();
        }

        @Override
        public <T> T queryForObject(String sql, Class<T> requiredType, Object... args) {
            updates.add(sql);
            if (requiredType == Long.class) {
                return requiredType.cast(900L);
            }
            if (requiredType == Integer.class) {
                return requiredType.cast(0);
            }
            return null;
        }

        @Override
        public int update(String sql, Object... args) {
            updates.add(sql);
            return 1;
        }

        private static Map<String, Object> row(Object... values) {
            Map<String, Object> row = new LinkedHashMap<>();
            for (int index = 0; index < values.length - 1; index += 2) {
                row.put(String.valueOf(values[index]), values[index + 1]);
            }
            return row;
        }
    }
}
