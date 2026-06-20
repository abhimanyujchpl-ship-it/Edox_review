package com.jnb.edox.accounting;

import com.jnb.edox.files.ReportExportService;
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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

@RestController
public class FinanceReportingController {

    private final AccountingService service;
    private final ReportExportService reportExportService;

    public FinanceReportingController(AccountingService service, ReportExportService reportExportService) {
        this.service = service;
        this.reportExportService = reportExportService;
    }

    @GetMapping("/api/trial-balance/list")
    public List<Map<String, Object>> trialBalances(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId) {
        return service.financeRows("trial_balances", companyId, 200);
    }

    @PostMapping("/api/trial-balance/generate")
    public ResponseEntity<Map<String, Object>> generateTrialBalance(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        Map<String, Object> body = service.financeShell("trial-balance/generate", payload == null ? Map.of() : payload);
        if (payload != null && payload.containsKey("financial_basis")) {
            body.put("financial_basis", payload.get("financial_basis"));
        }
        body.putIfAbsent("trial_balance_id", 0);
        return ResponseEntity.ok(body);
    }

    @GetMapping("/api/trial-balance/{tbId}")
    public Map<String, Object> trialBalance(Authentication authentication, @PathVariable Long tbId) {
        return service.financeShell("trial-balance/" + tbId, Map.of("id", tbId));
    }

    @PutMapping("/api/trial-balance/{tbId}/status")
    public Map<String, Object> updateTrialBalanceStatus(Authentication authentication, @PathVariable Long tbId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell("trial-balance/" + tbId + "/status", payload == null ? Map.of() : payload);
    }

    @DeleteMapping("/api/trial-balance/{tbId}")
    public ResponseEntity<Void> deleteTrialBalance(Authentication authentication, @PathVariable Long tbId) {
        service.deleteRow("trial_balances", tbId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/api/trial-balance/{tbId}/versions")
    public List<Map<String, Object>> trialBalanceVersions(Authentication authentication, @PathVariable Long tbId) {
        return service.tableRows("tb_versions", "trial_balance_id", tbId);
    }

    @PostMapping("/api/trial-balance/period-locks")
    public ResponseEntity<Map<String, Object>> lockPeriod(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell("trial-balance/period-locks", payload == null ? Map.of() : payload));
    }

    @PutMapping("/api/trial-balance/period-locks/{lockId}/unlock")
    public Map<String, Object> unlockPeriod(Authentication authentication, @PathVariable Long lockId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell("trial-balance/period-locks/" + lockId + "/unlock", payload == null ? Map.of() : payload);
    }

    @GetMapping("/api/trial-balance/period-locks/list")
    public List<Map<String, Object>> periodLocks(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId) {
        return service.financeRows("period_locks", companyId, 200);
    }

    @GetMapping("/api/financials/periods")
    public List<Map<String, Object>> financialPeriods(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId) {
        return service.financeRows("financial_periods", companyId, 200);
    }

    @PostMapping("/api/financials/periods")
    public ResponseEntity<Map<String, Object>> createFinancialPeriod(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell("financials/periods", payload == null ? Map.of() : payload));
    }

    @PutMapping("/api/financials/periods/{periodId}")
    public Map<String, Object> updateFinancialPeriod(Authentication authentication, @PathVariable Long periodId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell("financials/periods/" + periodId, payload == null ? Map.of() : payload);
    }

    @PutMapping("/api/financials/periods/{periodId}/status")
    public Map<String, Object> updateFinancialPeriodStatus(Authentication authentication, @PathVariable Long periodId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell("financials/periods/" + periodId + "/status", payload == null ? Map.of() : payload);
    }

    @DeleteMapping("/api/financials/periods/{periodId}")
    public ResponseEntity<Void> deleteFinancialPeriod(Authentication authentication, @PathVariable Long periodId) {
        service.deleteRow("financial_periods", periodId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping({
            "/api/financials/line-items",
            "/api/financials/notes",
            "/api/financials/annexures",
            "/api/financials/group-mapping",
            "/api/financials/note-row-catalog",
            "/api/financials/ledger-mapping",
            "/api/financials/statement-config",
            "/api/financials/periods/{periodId}/notes-validation",
            "/api/financials/periods/{periodId}/preview",
            "/api/financials/periods/{periodId}/monthly"
    })
    public Object financialGet(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestParam Map<String, Object> filters, @PathVariable(required = false) Long periodId) {
        String key = request.getRequestURI().replace("/api/", "");
        if (List.of(
                "financials/line-items",
                "financials/notes",
                "financials/annexures",
                "financials/group-mapping",
                "financials/note-row-catalog",
                "financials/ledger-mapping",
                "financials/periods/" + periodId + "/notes-validation",
                "financials/periods/" + periodId + "/monthly"
        ).contains(key)) {
            return List.of();
        }
        if ("financials/statement-config".equals(key)) {
            return Map.of(
                    "standard", filters.getOrDefault("standard", "schedule_iii"),
                    "statements", List.of(),
                    "sections", List.of()
            );
        }
        return service.financeShell(key, filters);
    }

    @PostMapping({
            "/api/financials/line-items",
            "/api/financials/notes",
            "/api/financials/annexures",
            "/api/financials/periods/{periodId}/compute",
            "/api/financials/periods/{periodId}/seed"
    })
    public ResponseEntity<Map<String, Object>> financialPost(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestBody(required = false) Map<String, Object> payload, @PathVariable(required = false) Long periodId) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell(request.getRequestURI().replace("/api/", ""), payload == null ? Map.of() : payload));
    }

