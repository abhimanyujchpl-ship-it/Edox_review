package com.jnb.edox.auth;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;

public record RegisterRequest(
        @NotBlank String username,
        @NotBlank String email,
        @JsonProperty("full_name") @NotBlank String fullName,
        @NotBlank String password,
        String phone
) {
}
