package com.jnb.edox.masteradmin;

import com.jnb.edox.auth.AuthenticatedUser;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/master-admin")
public class MasterAdminController {

    private final MasterAdminService masterAdminService;

    public MasterAdminController(MasterAdminService masterAdminService) {
        this.masterAdminService = masterAdminService;
    }

    @GetMapping("/dashboard")
    public ResponseEntity<Map<String, Object>> dashboard(Authentication authentication) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.dashboard());
    }

    @GetMapping("/licenses")
    public ResponseEntity<Map<String, Object>> listLicenses(
            Authentication authentication,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(name = "page_size", defaultValue = "200") int pageSize
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.listLicenses(page, pageSize));
    }

    @PostMapping("/licenses")
    public ResponseEntity<Map<String, Object>> createLicense(
            Authentication authentication,
            @RequestBody Map<String, Object> payload
    ) {
        AuthenticatedUser user = masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.status(HttpStatus.CREATED).body(masterAdminService.createLicense(payload, user));
    }

    @PatchMapping("/licenses/{licenseId}")
    public ResponseEntity<Map<String, Object>> updateLicense(
            Authentication authentication,
            @PathVariable long licenseId,
            @RequestBody Map<String, Object> payload
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.updateLicense(licenseId, payload));
    }

    @GetMapping("/users")
    public ResponseEntity<Map<String, Object>> listUsers(
            Authentication authentication,
            @RequestParam(required = false) String search,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(name = "page_size", defaultValue = "200") int pageSize
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.listUsers(search, page, pageSize));
    }

    @PostMapping("/users")
    public ResponseEntity<Map<String, Object>> createUser(
            Authentication authentication,
            @RequestBody Map<String, Object> payload
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.status(HttpStatus.CREATED).body(masterAdminService.createUser(payload));
    }

    @GetMapping("/users/{userId}")
    public ResponseEntity<Map<String, Object>> getUser(
            Authentication authentication,
            @PathVariable long userId
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.getUser(userId));
    }

    @PatchMapping("/users/{userId}")
    public ResponseEntity<Map<String, Object>> updateUser(
            Authentication authentication,
            @PathVariable long userId,
            @RequestBody Map<String, Object> payload
    ) {
        AuthenticatedUser user = masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.updateUser(userId, payload, user));
    }

    @PostMapping("/users/{userId}/role")
    public ResponseEntity<Map<String, Object>> setUserRole(
            Authentication authentication,
            @PathVariable long userId,
            @RequestBody Map<String, Object> payload
    ) {
        AuthenticatedUser user = masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.setUserRole(userId, payload, user));
    }

    @PostMapping("/users/{userId}/status")
    public ResponseEntity<Map<String, Object>> setUserStatus(
            Authentication authentication,
            @PathVariable long userId,
            @RequestBody Map<String, Object> payload
    ) {
        AuthenticatedUser user = masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.setUserStatus(userId, payload, user));
    }

    @DeleteMapping("/users/{userId}")
    public ResponseEntity<Map<String, Object>> deleteUser(
            Authentication authentication,
            @PathVariable long userId
    ) {
        AuthenticatedUser user = masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.deleteUser(userId, user));
    }

    @GetMapping("/modules")
    public ResponseEntity<Map<String, Object>> listModules(Authentication authentication) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.listModules());
    }

    @GetMapping("/permissions")
    public ResponseEntity<Map<String, Object>> listPermissions(
            Authentication authentication,
            @RequestParam(required = false) String module
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.listPermissions(module));
    }

    @GetMapping("/users/{userId}/permissions")
    public ResponseEntity<Map<String, Object>> getUserPermissions(
            Authentication authentication,
            @PathVariable long userId
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.getUserPermissions(userId));
    }

    @PutMapping("/users/{userId}/permissions")
    public ResponseEntity<Map<String, Object>> setUserPermissions(
            Authentication authentication,
            @PathVariable long userId,
            @RequestBody Map<String, Object> payload
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.setUserPermissions(userId, payload));
    }

    @PostMapping("/users/{userId}/permissions")
    public ResponseEntity<Map<String, Object>> addUserPermissions(
            Authentication authentication,
            @PathVariable long userId,
            @RequestBody Map<String, Object> payload
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.addUserPermissions(userId, payload));
    }

    @DeleteMapping("/users/{userId}/permissions")
    public ResponseEntity<Map<String, Object>> removeUserPermissions(
            Authentication authentication,
            @PathVariable long userId,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.removeUserPermissions(userId, payload == null ? Map.of() : payload));
    }

    @GetMapping("/organizations")
    public ResponseEntity<Map<String, Object>> listOrganizations(
            Authentication authentication,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(name = "page_size", defaultValue = "200") int pageSize
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.listOrganizations(page, pageSize));
    }

    @PostMapping("/organizations")
    public ResponseEntity<Map<String, Object>> createOrganization(
            Authentication authentication,
            @RequestBody Map<String, Object> payload
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.status(HttpStatus.CREATED).body(masterAdminService.createOrganization(payload));
    }

    @PostMapping("/organizations/{organizationId}/assign-license")
    public ResponseEntity<Map<String, Object>> assignOrganizationLicense(
            Authentication authentication,
            @PathVariable long organizationId,
            @RequestBody Map<String, Object> payload
    ) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.assignOrganizationLicense(organizationId, payload));
    }

    @GetMapping("/settings")
    public ResponseEntity<Map<String, Object>> settings(Authentication authentication) {
        masterAdminService.requireMasterAdmin(authentication);
        return ResponseEntity.ok(masterAdminService.settings());
    }
}
