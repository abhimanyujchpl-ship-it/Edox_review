package com.jnb.edox.payroll;

import com.jnb.edox.api.ApiException;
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
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PayrollServiceAccessTest {

    @Test
    void assignedPayrollModuleUserWithoutPayrollMasterRowGetsAdminAccessContext() {
        PayrollService service = serviceWithRows(List.of());
        Authentication authentication = authenticationFor(501L, "assigned_payroll", "assigned-payroll@example.test");

        Map<String, Object> response = service.accessContext(authentication, 7L);

        Map<?, ?> data = (Map<?, ?>) response.get("data");
        Map<?, ?> permissions = (Map<?, ?>) data.get("permissions");
        assertThat(data.get("role_category")).isEqualTo("admin");
        assertThat(permissions.get("can_manage")).isEqualTo(true);
        assertThat(permissions.get("can_self_service")).isEqualTo(false);
    }

    @Test
    void assignmentEntityScopeBlocksUnassignedPayrollEntity() {
        PayrollService service = serviceWithRows(List.of());
        Authentication authentication = authenticationFor(501L, "assigned_payroll", "assigned-payroll@example.test");

        assertThatThrownBy(() -> service.accessContext(authentication, 9L))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("permission");
    }

    @Test
    void explicitPayrollUserMasterRoleKeepsSelfServiceAccessContext() {
        PayrollService service = serviceWithRows(List.of(Map.of(
                "id", 41L,
                "is_active", true,
                "payload", Map.of(
                        "email", "assigned-payroll@example.test",
                        "payroll_role", "Payroll User",
                        "entity_access", List.of(7L),
                        "status", "Active"
                )
        )));
        Authentication authentication = authenticationFor(501L, "assigned_payroll", "assigned-payroll@example.test");

        Map<String, Object> response = service.accessContext(authentication, 7L);

        Map<?, ?> data = (Map<?, ?>) response.get("data");
        Map<?, ?> permissions = (Map<?, ?>) data.get("permissions");
        assertThat(data.get("role_category")).isEqualTo("user");
        assertThat(permissions.get("can_manage")).isEqualTo(false);
        assertThat(permissions.get("can_self_service")).isEqualTo(true);
    }

    @SuppressWarnings("unchecked")
    private PayrollService serviceWithRows(List<Map<String, Object>> payrollUserRows) {
        ObjectProvider<JdbcTemplate> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(new PayrollAccessJdbcTemplate(payrollUserRows));
        CorePlatformService corePlatformService = mock(CorePlatformService.class);
        when(corePlatformService.requireAuthenticated(any())).thenAnswer(invocation -> {
            Authentication authentication = invocation.getArgument(0);
            return authentication.getPrincipal();
        });
        return new PayrollService(provider, corePlatformService);
    }

    private Authentication authenticationFor(long userId, String username, String email) {
        AuthenticatedUser user = new AuthenticatedUser(
                userId,
                username,
                email,
                "Assigned Payroll",
                "USER",
                true,
                55,
                101,
                List.of(),
                List.of("payroll"),
                Map.of("modules", List.of("payroll"))
        );
        return new UsernamePasswordAuthenticationToken(user, null);
    }

    private static final class PayrollAccessJdbcTemplate extends JdbcTemplate {
        private final List<Map<String, Object>> payrollUserRows;

        private PayrollAccessJdbcTemplate(List<Map<String, Object>> payrollUserRows) {
            this.payrollUserRows = payrollUserRows;
        }

        @Override
        public <T> T queryForObject(String sql, Class<T> requiredType, Object... args) {
            if (sql.startsWith("SELECT EXISTS")) {
                return requiredType.cast(Boolean.TRUE);
            }
            throw new AssertionError("Unexpected queryForObject: " + sql);
        }

        @Override
        public <T> List<T> queryForList(String sql, Class<T> elementType, Object... args) {
            if (sql.contains("workspace_id FROM companies")) {
                return List.of(elementType.cast(101L));
            }
            throw new AssertionError("Unexpected typed queryForList: " + sql);
        }

        @Override
        public List<Map<String, Object>> queryForList(String sql, Object... args) {
            if (sql.contains("FROM business_user_assignments")) {
                return List.of(Map.of(
                        "entity_ids", List.of(7L),
                        "group_ids", List.of()
                ));
            }
            if (sql.contains("FROM payroll_master_records")) {
                return payrollUserRows;
            }
            if (sql.contains("id, group_id") && sql.contains("FROM companies")) {
                Long entityId = (Long) args[0];
                return List.of(Map.of("id", entityId, "group_id", 700L));
            }
            if (sql.contains("SELECT group_id FROM companies")) {
                return List.of(Map.of("group_id", 700L));
            }
            throw new AssertionError("Unexpected queryForList: " + sql);
        }
    }
}
