package com.jnb.edox.auth;

import java.util.List;
import java.util.Map;

public record AuthenticatedUser(
        long id,
        String username,
        String email,
        String fullName,
        String role,
        boolean active,
        Integer licenseId,
        Integer workspaceId,
        List<String> permissions,
        List<String> effectiveFeatures,
        Map<String, Object> effectiveAccess
) {
    public boolean isMasterAdmin() {
        return "MASTER_ADMIN".equalsIgnoreCase(role);
    }
}
