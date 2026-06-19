package com.jnb.edox.accounting;

import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/reports")
public class ReportsController {

    private final AccountingService service;

    public ReportsController(AccountingService service) {
        this.service = service;
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId) {
        return service.reportsDashboard(companyId);
    }

    @GetMapping("/vouchers")
    public Map<String, Object> vouchers(
            Authentication authentication,
            @RequestParam(name = "company_id", required = false) Long companyId,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "branch_id", required = false) Long branchId,
            @RequestParam(name = "entity_gstin_id", required = false) Long entityGstinId,
            @RequestParam(name = "entity_book_id", required = false) Long entityBookId,
            @RequestParam(name = "date_from", required = false) String dateFrom,
            @RequestParam(name = "date_to", required = false) String dateTo,
            @RequestParam(name = "voucher_type", required = false) String voucherType,
            @RequestParam(name = "search", required = false) String search,
            @RequestParam(name = "page", defaultValue = "1") Integer page,
            @RequestParam(name = "page_size", defaultValue = "50") Integer pageSize
    ) {
        return service.listVouchers(params(
                "company_id", companyId,
                "entity_id", entityId,
                "branch_id", branchId,
                "entity_gstin_id", entityGstinId,
                "entity_book_id", entityBookId,
                "date_from", dateFrom,
                "date_to", dateTo,
                "voucher_type", voucherType,
                "search", search,
                "page", page,
                "page_size", pageSize
        ));
    }

    @GetMapping("/vouchers/{voucherId}")
    public Map<String, Object> voucher(Authentication authentication, @PathVariable Long voucherId) {
        return service.getVoucher(voucherId);
    }

    @GetMapping("/registers")
    public Map<String, Object> registers(
            Authentication authentication,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "register_type", defaultValue = "sale") String registerType,
            @RequestParam(name = "branch_id", required = false) Long branchId,
            @RequestParam(name = "entity_gstin_id", required = false) Long entityGstinId,
            @RequestParam(name = "entity_book_id", required = false) Long entityBookId,
            @RequestParam(name = "date_from", required = false) String dateFrom,
            @RequestParam(name = "date_to", required = false) String dateTo,
            @RequestParam(name = "search", required = false) String search,
            @RequestParam(name = "page", defaultValue = "1") Integer page,
            @RequestParam(name = "page_size", defaultValue = "100") Integer pageSize
    ) {
        return service.registers(params(
                "company_id", companyId,
                "register_type", registerType,
                "branch_id", branchId,
                "entity_gstin_id", entityGstinId,
                "entity_book_id", entityBookId,
                "date_from", dateFrom,
                "date_to", dateTo,
                "search", search,
                "page", page,
                "page_size", pageSize
        ));
    }

    @GetMapping("/ledgers")
    public Map<String, Object> ledgers(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "search", required = false) String search, @RequestParam(name = "page", defaultValue = "1") Integer page, @RequestParam(name = "page_size", defaultValue = "50") Integer pageSize) {
        return service.listLedgers(companyId, search, page, pageSize);
    }

    @GetMapping("/ledger-movement")
    public Map<String, Object> ledgerMovement(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "ledger_name", required = false) String ledgerName) {
        return service.ledgerMovement(companyId, ledgerName);
    }

    @GetMapping("/book-data")
    public Map<String, Object> bookData(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId) {
        return service.bookData(companyId);
    }

    @GetMapping({
            "/gst-compliance",
            "/tds-compliance",
            "/stock-items",
            "/stock-reconciliation",
            "/stock-reconciliation/drilldown",
            "/stock-valuation",
            "/stock-valuation/explain",
            "/stock-valuation-adjusted",
            "/stock-valuation-adjusted-godown",
            "/stock-valuation-adjusted/explain",
            "/stock-valuation-adjusted/unallocated-value-only",
            "/stock-valuation-adjusted/candidates",
            "/stock-valuation-adjusted/tags",
            "/metalco-adj-stock-valuation",
            "/metalco-adj-stock-valuation/details-download",
            "/metalco-adj-stock-valuation/explain",
            "/metalco-adj-stock-valuation/unallocated-value-only",
            "/metalco-adj-stock-valuation/candidates",
            "/metalco-adj-stock-valuation/tags",
            "/voucher-wise-stock-movement",
            "/raw-xml"
    })
    public Map<String, Object> reportShell(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestParam Map<String, Object> filters) {
        return service.reportShell(request.getRequestURI().replace("/api/reports/", ""), filters);
    }

    @GetMapping("/raw-xml/{rawId}")
    public Map<String, Object> rawXml(Authentication authentication, @PathVariable Long rawId) {
        return service.reportShell("raw-xml/" + rawId, Map.of("raw_id", rawId));
    }

    @PostMapping({
            "/stock-valuation-adjusted/auto-tag",
            "/stock-valuation-adjusted/adj-tally-tag",
            "/stock-valuation-adjusted/rebuild-tag-links",
            "/stock-valuation-adjusted/tags",
            "/stock-valuation-adjusted/ignore-source",
            "/metalco-adj-stock-valuation/auto-tag",
            "/metalco-adj-stock-valuation/adj-tally-tag",
            "/metalco-adj-stock-valuation/rebuild-tag-links",
            "/metalco-adj-stock-valuation/tags",
            "/metalco-adj-stock-valuation/ignore-source",
            "/stock-cache/rebuild"
    })
    public Map<String, Object> reportPostShell(Authentication authentication, jakarta.servlet.http.HttpServletRequest request, @RequestBody(required = false) Map<String, Object> payload) {
        return service.reportShell(request.getRequestURI().replace("/api/reports/", ""), payload == null ? Map.of() : payload);
    }

    @PutMapping({"/stock-valuation-adjusted/tags/{allocationId}", "/metalco-adj-stock-valuation/tags/{allocationId}"})
    public Map<String, Object> reportPutShell(Authentication authentication, @PathVariable Long allocationId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.reportShell("tags/" + allocationId, payload == null ? Map.of() : payload);
    }

    @DeleteMapping({"/stock-valuation-adjusted/tags/{allocationId}", "/metalco-adj-stock-valuation/tags/{allocationId}"})
    public ResponseEntity<Void> reportDeleteShell(Authentication authentication, @PathVariable Long allocationId) {
        return ResponseEntity.noContent().build();
    }

    private Map<String, Object> params(Object... pairs) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i + 1 < pairs.length; i += 2) {
            out.put(String.valueOf(pairs[i]), pairs[i + 1]);
        }
        return out;
    }
}
