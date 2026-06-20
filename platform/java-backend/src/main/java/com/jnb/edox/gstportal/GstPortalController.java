package com.jnb.edox.gstportal;

import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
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
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.Map;

@RestController
@RequestMapping("/api/gst-portal")
public class GstPortalController {

    private final GstPortalService service;

    public GstPortalController(GstPortalService service) {
        this.service = service;
    }

    @GetMapping("/platform/context")
    public Map<String, Object> platformContext(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.platformContext(authentication, params);
    }

    @GetMapping("/platform/entities")
    public Map<String, Object> platformEntities(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.platformEntities(authentication, params);
    }

    @GetMapping("/automation/credentials")
    public Map<String, Object> getCredentials(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.getCredentials(authentication, params);
    }

    @PostMapping("/automation/credentials")
    public Map<String, Object> saveCredentials(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.saveCredentials(authentication, params, body(payload));
    }

    @PostMapping("/session/start-captcha")
    public Map<String, Object> startCaptcha(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.startCaptchaSession(authentication, params, body(payload));
    }

    @PostMapping("/session/refresh-captcha")
    public Map<String, Object> refreshCaptcha(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.refreshCaptchaSession(authentication, body(payload));
    }

    @PostMapping("/session/submit-captcha-and-run")
    public Map<String, Object> submitCaptcha(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.submitCaptchaAndRun(authentication, params, body(payload));
    }

    @PostMapping("/session/cancel")
    public Map<String, Object> cancelSession(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.cancelSession(authentication, body(payload));
    }

    @PostMapping("/notices/start")
    public Map<String, Object> startNotices(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.startNotices(authentication, params, body(payload));
    }

    @PostMapping("/notices/fetch")
    public Map<String, Object> fetchNotices(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.fetchNotices(authentication, params, body(payload));
    }

    @GetMapping("/notices")
    public Map<String, Object> notices(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.listNotices(authentication, params);
    }

    @PostMapping("/notices/submit-captcha")
    public Map<String, Object> submitNoticesCaptcha(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.submitNoticesCaptcha(authentication, body(payload));
    }

    @PostMapping("/notices/focus")
    public Map<String, Object> focusNotices(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.focusNotices(authentication, body(payload));
    }

    @GetMapping("/notices/table")
    public Map<String, Object> noticesTable(Authentication authentication, @RequestParam String sessionId) {
        return service.noticesTable(authentication, sessionId);
    }

    @PostMapping("/notices/view")
    public Map<String, Object> viewNotice(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.viewNotice(authentication, params, body(payload));
    }

    @PostMapping("/notices/download")
    public Map<String, Object> downloadNotice(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.downloadNotice(authentication, params, body(payload));
    }

    @PostMapping("/payments/challan-history/fetch")
    public Map<String, Object> fetchChallanHistory(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.fetchChallanHistory(authentication, params, body(payload));
    }

    @GetMapping("/payments/challan-history/table")
    public Map<String, Object> challanHistoryTable(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.challanHistoryTable(authentication, params);
    }

    @GetMapping("/payments/challan-history/{clientId}/{cpin}/download")
    public ResponseEntity<byte[]> challanHistoryDownload(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable long clientId, @PathVariable String cpin) {
        return file(service.challanHistoryDownload(authentication, params, clientId, cpin));
    }

    @GetMapping("/payments/challan-history/{clientId}/{cpin}")
    public Map<String, Object> challanHistoryRow(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable long clientId, @PathVariable String cpin) {
        return service.challanHistoryRow(authentication, params, clientId, cpin);
    }

    @GetMapping("/payments/challan-history/{clientId}")
    public Map<String, Object> challanHistory(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable long clientId) {
        return service.listChallanHistory(authentication, params, clientId);
    }

    @PostMapping("/automation/fetch")
    public Map<String, Object> automationFetch(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.startAutomation(authentication, params, body(payload));
    }

    @PostMapping(value = "/automation/gstr1-json-upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> gstr1JsonUpload(Authentication authentication, @RequestParam Map<String, String> params, @RequestPart(value = "file", required = false) MultipartFile file) {
        return service.startGstr1JsonUpload(authentication, params, file);
    }

    @PostMapping("/automation/einvoice/fetch")
    public Map<String, Object> einvoiceFetch(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.startEinvoiceFetch(authentication, params, body(payload));
    }

    @GetMapping("/automation/einvoice/runs/{runId}")
    public Map<String, Object> einvoiceRun(Authentication authentication, @PathVariable String runId) {
        return service.automationRun(authentication, runId);
    }

    @GetMapping("/automation/runs/{runId}")
    public Map<String, Object> automationRun(Authentication authentication, @PathVariable String runId) {
        return service.automationRun(authentication, runId);
    }

