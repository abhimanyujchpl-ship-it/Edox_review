package com.jnb.edox.accounting;

import com.jnb.edox.files.ReportExportService;
import com.jnb.edox.platform.CorePlatformService;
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
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/debtors-followup")
public class DebtorsFollowupController {

    private final AccountingService service;
    private final ReportExportService reportExportService;

    public DebtorsFollowupController(AccountingService service, ReportExportService reportExportService) {
        this.service = service;
        this.reportExportService = reportExportService;
    }

    @GetMapping("/health")
    public Map<String, Object> health(Authentication authentication) {
        return service.debtorsHealth();
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.debtorsDashboard(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/sales-reps")
    public List<Map<String, Object>> salesReps(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_sales_reps");
    }

    @PostMapping("/sales-reps")
    public ResponseEntity<Map<String, Object>> createSalesRep(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_sales_reps", payload));
    }

    @GetMapping("/sales-reps/{id}")
    public Map<String, Object> salesRep(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getDebtorRow(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_sales_reps", id, "Sales rep not found");
    }

    @PatchMapping("/sales-reps/{id}")
    public Map<String, Object> updateSalesRep(Authentication authentication, @PathVariable Long id, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_sales_reps", id, payload);
    }

    @DeleteMapping("/sales-reps/{id}")
    public ResponseEntity<Void> deleteSalesRep(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        service.deleteDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_sales_reps", id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/customers")
    public List<Map<String, Object>> customers(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_customers");
    }

    @PostMapping("/customers")
    public ResponseEntity<Map<String, Object>> createCustomer(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_customers", payload));
    }

    @GetMapping("/customers/{id}")
    public Map<String, Object> customer(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getDebtorRow(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_customers", id, "Customer not found");
    }

    @PatchMapping({"/customers/{id}", "/customers/{id}/contact"})
    public Map<String, Object> updateCustomer(Authentication authentication, @PathVariable Long id, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_customers", id, payload);
    }

    @DeleteMapping("/customers/{id}")
    public ResponseEntity<Void> deleteCustomer(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        service.deleteDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_customers", id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/categories")
    public List<Map<String, Object>> categories(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_followup_categories");
    }

    @PostMapping("/categories")
    public ResponseEntity<Map<String, Object>> createCategory(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_followup_categories", payload));
    }

    @PatchMapping("/categories/{id}")
    public Map<String, Object> updateCategory(Authentication authentication, @PathVariable Long id, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_followup_categories", id, payload);
    }

    @DeleteMapping("/categories/{id}")
    public ResponseEntity<Void> deleteCategory(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        service.deleteDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_followup_categories", id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/aging-buckets")
    public List<Map<String, Object>> agingBuckets(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_aging_buckets");
    }

    @PostMapping("/aging-buckets")
    public ResponseEntity<Map<String, Object>> createAgingBucket(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_aging_buckets", payload));
    }

    @PatchMapping("/aging-buckets/{id}")
    public Map<String, Object> updateAgingBucket(Authentication authentication, @PathVariable Long id, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_aging_buckets", id, payload);
    }

    @DeleteMapping("/aging-buckets/{id}")
    public ResponseEntity<Void> deleteAgingBucket(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        service.deleteDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_aging_buckets", id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/holidays")
    public List<Map<String, Object>> holidays(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_holidays");
    }

    @PostMapping("/holidays")
    public ResponseEntity<Map<String, Object>> createHoliday(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_holidays", payload));
    }

    @PatchMapping("/holidays/{id}")
    public Map<String, Object> updateHoliday(Authentication authentication, @PathVariable Long id, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_holidays", id, payload);
    }

    @DeleteMapping("/holidays/{id}")
    public ResponseEntity<Void> deleteHoliday(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        service.deleteDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_holidays", id);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/exclusion-rules")
    public List<Map<String, Object>> exclusionRules(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_exclusion_rules");
    }

    @PostMapping("/exclusion-rules")
    public ResponseEntity<Map<String, Object>> createExclusionRule(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_exclusion_rules", payload));
    }

    @PatchMapping("/exclusion-rules/{id}")
    public Map<String, Object> updateExclusionRule(Authentication authentication, @PathVariable Long id, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_exclusion_rules", id, payload);
    }

    @DeleteMapping("/exclusion-rules/{id}")
    public ResponseEntity<Void> deleteExclusionRule(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        service.deleteDebtorSimple(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_exclusion_rules", id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/uploads")
    public ResponseEntity<Map<String, Object>> upload(Authentication authentication, @RequestParam(name = "file", required = false) MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("status", "pending_review", "file_name", file == null ? null : file.getOriginalFilename(), "preview", List.of()));
    }

    @GetMapping("/uploads")
    public List<Map<String, Object>> uploads(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_upload_batches");
    }

    @GetMapping("/uploads/{id}")
    public Map<String, Object> upload(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getDebtorRow(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_upload_batches", id, "Upload not found");
    }

    @PostMapping({"/uploads/{id}/accept", "/uploads/{id}/reject"})
    public Map<String, Object> uploadDecision(Authentication authentication, @PathVariable Long id) {
        return Map.of("id", id, "status", "updated");
    }

    @GetMapping("/transactions")
    public List<Map<String, Object>> transactions(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_transactions");
    }

    @GetMapping("/transactions/{id}")
    public Map<String, Object> transaction(Authentication authentication, @PathVariable Long id, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getDebtorRow(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_transactions", id, "Transaction not found");
    }

    @GetMapping("/followup-queue")
    public Map<String, Object> followupQueue(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.debtorsReport(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "followup-queue");
    }

    @PostMapping({"/followup-queue/pin", "/followup-queue/unpin"})
    public Map<String, Object> pin(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return Map.of("detail", "Updated", "payload", payload == null ? Map.of() : payload);
    }

    @GetMapping("/followups/{customerId}")
    public Map<String, Object> followups(Authentication authentication, @PathVariable Long customerId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return Map.of("customer_id", customerId, "items", service.listDebtorTable(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), "debtor_followup_history"));
    }

    @PostMapping({"/followups", "/followups/send-email"})
    public ResponseEntity<Map<String, Object>> saveFollowup(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("detail", "Saved", "payload", payload == null ? Map.of() : payload));
    }

    @PatchMapping("/followups/{id}")
    public Map<String, Object> updateFollowup(Authentication authentication, @PathVariable Long id, @RequestBody(required = false) Map<String, Object> payload) {
        return Map.of("id", id, "payload", payload == null ? Map.of() : payload);
    }

    @GetMapping({"/reports/aging", "/reports/followup-summary", "/reports/daily-followups", "/reports/manual-followups", "/calendar", "/settings"})
    public Map<String, Object> reports(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.debtorsReport(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), request.getRequestURI().replace("/api/debtors-followup/", ""));
    }

    @PatchMapping("/settings")
    public Map<String, Object> updateSettings(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return Map.of("settings", payload == null ? Map.of() : payload);
    }

    @GetMapping("/export/aging")
    public ResponseEntity<byte[]> exportAging(Authentication authentication) {
        return reportExportService.csv("debtors-aging.csv", List.of());
    }

    @GetMapping("/export/daily-followups")
    public ResponseEntity<byte[]> exportDailyFollowups(Authentication authentication) {
        return reportExportService.csv("debtors-daily-followups.csv", List.of());
    }
}
