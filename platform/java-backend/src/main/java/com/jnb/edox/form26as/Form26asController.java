package com.jnb.edox.form26as;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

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
}