    @GetMapping("/automation/history")
    public Map<String, Object> automationHistory(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.automationHistory(authentication, params);
    }

    @GetMapping("/automation/version")
    public Map<String, Object> automationVersion(Authentication authentication) {
        return service.automationVersion(authentication);
    }

    @GetMapping("/automation/files")
    public Map<String, Object> automationFiles(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.automationFiles(authentication, params);
    }

    @PostMapping("/automation/files/open")
    public Map<String, Object> automationFileOpen(Authentication authentication, @RequestBody(required = false) Map<String, Object> payload) {
        return service.openAutomationFile(authentication, body(payload));
    }

    @PostMapping("/automation/ledgers/fetch")
    public Map<String, Object> ledgerFetch(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.startLedgerFetch(authentication, params, body(payload));
    }

    @PostMapping("/ledgers/electronic-liability-register/fetch")
    public Map<String, Object> electronicLiabilityRegisterFetch(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.startElectronicLiabilityRegisterFetch(authentication, params, body(payload));
    }

    @GetMapping("/ledgers/electronic-liability-register/runs/{runId}")
    public Map<String, Object> electronicLiabilityRun(Authentication authentication, @PathVariable String runId) {
        return service.automationRun(authentication, runId);
    }

    @GetMapping("/ledgers/electronic-liability-register/runs/{runId}/data")
    public Map<String, Object> electronicLiabilityRunData(Authentication authentication, @PathVariable String runId) {
        return service.ledgerRunData(authentication, runId);
    }

    @GetMapping("/automation/ledgers/runs/{runId}")
    public Map<String, Object> ledgerRun(Authentication authentication, @PathVariable String runId) {
        return service.automationRun(authentication, runId);
    }

    @GetMapping("/automation/ledgers/runs/{runId}/data")
    public Map<String, Object> ledgerRunData(Authentication authentication, @PathVariable String runId) {
        return service.ledgerRunData(authentication, runId);
    }

    @GetMapping("/payments/module/bootstrap")
    public Map<String, Object> paymentBootstrap(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.paymentBootstrap(authentication, params);
    }

    @GetMapping("/payments/module/settings")
    public Map<String, Object> paymentSettings(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.paymentSettings(authentication, params);
    }

    @PutMapping("/payments/module/settings")
    public Map<String, Object> updatePaymentSettings(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.updatePaymentSettings(authentication, params, body(payload));
    }

    @PostMapping("/payments/module/vendors/quick-create")
    public Map<String, Object> quickCreateVendor(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.quickCreateVendor(authentication, params, body(payload));
    }

    @PutMapping("/payments/module/vendors/{vendorId}/ledger")
    public Map<String, Object> updateVendorLedger(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String vendorId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.updateVendorLedger(authentication, params, vendorId, body(payload));
    }

    @DeleteMapping("/payments/module/vendors/{vendorId}")
    public Map<String, Object> deleteVendor(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String vendorId) {
        return service.deleteVendor(authentication, params, vendorId);
    }

    @PostMapping("/payments/module/approval-preview")
    public Map<String, Object> approvalPreview(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.approvalPreview(authentication, params, body(payload));
    }

    @PostMapping(value = "/payments/module/attachments/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> uploadAttachment(
            Authentication authentication,
            @RequestParam Map<String, String> params,
            @RequestPart(value = "file", required = false) MultipartFile file,
            @RequestParam(defaultValue = "") String related_field,
            @RequestParam(defaultValue = "General") String attachment_type,
            @RequestParam(defaultValue = "") String request_id
    ) {
        return service.uploadAttachment(authentication, params, file, related_field, attachment_type, request_id);
    }

    @GetMapping("/payments/module/attachments/{attachmentId}/download")
    public ResponseEntity<byte[]> downloadAttachment(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String attachmentId) {
        return file(service.downloadAttachment(authentication, params, attachmentId));
    }

    @GetMapping("/payments/module/requests")
    public Map<String, Object> listPaymentRequests(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.listPaymentRequests(authentication, params);
    }

    @PostMapping("/payments/module/requests")
    public Map<String, Object> upsertPaymentRequest(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.upsertPaymentRequest(authentication, params, body(payload));
    }

    @GetMapping("/payments/module/requests/{requestId}")
    public Map<String, Object> paymentRequest(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId) {
        return service.paymentRequest(authentication, params, requestId);
    }

    @PostMapping("/payments/module/requests/{requestId}/submit")
    public Map<String, Object> submitPaymentRequest(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.submitPaymentRequest(authentication, params, requestId, body(payload));
    }

