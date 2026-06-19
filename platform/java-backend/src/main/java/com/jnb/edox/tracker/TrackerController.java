package com.jnb.edox.tracker;

import com.jnb.edox.platform.CorePlatformService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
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
@RequestMapping("/api/tracker")
public class TrackerController {

    private final TrackerService service;

    public TrackerController(TrackerService service) {
        this.service = service;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return service.health();
    }

    @GetMapping("/ping")
    public Map<String, Object> ping() {
        return service.ping();
    }

    @GetMapping("/entities")
    public ResponseEntity<List<Map<String, Object>>> entities(
            Authentication authentication,
            @RequestParam(name = "status", required = false) String status,
            @RequestParam(name = "workspace_id", required = false) Long workspaceId,
            @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader,
            @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader
    ) {
        HttpHeaders headers = new HttpHeaders();
        headers.add("x-entity-can-manage", service.canManageEntities(authentication) ? "true" : "false");
        return new ResponseEntity<>(service.listEntities(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), status), headers, HttpStatus.OK);
    }

    @PostMapping("/entities")
    public ResponseEntity<Map<String, Object>> createEntity(
            Authentication authentication,
            @RequestBody(required = false) Map<String, Object> payload,
            @RequestParam(name = "workspace_id", required = false) Long workspaceId,
            @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader,
            @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createEntity(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }

    @PutMapping("/entities/{entityId}")
    public Map<String, Object> updateEntity(
            Authentication authentication,
            @PathVariable String entityId,
            @RequestBody(required = false) Map<String, Object> payload,
            @RequestParam(name = "workspace_id", required = false) Long workspaceId,
            @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader,
            @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader
    ) {
        return service.updateEntity(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, payload);
    }

    @DeleteMapping("/entities/{entityId}")
    public Map<String, Object> deactivateEntity(
            Authentication authentication,
            @PathVariable String entityId,
            @RequestParam(name = "workspace_id", required = false) Long workspaceId,
            @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader,
            @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader
    ) {
        return service.deactivateEntity(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.dashboard(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @GetMapping("/validation/tb-mock")
    public Map<String, Object> validationTbMock(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.validationTbMock(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @PostMapping("/rent/import/preview")
    public Map<String, Object> previewRentImport(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.previewRentImport(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, payload);
    }

    @PostMapping("/rent/import")
    public Map<String, Object> importRent(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.importRent(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, payload);
    }

    @GetMapping("/rent/upload-batches")
    public List<Map<String, Object>> rentUploadBatches(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listUploadBatches(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, "rent");
    }

    @GetMapping("/rent/upload-batches/{batchId}")
    public Map<String, Object> rentUploadBatch(Authentication authentication, @PathVariable String batchId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getUploadBatch(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, "rent", batchId);
    }

    @DeleteMapping("/rent/upload-batches/{batchId}")
    public Map<String, Object> deleteRentUploadBatch(Authentication authentication, @PathVariable String batchId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteUploadBatch(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, "rent", batchId);
    }

    @GetMapping("/rent")
    public List<Map<String, Object>> rents(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listRents(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @PostMapping("/rent")
    public ResponseEntity<Map<String, Object>> createRent(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createRent(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, payload));
    }

    @GetMapping("/rent/{rentId}")
    public Map<String, Object> rent(Authentication authentication, @PathVariable String rentId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getRent(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, rentId);
    }

    @PutMapping("/rent/{rentId}")
    public Map<String, Object> updateRent(Authentication authentication, @PathVariable String rentId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateRent(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, rentId, payload);
    }

    @DeleteMapping("/rent/{rentId}")
    public Map<String, Object> deleteRent(Authentication authentication, @PathVariable String rentId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteRent(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, rentId);
    }

    @PostMapping("/rent/{rentId}/attachments")
    public Map<String, Object> addRentAttachment(Authentication authentication, @PathVariable String rentId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.addRentAttachment(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, rentId, payload);
    }

    @GetMapping("/fixed-assets/test")
    public Map<String, Object> fixedAssetTest() {
        return service.fixedAssetTest();
    }

    @GetMapping("/fixed-assets/assets")
    public List<Map<String, Object>> fixedAssets(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listFixedAssets(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @PostMapping("/fixed-assets/assets")
    public ResponseEntity<Map<String, Object>> createFixedAsset(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createFixedAsset(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, payload));
    }

    @PostMapping({"/fixed-assets/import", "/fixed-assets/assets/import"})
    public Map<String, Object> importFixedAssets(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.importFixedAssets(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, payload);
    }

    @PutMapping("/fixed-assets/assets/{assetId}")
    public Map<String, Object> updateFixedAsset(Authentication authentication, @PathVariable String assetId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateFixedAsset(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, assetId, payload);
    }

    @DeleteMapping("/fixed-assets/assets/{assetId}")
    public Map<String, Object> deleteFixedAsset(Authentication authentication, @PathVariable String assetId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteFixedAsset(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, assetId);
    }

    @PostMapping("/fixed-assets/assets/{assetId}/attachments")
    public Map<String, Object> addFixedAssetAttachment(Authentication authentication, @PathVariable String assetId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.addFixedAssetAttachment(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, assetId, payload);
    }

    @GetMapping("/fixed-assets/export")
    public Map<String, Object> fixedAssetsExport(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.fixedAssetsExport(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @GetMapping("/fixed-assets/template")
    public Map<String, Object> fixedAssetsTemplate() {
        return service.fixedAssetsTemplate();
    }

    @GetMapping("/fixed-assets/assets/{assetCode}/depreciation")
    public Map<String, Object> fixedAssetDepreciation(Authentication authentication, @PathVariable String assetCode, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.fixedAssetDepreciation(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, assetCode);
    }

    @GetMapping("/fixed-assets/depreciation-schedule")
    public Map<String, Object> fixedAssetDepreciationSchedule(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.fixedAssetDepreciationSchedule(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @GetMapping("/fixed-assets/reports/monthly-far")
    public Map<String, Object> fixedAssetMonthlyFar(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(required = false) Integer month, @RequestParam(required = false) Integer year, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.fixedAssetMonthlyFar(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, month, year);
    }

    @GetMapping("/fixed-assets/reports/schedule-iii")
    public Map<String, Object> fixedAssetScheduleIII(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.fixedAssetScheduleIII(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @GetMapping("/fixed-assets/tracker-status")
    public Map<String, Object> fixedAssetTrackerStatus(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.fixedAssetTrackerStatus(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @PutMapping("/fixed-assets/tracker-status/{assetId}")
    public Map<String, Object> updateFixedAssetTrackerStatus(Authentication authentication, @PathVariable String assetId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateFixedAssetTrackerStatus(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, assetId, payload);
    }

    @GetMapping("/fixed-assets/tracker-status/{assetId}/history")
    public Map<String, Object> fixedAssetTrackerHistory(Authentication authentication, @PathVariable String assetId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.fixedAssetTrackerHistory(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, assetId);
    }

    @GetMapping("/fixed-assets/masters/useful-life")
    public List<Map<String, Object>> usefulLives(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.USEFUL_LIFE);
    }

    @PostMapping("/fixed-assets/masters/useful-life")
    public ResponseEntity<Map<String, Object>> createUsefulLife(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.USEFUL_LIFE, payload));
    }

    @PutMapping("/fixed-assets/masters/useful-life/{id}")
    public Map<String, Object> updateUsefulLife(Authentication authentication, @PathVariable String id, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.USEFUL_LIFE, id, payload);
    }

    @DeleteMapping("/fixed-assets/masters/useful-life/{id}")
    public Map<String, Object> deleteUsefulLife(Authentication authentication, @PathVariable String id, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.USEFUL_LIFE, id);
    }

    @GetMapping("/fixed-assets/masters/groups")
    public List<Map<String, Object>> groups(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.GROUPS);
    }

    @PostMapping("/fixed-assets/masters/groups")
    public ResponseEntity<Map<String, Object>> createGroup(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.GROUPS, payload));
    }

    @PutMapping("/fixed-assets/masters/groups/{id}")
    public Map<String, Object> updateGroup(Authentication authentication, @PathVariable String id, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.GROUPS, id, payload);
    }

    @DeleteMapping("/fixed-assets/masters/groups/{id}")
    public Map<String, Object> deleteGroup(Authentication authentication, @PathVariable String id, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.GROUPS, id);
    }

    @GetMapping("/fixed-assets/masters/items")
    public List<Map<String, Object>> items(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.ITEMS);
    }

    @PostMapping("/fixed-assets/masters/items")
    public ResponseEntity<Map<String, Object>> createItem(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.ITEMS, payload));
    }

    @PutMapping("/fixed-assets/masters/items/{id}")
    public Map<String, Object> updateItem(Authentication authentication, @PathVariable String id, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.ITEMS, id, payload);
    }

    @DeleteMapping("/fixed-assets/masters/items/{id}")
    public Map<String, Object> deleteItem(Authentication authentication, @PathVariable String id, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.ITEMS, id);
    }

    @GetMapping("/fixed-assets/masters/vendors")
    public List<Map<String, Object>> vendors(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.VENDORS);
    }

    @PostMapping("/fixed-assets/masters/vendors")
    public ResponseEntity<Map<String, Object>> createVendor(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.VENDORS, payload));
    }

    @GetMapping("/fixed-assets/masters/locations")
    public List<Map<String, Object>> locations(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.LOCATIONS);
    }

    @PostMapping("/fixed-assets/masters/locations")
    public ResponseEntity<Map<String, Object>> createLocation(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.LOCATIONS, payload));
    }

    @GetMapping("/fixed-assets/masters/cost-centres")
    public List<Map<String, Object>> costCentres(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.COST_CENTRES);
    }

    @PostMapping("/fixed-assets/masters/cost-centres")
    public ResponseEntity<Map<String, Object>> createCostCentre(Authentication authentication, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createMaster(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, FixedAssetMaster.COST_CENTRES, payload));
    }

    @PostMapping("/{moduleKey}/import/preview")
    public Map<String, Object> previewModuleImport(Authentication authentication, @PathVariable String moduleKey, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.previewModuleImport(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, payload);
    }

    @PostMapping("/{moduleKey}/import")
    public Map<String, Object> importModule(Authentication authentication, @PathVariable String moduleKey, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.importModule(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, payload);
    }

    @GetMapping("/{moduleKey}/upload-batches")
    public List<Map<String, Object>> moduleUploadBatches(Authentication authentication, @PathVariable String moduleKey, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listUploadBatches(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey);
    }

    @GetMapping("/{moduleKey}/upload-batches/{batchId}")
    public Map<String, Object> moduleUploadBatch(Authentication authentication, @PathVariable String moduleKey, @PathVariable String batchId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getUploadBatch(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, batchId);
    }

    @DeleteMapping("/{moduleKey}/upload-batches/{batchId}")
    public Map<String, Object> deleteModuleUploadBatch(Authentication authentication, @PathVariable String moduleKey, @PathVariable String batchId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteUploadBatch(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, batchId);
    }

    @GetMapping("/{moduleKey}")
    public List<Map<String, Object>> moduleRecords(Authentication authentication, @PathVariable String moduleKey, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listModuleRecords(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey);
    }

    @PostMapping("/{moduleKey}")
    public ResponseEntity<Map<String, Object>> createModuleRecord(Authentication authentication, @PathVariable String moduleKey, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createModuleRecord(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, payload));
    }

    @GetMapping("/{moduleKey}/{recordId}")
    public Map<String, Object> moduleRecord(Authentication authentication, @PathVariable String moduleKey, @PathVariable String recordId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.getModuleRecord(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, recordId);
    }

    @PutMapping("/{moduleKey}/{recordId}")
    public Map<String, Object> updateModuleRecord(Authentication authentication, @PathVariable String moduleKey, @PathVariable String recordId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.updateModuleRecord(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, recordId, payload);
    }

    @DeleteMapping("/{moduleKey}/{recordId}")
    public Map<String, Object> deleteModuleRecord(Authentication authentication, @PathVariable String moduleKey, @PathVariable String recordId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.deleteModuleRecord(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, recordId);
    }

    @PostMapping("/{moduleKey}/{recordId}/attachments")
    public Map<String, Object> addModuleAttachment(Authentication authentication, @PathVariable String moduleKey, @PathVariable String recordId, @RequestParam(name = "entity_id", required = false) String entityId, @RequestBody(required = false) Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.addModuleAttachment(authentication, workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, moduleKey, recordId, payload);
    }

    private Long workspaceHint(Long workspaceId, Long licenseHeader, Long workspaceHeader) {
        return CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader);
    }
}
