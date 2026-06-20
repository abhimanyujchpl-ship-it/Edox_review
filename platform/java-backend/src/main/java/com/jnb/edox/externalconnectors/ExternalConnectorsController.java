package com.jnb.edox.externalconnectors;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/external-connectors")
public class ExternalConnectorsController {

    private final ConnectorTdsStateService service;

    public ExternalConnectorsController(ConnectorTdsStateService service) {
        this.service = service;
    }

    @GetMapping({"", "/"})
    public Object list(Authentication authentication) {
        return service.listExternalConnectors(authentication);
    }

    @GetMapping({"/logs", "/logs/{*path}"})
    public Object logs(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.handleExternalLogs(authentication, "GET", params, Map.of());
    }

    @PostMapping({"/logs", "/logs/{*path}"})
    public Object addLog(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.handleExternalLogs(authentication, "POST", params, body(payload));
    }

    @RequestMapping({"/traces", "/traces/{*path}"})
    public ResponseEntity<?> traces(
            Authentication authentication,
            HttpServletRequest request,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        return response(service.handleTraces(authentication, request.getMethod(), subPath(request, "/api/external-connectors/traces"), params, body(payload)));
    }

    @RequestMapping({"/income-tax", "/income-tax/{*path}"})
    public ResponseEntity<?> incomeTax(
            Authentication authentication,
            HttpServletRequest request,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        return response(service.handleIncomeTax(authentication, request.getMethod(), subPath(request, "/api/external-connectors/income-tax"), params, body(payload)));
    }

    @DeleteMapping({"/logs", "/logs/{*path}"})
    public Object deleteLogs(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.handleExternalLogs(authentication, "DELETE", params, Map.of());
    }

    private ResponseEntity<?> response(Object result) {
        if (result instanceof ConnectorTdsStateService.FileResponse file) {
            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + file.filename() + "\"")
                    .contentType(MediaType.parseMediaType(file.contentType()))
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
