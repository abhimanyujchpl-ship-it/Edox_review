package com.jnb.edox.auth;

import com.jnb.edox.context.RequestContextHolder;
import com.jnb.edox.api.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;
    private final boolean publicResetPasswordEnabled;

    public AuthController(
            AuthService authService,
            @Value("${edox.auth.public-reset-password-enabled:false}") boolean publicResetPasswordEnabled
    ) {
        this.authService = authService;
        this.publicResetPasswordEnabled = publicResetPasswordEnabled;
    }

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@Valid @RequestBody LoginRequest request) {
        return ResponseEntity.ok(authService.login(request.username(), request.password(), false));
    }

    @PostMapping("/master-admin/login")
    public ResponseEntity<Map<String, Object>> masterAdminLogin(@Valid @RequestBody MasterAdminLoginRequest request) {
        return ResponseEntity.ok(authService.login(request.email(), request.password(), true));
    }

    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> me(Authentication authentication) {
        AuthenticatedUser user = authService.requireAuthenticated(authentication);
        return ResponseEntity.ok(authService.serializeUser(user.id(), RequestContextHolder.current().workspaceId()));
    }

    @PostMapping("/logout")
    public ResponseEntity<Map<String, Object>> logout(
            Authentication authentication,
            @RequestHeader(value = "Authorization", required = false) String authorization
    ) {
        AuthenticatedUser user = authService.requireAuthenticated(authentication);
        authService.logout(user.id(), authorization);
        return ResponseEntity.ok(Map.of("message", "Logged out."));
    }

    @PostMapping("/reset-password")
    public ResponseEntity<Map<String, Object>> resetPassword(@Valid @RequestBody ResetPasswordRequest request) {
        if (!publicResetPasswordEnabled) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Public password reset is disabled. Use an administrator reset or a tokenized reset flow.");
        }
        authService.resetPassword(request.email(), request.newPassword());
        return ResponseEntity.ok(Map.of("message", "Password updated successfully."));
    }

    @PostMapping("/register")
    public ResponseEntity<Map<String, Object>> register(@Valid @RequestBody RegisterRequest request) {
        return ResponseEntity.ok(authService.register(request));
    }
}
