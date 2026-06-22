package com.jnb.edox.workstation;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.Map;

@RestController
@RequestMapping("/api/automation-agent")
public class AutomationAgentController {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };

    private final WorkstationAgentService service;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public AutomationAgentController(WorkstationAgentService service) {
        this.service = service;
    }

    @RequestMapping(value = {"", "/", "/{*path}"}, consumes = MediaType.ALL_VALUE)
    public ResponseEntity<?> automationAgent(
            Authentication authentication,
            HttpServletRequest request,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) String rawBody,
            @RequestHeader(value = "x-agent-id", required = false) String xAgentId,
            @RequestHeader(value = "x-agent-token", required = false) String xAgentToken
    ) {
        Object result = service.handleAutomation(
                authentication,
                request.getMethod(),
                subPath(request, "/api/automation-agent"),
                params,
                payload(rawBody, request.getContentType()),
                xAgentId,
                xAgentToken,
                apiBaseUrl(request)
        );
        return response(result);
    }

    private ResponseEntity<?> response(Object result) {
        if (result instanceof WorkstationAgentService.FileResponse file) {
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(file.contentType()))
                    .cacheControl(CacheControl.noStore())
                    .header(HttpHeaders.PRAGMA, "no-cache")
                    .header(HttpHeaders.EXPIRES, "0")
                    .header(HttpHeaders.CONTENT_LENGTH, String.valueOf(file.contentLength()))
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                            .filename(file.filename(), StandardCharsets.UTF_8)
                            .build()
                            .toString())
                    .body(file.content());
        }
        return ResponseEntity.ok(result);
    }

    private Map<String, Object> payload(String rawBody, String contentType) {
        if (rawBody == null || rawBody.isBlank()) {
            return Map.of();
        }
        String type = contentType == null ? "" : contentType.toLowerCase();
        if (!type.contains("json")) {
            return Map.of();
        }
        try {
            return objectMapper.readValue(rawBody, MAP_TYPE);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private String subPath(HttpServletRequest request, String prefix) {
        String uri = request.getRequestURI();
        return uri.startsWith(prefix) ? uri.substring(prefix.length()) : "";
    }

    private String apiBaseUrl(HttpServletRequest request) {
        StringBuilder base = new StringBuilder();
        base.append(request.getScheme()).append("://").append(request.getServerName());
        int port = request.getServerPort();
        if (port > 0 && port != 80 && port != 443) {
            base.append(":").append(port);
        }
        String context = request.getContextPath();
        if (context != null && !context.isBlank()) {
            base.append(context);
        }
        return base.append("/api").toString();
    }
}
