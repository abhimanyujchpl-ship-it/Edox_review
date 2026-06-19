package com.jnb.edox.auth;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;

public record ResetPasswordRequest(
        @NotBlank String email,
        @JsonProperty("new_password") @NotBlank String newPassword
) {
}