    @PostMapping("/payments/module/requests/{requestId}/approval-action")
    public Map<String, Object> paymentRequestApprovalAction(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.paymentRequestApprovalAction(authentication, params, requestId, body(payload));
    }

    @PostMapping("/payments/module/requests/{requestId}/closing-action")
    public Map<String, Object> paymentRequestClosingAction(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.paymentRequestClosingAction(authentication, params, requestId, body(payload));
    }

    @GetMapping("/payments/approvals")
    public Map<String, Object> approvals(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.approvalList(authentication, params);
    }

    @GetMapping("/payments/approvals/{requestId}")
    public Map<String, Object> approvalDetail(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId) {
        return service.approvalDetail(authentication, params, requestId);
    }

    @GetMapping("/payments/approvals/{requestId}/history")
    public Map<String, Object> approvalHistory(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId) {
        return service.approvalHistory(authentication, params, requestId);
    }

    @PostMapping("/payments/approvals/{requestId}/approve")
    public Map<String, Object> approve(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.approvalPathAction(authentication, params, requestId, "approve", body(payload));
    }

    @PostMapping("/payments/approvals/{requestId}/reject")
    public Map<String, Object> reject(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.approvalPathAction(authentication, params, requestId, "reject", body(payload));
    }

    @PostMapping("/payments/approvals/{requestId}/hold")
    public Map<String, Object> hold(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.approvalPathAction(authentication, params, requestId, "hold", body(payload));
    }

    @PostMapping("/payments/approvals/{requestId}/send-back")
    public Map<String, Object> sendBack(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.approvalPathAction(authentication, params, requestId, "send_back", body(payload));
    }

    @GetMapping("/payments/closing")
    public Map<String, Object> closing(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.closingList(authentication, params);
    }

    @GetMapping("/payments/closing/{requestId}")
    public Map<String, Object> closingDetail(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId) {
        return service.closingDetail(authentication, params, requestId);
    }

    @PostMapping("/payments/closing/{requestId}/schedule")
    public Map<String, Object> schedule(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "schedule", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/disburse")
    public Map<String, Object> disburse(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "disburse", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/mark-pending-reconciliation")
    public Map<String, Object> markPendingReconciliation(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "mark_pending_reconciliation", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/reconcile")
    public Map<String, Object> reconcile(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "reconcile", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/close")
    public Map<String, Object> close(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "close", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/defer")
    public Map<String, Object> defer(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "defer", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/push-next-date")
    public Map<String, Object> pushNextDate(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "push_next_date", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/cancel")
    public Map<String, Object> cancelPayment(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingPathAction(authentication, params, requestId, "cancel", body(payload));
    }

    @PostMapping("/payments/closing/{requestId}/send-utr-mail")
    public Map<String, Object> sendUtrMail(Authentication authentication, @RequestParam Map<String, String> params, @PathVariable String requestId, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingSendUtrMail(authentication, params, requestId, body(payload));
    }

    @PostMapping("/payments/closing/send-bulk-utr-mail")
    public Map<String, Object> sendBulkUtrMail(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.closingBulkUtrMail(authentication, params, body(payload));
    }

    @GetMapping("/payments/module/reports")
    public Map<String, Object> reports(Authentication authentication, @RequestParam Map<String, String> params) {
        return service.paymentReports(authentication, params);
    }

    @PostMapping("/payments/module/reports/bank-csv")
    public ResponseEntity<byte[]> bankCsv(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return file(service.bankCsv(authentication, params, body(payload)));
    }

    @PostMapping("/payments/module/utr-mail")
    public Map<String, Object> utrMail(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.utrMail(authentication, params, body(payload));
    }

    @GetMapping("/payments/module/excel/template")
    public ResponseEntity<byte[]> excelTemplate(Authentication authentication, @RequestParam Map<String, String> params) {
        return file(service.excelTemplate(authentication, params));
    }

    @PostMapping(value = "/payments/module/excel/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> excelPreview(Authentication authentication, @RequestParam Map<String, String> params, @RequestPart(value = "file", required = false) MultipartFile file) {
        return service.excelPreview(authentication, params, file);
    }

    @PostMapping("/payments/module/excel/import")
    public Map<String, Object> excelImport(Authentication authentication, @RequestParam Map<String, String> params, @RequestBody(required = false) Map<String, Object> payload) {
        return service.excelImport(authentication, params, body(payload));
    }

    private Map<String, Object> body(Map<String, Object> payload) {
        return payload == null ? Map.of() : payload;
    }

    private ResponseEntity<byte[]> file(GstPortalService.FileResponse response) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + response.filename().replace("\"", "") + "\"")
                .contentType(MediaType.parseMediaType(response.contentType()))
                .body(response.content());
    }
}
