package com.jnb.edox.platform;

import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.Map;

@RestController
@RequestMapping("/api/team")
public class TeamController {

    private final CorePlatformService service;
    private final TeamAttachmentService attachmentService;

    public TeamController(CorePlatformService service, TeamAttachmentService attachmentService) {
        this.service = service;
        this.attachmentService = attachmentService;
    }

    @GetMapping("/health")
    public Map<String, Object> health(Authentication authentication) {
        return service.teamHealth(authentication);
    }

    @GetMapping("/client-options")
    public Map<String, Object> clientOptions(Authentication authentication, @RequestParam(required = false) String search, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.teamClients(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), search));
    }

    @GetMapping("/clients/dropdown")
    public Map<String, Object> clientDropdown(Authentication authentication, @RequestParam(required = false) String search, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.teamClientDropdown(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), search));
    }

    @GetMapping("/clients")
    public Map<String, Object> clients(Authentication authentication, @RequestParam(required = false) String search, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.teamClients(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), search));
    }

    @PostMapping("/clients")
    public ResponseEntity<Map<String, Object>> createClient(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createTeamClient(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.teamDashboard(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/projects")
    public Map<String, Object> projects(Authentication authentication, @RequestParam Map<String, Object> filters, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.listTeamProjects(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), filters));
    }

    @PostMapping("/projects")
    public ResponseEntity<Map<String, Object>> createProject(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createTeamProject(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), payload));
    }

    @GetMapping("/projects/{projectId}")
    public Map<String, Object> project(Authentication authentication, @PathVariable Long projectId) {
        return service.teamProjectDetail(authentication, projectId);
    }

    @PutMapping("/projects/{projectId}")
    public Map<String, Object> updateProject(Authentication authentication, @PathVariable Long projectId, @RequestBody Map<String, Object> payload) {
        return service.updateTeamProject(authentication, projectId, payload);
    }

    @DeleteMapping("/projects/{projectId}")
    public Map<String, Object> deleteProject(Authentication authentication, @PathVariable Long projectId) {
        return service.deleteTeamProject(authentication, projectId);
    }

    @PatchMapping("/projects/{projectId}/archive")
    public Map<String, Object> archiveProject(Authentication authentication, @PathVariable Long projectId) {
        return service.archiveTeamProject(authentication, projectId, true);
    }

    @PatchMapping("/projects/{projectId}/unarchive")
    public Map<String, Object> unarchiveProject(Authentication authentication, @PathVariable Long projectId) {
        return service.archiveTeamProject(authentication, projectId, false);
    }

    @GetMapping("/tasks")
    public Map<String, Object> tasks(Authentication authentication, @RequestParam Map<String, Object> filters, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.listTeamTasks(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), filters));
    }

    @PostMapping("/tasks")
    public ResponseEntity<Map<String, Object>> createTask(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createTeamTask(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), payload));
    }

    @GetMapping("/tasks/calendar")
    public Map<String, Object> taskCalendar(Authentication authentication, @RequestParam Map<String, Object> filters, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.listTeamTasks(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), filters));
    }

    @GetMapping("/tasks/{taskId}")
    public Map<String, Object> task(Authentication authentication, @PathVariable Long taskId) {
        return service.teamTaskDetail(authentication, taskId);
    }

    @PutMapping("/tasks/{taskId}")
    public Map<String, Object> updateTask(Authentication authentication, @PathVariable Long taskId, @RequestBody Map<String, Object> payload) {
        return service.updateTeamTask(authentication, taskId, payload);
    }

    @DeleteMapping("/tasks/{taskId}")
    public Map<String, Object> deleteTask(Authentication authentication, @PathVariable Long taskId) {
        return service.deleteTeamTask(authentication, taskId);
    }

    @PatchMapping("/tasks/{taskId}/archive")
    public Map<String, Object> archiveTask(Authentication authentication, @PathVariable Long taskId) {
        return service.archiveTeamTask(authentication, taskId);
    }

    @PutMapping("/tasks/bulk-update")
    public Map<String, Object> bulkUpdateTasks(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.bulkUpdateTeamTasks(authentication, payload);
    }

    @GetMapping("/calendar")
    public Map<String, Object> calendar(Authentication authentication, @RequestParam Map<String, Object> filters, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.listTeamTasks(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), filters));
    }

    @GetMapping("/activity")
    public Map<String, Object> activity(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.teamActivity(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader)));
    }

    @GetMapping("/notifications")
    public Map<String, Object> notifications(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("rows", service.teamNotifications(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader)));
    }

    @GetMapping("/notifications/unread-count")
    public Map<String, Object> unreadCount(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.notificationUnreadCount(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/notifications/preferences")
    public Map<String, Object> notificationPreferences(Authentication authentication) {
        service.requireAuthenticated(authentication);
        return Map.of(
                "preferences",
                Map.of(
                        "in_app", true,
                        "chat", true,
                        "approvals", true,
                        "tasks", true,
                        "clients", true,
                        "checklist", true,
                        "mentions", true,
                        "daily_summary", false,
                        "email_digest", false
                )
        );
    }

    @PutMapping("/notifications/preferences")
    public Map<String, Object> updateNotificationPreferences(Authentication authentication, @RequestBody Map<String, Object> payload) {
        service.requireAuthenticated(authentication);
        return Map.of("preferences", payload);
    }

    @PatchMapping("/notifications/mark-all-read")
    public Map<String, Object> markAllRead(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.markAllNotificationsRead(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/settings")
    public Map<String, Object> settings(Authentication authentication) {
        return service.teamSettings(authentication);
    }

    @PatchMapping("/settings")
    public Map<String, Object> updateSettings(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.updateTeamSettings(authentication, payload);
    }

    @GetMapping("/analytics")
    public Map<String, Object> analytics(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.teamAnalytics(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/analytics/export/csv")
    public ResponseEntity<byte[]> analyticsCsv(Authentication authentication, @RequestParam(required = false) String table, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return attachmentService.analyticsCsv(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), table);
    }

    @GetMapping("/chat/unread-count")
    public Map<String, Object> chatUnreadCount(Authentication authentication) {
        service.requireAuthenticated(authentication);
        return Map.of("count", 0);
    }

    @GetMapping({"/chat/mentionables", "/chat/mentionables/all", "/checklist/categories"})
    public Map<String, Object> emptySupportRows(Authentication authentication) {
        return service.emptyRows(authentication);
    }

    @PostMapping("/checklist/categories")
    public Map<String, Object> saveChecklistCategories(Authentication authentication) {
        return service.emptyRows(authentication);
    }

    @GetMapping("/checklist/settings")
    public Map<String, Object> checklistSettings(Authentication authentication) {
        service.requireAuthenticated(authentication);
        return Map.of("settings", Map.of("enabled", true));
    }

    @PutMapping("/checklist/settings")
    public Map<String, Object> updateChecklistSettings(Authentication authentication, @RequestBody Map<String, Object> payload) {
        service.requireAuthenticated(authentication);
        return Map.of("settings", payload);
    }

    @GetMapping("/checklist/export/csv")
    public ResponseEntity<byte[]> checklistCsv(Authentication authentication) {
        return attachmentService.checklistCsv(authentication);
    }

    @GetMapping("/checklist/export/pdf")
    public ResponseEntity<byte[]> checklistPdf(Authentication authentication) {
        return attachmentService.checklistPdf(authentication);
    }

    @PostMapping(value = "/attachments/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> uploadAttachment(
            Authentication authentication,
            @RequestParam("entity_type") String entityType,
            @RequestParam("entity_id") Long entityId,
            @RequestParam(required = false) String description,
            @RequestParam("files") MultipartFile[] files,
            @RequestParam(name = "workspace_id", required = false) Long workspaceId,
            @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader,
            @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(attachmentService.upload(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityType, entityId, description, files));
    }

    @GetMapping("/attachments/by-entity")
    public Map<String, Object> attachmentsByEntity(Authentication authentication, @RequestParam("entity_type") String entityType, @RequestParam("entity_id") Long entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return attachmentService.listByEntity(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityType, entityId);
    }

    @GetMapping("/attachments/{attachmentId}/download")
    public ResponseEntity<Resource> downloadAttachment(Authentication authentication, @PathVariable Long attachmentId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return attachmentService.download(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), attachmentId);
    }

    @DeleteMapping("/attachments/{attachmentId}")
    public Map<String, Object> deleteAttachment(Authentication authentication, @PathVariable Long attachmentId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return attachmentService.delete(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), attachmentId);
    }

    @PostMapping("/saved-views")
    public ResponseEntity<Map<String, Object>> createSavedView(Authentication authentication, @RequestBody Map<String, Object> payload) {
        service.requireAuthenticated(authentication);
        return ResponseEntity.status(HttpStatus.CREATED).body(payload);
    }

    @PutMapping("/saved-views/{viewId}")
    public Map<String, Object> updateSavedView(Authentication authentication, @PathVariable Long viewId, @RequestBody Map<String, Object> payload) {
        service.requireAuthenticated(authentication);
        return Map.of("view", payload);
    }

    @DeleteMapping("/saved-views/{viewId}")
    public Map<String, Object> deleteSavedView(Authentication authentication, @PathVariable Long viewId) {
        return service.defaultAction(authentication, "Saved view deleted.");
    }

    @PatchMapping("/saved-views/{viewId}/default")
    public Map<String, Object> defaultSavedView(Authentication authentication, @PathVariable Long viewId, @RequestBody Map<String, Object> payload) {
        service.requireAuthenticated(authentication);
        return Map.of("detail", "Saved view updated.", "is_default", payload.getOrDefault("is_default", false));
    }

    @PostMapping("/share-links")
    public ResponseEntity<Map<String, Object>> createShareLink(Authentication authentication, @RequestBody Map<String, Object> payload) {
        service.requireAuthenticated(authentication);
        return ResponseEntity.status(HttpStatus.CREATED).body(payload);
    }

    @PatchMapping("/share-links/{shareLinkId}/revoke")
    public Map<String, Object> revokeShareLink(Authentication authentication, @PathVariable Long shareLinkId) {
        return service.defaultAction(authentication, "Share link revoked.");
    }

    @PatchMapping("/share-links/{shareLinkId}/expiry")
    public Map<String, Object> updateShareLinkExpiry(Authentication authentication, @PathVariable Long shareLinkId, @RequestBody Map<String, Object> payload) {
        service.requireAuthenticated(authentication);
        Map<String, Object> response = new java.util.LinkedHashMap<>();
        response.put("detail", "Share link expiry updated.");
        response.put("expires_at", payload.get("expires_at"));
        return response;
    }

    @GetMapping({"/approvals", "/checklist", "/recurring", "/chat", "/attachments", "/saved-views", "/share-links", "/search", "/search/recent-items"})
    public Map<String, Object> emptyRows(Authentication authentication) {
        return service.emptyRows(authentication);
    }
}
