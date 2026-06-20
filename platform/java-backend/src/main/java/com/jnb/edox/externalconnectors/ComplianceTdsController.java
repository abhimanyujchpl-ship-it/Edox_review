package com.jnb.edox.externalconnectors;

import com.jnb.edox.files.FileResponseSupport;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/compliance/tds")
public class ComplianceTdsController {

    private final ConnectorTdsStateService service;

    public ComplianceTdsController(ConnectorTdsStateService service) {
        this.service = service;
    }

    @RequestMapping({"", "/", "/{*path}"})
    public ResponseEntity<?> handle(
            Authentication authentication,
            HttpServletRequest request,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        Object result = service.handleComplianceTds(authentication, request.getMethod(), subPath(request, "/api/compliance/tds"), params, body(payload));
        return response(result);
    }

    private ResponseEntity<?> response(Object result) {
        if (result instanceof ConnectorTdsStateService.FileResponse file) {
            return ResponseEntity.ok()
                    .headers(FileResponseSupport.attachmentHeaders(file.filename(), file.contentType()))
                    .body(file.content());
        }
        return ResponseEntity.ok(result);
    }

    private String subPath(HttpServletRequest request, String prefix) {
        String uri = request.getRequestURI();
        return uri.startsWith(prefix) ? uri.substring(prefix.length()) : "";
    }

    private Map<String, Object> body(Map<String, Object> payload) {
        return payload == null ? Map.of() : payload;
    }
}
