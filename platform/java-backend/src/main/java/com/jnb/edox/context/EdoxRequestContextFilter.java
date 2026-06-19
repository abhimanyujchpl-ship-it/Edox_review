package com.jnb.edox.context;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;

@Component
public class EdoxRequestContextFilter extends OncePerRequestFilter {

    public static final String REQUEST_ID_HEADER = "X-Request-Id";
    public static final String LICENSE_ID_HEADER = "X-License-Id";
    public static final String WORKSPACE_ID_HEADER = "X-Workspace-Id";

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String requestId = normalizeRequestId(request.getHeader(REQUEST_ID_HEADER));
        Integer licenseId = parsePositiveInt(request.getHeader(LICENSE_ID_HEADER));
        Integer workspaceId = firstPresent(
                licenseId,
                parsePositiveInt(request.getHeader(WORKSPACE_ID_HEADER)),
                parsePositiveInt(request.getParameter("workspace_id"))
        );

        RequestContext context = new RequestContext(
                requestId,
                null,
                null,
                null,
                null,
                licenseId,
                workspaceId,
                request.getMethod(),
                request.getRequestURI()
        );

        response.setHeader(REQUEST_ID_HEADER, requestId);
        RequestContextHolder.set(context);
        try {
            filterChain.doFilter(request, response);
        } finally {
            RequestContextHolder.clear();
        }
    }

    private static String normalizeRequestId(String raw) {
        String value = raw == null ? "" : raw.trim();
        return value.isEmpty() ? UUID.randomUUID().toString() : value;
    }

    private static Integer parsePositiveInt(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        try {
            int value = Integer.parseInt(raw.trim());
            return value > 0 ? value : null;
        } catch (NumberFormatException exc) {
            return null;
        }
    }

    @SafeVarargs
    private static <T> T firstPresent(T... values) {
        for (T value : values) {
            if (value != null) {
                return value;
            }
        }
        return null;
    }
}
