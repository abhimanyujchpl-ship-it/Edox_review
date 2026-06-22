package com.jnb.edox.tracker;

import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.platform.CorePlatformService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TrackerServiceAccessTest {

    @Test
    void genericAssignmentEntitiesDoNotLimitTrackerWhenModuleEntityScopeIsEmpty() {
        TrackerService service = serviceWithEntities(List.of(), trackerRows());
        Authentication authentication = authenticationFor(Map.of("modules", List.of("tracker")));

        List<Map<String, Object>> rows = service.listEntities(authentication, 101L, "all");

        assertThat(rows).hasSize(3);
    }

    @Test
    void trackerModuleEntityScopeLimitsTrackerEntitiesWhenPresent() {
        TrackerService service = serviceWithEntities(List.of(), trackerRows());
        Authentication authentication = authenticationFor(Map.of(
                "modules", List.of("tracker"),
                "entities", Map.of("tracker", List.of("2"))
        ));

        List<Map<String, Object>> rows = service.listEntities(authentication, 101L, "all");

        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).get("platform_company_id")).isEqualTo(2L);
    }

    @SuppressWarnings("unchecked")
    private TrackerService serviceWithEntities(List<Map<String, Object>> missingCompanies, List<Map<String, Object>> trackerRows) {
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(new TrackerAccessJdbcTemplate(missingCompanies, trackerRows));
        CorePlatformService corePlatformService = mock(CorePlatformService.class);
        when(corePlatformService.requireAuthenticated(any())).thenAnswer(invocation -> {
            Authentication authentication = invocation.getArgument(0);
            return authentication.getPrincipal();
        });
        return new TrackerService(provider, corePlatformService);
    }

    private Authentication authenticationFor(Map<String, Object> effectiveAccess) {
        AuthenticatedUser user = new AuthenticatedUser(
                601L,
                "assigned_tracker",
                "assigned-tracker@example.test",
                "Assigned Tracker",
                "USER",
                true,
                101,
                101,
                List.of(),
                List.of("tracker"),
                effectiveAccess
        );
        return new UsernamePasswordAuthenticationToken(user, null);
    }

    private List<Map<String, Object>> trackerRows() {
        return List.of(
                trackerRow("11111111-1111-1111-1111-111111111111", 1L, "Entity One"),
                trackerRow("22222222-2222-2222-2222-222222222222", 2L, "Entity Two"),
                trackerRow("33333333-3333-3333-3333-333333333333", 3L, "Entity Three")
        );
    }

    private Map<String, Object> trackerRow(String id, long platformCompanyId, String name) {
        return Map.of(
                "id", id,
                "license_id", 101L,
                "platform_company_id", platformCompanyId,
                "platform_group_id", 10L,
                "entity_name", name,
                "entity_code", "E" + platformCompanyId,
                "financial_year", "",
                "status", "active"
        );
    }

    private static final class TrackerAccessJdbcTemplate extends JdbcTemplate {
        private final List<Map<String, Object>> missingCompanies;
        private final List<Map<String, Object>> trackerRows;

        private TrackerAccessJdbcTemplate(List<Map<String, Object>> missingCompanies, List<Map<String, Object>> trackerRows) {
            this.missingCompanies = missingCompanies;
            this.trackerRows = trackerRows;
        }

        @Override
        public List<Map<String, Object>> queryForList(String sql, Object... args) {
            if (sql.contains("FROM companies c")) {
                return missingCompanies;
            }
            if (sql.contains("FROM tracker_entities te")) {
                return trackerRows;
            }
            throw new AssertionError("Unexpected queryForList: " + sql);
        }
    }
}
