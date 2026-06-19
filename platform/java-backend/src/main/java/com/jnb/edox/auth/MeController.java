package com.jnb.edox.auth;

import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/me")
public class MeController {

    private final AuthService authService;

    public MeController(AuthService authService) {
        this.authService = authService;
    }

    @GetMapping
    public ResponseEntity<Map<String, Object>> me(Authentication authentication) {
        AuthenticatedUser user = authService.requireAuthenticated(authentication);
        return ResponseEntity.ok(authService.serializeUser(user.id(), user.workspaceId()));
    }

    @GetMapping("/effective-access")
    public ResponseEntity<Map<String, Object>> effectiveAccess(Authentication authentication) {
        AuthenticatedUser user = authService.requireAuthenticated(authentication);
        return ResponseEntity.ok(authService.effectiveAccessPayload(user));
    }
}
