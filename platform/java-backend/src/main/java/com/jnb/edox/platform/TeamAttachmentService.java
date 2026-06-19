package com.jnb.edox.platform;

import com.jnb.edox.api.ApiException;
import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.files.FileStorageService;
import com.jnb.edox.files.ReportExportService;
import com.jnb.edox.files.StoredUpload;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.io.Resource;
import org.springframework.core.io.UrlResource;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.net.MalformedURLException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

@Service
public class TeamAttachmentService {

    private static final int MAX_ATTACHMENT_FILES = 5;
    private static final long MAX_ATTACHMENT_SIZE_BYTES = 10L * 1024L * 1024L;
    private static final Set<String> ALLOWED_ATTACHMENT_EXTENSIONS = Set.of(
            ".pdf",
            ".png",
            ".jpg",
            ".jpeg",
            ".gif",
            ".bmp",
            ".webp",
            ".xlsx",
            ".xls",
            ".doc",
            ".docx",
            ".csv",
            ".txt",
            ".zip"
    );
    private static final Set<String> ALLOWED_ATTACHMENT_MIME_PREFIXES = Set.of(
            "application/pdf",
            "application/msword",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument",
            "image/",
            "text/csv",
            "text/plain",
            "application/zip",
            "application/x-zip-compressed"
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final FileStorageService fileStorageService;
    private final ReportExportService reportExportService;

    public TeamAttachmentService(
            ObjectProvider<JdbcTemplate> jdbcTemplateProvider,
            CorePlatformService corePlatformService,
            FileStorageService fileStorageService,
            ReportExportService reportExportService
    ) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
        this.fileStorageService = fileStorageService;
        this.reportExportService = reportExportService;
    }

