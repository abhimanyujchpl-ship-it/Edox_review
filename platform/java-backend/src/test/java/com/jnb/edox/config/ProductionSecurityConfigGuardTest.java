package com.jnb.edox.config;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class ProductionSecurityConfigGuardTest {

    @Test
    void productionGuardRejectsLocalAndPlaceholderSecurityConfig() {
        List<String> errors = ProductionSecurityConfigGuard.validate(
                true,
                "change-me-agent-token",
                "http://127.0.0.1:5513",
                1440,
                "always",
                "always",
                true
        );

        assertThat(errors)
                .anySatisfy(error -> assertThat(error).contains("AGENT_SHARED_TOKEN"))
                .anySatisfy(error -> assertThat(error).contains("local CORS origin"))
                .anySatisfy(error -> assertThat(error).contains("https"))
                .anySatisfy(error -> assertThat(error).contains("ACCESS_TOKEN"))
                .anySatisfy(error -> assertThat(error).contains("include-message"))
                .anySatisfy(error -> assertThat(error).contains("include-stacktrace"))
                .anySatisfy(error -> assertThat(error).contains("reset-password"));
    }

    @Test
    void productionGuardAcceptsExplicitProductionSecurityConfig() {
        List<String> errors = ProductionSecurityConfigGuard.validate(
                true,
                "a-secure-production-shared-token-1234567890",
                "https://app.edox.example,https://admin.edox.example",
                480,
                "never",
                "never",
                false
        );

        assertThat(errors).isEmpty();
    }

    @Test
    void nonProductionModeAllowsLocalDeveloperDefaults() {
        List<String> errors = ProductionSecurityConfigGuard.validate(
                false,
                "change-me-agent-token",
                "http://127.0.0.1:5513",
                480,
                "never",
                "never",
                true
        );

        assertThat(errors).isEmpty();
    }
}
