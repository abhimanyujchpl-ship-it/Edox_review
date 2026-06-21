package com.jnb.edox.config;

import com.jnb.edox.auth.AuthService;
import com.jnb.edox.auth.AuthSessionFilter;
import com.jnb.edox.context.RequestContextHolder;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.io.IOException;
import java.util.List;

@Configuration
@EnableWebSecurity
public class SecurityConfig {

    private final String allowedOrigin;
    private final String allowedOrigins;
    private final AuthService authService;

    public SecurityConfig(
            @Value("${edox.cors.allowed-origin:http://127.0.0.1:5513}") String allowedOrigin,
            @Value("${edox.cors.allowed-origins:}") String allowedOrigins,
            AuthService authService
    ) {
        this.allowedOrigin = allowedOrigin;
        this.allowedOrigins = allowedOrigins;
        this.authService = authService;
    }

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
                .cors(cors -> cors.configurationSource(corsConfigurationSource()))
                .csrf(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        .requestMatchers(
                                "/error",
                                "/api/health",
                                "/api/java-backend/health",
                                "/api/java-backend/db-readiness",
                                "/api/java-backend/request-context",
                                "/api/tracker/health",
                                "/api/tracker/ping",
                                "/actuator/health",
                                "/actuator/info"
                        ).permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/login").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/master-admin/login").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/register").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/auth/reset-password").permitAll()
                        .requestMatchers(
                                "/api/sync/collector/bootstrap",
                                "/sync/collector/bootstrap",
                                "/api/sync/collector/download",
                                "/api/sync/collector/v2/download",
                                "/sync/collector/download",
                                "/sync/collector/v2/download"
                        ).permitAll()
                        .requestMatchers(HttpMethod.POST,
                                "/api/sync/collector/pair/start",
                                "/api/sync/collector/pair/poll",
                                "/sync/collector/pair/start",
                                "/sync/collector/pair/poll",
                                "/api/sync/agent/**",
                                "/sync/agent/**",
                                "/api/automation-agent/pair/start",
                                "/api/automation-agent/pair/poll",
                                "/api/automation-agent/register",
                                "/api/automation-agent/heartbeat",
                                "/api/automation-agent/jobs/next",
                                "/api/automation-agent/jobs/*/status",
                                "/api/automation-agent/jobs/*/complete",
                                "/api/automation-agent/jobs/*/fail"
                        ).permitAll()
                        .requestMatchers(HttpMethod.GET,
                                "/api/sync/agent/**",
                                "/sync/agent/**",
                                "/api/automation-agent/download",
                                "/api/automation-agent/workflows/**"
                        ).permitAll()
                        .requestMatchers(HttpMethod.HEAD,
                                "/api/automation-agent/download",
                                "/api/automation-agent/workflows/**"
                        ).permitAll()
                        .anyRequest().authenticated())
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint((request, response, exc) ->
                                writeError(response, request.getRequestURI(), HttpStatus.UNAUTHORIZED, "Not authenticated"))
                        .accessDeniedHandler((request, response, exc) ->
                                writeError(response, request.getRequestURI(), HttpStatus.FORBIDDEN, "Insufficient permissions")))
                .anonymous(Customizer.withDefaults())
                .addFilterBefore(new AuthSessionFilter(authService), UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(corsAllowedOrigins());
        configuration.setAllowedMethods(List.of("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        configuration.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-License-Id", "X-Workspace-Id", "X-Request-Id", "X-Agent-Id", "X-Agent-Token"));
        configuration.setExposedHeaders(List.of("Authorization", "X-Request-Id", "X-Response-Time-Ms", "x-entity-can-manage"));
        configuration.setAllowCredentials(true);
        configuration.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    @Bean
    public UserDetailsService disabledDefaultUserDetailsService() {
        return username -> {
            throw new UsernameNotFoundException("Default Spring Security user is disabled.");
        };
    }

    private List<String> corsAllowedOrigins() {
        String configured = allowedOrigins == null || allowedOrigins.isBlank() ? allowedOrigin : allowedOrigins;
        return ProductionSecurityConfigGuard.splitOrigins(configured);
    }

    private void writeError(
            jakarta.servlet.http.HttpServletResponse response,
            String path,
            HttpStatus status,
            String detail
    ) throws IOException {
        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        String requestId = RequestContextHolder.currentRequestId();
        response.getWriter().write("""
                {"detail":"%s","status":%d,"error":"%s","path":"%s","request_id":%s}
                """.formatted(
                escape(detail),
                status.value(),
                escape(status.getReasonPhrase()),
                escape(path),
                requestId == null ? "null" : "\"" + escape(requestId) + "\""
        ));
    }

    private String escape(String raw) {
        return raw == null ? "" : raw.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