    public Map<String, Object> upload(
            Authentication authentication,
            Long workspaceHint,
            String entityType,
            Long entityId,
            String description,
            MultipartFile[] files
    ) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long workspaceId = corePlatformService.currentWorkspaceId(authentication, workspaceHint);
        if (files == null || files.length == 0) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "At least one file is required.");
        }
        if (files.length > MAX_ATTACHMENT_FILES) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Maximum " + MAX_ATTACHMENT_FILES + " files allowed per upload.");
        }

        JdbcTemplate jdbc = jdbc();
        EntityTarget target = resolveEntity(jdbc, workspaceId, entityType, entityId);
        List<Map<String, Object>> rows = new ArrayList<>();
        try {
            for (MultipartFile file : files) {
                StoredUpload stored = fileStorageService.storeUpload(
                        "team",
                        file,
                        ALLOWED_ATTACHMENT_EXTENSIONS,
                        ALLOWED_ATTACHMENT_MIME_PREFIXES,
                        MAX_ATTACHMENT_SIZE_BYTES
                );
                Long attachmentId = jdbc.queryForObject(
                        """
                        INSERT INTO team_attachments (
                            workspace_id, company_id, entity_type, entity_id,
                            original_file_name, stored_file_name, file_path, mime_type,
                            file_size, uploaded_by, description, created_at
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now())
                        RETURNING id
                        """,
                        Long.class,
                        workspaceId,
                        target.companyId(),
                        target.entityType(),
                        target.entityId(),
                        stored.originalFileName(),
                        stored.storedFileName(),
                        stored.path().toString(),
                        stored.mimeType(),
                        stored.size(),
                        user.id(),
                        clean(description).isBlank() ? null : clean(description)
                );
                rows.add(attachmentById(jdbc, workspaceId, attachmentId));
            }
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
        return Map.of("rows", rows);
    }

    public Map<String, Object> listByEntity(Authentication authentication, Long workspaceHint, String entityType, Long entityId) {
        long workspaceId = corePlatformService.currentWorkspaceId(authentication, workspaceHint);
        JdbcTemplate jdbc = jdbc();
        EntityTarget target = resolveEntity(jdbc, workspaceId, entityType, entityId);
        try {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    """
                    SELECT id, entity_type, entity_id, original_file_name, stored_file_name,
                           mime_type, file_size, uploaded_by, description, created_at
                    FROM team_attachments
                    WHERE workspace_id = ?
                      AND entity_type = ?
                      AND entity_id = ?
                      AND deleted_at IS NULL
                    ORDER BY created_at DESC, id DESC
                    """,
                    workspaceId,
                    target.entityType(),
                    target.entityId()
            );
            return Map.of("rows", rows.stream().map(this::attachmentPayload).toList());
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public ResponseEntity<Resource> download(Authentication authentication, Long workspaceHint, Long attachmentId) {
        long workspaceId = corePlatformService.currentWorkspaceId(authentication, workspaceHint);
        JdbcTemplate jdbc = jdbc();
        Map<String, Object> row = attachmentStorageRow(jdbc, workspaceId, attachmentId);
        resolveEntity(jdbc, workspaceId, String.valueOf(row.get("entity_type")), asLong(row.get("entity_id")));
        Path path = fileStorageService.resolveStoredPath(String.valueOf(row.get("file_path")));
        if (!Files.exists(path) || !Files.isRegularFile(path)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Attachment file not found.");
        }
        try {
            Resource resource = new UrlResource(path.toUri());
            String filename = fileStorageService.sanitizeOriginalFilename(
                    String.valueOf(row.get("original_file_name")),
                    String.valueOf(row.get("stored_file_name"))
            );
            MediaType mediaType = mediaType(String.valueOf(row.get("mime_type")));
            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(filename, StandardCharsets.UTF_8).build().toString())
                    .contentType(mediaType)
                    .body(resource);
        } catch (MalformedURLException exc) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Attachment file not found.");
        }
    }

    public Map<String, Object> delete(Authentication authentication, Long workspaceHint, Long attachmentId) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        long workspaceId = corePlatformService.currentWorkspaceId(authentication, workspaceHint);
        JdbcTemplate jdbc = jdbc();
        Map<String, Object> row = attachmentStorageRow(jdbc, workspaceId, attachmentId);
        resolveEntity(jdbc, workspaceId, String.valueOf(row.get("entity_type")), asLong(row.get("entity_id")));
        Long uploadedBy = asLong(row.get("uploaded_by"));
        if (!isAdminLike(user) && (uploadedBy == null || uploadedBy != user.id())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Only the uploader or an owner/admin can delete this attachment.");
        }
        try {
            jdbc.update(
                    "UPDATE team_attachments SET deleted_at = now() WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL",
                    workspaceId,
                    attachmentId
            );
            return Map.of("detail", "Attachment deleted.");
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    public ResponseEntity<byte[]> analyticsCsv(Authentication authentication, Long workspaceHint, String table) {
        Map<String, Object> analytics = corePlatformService.teamAnalytics(authentication, workspaceHint);
        Object selected = analytics.get(table == null || table.isBlank() ? "summary" : table);
        List<Map<String, Object>> rows = rowsFromValue(selected);
        return reportExportService.csv("team-analytics.csv", rows);
    }

    public ResponseEntity<byte[]> checklistCsv(Authentication authentication) {
        corePlatformService.requireAuthenticated(authentication);
        return reportExportService.csv("team-checklist.csv", List.of());
    }

    public ResponseEntity<byte[]> checklistPdf(Authentication authentication) {
        corePlatformService.requireAuthenticated(authentication);
        return reportExportService.pdf("team-checklist.pdf", List.of("No checklist rows available."));
    }

    private EntityTarget resolveEntity(JdbcTemplate jdbc, long workspaceId, String entityType, Long entityId) {
        String normalized = normalizeEntityType(entityType);
        if (entityId == null || entityId <= 0) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "entity_id is required.");
        }
        try {
            return switch (normalized) {
                case "task" -> queryTarget(jdbc, workspaceId, entityId, "team_tasks", "Task not found.");
                case "project" -> queryTarget(jdbc, workspaceId, entityId, "team_projects", "Project not found.");
                case "chat_message" -> queryTarget(jdbc, workspaceId, entityId, "team_chat_messages", "Chat message not found.");
                case "client" -> queryClientTarget(jdbc, workspaceId, entityId);
                default -> throw new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "Unsupported entity_type.");
            };
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private EntityTarget queryTarget(JdbcTemplate jdbc, long workspaceId, long entityId, String table, String notFoundDetail) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, client_id FROM " + table + " WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1",
                workspaceId,
                entityId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, notFoundDetail);
        }
        Map<String, Object> row = rows.getFirst();
        return new EntityTarget(table.equals("team_chat_messages") ? "chat_message" : table.substring(5, table.length() - 1), entityId, asLong(row.get("client_id")));
    }

    private EntityTarget queryClientTarget(JdbcTemplate jdbc, long workspaceId, long entityId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                """
                SELECT id
                FROM companies
                WHERE workspace_id = ?
                  AND id = ?
                  AND COALESCE(is_active, TRUE) IS TRUE
                LIMIT 1
                """,
                workspaceId,
                entityId
        );
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Client not found.");
        }
        return new EntityTarget("client", entityId, entityId);
    }

    private Map<String, Object> attachmentById(JdbcTemplate jdbc, long workspaceId, Long attachmentId) {
        if (attachmentId == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is unavailable for the Java backend.");
        }
        return attachmentPayload(attachmentStorageRow(jdbc, workspaceId, attachmentId));
    }

    private Map<String, Object> attachmentStorageRow(JdbcTemplate jdbc, long workspaceId, Long attachmentId) {
        try {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    """
                    SELECT id, entity_type, entity_id, original_file_name, stored_file_name,
                           file_path, mime_type, file_size, uploaded_by, description, created_at
                    FROM team_attachments
                    WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL
                    LIMIT 1
                    """,
                    workspaceId,
                    attachmentId
            );
            if (rows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Attachment not found.");
            }
            return rows.getFirst();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> attachmentPayload(Map<String, Object> row) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("id", row.get("id"));
        payload.put("entity_type", row.get("entity_type"));
        payload.put("entity_id", row.get("entity_id"));
        payload.put("original_file_name", row.get("original_file_name"));
        payload.put("stored_file_name", row.get("stored_file_name"));
        payload.put("mime_type", row.get("mime_type"));
        payload.put("file_size", row.get("file_size"));
        payload.put("uploaded_by", row.get("uploaded_by"));
        payload.put("description", row.get("description"));
        payload.put("created_at", iso(row.get("created_at")));
        return payload;
    }

    private List<Map<String, Object>> rowsFromValue(Object value) {
        if (value instanceof List<?> list) {
            return list.stream()
                    .filter(Map.class::isInstance)
                    .map(this::mapPayload)
                    .toList();
        }
        if (value instanceof Map<?, ?> map && map.get("rows") instanceof List<?> rows) {
            return rows.stream()
                    .filter(Map.class::isInstance)
                    .map(this::mapPayload)
                    .toList();
        }
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> row = new LinkedHashMap<>();
            map.forEach((key, item) -> row.put(String.valueOf(key), item));
            return List.of(row);
        }
        return List.of();
    }

    private Map<String, Object> mapPayload(Object item) {
        Map<?, ?> source = (Map<?, ?>) item;
        Map<String, Object> row = new LinkedHashMap<>();
        source.forEach((key, value) -> row.put(String.valueOf(key), value));
        return row;
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Java database profile is not configured.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is unavailable for the Java backend.");
    }

    private String normalizeEntityType(String value) {
        return clean(value).toLowerCase(Locale.ROOT).replace("-", "_").replace(" ", "_");
    }

    private String clean(String value) {
        if (value == null) {
            return "";
        }
        String cleaned = value.trim();
        return cleaned.isBlank() ? "" : cleaned;
    }

    private boolean isAdminLike(AuthenticatedUser user) {
        return user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role());
    }

    private Long asLong(Object value) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        if (value instanceof String text && !text.isBlank()) {
            try {
                return Long.parseLong(text);
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    private String iso(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Timestamp timestamp) {
            return timestamp.toInstant().toString();
        }
        if (value instanceof OffsetDateTime offsetDateTime) {
            return offsetDateTime.toInstant().toString();
        }
        if (value instanceof Instant instant) {
            return instant.toString();
        }
        if (value instanceof java.sql.Date date) {
            return date.toLocalDate().atStartOfDay().atOffset(ZoneOffset.UTC).toInstant().toString();
        }
        return String.valueOf(value);
    }

    private MediaType mediaType(String mimeType) {
        try {
            if (mimeType != null && !mimeType.isBlank() && !"null".equalsIgnoreCase(mimeType)) {
                return MediaType.parseMediaType(mimeType);
            }
        } catch (IllegalArgumentException ignored) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
        return MediaType.APPLICATION_OCTET_STREAM;
    }

    private record EntityTarget(String entityType, long entityId, Long companyId) {
    }
}
