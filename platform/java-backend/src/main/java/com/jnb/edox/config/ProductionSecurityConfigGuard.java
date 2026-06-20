package com.jnb.edox.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

@Component
public class ProductionSecurityConfigGuard implements ApplicationRunner {

    private final Environment environment;
    private final boolean productionMode;
    private final String agentSharedToken;
    private final String allowedOrigins;
    private final int accessTokenExpireMinutes;
    private final String includeMessage;
    private final String includeStacktrace;
    private final boolean publicResetPasswordEnabled;

    public ProductionSecurityConfigGuard(
            Environment environment,
            @Value("${edox.production.enabled:false}") boolean productionMode,
            @Value("${edox.agent.shared-token:}") String agentSharedToken,
            @Value("${edox.cors.allowed-origins:}") String allowedOrigins,
            @Value("${edox.auth.access-token-expire-minutes:480}") int accessTokenExpireMinutes,
            @Value("${server.error.include-message:never}") String includeMessage,
            @Value("${server.error.include-stacktrace:never}") String includeStacktrace,
            @Value("${edox.auth.public-reset-password-enabled:false}") boolean publicResetPasswordEnabled
    ) {
        this.environment = environment;
        this.productionMode = productionMode;
        this.agentSharedToken = agentSharedToken;
        this.allowedOrigins = allowedOrigins;
        this.accessTokenExpireMinutes = accessTokenExpireMinutes;
        this.includeMessage = includeMessage;
        this.includeStacktrace = includeStacktrace;
        this.publicResetPasswordEnabled = publicResetPasswordEnabled;
    }

    @Override
    public void run(ApplicationArguments args) {
        boolean production = productionMode || Arrays.stream(environment.getActiveProfiles())
                .map(profile -> profile.toLowerCase(Locale.ROOT))
                .anyMatch(profile -> profile.equals("prod") || profile.equals("production"));
        List<String> errors = validate(
                production,
                agentSharedToken,
                allowedOrigins,
                accessTokenExpireMinutes,
                includeMessage,
                includeStacktrace,
                publicResetPasswordEnabled
        );
        if (!errors.isEmpty()) {
            throw new IllegalStateException("Production security configuration is invalid: " + String.join("; ", errors));
        }
    }

    static List<String> validate(
            boolean production,
            String agentSharedToken,
            String allowedOrigins,
            int accessTokenExpireMinutes,
            String includeMessage,
            String includeStacktrace,
            boolean publicResetPasswordEnabled
    ) {
        List<String> errors = new ArrayList<>();
        if (!production) {
            return errors;
        }

        String token = clean(agentSharedToken);
        if (token.length() < 32 || token.equals("change-me-agent-token") || token.contains("change-me")) {
            errors.add("AGENT_SHARED_TOKEN must be a non-placeholder secret with at least 32 characters");
        }

        List<String> origins = splitOrigins(allowedOrigins);
        if (origins.isEmpty()) {
            errors.add("EDOX_CORS_ALLOWED_ORIGINS must contain at least one production frontend origin");
        }
        for (String origin : origins) {
            String lower = origin.toLowerCase(Locale.ROOT);
            if (origin.equals("*")) {
                errors.add("CORS wildcard origin is not allowed in production");
            }
            if (lower.contains("localhost") || lower.contains("127.0.0.1")) {
                errors.add("local CORS origin is not allowed in production: " + origin);
            }
            if (!lower.startsWith("https://")) {
                errors.add("production CORS origins must use https: " + origin);
            }
        }

        if (accessTokenExpireMinutes < 5 || accessTokenExpireMinutes > 720) {
            errors.add("EDOX_AUTH_ACCESS_TOKEN_EXPIRE_MINUTES must be between 5 and 720 in production");
        }
        if (!"never".equalsIgnoreCase(clean(includeMessage))) {
            errors.add("server.error.include-message must be never in production");
        }
        if (!"never".equalsIgnoreCase(clean(includeStacktrace))) {
            errors.add("server.error.include-stacktrace must be never in production");
        }
        if (publicResetPasswordEnabled) {
            errors.add("public reset-password is disabled for production until a tokenized reset flow exists");
        }
        return errors;
    }

    static List<String> splitOrigins(String raw) {
        List<String> origins = new ArrayList<>();
        for (String part : clean(raw).split(",")) {
            String origin = part.trim();
            if (!origin.isBlank()) {
                origins.add(origin);
            }
        }
        return origins;
    }

    private static String clean(String value) {
        return value == null ? "" : value.trim();
    }
}
