package com.jnb.edox.externalconnectors;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/traces/session")
public class TracesSessionController {

    private final ConnectorTdsStateService service;

    public TracesSessionController(ConnectorTdsStateService service) {
        this.service = service;
    }

    @RequestMapping({"", "/", "/{*path}"})
    public Object handle(
            Authentication authentication,
            HttpServletRequest request,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        return service.handleTracesSession(authentication, request.getMethod(), subPath(request, "/api/traces/session"), params, payload == null ? Map.of() : payload);
    }

    private String subPath(HttpServletRequest request, String prefix) {
        String uri = request.getRequestURI();
        return uri.startsWith(prefix) ? uri.substring(prefix.length()) : "";
    }
}
