package com.jnb.edox.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

@Component
public class RequestMetricsFilter extends OncePerRequestFilter {

    public static final String DURATION_HEADER = "X-Response-Time-Ms";
    public static final String REQUEST_TIMER_NAME = "edox.http.server.requests";
    public static final String SERVER_ERROR_COUNTER_NAME = "edox.http.server.errors";

    private static final Logger LOGGER = LoggerFactory.getLogger(RequestMetricsFilter.class);

    private final MeterRegistry meterRegistry;
    private final long slowRequestThresholdMs;

    public RequestMetricsFilter(
            MeterRegistry meterRegistry,
            @Value("${edox.observability.slow-request-threshold-ms:2000}") long slowRequestThresholdMs
    ) {
        this.meterRegistry = meterRegistry;
        this.slowRequestThresholdMs = slowRequestThresholdMs;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        return path == null || !(path.startsWith("/api") || path.startsWith("/actuator"));
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        long startedAt = System.nanoTime();
        try {
            filterChain.doFilter(request, response);
        } finally {
            recordRequest(request, response, System.nanoTime() - startedAt);
        }
    }

    private void recordRequest(HttpServletRequest request, HttpServletResponse response, long durationNanos) {
        long durationMs = TimeUnit.NANOSECONDS.toMillis(durationNanos);
        response.setHeader(DURATION_HEADER, Long.toString(durationMs));

        int status = response.getStatus();
        String method = normalizeMethod(request.getMethod());
        String routeGroup = classifyRouteGroup(request.getRequestURI());
        String statusText = Integer.toString(status);
        String statusFamily = status <= 0 ? "unknown" : (status / 100) + "xx";

        Timer.builder(REQUEST_TIMER_NAME)
                .description("Edox Java backend request duration")
                .tag("method", method)
                .tag("route_group", routeGroup)
                .tag("status", statusText)
                .tag("status_family", statusFamily)
                .register(meterRegistry)
                .record(durationNanos, TimeUnit.NANOSECONDS);

        if (status >= 500) {
            Counter.builder(SERVER_ERROR_COUNTER_NAME)
                    .description("Edox Java backend server-side error responses")
                    .tag("method", method)
                    .tag("route_group", routeGroup)
                    .tag("status", statusText)
                    .register(meterRegistry)
                    .increment();
        }

        if (slowRequestThresholdMs > 0 && durationMs >= slowRequestThresholdMs) {
            LOGGER.warn(
                    "Slow Java request method={} route_group={} status={} duration_ms={} request_id={}",
                    method,
                    routeGroup,
                    status,
                    durationMs,
                    response.getHeader("X-Request-Id")
            );
        }
    }

    static String classifyRouteGroup(String rawPath) {
        String path = rawPath == null ? "" : rawPath.toLowerCase(Locale.ROOT);
        if (path.startsWith("/actuator")) {
            return "actuator";
        }
        if (path.startsWith("/api/health") || path.startsWith("/api/java-backend")) {
            return "java-backend";
        }
        if (path.startsWith("/api/auth") || path.equals("/api/me") || path.startsWith("/api/me/")) {
            return "auth";
        }
        if (path.startsWith("/api/master-admin")) {
            return "master-admin";
        }
        if (path.startsWith("/api/admin") || path.startsWith("/api/team") || path.startsWith("/api/companies")) {
            return "platform";
        }
        if (path.startsWith("/api/payroll")) {
            return "payroll";
        }
        if (path.startsWith("/api/tracker")) {
            return "tracker";
        }
        if (path.startsWith("/api/compliance_26as") || path.startsWith("/api/form26as")) {
            return "compliance-26as";
        }
        if (path.startsWith("/api/gst-portal") || path.startsWith("/api/gst_portal")) {
            return "gst-portal";
        }
        if (path.startsWith("/api/compliance-gst") || path.startsWith("/api/compliance_gst")) {
            return "compliance-gst";
        }
        if (path.startsWith("/api/external-connectors") || path.startsWith("/api/traces") || path.startsWith("/api/compliance-tds")) {
            return "external-connectors";
        }
        if (path.startsWith("/api/sync") || path.startsWith("/api/automation-agent")) {
            return "workstation-agent";
        }
        if (path.startsWith("/api/books") || path.startsWith("/api/reports") || path.startsWith("/api/finance") || path.startsWith("/api/kyc")) {
            return "accounting";
        }
        return "other";
    }

    private String normalizeMethod(String rawMethod) {
        String method = rawMethod == null ? "UNKNOWN" : rawMethod.trim().toUpperCase(Locale.ROOT);
        return method.isBlank() ? "UNKNOWN" : method;
    }
}
