package com.jnb.edox.payroll;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.MediaType;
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

import java.util.Map;

@RestController
@RequestMapping("/api/payroll")
public class PayrollController {

    private final PayrollService payrollService;

    public PayrollController(PayrollService payrollService) {
        this.payrollService = payrollService;
    }

    @GetMapping("/health")
    public Map<String, String> health() {
        return payrollService.health();
    }

    @GetMapping("/menu")
    public Map<String, Object> menu() {
        return payrollService.menu();
    }

    @GetMapping("/overview")
    public Map<String, Object> overview(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.overview(authentication, entityId);
    }

    @GetMapping("/entities")
    public Object entities(
            Authentication authentication,
            @RequestParam(name = "workspace_id", required = false) Long workspaceId,
            @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader,
            @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader
    ) {
        Long hint = workspaceId != null && workspaceId > 0 ? workspaceId : workspaceHeader != null && workspaceHeader > 0 ? workspaceHeader : licenseHeader;
        return payrollService.entities(authentication, hint);
    }

    @GetMapping("/access-context")
    public Map<String, Object> accessContext(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.accessContext(authentication, entityId);
    }

    @GetMapping("/leave-approvers")
    public Map<String, Object> leaveApprovers(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.leaveApprovers(authentication, entityId);
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "month", required = false) String month
    ) {
        return payrollService.dashboard(authentication, entityId, month);
    }

    @GetMapping("/onboarding-status")
    public Map<String, Object> onboardingStatus(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.onboardingStatus(authentication, entityId);
    }

    @GetMapping("/business-settings/company-details")
    public Map<String, Object> companyDetails(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.companyDetails(authentication, entityId);
    }

    @PostMapping("/business-settings/company-details")
    public Map<String, Object> saveCompanyDetails(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.saveCompanyDetails(authentication, payload, null);
    }

    @PutMapping("/business-settings/company-details/{recordId}")
    public Map<String, Object> updateCompanyDetails(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.saveCompanyDetails(authentication, payload, recordId);
    }

    @PostMapping(value = "/business-settings/company-details/logo", consumes = {MediaType.MULTIPART_FORM_DATA_VALUE, MediaType.APPLICATION_JSON_VALUE, MediaType.ALL_VALUE})
    public Map<String, String> companyDetailsLogo() {
        return Map.of("detail", "Logo upload is handled by the shared file service in a later Java pass.");
    }

    @GetMapping("/business-settings/payout-date")
    public Map<String, Object> payoutDate(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.payoutDate(authentication, entityId);
    }

    @PostMapping("/business-settings/payout-date")
    public Map<String, Object> savePayoutDate(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.savePayoutDate(authentication, payload, null);
    }

    @PutMapping("/business-settings/payout-date/{recordId}")
    public Map<String, Object> updatePayoutDate(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.savePayoutDate(authentication, payload, recordId);
    }

    @GetMapping("/business-settings/salary-structures")
    public Map<String, Object> salaryStructures(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.listSalaryStructures(authentication, entityId);
    }

    @PostMapping("/business-settings/salary-structures")
    public Map<String, Object> saveSalaryStructure(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.saveSalaryStructure(authentication, payload, null);
    }

    @GetMapping("/business-settings/salary-structures/export")
    public Map<String, Object> exportSalaryStructures(
            Authentication authentication,
            @RequestParam(name = "entity_id", required = false) Long entityId,
            @RequestParam(name = "scope", required = false) String scope,
            @RequestParam(name = "structure_id", required = false) Long structureId
    ) {
        return payrollService.salaryStructureExport(authentication, entityId, scope, structureId);
    }

    @PostMapping("/business-settings/salary-structures/preview")
    public Map<String, Object> previewSalaryStructure(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.salaryStructurePreview(authentication, payload);
    }

    @PostMapping("/business-settings/salary-structures/import")
    public Map<String, Object> importSalaryStructures(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.salaryStructureImport(authentication, payload);
    }

    @GetMapping("/business-settings/salary-structures/{recordId}")
    public Map<String, Object> salaryStructure(
            Authentication authentication,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.getSalaryStructure(authentication, entityId, recordId);
    }

    @PutMapping("/business-settings/salary-structures/{recordId}")
    public Map<String, Object> updateSalaryStructure(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.saveSalaryStructure(authentication, payload, recordId);
    }

    @PostMapping("/business-settings/salary-structures/{recordId}/components")
    public Map<String, Object> addSalaryComponent(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.addSalaryComponent(authentication, recordId, payload);
    }

    @PutMapping("/business-settings/salary-structures/{recordId}/components/{componentId}")
    public Map<String, Object> updateSalaryComponent(
            Authentication authentication,
            @PathVariable Long recordId,
            @PathVariable Long componentId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.updateSalaryComponent(authentication, recordId, componentId, payload);
    }

    @DeleteMapping("/business-settings/salary-structures/{recordId}/components/{componentId}")
    public Map<String, Object> deleteSalaryComponent(
            Authentication authentication,
            @PathVariable Long recordId,
            @PathVariable Long componentId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.deleteSalaryComponent(authentication, recordId, componentId, entityId);
    }

    @PostMapping("/business-settings/salary-structures/{recordId}/components/{componentId}/duplicate")
    public Map<String, Object> duplicateSalaryComponent(
            Authentication authentication,
            @PathVariable Long recordId,
            @PathVariable Long componentId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.duplicateSalaryComponent(authentication, recordId, componentId, asLong(payload.get("entity_id")));
    }

    @PostMapping({"/business-settings/salary-structures/{recordId}/save-draft", "/business-settings/salary-structures/{recordId}/mark-completed"})
    public Map<String, Object> saveSalaryStructureState(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.saveSalaryStructure(authentication, payload, recordId);
    }

    @PostMapping("/business-settings/salary-structures/{recordId}/duplicate")
    public Map<String, Object> duplicateSalaryStructure(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.duplicateSalaryStructure(authentication, recordId, payload);
    }

    @PostMapping("/business-settings/salary-structures/{recordId}/set-default")
    public Map<String, Object> setDefaultSalaryStructure(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.setDefaultSalaryStructure(authentication, recordId, payload);
    }

    @PatchMapping("/business-settings/salary-structures/{recordId}/status")
    public Map<String, Object> updateSalaryStructureStatus(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.updateSalaryStructureStatus(authentication, recordId, payload);
    }

    @DeleteMapping("/business-settings/salary-structures/{recordId}")
    public Map<String, Object> deleteSalaryStructure(
            Authentication authentication,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.deleteSalaryStructure(authentication, recordId, entityId);
    }

    @GetMapping("/business-settings/salary-assignments/options")
    public Map<String, Object> salaryAssignmentOptions(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.salaryAssignmentOptions(authentication, entityId);
    }

    @GetMapping("/business-settings/salary-assignments")
    public Map<String, Object> salaryAssignments(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.listSalaryAssignments(authentication, entityId);
    }

    @PostMapping("/business-settings/salary-assignments")
    public Map<String, Object> saveSalaryAssignment(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.saveSalaryAssignment(authentication, payload, null);
    }

    @GetMapping("/business-settings/salary-assignments/export")
    public Map<String, Object> exportSalaryAssignments(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.salaryAssignmentExport(authentication, entityId);
    }

    @PostMapping("/business-settings/salary-assignments/import")
    public Map<String, Object> importSalaryAssignments(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.salaryAssignmentImport(authentication, payload);
    }

    @GetMapping("/business-settings/salary-assignments/{recordId}")
    public Map<String, Object> salaryAssignment(
            Authentication authentication,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.getSalaryAssignment(authentication, entityId, recordId);
    }

    @PutMapping("/business-settings/salary-assignments/{recordId}")
    public Map<String, Object> updateSalaryAssignment(Authentication authentication, @PathVariable Long recordId, @RequestBody Map<String, Object> payload) {
        return payrollService.saveSalaryAssignment(authentication, payload, recordId);
    }

    @DeleteMapping("/business-settings/salary-assignments/{recordId}")
    public Map<String, Object> deleteSalaryAssignment(
            Authentication authentication,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.deleteSalaryAssignment(authentication, entityId, recordId);
    }

    @GetMapping("/salary-advice/processing-settings")
    public Map<String, Object> payrollProcessingSettings(Authentication authentication, @RequestParam(name = "entity_id", required = false) Long entityId) {
        return payrollService.payrollProcessingSettings(authentication, entityId);
    }

    @PutMapping("/salary-advice/processing-settings")
    public Map<String, Object> savePayrollProcessingSettings(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return payrollService.savePayrollProcessingSettings(authentication, payload);
    }

    @GetMapping({
            "/business-settings/{masterRoute}",
            "/employee-management/{masterRoute}",
            "/leave-management/{masterRoute}",
            "/attendance-management/{masterRoute}"
    })
    public Map<String, Object> masterRecords(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable String masterRoute,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.listMasterRecords(authentication, routeGroup(request), masterRoute, entityId);
    }

    @PostMapping({
            "/business-settings/{masterRoute}",
            "/employee-management/{masterRoute}",
            "/leave-management/{masterRoute}",
            "/attendance-management/{masterRoute}"
    })
    public Map<String, Object> saveMasterRecord(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable String masterRoute,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.saveMasterRecord(authentication, routeGroup(request), masterRoute, payload, null);
    }

    @GetMapping({
            "/business-settings/{masterRoute}/{recordId}",
            "/employee-management/{masterRoute}/{recordId}",
            "/leave-management/{masterRoute}/{recordId}",
            "/attendance-management/{masterRoute}/{recordId}"
    })
    public Map<String, Object> masterRecord(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable String masterRoute,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.getMasterRecord(authentication, routeGroup(request), masterRoute, entityId, recordId);
    }

    @PutMapping({
            "/business-settings/{masterRoute}/{recordId}",
            "/employee-management/{masterRoute}/{recordId}",
            "/leave-management/{masterRoute}/{recordId}",
            "/attendance-management/{masterRoute}/{recordId}"
    })
    public Map<String, Object> updateMasterRecord(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable String masterRoute,
            @PathVariable Long recordId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.saveMasterRecord(authentication, routeGroup(request), masterRoute, payload, recordId);
    }

    @PatchMapping({
            "/business-settings/{masterRoute}/{recordId}/status",
            "/employee-management/{masterRoute}/{recordId}/status",
            "/leave-management/{masterRoute}/{recordId}/status",
            "/attendance-management/{masterRoute}/{recordId}/status"
    })
    public Map<String, Object> updateMasterStatus(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable String masterRoute,
            @PathVariable Long recordId,
            @RequestBody Map<String, Object> payload
    ) {
        return payrollService.updateMasterStatus(authentication, routeGroup(request), masterRoute, recordId, payload);
    }

    @DeleteMapping({
            "/business-settings/{masterRoute}/{recordId}",
            "/employee-management/{masterRoute}/{recordId}",
            "/leave-management/{masterRoute}/{recordId}",
            "/attendance-management/{masterRoute}/{recordId}"
    })
    public Map<String, Object> deleteMasterRecord(
            Authentication authentication,
            HttpServletRequest request,
            @PathVariable String masterRoute,
            @PathVariable Long recordId,
            @RequestParam(name = "entity_id", required = false) Long entityId
    ) {
        return payrollService.deleteMasterRecord(authentication, routeGroup(request), masterRoute, entityId, recordId);
    }

    private String routeGroup(HttpServletRequest request) {
        String uri = request.getRequestURI();
        if (uri.contains("/business-settings/")) {
            return "business-settings";
        }
        if (uri.contains("/employee-management/")) {
            return "employee-management";
        }
        if (uri.contains("/leave-management/")) {
            return "leave-management";
        }
        if (uri.contains("/attendance-management/")) {
            return "attendance-management";
        }
        return "";
    }

    private Long asLong(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number number) {
            return number.longValue();
        }
        try {
            return Long.parseLong(String.valueOf(value).trim());
        } catch (NumberFormatException exc) {
            return null;
        }
    }
}
