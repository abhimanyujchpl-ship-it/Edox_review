package com.jnb.edox.auth;

import com.jnb.edox.context.RequestContext;
import com.jnb.edox.context.RequestContextHolder;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Locale;

public class AuthSessionFilter extends OncePerRequestFilter {

    private final AuthService authService;

    public AuthSessionFilter(AuthService authService) {
        this.authService = authService;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String token = extractBearer(request.getHeader("Authorization"));
        if (token != null && SecurityContextHolder.getContext().getAuthentication() == null) {
            authService.authenticateBearer(token, RequestContextHolder.current().workspaceId())
                    .ifPresent(user -> {
                        Authentication authentication = authService.toAuthentication(user);
                        SecurityContextHolder.getContext().setAuthentication(authentication);
                        RequestContext current = RequestContextHolder.current();
                        RequestContextHolder.set(new RequestContext(
                                current.requestId(),
                                user.id(),
                                user.username(),
                                user.role(),
                                user.isMasterAdmin(),
                                user.licenseId(),
                                user.workspaceId(),
                                current.method(),
                                current.path()
                        ));
                    });
        }
        filterChain.doFilter(request, response);
    }

    private String extractBearer(String authorizationHeader) {
        String header = authorizationHeader == null ? "" : authorizationHeader.trim();
        if (!header.toLowerCase(Locale.ROOT).startsWith("bearer ")) {
            return null;
        }
        String token = header.substring(7).trim();
        return token.isEmpty() ? null : token;
    }
}
