package com.jnb.edox.platform;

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
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/companies")
public class CompaniesController {

    private final CorePlatformService service;

    public CompaniesController(CorePlatformService service) {
        this.service = service;
    }

    @GetMapping("/license")
    public Map<String, Object> license(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.license(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/groups")
    public List<Map<String, Object>> groups(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listGroups(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @PostMapping("/groups")
    public Map<String, Object> createGroup(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.createGroup(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), payload);
    }

    @PutMapping("/groups/{groupId}")
    public Map<String, Object> updateGroup(Authentication authentication, @PathVariable Long groupId, @RequestBody Map<String, Object> payload) {
        return service.updateGroup(authentication, groupId, payload);
    }

    @DeleteMapping("/groups/{groupId}")
    public Map<String, Object> deleteGroup(Authentication authentication, @PathVariable Long groupId) {
        return service.deleteGroup(authentication, groupId);
    }

    @GetMapping("/hierarchy")
    public Map<String, Object> hierarchy(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.hierarchy(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping({"", "/"})
    public List<Map<String, Object>> companies(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestParam(name = "group_id", required = false) Long groupId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listCompanies(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), groupId);
    }

    @PostMapping({"", "/"})
    public Map<String, Object> createCompany(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.createCompany(authentication, CorePlatformService.workspaceHint(null, licenseHeader, workspaceHeader), payload);
    }

    @GetMapping("/{companyId}")
    public Map<String, Object> company(Authentication authentication, @PathVariable Long companyId) {
        return service.getCompany(authentication, companyId);
    }

    @PutMapping("/{companyId}")
    public Map<String, Object> updateCompany(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return service.updateCompany(authentication, companyId, payload);
    }

    @DeleteMapping("/{companyId}")
    public Map<String, Object> deleteCompany(Authentication authentication, @PathVariable Long companyId) {
        return service.deleteCompany(authentication, companyId);
    }

    @GetMapping("/{companyId}/branches")
    public List<Map<String, Object>> branches(Authentication authentication, @PathVariable Long companyId) {
        return service.listBranches(authentication, companyId);
    }

    @PostMapping("/{companyId}/branches")
    public ResponseEntity<Map<String, Object>> createBranch(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createBranch(authentication, companyId, payload));
    }

    @PutMapping("/{companyId}/branches/{branchId}")
    public Map<String, Object> updateBranch(Authentication authentication, @PathVariable Long companyId, @PathVariable Long branchId, @RequestBody Map<String, Object> payload) {
        return service.updateBranch(authentication, companyId, branchId, payload);
    }

    @DeleteMapping("/{companyId}/branches/{branchId}")
    public Map<String, Object> deleteBranch(Authentication authentication, @PathVariable Long companyId, @PathVariable Long branchId) {
        return service.deleteBranch(authentication, companyId, branchId);
    }

    @GetMapping("/{companyId}/gstins")
    public List<Map<String, Object>> gstins(Authentication authentication, @PathVariable Long companyId) {
        return service.listGstins(authentication, companyId);
    }

    @PostMapping("/{companyId}/gstins")
    public ResponseEntity<Map<String, Object>> createGstin(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createGstin(authentication, companyId, payload));
    }

    @PutMapping("/{companyId}/gstins/{gstinId}")
    public Map<String, Object> updateGstin(Authentication authentication, @PathVariable Long companyId, @PathVariable Long gstinId, @RequestBody Map<String, Object> payload) {
        return service.updateGstin(authentication, companyId, gstinId, payload);
    }

    @DeleteMapping("/{companyId}/gstins/{gstinId}")
    public Map<String, Object> deleteGstin(Authentication authentication, @PathVariable Long companyId, @PathVariable Long gstinId) {
        return service.deleteGstin(authentication, companyId, gstinId);
    }

    @GetMapping("/{companyId}/books")
    public List<Map<String, Object>> books(Authentication authentication, @PathVariable Long companyId) {
        return service.listBooks(authentication, companyId);
    }

    @PostMapping("/{companyId}/books")
    public ResponseEntity<Map<String, Object>> createBook(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createBook(authentication, companyId, payload));
    }

    @PutMapping("/{companyId}/books/{bookId}")
    public Map<String, Object> updateBook(Authentication authentication, @PathVariable Long companyId, @PathVariable Long bookId, @RequestBody Map<String, Object> payload) {
        return service.updateBook(authentication, companyId, bookId, payload);
    }

    @PostMapping("/{companyId}/books/{bookId}/zoho-token")
    public Map<String, Object> zohoToken(Authentication authentication, @PathVariable Long companyId, @PathVariable Long bookId) {
        return service.updateBook(authentication, companyId, bookId, Map.of("zoho_token_status", "not_configured"));
    }

    @DeleteMapping("/{companyId}/books/{bookId}")
    public Map<String, Object> deleteBook(Authentication authentication, @PathVariable Long companyId, @PathVariable Long bookId) {
        return service.deleteBook(authentication, companyId, bookId);
    }

    @GetMapping("/{companyId}/branch-gstin-maps")
    public List<Map<String, Object>> branchGstinMaps(Authentication authentication, @PathVariable Long companyId) {
        return service.branchGstinMaps(authentication, companyId);
    }

    @GetMapping("/{companyId}/branch-book-maps")
    public List<Map<String, Object>> branchBookMaps(Authentication authentication, @PathVariable Long companyId) {
        return service.branchBookMaps(authentication, companyId);
    }

    @PostMapping("/{companyId}/branch-gstin-maps/assign")
    public Map<String, Object> assignBranchGstin(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return service.assignBranchGstin(authentication, companyId, payload);
    }

    @PostMapping("/{companyId}/branch-book-maps/assign")
    public Map<String, Object> assignBranchBook(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return service.assignBranchBook(authentication, companyId, payload);
    }

    @PostMapping("/{companyId}/branch-maps/assign")
    public Map<String, Object> assignBranchMaps(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return service.assignBranchMaps(authentication, companyId, payload);
    }

    @GetMapping("/{companyId}/voucher-type-mapping")
    public Map<String, Object> voucherTypeMapping(Authentication authentication, @PathVariable Long companyId) {
        return service.voucherTypeMapping(authentication, companyId);
    }

    @PutMapping("/{companyId}/voucher-type-mapping")
    public Map<String, Object> updateVoucherTypeMapping(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return service.updateVoucherTypeMapping(authentication, companyId, payload);
    }

    @GetMapping("/{companyId}/ledger-tax-mapping")
    public Map<String, Object> ledgerTaxMapping(Authentication authentication, @PathVariable Long companyId) {
        return service.ledgerTaxMapping(authentication, companyId);
    }

    @PutMapping("/{companyId}/ledger-tax-mapping")
    public Map<String, Object> updateLedgerTaxMapping(Authentication authentication, @PathVariable Long companyId, @RequestBody Map<String, Object> payload) {
        return service.updateLedgerTaxMapping(authentication, companyId, payload);
    }
}
