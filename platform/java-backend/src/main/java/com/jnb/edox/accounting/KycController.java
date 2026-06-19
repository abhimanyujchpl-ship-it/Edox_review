package com.jnb.edox.accounting;

import com.jnb.edox.platform.CorePlatformService;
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
@RequestMapping("/api/kyc")
public class KycController {

    private final AccountingService service;

    public KycController(AccountingService service) {
        this.service = service;
    }

    @GetMapping("/entities")
    public List<Map<String, Object>> entities(Authentication authentication, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listKycEntities(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader));
    }

    @GetMapping("/entities/{entityId}/overview")
    public Map<String, Object> overview(Authentication authentication, @PathVariable Long entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.kycOverview(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @PostMapping("/entities/{entityId}/backfill")
    public Map<String, Object> backfill(Authentication authentication, @PathVariable Long entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.kycBackfill(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }

    @GetMapping("/registrations")
    public List<Map<String, Object>> registrations(Authentication authentication, @RequestParam(name = "entity_id") Long entityId, @RequestParam(name = "registration_type", required = false) String registrationType, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listKycRegistrations(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, registrationType);
    }

    @PostMapping("/registrations")
    public ResponseEntity<Map<String, Object>> createRegistration(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createKycRegistration(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }

    @PutMapping("/registrations/{registrationId}")
    public Map<String, Object> updateRegistration(Authentication authentication, @PathVariable Long registrationId, @RequestBody Map<String, Object> payload) {
        return service.updateKycRegistration(authentication, registrationId, payload);
    }

    @DeleteMapping("/registrations/{registrationId}")
    public ResponseEntity<Void> deleteRegistration(Authentication authentication, @PathVariable Long registrationId) {
        service.deleteKycRegistration(authentication, registrationId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/parties")
    public List<Map<String, Object>> parties(Authentication authentication, @RequestParam(name = "entity_id") Long entityId, @RequestParam(name = "party_type") String partyType, @RequestParam(name = "status", required = false) String status, @RequestParam(name = "source", required = false) String source, @RequestParam(name = "search", required = false) String search, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listKycParties(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, partyType, status, source, search);
    }

    @PostMapping("/parties")
    public ResponseEntity<Map<String, Object>> createParty(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createKycParty(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }

    @PutMapping("/parties/{partyId}")
    public Map<String, Object> updateParty(Authentication authentication, @PathVariable Long partyId, @RequestBody Map<String, Object> payload) {
        return service.updateKycParty(authentication, partyId, payload);
    }

    @DeleteMapping("/parties/{partyId}")
    public ResponseEntity<Void> deleteParty(Authentication authentication, @PathVariable Long partyId) {
        service.deactivateKycParty(authentication, partyId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/parties/usage-check")
    public Map<String, Object> usageCheck(Authentication authentication, @RequestParam(name = "entity_id") Long entityId, @RequestParam(name = "party_type") String partyType, @RequestParam(name = "party_id", required = false) Long partyId, @RequestParam(name = "gstin", required = false) String gstin, @RequestParam(name = "pan", required = false) String pan, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.kycPartyUsage(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, partyType, partyId, gstin, pan);
    }

    @GetMapping("/contacts")
    public List<Map<String, Object>> contacts(Authentication authentication, @RequestParam(name = "entity_id") Long entityId, @RequestParam(name = "contact_type", required = false) String contactType, @RequestParam(name = "search", required = false) String search, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.listKycContacts(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId, contactType, search);
    }

    @PostMapping("/contacts")
    public ResponseEntity<Map<String, Object>> createContact(Authentication authentication, @RequestBody Map<String, Object> payload, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createKycContact(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), payload));
    }

    @PutMapping("/contacts/{contactId}")
    public Map<String, Object> updateContact(Authentication authentication, @PathVariable Long contactId, @RequestBody Map<String, Object> payload) {
        return service.updateKycContact(authentication, contactId, payload);
    }

    @DeleteMapping("/contacts/{contactId}")
    public ResponseEntity<Void> deleteContact(Authentication authentication, @PathVariable Long contactId) {
        service.deactivateKycContact(authentication, contactId);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/team")
    public List<Map<String, Object>> team(Authentication authentication, @RequestParam(name = "entity_id") Long entityId, @RequestParam(name = "workspace_id", required = false) Long workspaceId, @RequestHeader(name = "X-License-Id", required = false) Long licenseHeader, @RequestHeader(name = "X-Workspace-Id", required = false) Long workspaceHeader) {
        return service.kycTeam(authentication, CorePlatformService.workspaceHint(workspaceId, licenseHeader, workspaceHeader), entityId);
    }
}
