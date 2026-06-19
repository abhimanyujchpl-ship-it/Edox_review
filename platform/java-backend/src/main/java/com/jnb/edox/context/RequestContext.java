package com.jnb.edox.context;

import com.fasterxml.jackson.annotation.JsonProperty;

public record RequestContext(
        @JsonProperty("request_id") String requestId,
        @JsonProperty("user_id") Long userId,
        String username,
        String role,
        @JsonProperty("master_admin") Boolean masterAdmin,
        @JsonProperty("license_id") Integer licenseId,
        @JsonProperty("workspace_id") Integer workspaceId,
        String method,
        String path
) {
}
