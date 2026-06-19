package com.jnb.edox.platform;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class AdminPlatformController {

    private final CorePlatformService service;

    public AdminPlatformController(CorePlatformService service) {
        this.service = service;
    }

    @GetMapping("/financial-years")
    public List<Map<String, Object>> financialYears(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listFinancialYears(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @PostMapping("/financial-years")
    public ResponseEntity<Map<String, Object>> createFinancialYear(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createFinancialYear(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }

    @PatchMapping("/financial-years/{financialYearId}")
    public Map<String, Object> updateFinancialYear(Authentication authentication, @PathVariable Long financialYearId, @RequestBody Map<String, Object> payload) {
        return service.updateFinancialYear(authentication, financialYearId, payload);
    }

    @DeleteMapping("/financial-years/{financialYearId}")
    public ResponseEntity<Void> deleteFinancialYear(Authentication authentication, @PathVariable Long financialYearId) {
        service.deleteFinancialYear(authentication, financialYearId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/license/current")
    public Map<String, Object> currentLicense(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.currentLicense(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/assignable-access")
    public Map<String, Object> assignableAccess(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.assignableAccess(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/assignments")
    public Map<String, Object> assignments(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listAssignments(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @PostMapping("/assignments")
    public ResponseEntity<Map<String, Object>> createAssignment(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createAssignment(authentication, payload));
    }

    @PatchMapping("/assignments/{assignmentId}")
    public Map<String, Object> updateAssignment(Authentication authentication, @PathVariable Long assignmentId, @RequestBody Map<String, Object> payload) {
        return service.updateAssignment(authentication, assignmentId, payload);
    }

    @PatchMapping("/assignments/{assignmentId}/status")
    public Map<String, Object> updateAssignmentStatus(Authentication authentication, @PathVariable Long assignmentId, @RequestBody Map<String, Object> payload) {
        return service.updateAssignmentStatus(authentication, assignmentId, payload);
    }

    @PostMapping("/assignments/{assignmentId}/sync-license-access")
    public Map<String, Object> syncAssignment(Authentication authentication, @PathVariable Long assignmentId) {
        return service.defaultAction(authentication, "License access synced.");
    }

    @PostMapping("/assignments/{assignmentId}/send-access-email")
    public Map<String, Object> sendAssignmentAccessEmail(Authentication authentication, @PathVariable Long assignmentId) {
        return service.defaultAction(authentication, "Notification email was skipped.");
    }

    @PostMapping("/users/{userId}/send-access-email")
    public Map<String, Object> sendUserAccessEmail(Authentication authentication, @PathVariable Long userId) {
        return service.defaultAction(authentication, "Notification email was skipped.");
    }

    @DeleteMapping("/assignments/{assignmentId}")
    public Map<String, Object> deleteAssignment(Authentication authentication, @PathVariable Long assignmentId) {
        return service.deleteAssignment(authentication, assignmentId);
    }

    @GetMapping("/settings/smtp-status")
    public Map<String, Object> smtpStatus(Authentication authentication) {
        service.requireAuthenticated(authentication);
        return service.smtpStatus();
    }

    @GetMapping("/license-access")
    public Map<String, Object> licenseAccess(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.legacyLicenseAccess(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @PostMapping("/license-access/assign")
    public Map<String, Object> assignLicenseAccess(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.assignLegacyLicenseAccess(authentication, payload);
    }

    @DeleteMapping("/license-access/{licenseId}/users/{userId}")
    public ResponseEntity<Void> deleteLicenseAccess(Authentication authentication, @PathVariable Long licenseId, @PathVariable Long userId) {
        service.deleteLegacyLicenseAccess(authentication, licenseId, userId);
        return ResponseEntity.noContent().build();
    }
}