    @PutMapping({
            "/api/financials/line-items/{itemId}",
            "/api/financials/line-items-bulk",
            "/api/financials/notes/{noteId}",
            "/api/financials/annexures/{annId}",
            "/api/financials/ledger-mapping/{ledgerId}",
            "/api/financials/ledger-mapping-bulk"
    })
    public Map<String, Object> financialPut(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell(request.getRequestURI().replace("/api/", ""), payload == null ? Map.of() : payload);
    }

    @DeleteMapping({"/api/financials/line-items/{itemId}", "/api/financials/notes/{noteId}", "/api/financials/annexures/{annId}"})
    public ResponseEntity<Void> financialDelete(Authentication authentication) {
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/api/financials/ledger-mapping/xlsx")
    public ResponseEntity<byte[]> ledgerMappingXlsx(Authentication authentication) {
        return reportExportService.csv("ledger-mapping.csv", List.of());
    }

    @PostMapping("/api/financials/ledger-mapping/xlsx-import")
    public ResponseEntity<Map<String, Object>> ledgerMappingImport(Authentication authentication, @RequestParam(name = "file", required = false) MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("success", true, "imported", 0, "file_name", file == null ? null : file.getOriginalFilename()));
    }

    @GetMapping("/api/adjustments/list")
    public List<Map<String, Object>> adjustments(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId) {
        return service.financeRows("adjustment_entries", companyId, 200);
    }

    @PostMapping({"/api/adjustments/create", "/api/adjustments/import"})
    public ResponseEntity<Map<String, Object>> adjustmentPost(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "file", required = false) MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell(request.getRequestURI().replace("/api/", ""), payload == null ? Map.of() : payload));
    }

    @GetMapping({"/api/adjustments/{adjustmentId}", "/api/adjustments/{adjustmentId}/logs", "/api/adjustments/impact/summary"})
    public Map<String, Object> adjustmentGet(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @PathVariable(required = false) Long adjustmentId) {
        return service.financeShell(request.getRequestURI().replace("/api/", ""), Map.of());
    }

    @PutMapping({"/api/adjustments/{adjustmentId}", "/api/adjustments/{adjustmentId}/post", "/api/adjustments/{adjustmentId}/reverse"})
    public Map<String, Object> adjustmentPut(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell(request.getRequestURI().replace("/api/", ""), payload == null ? Map.of() : payload);
    }

    @DeleteMapping("/api/adjustments/{adjustmentId}")
    public ResponseEntity<Void> adjustmentDelete(Authentication authentication, @PathVariable Long adjustmentId) {
        return ResponseEntity.noContent().build();
    }

    @GetMapping({
            "/api/analytics/kpis",
            "/api/analytics/variance",
            "/api/analytics/trends",
            "/api/analytics/insights",
            "/api/books-review/exceptions",
            "/api/books-review/audit",
            "/api/books-review/ratios",
            "/api/books-review/working-capital",
            "/api/books-review/variance",
            "/api/books-review/expense-control",
            "/api/books-review/ledger-intel",
            "/api/books-review/party-analytics",
            "/api/books-review/gst-tds",
            "/api/books-review/commentary",
            "/api/disclosures/checklists",
            "/api/disclosures/checklists/{checklistId}",
            "/api/disclosures/summary",
            "/api/cost-centres/masters",
            "/api/cost-centres/categories",
            "/api/cost-centres/voucher/{voucherId}",
            "/api/cost-centres/allocations",
            "/api/cost-centres/summary",
            "/api/cost-centres/reconciliation",
            "/api/cost-centres/completeness",
            "/api/search/global",
            "/api/search/suggestions",
            "/api/schedules/generate",
            "/api/schedules/fixed-assets",
            "/api/schedules/depreciation",
            "/api/schedules/borrowings",
            "/api/schedules/investments",
            "/api/schedules/provisions",
            "/api/schedules/ageing",
            "/api/schedules/msme",
            "/api/schedules/related-party",
            "/api/validation/run",
            "/api/validation/dashboard",
            "/api/export/formats",
            "/api/export/trial-balance/excel",
            "/api/export/financials/excel",
            "/api/export/schedules/excel",
            "/api/export/validation/excel"
    })
    public Object financeGetShell(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestParam Map<String, Object> filters) {
        String key = request.getRequestURI().replace("/api/", "");
        if (key.startsWith("export/")) {
            return reportExportService.csv(key.replace("/", "-") + ".csv", List.of());
        }
        if ("disclosures/checklists".equals(key)) {
            return List.of();
        }
        if ("disclosures/summary".equals(key)) {
            return Map.of(
                    "total_items", 0,
                    "completed_items", 0,
                    "pending_items", 0,
                    "overall_progress", 0
            );
        }
        if ("schedules/generate".equals(key)) {
            return Map.of();
        }
        return service.financeShell(key, filters);
    }

    @PostMapping({
            "/api/disclosures/checklists",
            "/api/documents/upload"
    })
    public ResponseEntity<Map<String, Object>> financePostShell(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "file", required = false) MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell(request.getRequestURI().replace("/api/", ""), payload == null ? Map.of() : payload));
    }

    @PutMapping({"/api/disclosures/items/{itemId}", "/api/disclosures/items/{itemId}/bulk-update"})
    public Map<String, Object> financePutShell(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell(request.getRequestURI().replace("/api/", ""), payload == null ? Map.of() : payload);
    }

    @DeleteMapping("/api/disclosures/checklists/{checklistId}")
    public ResponseEntity<Void> disclosureDelete(Authentication authentication, @PathVariable Long checklistId) {
        return ResponseEntity.noContent().build();
    }
}
