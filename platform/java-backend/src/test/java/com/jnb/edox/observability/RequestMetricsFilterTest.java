package com.jnb.edox.observability;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;

class RequestMetricsFilterTest {

    @Test
    void recordsApiRequestDurationWithLowCardinalityRouteGroup() throws Exception {
        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
        RequestMetricsFilter filter = new RequestMetricsFilter(meterRegistry, 60_000);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/payroll/health");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, (servletRequest, servletResponse) ->
                ((MockHttpServletResponse) servletResponse).setStatus(202));

        assertThat(response.getHeader(RequestMetricsFilter.DURATION_HEADER)).isNotBlank();
        assertThat(meterRegistry.find(RequestMetricsFilter.REQUEST_TIMER_NAME)
                .tag("method", "GET")
                .tag("route_group", "payroll")
                .tag("status", "202")
                .timer())
                .isNotNull()
                .extracting(timer -> timer.count())
                .isEqualTo(1L);
    }

    @Test
    void skipsNonApiAndNonActuatorRequests() throws Exception {
        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
        RequestMetricsFilter filter = new RequestMetricsFilter(meterRegistry, 60_000);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/assets/app.js");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, (servletRequest, servletResponse) -> {
        });

        assertThat(response.getHeader(RequestMetricsFilter.DURATION_HEADER)).isNull();
        assertThat(meterRegistry.find(RequestMetricsFilter.REQUEST_TIMER_NAME).timers()).isEmpty();
    }

    @Test
    void classifiesKnownRouteFamilies() {
        assertThat(RequestMetricsFilter.classifyRouteGroup("/api/auth/me")).isEqualTo("auth");
        assertThat(RequestMetricsFilter.classifyRouteGroup("/api/master-admin/dashboard")).isEqualTo("master-admin");
        assertThat(RequestMetricsFilter.classifyRouteGroup("/api/compliance_26as/dashboard")).isEqualTo("compliance-26as");
        assertThat(RequestMetricsFilter.classifyRouteGroup("/api/gst-portal/credentials")).isEqualTo("gst-portal");
        assertThat(RequestMetricsFilter.classifyRouteGroup("/api/compliance-gst/returns")).isEqualTo("compliance-gst");
        assertThat(RequestMetricsFilter.classifyRouteGroup("/api/sync/collector/status")).isEqualTo("workstation-agent");
        assertThat(RequestMetricsFilter.classifyRouteGroup("/actuator/health")).isEqualTo("actuator");
    }
}
