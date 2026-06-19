package com.jnb.edox.accounting;

import com.jnb.edox.platform.CorePlatformService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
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
@RequestMapping("/api/books")
public class BooksController {

    private final AccountingService service;

    public BooksController(AccountingService service) {
        this.service = service;
    }

    @GetMapping("/sales-invoices")
    public List<Map<String, Object>> salesInvoices(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "entity_book_id", required = false) Long entityBookId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listSalesInvoices(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), companyId, entityBookId);
    }

    @PostMapping("/sales-invoices")
    public ResponseEntity<Map<String, Object>> createSalesInvoice(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createSalesInvoice(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }

    @PutMapping("/sales-invoices/{invoiceId}")
    public Map<String, Object> updateSalesInvoice(Authentication authentication, @PathVariable Long invoiceId, @RequestBody Map<String, Object> payload) {
        return service.updateSalesInvoice(authentication, invoiceId, payload);
    }

    @GetMapping("/credit-notes")
    public List<Map<String, Object>> creditNotes(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "entity_book_id", required = false) Long entityBookId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listCreditNotes(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), companyId, entityBookId);
    }

    @PostMapping("/credit-notes")
    public ResponseEntity<Map<String, Object>> createCreditNote(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createCreditNote(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }
}
