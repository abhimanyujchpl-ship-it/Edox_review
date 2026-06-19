package com.jnb.edox.accounting;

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
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/books-closure")
public class BooksClosureController {

    private final AccountingService service;

    public BooksClosureController(AccountingService service) {
        this.service = service;
    }

    @GetMapping("/master-types")
    public List<Map<String, Object>> masterTypes(Authentication authentication) {
        return service.masterTypes();
    }

    @PostMapping("/periods/ensure")
    public ResponseEntity<Map<String, Object>> ensurePeriod(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.ensureBooksClosurePeriod(authentication, payload));
    }

    @GetMapping("/periods")
    public List<Map<String, Object>> periods(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "entity_book_id", required = false) Long entityBookId) {
        return service.booksClosurePeriods(companyId, entityBookId);
    }

    @GetMapping("/summary")
    public Map<String, Object> summary(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "entity_book_id", required = false) Long entityBookId, @RequestParam(name = "year", required = false) Integer year, @RequestParam(name = "month", required = false) Integer month) {
        return service.booksClosureSummary(companyId, entityBookId, year, month);
    }

    @GetMapping("/reports/{reportKey}")
    public Map<String, Object> report(Authentication authentication, @PathVariable String reportKey, @RequestParam Map<String, Object> filters) {
        return service.financeShell("books-closure/" + reportKey, filters);
    }

    @PatchMapping("/periods/{periodId}")
    public Map<String, Object> updatePeriod(Authentication authentication, @PathVariable Long periodId, @RequestBody Map<String, Object> payload) {
        return service.updateBooksClosurePeriod(periodId, payload);
    }

    @PostMapping("/periods/{periodId}/close")
    public Map<String, Object> closePeriod(Authentication authentication, @PathVariable Long periodId) {
        return service.closeBooksClosurePeriod(authentication, periodId);
    }

    @PostMapping("/quarters/close")
    public Map<String, Object> closeQuarter(Authentication authentication, @RequestParam Map<String, Object> filters) {
        return service.financeShell("books-closure/quarters/close", filters);
    }

    @GetMapping("/periods/{periodId}/tasks")
    public List<Map<String, Object>> tasks(Authentication authentication, @PathVariable Long periodId) {
        return service.tableRows("books_closure_tasks", "closure_period_id", periodId);
    }

    @PatchMapping("/tasks/{taskId}")
    public Map<String, Object> updateTask(Authentication authentication, @PathVariable Long taskId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell("books-closure/tasks/" + taskId, payload == null ? Map.of() : payload);
    }

    @GetMapping("/masters")
    public List<Map<String, Object>> masters(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "entity_book_id", required = false) Long entityBookId) {
        return service.listBooksClosureMasters(companyId, entityBookId);
    }

    @PostMapping("/masters")
    public ResponseEntity<Map<String, Object>> createMaster(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createBooksClosureMaster(authentication, payload));
    }

    @PutMapping("/masters/{masterId}")
    public Map<String, Object> updateMaster(Authentication authentication, @PathVariable Long masterId, @RequestBody Map<String, Object> payload) {
        return service.updateBooksClosureMaster(masterId, payload);
    }

    @DeleteMapping("/masters/{masterId}")
    public ResponseEntity<Void> deleteMaster(Authentication authentication, @PathVariable Long masterId) {
        service.deleteRow("books_closure_masters", masterId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/ledger-options")
    public List<Map<String, Object>> ledgerOptions(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "bank_only", defaultValue = "false") boolean bankOnly) {
        return service.ledgerOptions(companyId, bankOnly);
    }

    @GetMapping("/bank-accounts")
    public List<Map<String, Object>> bankAccounts(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "entity_book_id", required = false) Long entityBookId) {
        return service.bankAccounts(companyId, entityBookId);
    }

    @PostMapping("/bank-accounts")
    public ResponseEntity<Map<String, Object>> createBankAccount(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createBankAccount(authentication, payload));
    }

    @PutMapping("/bank-accounts/{accountId}")
    public Map<String, Object> updateBankAccount(Authentication authentication, @PathVariable Long accountId, @RequestBody Map<String, Object> payload) {
        return service.financeShell("books-closure/bank-accounts/" + accountId, payload);
    }

    @PostMapping("/bank-statements/upload")
    public ResponseEntity<Map<String, Object>> uploadBankStatement(Authentication authentication, @RequestParam(name = "file", required = false) MultipartFile file, @RequestParam Map<String, Object> fields) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell("books-closure/bank-statements/upload", fields));
    }

    @GetMapping("/bank-statements")
    public List<Map<String, Object>> bankStatements(Authentication authentication, @RequestParam(name = "company_id", required = false) Long companyId, @RequestParam(name = "entity_book_id", required = false) Long entityBookId) {
        return service.bankStatements(companyId, entityBookId);
    }

    @GetMapping("/bank-statements/{statementId}/lines")
    public List<Map<String, Object>> statementLines(Authentication authentication, @PathVariable Long statementId) {
        return service.tableRows("books_closure_bank_statement_lines", "statement_id", statementId);
    }

    @GetMapping("/bank-statements/{statementId}/candidate-vouchers")
    public Map<String, Object> candidateVouchers(Authentication authentication, @PathVariable Long statementId) {
        return service.financeShell("books-closure/bank-statements/" + statementId + "/candidate-vouchers", Map.of());
    }

    @PostMapping("/bank-statements/{statementId}/auto-match")
    public Map<String, Object> autoMatch(Authentication authentication, @PathVariable Long statementId) {
        return service.financeShell("books-closure/bank-statements/" + statementId + "/auto-match", Map.of());
    }

    @PostMapping("/brs-matches")
    public ResponseEntity<Map<String, Object>> createBrsMatch(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell("books-closure/brs-matches", payload == null ? Map.of() : payload));
    }

    @PatchMapping("/brs-matches/{matchId}")
    public Map<String, Object> updateBrsMatch(Authentication authentication, @PathVariable Long matchId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.financeShell("books-closure/brs-matches/" + matchId, payload == null ? Map.of() : payload);
    }

    @GetMapping("/tasks/{taskId}/evidence")
    public List<Map<String, Object>> evidence(Authentication authentication, @PathVariable Long taskId) {
        return service.tableRows("books_closure_evidence", "task_id", taskId);
    }

    @PostMapping("/tasks/{taskId}/evidence")
    public ResponseEntity<Map<String, Object>> uploadEvidence(Authentication authentication, @PathVariable Long taskId, @RequestParam(name = "file", required = false) MultipartFile file, @RequestParam Map<String, Object> fields) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell("books-closure/tasks/" + taskId + "/evidence", fields));
    }

    @PostMapping("/tasks/{taskId}/adjustments")
    public ResponseEntity<Map<String, Object>> addAdjustment(Authentication authentication, @PathVariable Long taskId, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.financeShell("books-closure/tasks/" + taskId + "/adjustments", payload == null ? Map.of() : payload));
    }
}
