package com.jnb.edox.compliancegst;

import com.jnb.edox.api.ApiException;
import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.platform.CorePlatformService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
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
    void go18ComplianceGstRoutesRemainPlatformNotFoundDuringGo17() {
        ComplianceGstService service = service(new FakeJdbcTemplate());

        assertThatThrownBy(() -> service.handle(authentication(), "GET", "/reports/dashboard/20", Map.of(), Map.of(), null))
                .isInstanceOf(ApiException.class)
                .extracting("status")
                .isEqualTo(HttpStatus.NOT_FOUND);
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
