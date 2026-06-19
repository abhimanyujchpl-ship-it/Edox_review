package com.jnb.edox.auth;

import jakarta.validation.constraints.NotBlank;

public record MasterAdminLoginRequest(
        @NotBlank String email,
        @NotBlank String password
) {
}
