package com.jnb.edox.compliancegst;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.Part;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/compliance/gst")
public class ComplianceGstController {

    private static final TypeReference<Map<String, Object>> MAP_TYPE = new TypeReference<>() {
    };

    private final ComplianceGstService service;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public ComplianceGstController(ComplianceGstService service) {
        this.service = service;
    }

    @RequestMapping(value = {"", "/", "/{*path}"}, consumes = MediaType.ALL_VALUE)
    public ResponseEntity<?> handle(
            Authentication authentication,
            HttpServletRequest request,
            @RequestParam Map<String, String> params
    ) throws IOException, ServletException {
        RequestPayload body = requestPayload(request);
        Object result = service.handle(
                authentication,
                request.getMethod(),
                subPath(request),
                params,
                body.payload(),
                body.file()
        );
        return response(result);
    }

    private ResponseEntity<?> response(Object result) {
        if (result instanceof ComplianceGstService.FileResponse file) {
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(file.contentType()))
                    .cacheControl(CacheControl.noStore())
                    .header(HttpHeaders.PRAGMA, "no-cache")
                    .header(HttpHeaders.EXPIRES, "0")
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                            .filename(file.filename(), StandardCharsets.UTF_8)
                            .build()
                            .toString())
                    .body(file.content());
        }
        return ResponseEntity.ok(result);
    }

    private RequestPayload requestPayload(HttpServletRequest request) throws IOException, ServletException {
        String contentType = request.getContentType() == null ? "" : request.getContentType().toLowerCase();
        if (contentType.contains("multipart/form-data")) {
            Map<String, Object> payload = new LinkedHashMap<>();
            ComplianceGstService.UploadPart file = null;
            for (Part part : request.getParts()) {
                String submittedFileName = part.getSubmittedFileName();
                if (submittedFileName != null) {
                    if (file == null) {
                        file = new ComplianceGstService.UploadPart(
                                submittedFileName,
                                part.getContentType() == null ? "application/octet-stream" : part.getContentType(),
                                part.getInputStream().readAllBytes()
                        );
                    }
                } else {
                    payload.put(part.getName(), new String(part.getInputStream().readAllBytes(), StandardCharsets.UTF_8).trim());
                }
            }
            return new RequestPayload(payload, file);
        }

        if (!contentType.contains("json")) {
            return new RequestPayload(Map.of(), null);
        }
        byte[] content = request.getInputStream().readAllBytes();
        if (content.length == 0) {
            return new RequestPayload(Map.of(), null);
        }
        String raw = new String(content, StandardCharsets.UTF_8).trim();
        if (raw.isBlank()) {
            return new RequestPayload(Map.of(), null);
        }
        try {
            return new RequestPayload(objectMapper.readValue(raw, MAP_TYPE), null);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private String subPath(HttpServletRequest request) {
        String prefix = "/api/compliance/gst";
        String uri = request.getRequestURI();
        return uri.startsWith(prefix) ? uri.substring(prefix.length()) : "";
    }

    private record RequestPayload(Map<String, Object> payload, ComplianceGstService.UploadPart file) {
    }
}
