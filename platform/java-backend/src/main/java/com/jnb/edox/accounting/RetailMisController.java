package com.jnb.edox.accounting;

import org.springframework.http.HttpStatus;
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

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/retail-mis")
public class RetailMisController {

    private final RetailMisService service;

    public RetailMisController(RetailMisService service) {
        this.service = service;
    }

    @GetMapping("/masters")
    public List<Map<String, Object>> masters(Authentication authentication, @RequestParam(name = "company_id") Long companyId) {
        return service.listMasters(authentication, companyId);
    }

    @PostMapping("/masters")
    public ResponseEntity<Map<String, Object>> createMaster(Authentication authentication, @RequestParam(name = "company_id") Long companyId, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createMaster(authentication, companyId, payload));
    }

    @PutMapping({"/masters/bulk/upsert", "/masters/bulk-upsert"})
    public Map<String, Object> bulkUpsertMasters(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.bulkUpsertMasters(authentication, payload);
    }

    @PutMapping("/masters/{masterId}")
    public Map<String, Object> updateMaster(Authentication authentication, @PathVariable Long masterId, @RequestBody Map<String, Object> payload) {
        return service.updateMaster(authentication, masterId, payload);
    }

    @DeleteMapping("/masters/{masterId}")
    public Map<String, Object> deleteMaster(Authentication authentication, @PathVariable Long masterId) {
        return service.deleteMaster(authentication, masterId);
    }

    @GetMapping("/cost-centres")
    public List<Map<String, Object>> costCentres(Authentication authentication, @RequestParam(name = "company_id") Long companyId) {
        return service.listCostCentres(authentication, companyId);
    }

    @PostMapping("/cost-centres")
    public ResponseEntity<Map<String, Object>> createCostCentre(Authentication authentication, @RequestParam(name = "company_id") Long companyId, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createCostCentre(authentication, companyId, payload));
    }

    @PutMapping("/cost-centres/bulk")
    public Map<String, Object> replaceCostCentres(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.replaceCostCentres(authentication, payload);
    }

    @GetMapping("/mappings")
    public List<Map<String, Object>> mappings(Authentication authentication, @RequestParam(name = "company_id") Long companyId) {
        return service.listMappings(authentication, companyId);
    }

    @PutMapping("/mappings/bulk")
    public Map<String, Object> replaceMappings(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.replaceMappings(authentication, payload);
    }

    @PutMapping("/mappings/{costCentreName}")
    public Map<String, Object> upsertMapping(
            Authentication authentication,
            @PathVariable String costCentreName,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "mode", defaultValue = "master") String mode,
            @RequestParam(name = "master_id", required = false) Long masterId
    ) {
        return service.upsertMapping(authentication, companyId, costCentreName, mode, masterId);
    }

    @DeleteMapping("/mappings/{costCentreName}")
    public Map<String, Object> deleteMapping(Authentication authentication, @PathVariable String costCentreName, @RequestParam(name = "company_id") Long companyId) {
        return service.deleteMapping(authentication, companyId, costCentreName);
    }

    @GetMapping("/connector-snapshot")
    public List<Map<String, Object>> connectorSnapshot(Authentication authentication, @RequestParam(name = "company_id") Long companyId) {
        return service.listConnectorSnapshot(authentication, companyId);
    }

    @PutMapping("/connector-snapshot/bulk")
    public Map<String, Object> replaceConnectorSnapshot(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.replaceConnectorSnapshot(authentication, payload);
    }

    @PostMapping("/import-audit")
    public ResponseEntity<Map<String, Object>> createImportAudit(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createImportAudit(authentication, payload));
    }

    @GetMapping("/import-audit")
    public Map<String, Object> importAudit(
            Authentication authentication,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "page", defaultValue = "1") Integer page,
            @RequestParam(name = "page_size", defaultValue = "20") Integer pageSize
    ) {
        return service.listImportAudit(authentication, companyId, page, pageSize);
    }

    @GetMapping("/structure-library")
    public List<Map<String, Object>> structureLibrary(
            Authentication authentication,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "statement_type", required = false) String statementType,
            @RequestParam(name = "include_inactive", defaultValue = "true") Boolean includeInactive
    ) {
        return service.listStructureLibrary(authentication, companyId, statementType, includeInactive);
    }

    @PostMapping("/structure-library")
    public ResponseEntity<Map<String, Object>> createStructureLibrary(Authentication authentication, @RequestParam(name = "company_id") Long companyId, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createStructureLibrary(authentication, companyId, payload));
    }

    @PutMapping("/structure-library/reorder-main/order")
    public Map<String, Object> reorderMainCategories(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.reorderMainCategories(authentication, payload);
    }

    @GetMapping("/structure-library/reorder-main/audit")
    public Map<String, Object> mainCategoryReorderAudit(
            Authentication authentication,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "statement_type", required = false) String statementType,
            @RequestParam(name = "page", defaultValue = "1") Integer page,
            @RequestParam(name = "page_size", defaultValue = "20") Integer pageSize
    ) {
        return service.listReorderAudit(authentication, companyId, statementType, page, pageSize);
    }

    @PutMapping("/structure-library/{libraryId}")
    public Map<String, Object> updateStructureLibrary(Authentication authentication, @PathVariable Long libraryId, @RequestBody Map<String, Object> payload) {
        return service.updateStructureLibrary(authentication, libraryId, payload);
    }

    @PutMapping("/structure-library/{libraryId}/status")
    public Map<String, Object> updateStructureLibraryStatus(Authentication authentication, @PathVariable Long libraryId, @RequestBody Map<String, Object> payload) {
        return service.updateStructureLibraryStatus(authentication, libraryId, payload);
    }

    @DeleteMapping("/structure-library/{libraryId}")
    public Map<String, Object> deleteStructureLibrary(Authentication authentication, @PathVariable Long libraryId) {
        return service.deleteStructureLibrary(authentication, libraryId);
    }

    @GetMapping("/structure")
    public List<Map<String, Object>> structure(Authentication authentication, @RequestParam(name = "company_id") Long companyId, @RequestParam(name = "statement_type", required = false) String statementType) {
        return service.listStructure(authentication, companyId, statementType);
    }

    @PostMapping("/structure")
    public ResponseEntity<Map<String, Object>> createStructure(Authentication authentication, @RequestParam(name = "company_id") Long companyId, @RequestBody Map<String, Object> payload) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createStructure(authentication, companyId, payload));
    }

    @PutMapping("/structure/{structureId}")
    public Map<String, Object> updateStructure(Authentication authentication, @PathVariable Long structureId, @RequestBody Map<String, Object> payload) {
        return service.updateStructure(authentication, structureId, payload);
    }

    @DeleteMapping("/structure/{structureId}")
    public Map<String, Object> deleteStructure(Authentication authentication, @PathVariable Long structureId) {
        return service.deleteStructure(authentication, structureId);
    }

    @GetMapping("/ledgers")
    public Map<String, Object> ledgers(
            Authentication authentication,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "search", required = false) String search,
            @RequestParam(name = "page", defaultValue = "1") Integer page,
            @RequestParam(name = "page_size", defaultValue = "500") Integer pageSize,
            @RequestParam(name = "primary_groups", required = false) String primaryGroups
    ) {
        return service.listLedgers(authentication, companyId, search, page, pageSize, primaryGroups);
    }

    @GetMapping("/ledgers/connectors")
    public Map<String, Object> connectorLedgers(
            Authentication authentication,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "search", required = false) String search,
            @RequestParam(name = "page", defaultValue = "1") Integer page,
            @RequestParam(name = "page_size", defaultValue = "500") Integer pageSize,
            @RequestParam(name = "primary_groups", required = false) String primaryGroups
    ) {
        return service.listConnectorLedgers(authentication, companyId, search, page, pageSize, primaryGroups);
    }

    @PutMapping("/ledgers/bulk")
    public Map<String, Object> replaceLedgers(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.replaceLedgers(authentication, payload);
    }

    @GetMapping("/ledger-connector-snapshot")
    public List<Map<String, Object>> ledgerConnectorSnapshot(Authentication authentication, @RequestParam(name = "company_id") Long companyId) {
        return service.listLedgerConnectorSnapshot(authentication, companyId);
    }

    @PutMapping("/ledger-connector-snapshot/bulk")
    public Map<String, Object> replaceLedgerConnectorSnapshot(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.replaceLedgerConnectorSnapshot(authentication, payload);
    }

    @GetMapping("/ledger-mappings")
    public List<Map<String, Object>> ledgerMappings(Authentication authentication, @RequestParam(name = "company_id") Long companyId) {
        return service.listLedgerMappings(authentication, companyId);
    }

    @PutMapping("/ledger-mappings/bulk")
    public Map<String, Object> replaceLedgerMappings(Authentication authentication, @RequestBody Map<String, Object> payload) {
        return service.replaceLedgerMappings(authentication, payload);
    }

    @PutMapping("/ledger-mappings/{ledgerName}")
    public Map<String, Object> upsertLedgerMapping(Authentication authentication, @PathVariable String ledgerName, @RequestParam(name = "company_id") Long companyId, @RequestParam(name = "identifier") String identifier) {
        return service.upsertLedgerMapping(authentication, companyId, ledgerName, identifier);
    }

    @DeleteMapping("/ledger-mappings/{ledgerName}")
    public Map<String, Object> deleteLedgerMapping(Authentication authentication, @PathVariable String ledgerName, @RequestParam(name = "company_id") Long companyId) {
        return service.deleteLedgerMapping(authentication, companyId, ledgerName);
    }

    @GetMapping("/dependency-check")
    public Map<String, Object> dependencyCheck(Authentication authentication, @RequestParam(name = "company_id") Long companyId) {
        return service.dependencyCheck(authentication, companyId);
    }

    @GetMapping("/reports/run")
    public Map<String, Object> runReport(
            Authentication authentication,
            @RequestParam(name = "company_id") Long companyId,
            @RequestParam(name = "report_type", defaultValue = "store") String reportType,
            @RequestParam(name = "include_allocable", defaultValue = "true") Boolean includeAllocable,
            @RequestParam(name = "max_rows", defaultValue = "5000") Integer maxRows
    ) {
        return service.runReport(authentication, companyId, reportType, includeAllocable, maxRows);
    }
}
