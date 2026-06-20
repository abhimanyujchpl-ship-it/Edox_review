package com.jnb.edox.form26as;

import org.springframework.http.HttpStatus;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/compliance_26as")
public class Form26asController {

    private final Form26asService service;

    public Form26asController(Form26asService service) {
        this.service = service;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return service.health();
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(@RequestParam Map<String, String> params) {
        return service.dashboard(params);
    }

    @GetMapping("/clients")
    public List<Map<String, Object>> clients() {
        return service.clients();
    }

    @PostMapping("/clients")
    public ResponseEntity<Map<String, Object>> createClient(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createClient(authentication, payload));
    }

    @PatchMapping("/clients/{clientId}")
    public Map<String, Object> updateClient(Authentication authentication, @PathVariable String clientId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.updateClient(authentication, clientId, payload);
    }

    @GetMapping("/years")
    public List<Map<String, Object>> years() {
        return service.years();
    }

    @PostMapping("/years")
    public ResponseEntity<Map<String, Object>> createYear(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createYear(authentication, payload));
    }

    @GetMapping("/profile/upload-config")
    public Map<String, Object> profileUploadConfig(@RequestParam Map<String, String> params) {
        return service.profileUploadConfig(params);
    }

    @GetMapping("/profile/customers")
    public Map<String, Object> profileCustomers(@RequestParam Map<String, String> params) {
        return service.profileCustomers(params);
    }

    @GetMapping("/data-dock/books/template")
    public ResponseEntity<byte[]> booksTemplate(@RequestParam(defaultValue = "csv") String format) {
        Form26asService.FileResponse file = service.booksTemplate(format);
        return fileResponse(file);
    }

    @PostMapping(value = "/data-dock/books/upload-preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> uploadBooksPreview(
            Authentication authentication,
            @RequestPart(value = "file", required = false) MultipartFile file,
            @RequestParam Map<String, String> params
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.uploadBooksPreview(authentication, file, params));
    }

    @GetMapping("/data-dock/books/preview")
    public Map<String, Object> booksPreview(@RequestParam Map<String, String> params) {
        return service.booksPreview(params);
    }

    @PostMapping("/data-dock/books/save-summary")
    public Map<String, Object> booksSaveSummary(@RequestBody(required = false) Map<String, Object> payload) {
        return service.booksSaveSummary(payload);
    }

    @PostMapping("/data-dock/books/commit-summary")
    public ResponseEntity<Map<String, Object>> commitBooksSummary(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.commitBooksSummary(authentication, payload));
    }

    @PostMapping("/data-dock/books/save")
    public ResponseEntity<Map<String, Object>> saveBooksDraft(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.saveBooksDraft(authentication, payload));
    }

    @GetMapping("/data-dock/books/saved")
    public Map<String, Object> savedBooks(@RequestParam Map<String, String> params) {
        return service.savedBooks(params);
    }

    @PatchMapping("/data-dock/books/saved/{rowId}")
    public Map<String, Object> updateSavedBooksRow(@PathVariable String rowId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.updateSavedBooksRow(rowId, payload);
    }

    @DeleteMapping("/data-dock/books/saved/{rowId}")
    public Map<String, Object> deleteSavedBooksRow(@PathVariable String rowId) {
        return service.deleteSavedBooksRow(rowId);
    }

    @GetMapping("/data-dock/books/export/{exportFormat}")
    public ResponseEntity<byte[]> exportSavedBooks(@PathVariable String exportFormat, @RequestParam Map<String, String> params) {
        Form26asService.FileResponse file = service.exportSavedBooks(exportFormat, params);
        return fileResponse(file);
    }

    @PostMapping(value = "/data-dock/26as/upload-zip", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> uploadForm26asZip(
            Authentication authentication,
            @RequestPart(value = "file", required = false) MultipartFile file,
            @RequestParam Map<String, String> params
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.uploadForm26asZip(authentication, file, params));
    }

    @GetMapping("/data-dock/26as/preview")
    public Map<String, Object> form26asPreview(@RequestParam Map<String, String> params) {
        return service.form26asPreview(params);
    }

    @GetMapping("/data-dock/26as/preview/{importBatchId}")
    public Map<String, Object> form26asPreviewByBatch(@PathVariable String importBatchId) {
        return service.form26asPreviewByBatch(importBatchId);
    }

    @PostMapping("/data-dock/26as/save")
    public ResponseEntity<Map<String, Object>> saveForm26asPreview(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.saveForm26asPreview(authentication, payload));
    }

    @GetMapping("/data-dock/26as/import-batches")
    public List<Map<String, Object>> form26asImportBatches() {
        return service.form26asImportBatches();
    }

    @GetMapping("/data-dock/26as/download/{importBatchId}/excel")
    public ResponseEntity<byte[]> downloadForm26asExcel(Authentication authentication, @PathVariable String importBatchId) {
        Form26asService.FileResponse file = service.downloadForm26asExcel(authentication, importBatchId);
        return fileResponse(file);
    }

    @PostMapping(value = "/data-dock/traces/parse", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Map<String, Object>> parseTracesTdsFile(@RequestPart(value = "file", required = false) MultipartFile file) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.parseTracesTdsFile(file));
    }

    @PostMapping(value = "/data-dock/traces/export/xlsx", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<byte[]> exportTracesTdsFile(@RequestPart(value = "file", required = false) MultipartFile file) {
        Form26asService.FileResponse response = service.exportTracesTdsFile(file);
        return fileResponse(response);
    }

    @GetMapping("/recon-hub/saved-table")
    public Map<String, Object> reconHubSavedTable(@RequestParam Map<String, String> params) {
        return service.reconHubSavedTable(params);
    }

    @PostMapping("/recon-hub/saved-table")
    public ResponseEntity<Map<String, Object>> saveReconHubSavedTable(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.saveReconHubSavedTable(authentication, payload));
    }

    @GetMapping("/credilink/workspace")
    public Map<String, Object> credilinkWorkspace(@RequestParam Map<String, String> params) {
        return service.credilinkWorkspace(params);
    }

    @GetMapping("/credilink/report")
    public Map<String, Object> credilinkReport(@RequestParam Map<String, String> params) {
        return service.credilinkReport(params);
    }

    @GetMapping("/credilink/audit")
    public Map<String, Object> credilinkAudit(@RequestParam Map<String, String> params) {
        return service.credilinkAudit(params);
    }

    @GetMapping("/credilink/export")
    public ResponseEntity<byte[]> exportCredilink(@RequestParam Map<String, String> params) {
        Form26asService.FileResponse response = service.exportCredilink(params);
        return fileResponse(response);
    }

    @PostMapping("/credilink/mappings")
    public ResponseEntity<Map<String, Object>> saveCredilinkMapping(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.saveCredilinkMapping(authentication, payload));
    }

    @DeleteMapping("/credilink/mappings/{mappingId}")
    public Map<String, Object> deleteCredilinkMapping(Authentication authentication, @PathVariable String mappingId) {
        return service.deleteCredilinkMapping(authentication, mappingId);
    }

    @PostMapping("/reconciliation/run")
    public ResponseEntity<Map<String, Object>> runReconciliation(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.runReconciliation(authentication, payload));
    }

    @GetMapping("/reconciliation/runs")
    public List<Map<String, Object>> listReconciliationRuns(@RequestParam Map<String, String> params) {
        return service.listReconciliationRuns(params);
    }

    @GetMapping("/reconciliation/metrics/{runId}")
    public Map<String, Object> reconciliationMetrics(@PathVariable String runId) {
        return service.reconciliationMetrics(runId);
    }

    @GetMapping("/reconciliation/dashboard")
    public Map<String, Object> reconciliationDashboard(@RequestParam Map<String, String> params) {
        return service.reconciliationDashboard(params);
    }

    @GetMapping("/reconciliation/results/{runId}")
    public Map<String, Object> reconciliationResults(@PathVariable String runId) {
        return service.reconciliationResults(runId);
    }

    @GetMapping("/reconciliation/match/{matchId}")
    public Map<String, Object> reconciliationMatch(@PathVariable String matchId) {
        return service.reconciliationMatch(matchId);
    }

    @PatchMapping("/reconciliation/match/{matchId}/confirm")
    public Map<String, Object> confirmReconciliationMatch(Authentication authentication, @PathVariable String matchId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.confirmReconciliationMatch(authentication, matchId, payload);
    }

    @PatchMapping("/reconciliation/match/{matchId}/reject")
    public Map<String, Object> rejectReconciliationMatch(Authentication authentication, @PathVariable String matchId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.rejectReconciliationMatch(authentication, matchId, payload);
    }

    @PostMapping("/reconciliation/manual-match")
    public ResponseEntity<Map<String, Object>> createManualMatch(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createManualMatch(authentication, payload));
    }

    @PostMapping("/reconciliation/manual-unmatch")
    public Map<String, Object> manualUnmatch(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.manualUnmatch(authentication, payload);
    }

    @GetMapping("/gaps")
    public List<Map<String, Object>> listGaps(@RequestParam Map<String, String> params) {
        return service.listGaps(params);
    }

    @PatchMapping("/gaps/{gapId}/review")
    public Map<String, Object> reviewGap(Authentication authentication, @PathVariable String gapId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.reviewGap(authentication, gapId, payload);
    }

    @PatchMapping("/gaps/{gapId}/ignore")
    public Map<String, Object> ignoreGap(Authentication authentication, @PathVariable String gapId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.ignoreGap(authentication, gapId, payload);
    }

    @PatchMapping("/gaps/{gapId}/resolve")
    public Map<String, Object> resolveGap(Authentication authentication, @PathVariable String gapId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.resolveGap(authentication, gapId, payload);
    }

    @PatchMapping("/gaps/{gapId}/assign")
    public Map<String, Object> assignGap(Authentication authentication, @PathVariable String gapId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.assignGap(authentication, gapId, payload);
    }

    @PostMapping("/gaps/{gapId}/comment")
    public Map<String, Object> commentGap(Authentication authentication, @PathVariable String gapId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.commentGap(authentication, gapId, payload);
    }

    @PatchMapping("/gaps/bulk")
    public Map<String, Object> bulkUpdateGaps(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.bulkUpdateGaps(authentication, payload);
    }

    @PostMapping("/gaps/export")
    public ResponseEntity<byte[]> exportGaps(@RequestBody(required = false) Map<String, Object> payload) {
        Form26asService.FileResponse response = service.exportGaps(payload);
        return fileResponse(response);
    }

    @GetMapping("/portal/form26as/statuses")
    public Map<String, Object> portalForm26asStatuses() {
        return service.portalForm26asStatuses();
    }

    @GetMapping("/portal/form26as/history")
    public Map<String, Object> portalForm26asHistory() {
        return service.portalForm26asHistory();
    }

    @GetMapping("/portal/form26as/preview")
    public Map<String, Object> portalForm26asPreview(@RequestParam Map<String, String> params) {
        return service.portalForm26asPreview(params);
    }

    @PostMapping("/portal/form26as/sync/start")
    public ResponseEntity<Map<String, Object>> startPortalForm26asSync(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.startPortalForm26asSync(authentication, payload));
    }

    @PostMapping("/portal/form26as/sync/{sessionId}/step")
    public Map<String, Object> progressPortalForm26asSync(Authentication authentication, @PathVariable String sessionId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.progressPortalForm26asSync(authentication, sessionId, payload);
    }

    @PostMapping(value = "/portal/form26as/upload/{sessionId}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> uploadPortalForm26asFallback(
            Authentication authentication,
            @PathVariable String sessionId,
            @RequestPart(value = "file", required = false) MultipartFile file,
            @RequestParam(value = "source_type", defaultValue = "Manual Upload") String sourceType
    ) {
        return service.uploadPortalForm26asFallback(authentication, sessionId, file, sourceType);
    }

    @PostMapping("/portal/form26as/save")
    public Map<String, Object> savePortalForm26asBatch(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.savePortalForm26asBatch(authentication, payload);
    }

    @GetMapping("/portal/form26as/download/{syncBatchId}/{formatValue}")
    public ResponseEntity<byte[]> downloadPortalForm26asBatch(@PathVariable String syncBatchId, @PathVariable String formatValue) {
        Form26asService.FileResponse response = service.downloadPortalForm26asBatch(syncBatchId, formatValue);
        return fileResponse(response);
    }

    @GetMapping("/portal/form26as/source-file/{syncBatchId}")
    public Map<String, Object> portalForm26asSourceFile(@PathVariable String syncBatchId) {
        return service.portalForm26asSourceFile(syncBatchId);
    }

    @PostMapping("/portal/form26as/retry/{sessionId}")
    public Map<String, Object> retryPortalForm26asSync(Authentication authentication, @PathVariable String sessionId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.retryPortalForm26asSync(authentication, sessionId, payload);
    }

    @DeleteMapping("/portal/form26as/credentials/{sessionId}")
    public Map<String, Object> deletePortalForm26asCredentials(Authentication authentication, @PathVariable String sessionId) {
        return service.deletePortalForm26asCredentials(authentication, sessionId);
    }

    @PostMapping("/portal/form26as/automation/start")
    public ResponseEntity<Map<String, Object>> startPortalForm26asAutomation(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.startPortalForm26asAutomation(authentication, payload));
    }

    @GetMapping("/portal/form26as/automation/{runId}/status")
    public Map<String, Object> portalForm26asAutomationStatus(@PathVariable String runId) {
        return service.portalForm26asAutomationStatus(runId);
    }

    @PostMapping("/portal/form26as/automation/{runId}/otp")
    public Map<String, Object> submitPortalForm26asAutomationOtp(Authentication authentication, @PathVariable String runId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.submitPortalForm26asAutomationOtp(authentication, runId, payload);
    }

    @PostMapping("/portal/form26as/automation/{runId}/captcha")
    public Map<String, Object> submitPortalForm26asAutomationCaptcha(Authentication authentication, @PathVariable String runId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.submitPortalForm26asAutomationCaptcha(authentication, runId, payload);
    }

    @GetMapping("/tds-receivables/chart-of-accounts/saved")
    public Map<String, Object> tdsReceivablesChartOfAccounts(@RequestParam Map<String, String> params) {
        return service.tdsReceivablesChartOfAccounts(params);
    }

    @GetMapping("/tds-receivables/accounted/transactions")
    public Map<String, Object> tdsReceivablesTransactions(@RequestParam Map<String, String> params) {
        return service.tdsReceivablesTransactions(params);
    }

    @GetMapping("/tds-receivables/accounted/deducted")
    public Map<String, Object> tdsReceivablesDeducted(@RequestParam Map<String, String> params) {
        return service.tdsReceivablesDeducted(params);
    }

    @GetMapping("/tds-receivables/accounted/paid")
    public Map<String, Object> tdsReceivablesPaid(@RequestParam Map<String, String> params) {
        return service.tdsReceivablesPaid(params);
    }

    @GetMapping("/tds-receivables/accounted/reconciliation")
    public Map<String, Object> tdsReceivablesReconciliation(@RequestParam Map<String, String> params) {
        return service.tdsReceivablesReconciliation(params);
    }

    @PostMapping("/tds-receivables/accounted/without-expense-tags/save")
    public Map<String, Object> saveTdsReceivablesWithoutExpenseTags(
            Authentication authentication,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        return service.saveTdsReceivablesWithoutExpenseTags(authentication, payload, params);
    }

    @GetMapping("/tds-receivables/accounted/section-maps/saved")
    public Map<String, Object> tdsReceivablesSectionMaps(@RequestParam Map<String, String> params) {
        return service.tdsReceivablesSectionMaps(params);
    }

    @PostMapping("/tds-receivables/accounted/section-maps/save")
    public Map<String, Object> saveTdsReceivablesSectionMaps(
            Authentication authentication,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        return service.saveTdsReceivablesSectionMaps(authentication, payload, params);
    }

    @PostMapping("/tds-receivables/accounted/final-rows/save")
    public Map<String, Object> saveTdsReceivablesFinalRows(
            Authentication authentication,
            @RequestParam Map<String, String> params,
            @RequestBody(required = false) Map<String, Object> payload
    ) {
        return service.saveTdsReceivablesFinalRows(authentication, payload, params);
    }

    @GetMapping("/tds-receivables/accounted/export")
    public ResponseEntity<byte[]> exportTdsReceivables(@RequestParam Map<String, String> params) {
        Form26asService.FileResponse response = service.exportTdsReceivables(params);
        return fileResponse(response);
    }

    private ResponseEntity<byte[]> fileResponse(Form26asService.FileResponse file) {
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(file.contentType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + file.filename() + "\"")
                .body(file.content());
    }
}
