package com.jnb.edox.payroll;

import jakarta.servlet.http.HttpServletRequest;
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
@RequestMapping("/api/payroll")
public class PayrollOperationsController {

    private final PayrollService payrollService;

    public PayrollOperationsController(PayrollService payrollService) {
        this.payrollService = payrollService;
    }

    @GetMapping("/leave-balances")
    public Map<String, Object> leaveBalances(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "employee_id", required = false) Long employeeId,
            @RequestParam(name = "year", required = false) Integer year
    ) {
        return payrollService.listLeaveBalances(authentication, entityId, employeeId, year);
    }

    @GetMapping("/leave-ledger")
    public Map<String, Object> leaveLedger(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "employee_id", required = false) Long employeeId,
            @RequestParam(name = "year", required = false) String year
    ) {
        return payrollService.listLeaveLedger(authentication, entityId, employeeId, year);
    }

    @GetMapping("/leave-dashboard")
    public Map<String, Object> leaveDashboard(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "employee_id", required = false) Long employeeId
    ) {
        return payrollService.leaveDashboard(authentication, entityId, employeeId);
    }

    @PostMapping("/checkin/self")
    public Map<String, Object> selfCheckIn(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.selfCheck(authentication, payload, false);
    }

    @PostMapping("/checkout/self")
    public Map<String, Object> selfCheckOut(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.selfCheck(authentication, payload, true);
    }

    @GetMapping({
            "/attendance",
            "/attendance/daily",
            "/attendance/checkins",
            "/attendance/reprocess",
            "/attendance/advanced-shifts",
            "/leave-applications",
            "/approvals/vouchers",
            "/approvals/reimbursements",
            "/approvals/missed-punch",
            "/approvals/comp-off-request",
            "/approvals/wfh-approval",
            "/advances-loans",
            "/payouts/reimbursements"
    })
    public Map<String, Object> operationRecords(
            Authentication authentication,
            HttpServletRequest request,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam Map<String, String> filters
    ) {
        return payrollService.listOperationRecords(authentication, routeKey(request), entityId, filters);
    }

    @PostMapping({
            "/attendance",
            "/attendance/daily",
            "/attendance/checkins",
            "/attendance/reprocess",
            "/attendance/advanced-shifts",
            "/leave-applications",
            "/approvals/vouchers",
            "/approvals/reimbursements",
            "/approvals/missed-punch",
            "/approvals/comp-off-request",
            "/approvals/wfh-approval",
            "/advances-loans",
            "/payouts/reimbursements"
    })
    public Map<String, Object> saveOperationRecord(Authentication authentication, HttpServletRequest request, @RequestBody Map<String, Object> payload) {
        return payrollService.saveOperationRecord(authentication, routeKey(request), payload, null);
    }

    @GetMapping({
            "/attendance/{recordId}",
            "/attendance/daily/{recordId}",
            "/attendance/checkins/{recordId}",
            "/attendance/reprocess/{recordId}",
            "/attendance/advanced-shifts/{recordId}",
            "/leave-applications/{recordId}",
            "/approvals/vouchers/{recordId}",
            "/approvals/reimbursements/{recordId}",
            "/approvals/missed-punch/{recordId}",
            "/approvals/comp-off-request/{recordId}",
            "/approvals/wfh-approval/{recordId}",
            "/advances-loans/{recordId}",
            "/payouts/reimbursements/{recordId}"
    })
    public Map<String, Object> operationRecord(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.getOperationRecord(authentication, routeKey(request), entityId, recordId);
    }

    @PutMapping({
            "/attendance/{recordId}",
            "/attendance/daily/{recordId}",
            "/attendance/checkins/{recordId}",
            "/attendance/reprocess/{recordId}",
            "/attendance/advanced-shifts/{recordId}",
            "/leave-applications/{recordId}",
            "/approvals/vouchers/{recordId}",
            "/approvals/reimbursements/{recordId}",
            "/approvals/missed-punch/{recordId}",
            "/approvals/comp-off-request/{recordId}",
            "/approvals/wfh-approval/{recordId}",
            "/advances-loans/{recordId}",
            "/payouts/reimbursements/{recordId}"
    })
    public Map<String, Object> updateOperationRecord(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable Long recordId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.saveOperationRecord(authentication, routeKey(request), payload, recordId);
    }

    @PatchMapping({
            "/attendance/{recordId}/status",
            "/attendance/daily/{recordId}/status",
            "/attendance/checkins/{recordId}/status",
            "/attendance/reprocess/{recordId}/status",
            "/attendance/advanced-shifts/{recordId}/status",
            "/leave-applications/{recordId}/status",
            "/approvals/vouchers/{recordId}/status",
            "/approvals/reimbursements/{recordId}/status",
            "/approvals/missed-punch/{recordId}/status",
            "/approvals/comp-off-request/{recordId}/status",
            "/approvals/wfh-approval/{recordId}/status",
            "/advances-loans/{recordId}/status",
            "/payouts/reimbursements/{recordId}/status"
    })
    public Map<String, Object> updateOperationStatus(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable Long recordId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.updateOperationStatus(authentication, routeKey(request), recordId, payload);
    }

    @DeleteMapping({
            "/attendance/{recordId}",
            "/attendance/daily/{recordId}",
            "/attendance/checkins/{recordId}",
            "/attendance/reprocess/{recordId}",
            "/attendance/advanced-shifts/{recordId}",
            "/leave-applications/{recordId}",
            "/approvals/vouchers/{recordId}",
            "/approvals/reimbursements/{recordId}",
            "/approvals/missed-punch/{recordId}",
            "/approvals/comp-off-request/{recordId}",
            "/approvals/wfh-approval/{recordId}",
            "/advances-loans/{recordId}",
            "/payouts/reimbursements/{recordId}"
    })
    public Map<String, Object> deleteOperationRecord(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.deleteOperationRecord(authentication, routeKey(request), entityId, recordId);
    }

    @GetMapping("/attendance/bulk-import")
    public Map<String, Object> attendanceImportBatches(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam Map<String, String> filters
    ) {
        return payrollService.listAttendanceImportBatches(authentication, entityId, filters);
    }

    @PostMapping("/attendance/bulk-import")
    public Map<String, Object> saveAttendanceImportBatch(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.saveAttendanceImportBatch(authentication, payload, null);
    }

    @PutMapping("/attendance/bulk-import/{recordId}")
    public Map<String, Object> updateAttendanceImportBatch(
            Authentication authentication,
            @PathVariable Long recordId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.saveAttendanceImportBatch(authentication, payload, recordId);
    }

    @PatchMapping("/attendance/bulk-import/{recordId}/status")
    public Map<String, Object> updateAttendanceImportBatchStatus(
            Authentication authentication,
            @PathVariable Long recordId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.updateAttendanceImportBatchStatus(authentication, recordId, payload);
    }

    @GetMapping("/salary-advice")
    public Map<String, Object> salaryAdvice(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "month", required = false) String month
    ) {
        return payrollService.listSalaryAdvice(authentication, entityId, month);
    }

    @PostMapping("/salary-advice/generate-draft")
    public Map<String, Object> generateSalaryAdviceDraft(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.generateSalaryAdviceDraft(authentication, payload);
    }

    @PostMapping("/salary-advice/{batchId}/save-draft")
    public Map<String, Object> saveSalaryAdviceDraft(
            Authentication authentication,
            @PathVariable Long batchId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.saveSalaryAdviceDraft(authentication, batchId, payload, false);
    }

    @PostMapping("/salary-advice/{batchId}/lock-draft")
    public Map<String, Object> lockSalaryAdviceDraft(
            Authentication authentication,
            @PathVariable Long batchId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.saveSalaryAdviceDraft(authentication, batchId, payload, true);
    }

    @GetMapping("/salary-advice/monthly-processing")
    public Map<String, Object> monthlyProcessingRows(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam Map<String, String> filters
    ) {
        return payrollService.listMonthlyProcessing(authentication, entityId, filters);
    }

    @PostMapping("/salary-advice/generate-payroll")
    public Map<String, Object> generatePayroll(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.generateMonthlyPayroll(authentication, payload, false);
    }

    @PostMapping("/salary-advice/regenerate-payroll")
    public Map<String, Object> regeneratePayroll(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.generateMonthlyPayroll(authentication, payload, true);
    }

    @GetMapping("/salary-advice/monthly-processing/{rowId}")
    public Map<String, Object> monthlyProcessingRow(
            Authentication authentication,
            @PathVariable Long rowId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.getMonthlyProcessingRow(authentication, entityId, rowId);
    }

    @PutMapping("/salary-advice/monthly-processing/{rowId}")
    public Map<String, Object> updateMonthlyProcessingRow(
            Authentication authentication,
            @PathVariable Long rowId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.updateMonthlyProcessingRow(authentication, rowId, payload);
    }

    @PatchMapping("/salary-advice/monthly-processing/{rowId}/payment-status")
    public Map<String, Object> updateMonthlyPaymentStatus(
            Authentication authentication,
            @PathVariable Long rowId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.updateMonthlyPaymentStatus(authentication, rowId, payload);
    }

    @DeleteMapping("/salary-advice/monthly-processing/{rowId}")
    public Map<String, Object> deleteMonthlyProcessingRow(
            Authentication authentication,
            @PathVariable Long rowId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.deleteMonthlyProcessingRow(authentication, entityId, rowId);
    }

    @PostMapping("/salary-advice/monthly-processing/import")
    public Map<String, Object> importMonthlyProcessing(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.importMonthlyProcessing(authentication, payload);
    }

    @GetMapping("/salary-advice/monthly-processing/export")
    public Map<String, Object> exportMonthlyProcessing(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam Map<String, String> filters
    ) {
        return payrollService.exportMonthlyProcessing(authentication, entityId, filters);
    }

    @GetMapping("/payouts")
    public Map<String, Object> payoutBatches(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "month", required = false) String month
    ) {
        return payrollService.listPayoutBatches(authentication, entityId, month);
    }

    @PostMapping("/payouts/create-from-salary-advice")
    public Map<String, Object> createPayoutFromSalaryAdvice(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.createPayoutFromSalaryAdvice(authentication, payload);
    }

    @PostMapping("/payouts/{batchId}/approve")
    public Map<String, Object> approvePayout(Authentication authentication, @PathVariable Long batchId, @RequestBody Map<String, Object> payload) {
        return payrollService.approvePayout(authentication, batchId, payload);
    }

    @PostMapping("/payouts/{batchId}/hold")
    public Map<String, Object> holdPayout(Authentication authentication, @PathVariable Long batchId, @RequestBody Map<String, Object> payload) {
        return payrollService.holdPayout(authentication, batchId, payload, false);
    }

    @PostMapping("/payouts/{batchId}/release-hold")
    public Map<String, Object> releasePayoutHold(Authentication authentication, @PathVariable Long batchId, @RequestBody Map<String, Object> payload) {
        return payrollService.holdPayout(authentication, batchId, payload, true);
    }

    @PostMapping("/payouts/{batchId}/record-payment")
    public Map<String, Object> recordPayoutPayment(Authentication authentication, @PathVariable Long batchId, @RequestBody Map<String, Object> payload) {
        return payrollService.recordPayoutPayment(authentication, batchId, payload);
    }

    @GetMapping("/reports/{reportKey}")
    public Map<String, Object> payrollReport(
            Authentication authentication,
            @PathVariable String reportKey,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam Map<String, String> filters
    ) {
        return payrollService.payrollReport(authentication, reportKey, entityId, filters);
    }

    @GetMapping("/notifications")
    public Map<String, Object> payrollNotifications(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.listPayrollNotifications(authentication, entityId);
    }

    @PostMapping("/notifications")
    public Map<String, Object> savePayrollNotification(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.savePayrollNotification(authentication, payload);
    }

    @PatchMapping("/notifications/{notificationId}/status")
    public Map<String, Object> updatePayrollNotificationStatus(
            Authentication authentication,
            @PathVariable Long notificationId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.updatePayrollNotificationStatus(authentication, notificationId, payload);
    }

    @GetMapping("/tickets")
    public Map<String, Object> payrollTickets(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.listPayrollTickets(authentication, entityId);
    }

    @PostMapping("/tickets")
    public Map<String, Object> savePayrollTicket(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.savePayrollTicket(authentication, payload, null);
    }

    @PutMapping("/tickets/{ticketId}")
    public Map<String, Object> updatePayrollTicket(
            Authentication authentication,
            @PathVariable Long ticketId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.savePayrollTicket(authentication, payload, ticketId);
    }

    @PostMapping("/tickets/{ticketId}/comments")
    public Map<String, Object> addPayrollTicketComment(
            Authentication authentication,
            @PathVariable Long ticketId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.addPayrollTicketComment(authentication, ticketId, payload);
    }

    private String routeKey(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String marker = "/api/payroll/";
        int index = uri.indexOf(marker);
        String key = index >= 0 ? uri.substring(index + marker.length()) : uri;
        return key.replaceAll("/\\d+/status$", "").replaceAll("/\\d+$", "");
    }
}
