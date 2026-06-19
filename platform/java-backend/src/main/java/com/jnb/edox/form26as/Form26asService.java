package com.jnb.edox.form26as;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jnb.edox.api.ApiException;
import com.jnb.edox.auth.AuthenticatedUser;
import com.jnb.edox.platform.CorePlatformService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class Form26asService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final int STATE_ROW_ID = 1;
    private static final List<String> STATE_ARRAY_KEYS = List.of(
            "clients",
            "clientYears",
            "portalConsents",
            "portalConnections",
            "portalDownloadJobs",
            "portalSyncLogs",
            "uploadedDocuments",
            "importBatches",
            "form26asRecords",
            "booksRecords",
            "reconciliationRuns",
            "matchResults",
            "mismatches",
            "reconciliationImpactSummaries",
            "users",
            "roles",
            "permissions",
            "auditLogs",
            "notifications",
            "firmSettings",
            "clientQueries",
            "documentTags",
            "form26ASData",
            "form26ASTCSData",
            "form26ASDefaultData",
            "form26ASImportBatch",
            "form26ASDocument",
            "form26ASPart",
            "form26ASTable",
            "form26ASRow",
            "form26ASSourceFiles",
            "form26ASSyncHistory",
            "form26ASSyncSessions",
            "portalCredentialVault",
            "portalAutomationRuns",
            "booksDataEntries",
            "booksUploadDrafts",
            "reconciliationRuleConfigs",
            "fieldMappings",
            "customerProfiles",
            "profileUploadConfigs",
            "tdsReceivablesFinalRows",
            "tdsReceivablesSectionMaps",
            "reconHubSavedSnapshots",
            "taxBridgeMappings",
            "taxBridgeSplitAllocations",
            "reportArtifacts"
    );
    private static final Pattern FULL_FY = Pattern.compile("(20\\d{2})[-/:](20\\d{2})");
    private static final Pattern SHORT_FY = Pattern.compile("(20\\d{2})[-/:](\\d{2})");

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public Form26asService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public Map<String, Object> health() {
        return map("module", "TaxLens 26AS", "ok", true, "backend", "platform");
    }

    public Map<String, Object> dashboard(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Set<String> scope = scopeValues(params);
        List<Map<String, Object>> clients = filterByScope(state.get("clients"), scope);
        List<Map<String, Object>> clientYears = filterByScope(state.get("clientYears"), scope);
        List<Map<String, Object>> reconciliationRuns = filterByScope(state.get("reconciliationRuns"), scope);
        Set<String> runIds = new LinkedHashSet<>();
        for (Map<String, Object> row : reconciliationRuns) {
            String id = clean(row.get("id"));
            if (!id.isBlank()) {
                runIds.add(id);
            }
        }
        List<Map<String, Object>> mismatches = new ArrayList<>();
        for (Map<String, Object> row : state.get("mismatches")) {
            if (rowMatchesScope(row, scope) || runIds.contains(clean(row.get("runId")))) {
                mismatches.add(row);
            }
        }
        List<Map<String, Object>> form26asRows = filterByScope(state.get("form26ASData"), scope);
        List<Map<String, Object>> savedBooksRows = filterByScope(state.get("booksDataEntries"), scope);
        double total26as = 0.0;
        for (Map<String, Object> row : form26asRows) {
            total26as += firstAmount(row, "tds_deposited", "tax_deposited", "total_tax_deposited", "tdsAmount", "tds_amount", "amount");
        }
        double totalBooks = 0.0;
        for (Map<String, Object> row : savedBooksRows) {
            totalBooks += firstAmount(row, "tds_receivable_amount", "tds_payable_amount", "tdsAmount", "tds_amount", "amount");
        }
        List<Map<String, Object>> recentActivity = filterByScope(state.get("auditLogs"), scope);
        int fromIndex = Math.max(0, recentActivity.size() - 10);
        List<Map<String, Object>> latest = new ArrayList<>(recentActivity.subList(fromIndex, recentActivity.size()));
        java.util.Collections.reverse(latest);
        return map(
                "totalClients", clients.stream().filter(row -> !asBoolean(row.get("archived"))).count(),
                "clientsPending26AS", clientYears.stream().filter(row -> "Portal Pending".equals(row.get("status"))).count(),
                "clientsPendingBooks", clientYears.stream().filter(row -> "Data Pending".equals(row.get("status"))).count(),
                "reconciliationInProgress", clientYears.stream().filter(row -> "Matching".equals(row.get("status"))).count(),
                "completed", clientYears.stream().filter(row -> "Completed".equals(row.get("status"))).count(),
                "highRiskMismatches", mismatches.stream().filter(row -> Set.of("High", "Critical").contains(row.get("riskLevel"))).count(),
                "total26AS", total26as,
                "totalBooks", totalBooks,
                "totalMismatch", Math.abs(total26as - totalBooks),
                "blockedTDS", Math.max(0.0, total26as - totalBooks),
                "pendingClientQueries", state.get("clientQueries").stream().filter(row -> "Open".equals(row.get("status")) && rowMatchesScope(row, scope)).count(),
                "pendingReviewerApprovals", clientYears.stream().filter(row -> "Under Review".equals(row.get("status"))).count(),
                "recentActivity", latest
        );
    }

    public List<Map<String, Object>> clients() {
        return copyRows(loadState().get("clients"));
    }

    public Map<String, Object> createClient(Authentication authentication, Map<String, Object> payload) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> clientPayload = new LinkedHashMap<>();
        clientPayload.put("archived", false);
        clientPayload.putAll(payloadOrEmpty(payload));
        Map<String, Object> client = createEntity(clientPayload);
        state.get("clients").add(client);
        pushAudit(state, actorId(authentication), "ADD_CLIENT", "Client", clean(client.get("id")), null, client, Map.of());
        saveState(state);
        return client;
    }

    public Map<String, Object> updateClient(Authentication authentication, String clientId, Map<String, Object> payload) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> client = findById(state.get("clients"), clientId);
        if (client == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Client not found"));
        }
        Map<String, Object> before = new LinkedHashMap<>(client);
        client.putAll(payloadOrEmpty(payload));
        client.put("updatedAt", nowIso());
        pushAudit(state, actorId(authentication), "UPDATE_CLIENT", "Client", clientId, before, client, Map.of());
        saveState(state);
        return client;
    }

    public List<Map<String, Object>> years() {
        return copyRows(loadState().get("clientYears"));
    }

    public Map<String, Object> createYear(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        String clientId = clean(first(input, "clientId", "client_id"));
        String financialYear = normalizeFinancialYear(first(input, "financialYear", "financial_year"));
        if (financialYear.isBlank()) {
            financialYear = clean(first(input, "financialYear", "financial_year"));
        }
        String normalizedYear = normalizeFinancialYear(financialYear);
        for (Map<String, Object> row : state.get("clientYears")) {
            if (clean(row.get("clientId")).equals(clientId) && normalizeFinancialYear(row.get("financialYear")).equals(normalizedYear)) {
                return row;
            }
        }
        Map<String, Object> yearPayload = new LinkedHashMap<>();
        yearPayload.put("locked", false);
        yearPayload.putAll(input);
        yearPayload.put("clientId", clientId);
        yearPayload.put("financialYear", financialYear);
        yearPayload.put("assessmentYear", defaultText(first(input, "assessmentYear", "assessment_year"), assessmentYearFromFy(financialYear)));
        Map<String, Object> year = createEntity(yearPayload);
        state.get("clientYears").add(year);
        pushAudit(state, actorId(authentication), "ADD_YEAR", "ClientYear", clean(year.get("id")), null, year, Map.of());
        saveState(state);
        return year;
    }

    public Map<String, Object> profileUploadConfig(Map<String, String> params) {
        String entityId = firstParam(params, "entity_id", "entityId");
        if (entityId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "entity_id is required");
        }
        boolean includeDeleted = "true".equalsIgnoreCase(firstParam(params, "include_deleted"));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : loadState().get("profileUploadConfigs")) {
            if (!entityId.equals(clean(row.get("entity_id")))) {
                continue;
            }
            if (!includeDeleted && "deleted".equals(profileUploadConfigStatus(row.get("status")))) {
                continue;
            }
            rows.add(new LinkedHashMap<>(row));
        }
        rows.sort(Comparator.comparing(this::profileUploadSortKey));
        return map("entity_id", entityId, "rows", rows);
    }

    public Map<String, Object> profileCustomers(Map<String, String> params) {
        String entityId = firstParam(params, "entity_id", "entityId");
        if (entityId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "entity_id is required");
        }
        boolean includeDeleted = "true".equalsIgnoreCase(firstParam(params, "include_deleted"));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : loadState().get("customerProfiles")) {
            if (!entityId.equals(clean(row.get("entity_id")))) {
                continue;
            }
            if (!includeDeleted && !activeCustomerProfile(row)) {
                continue;
            }
            rows.add(new LinkedHashMap<>(row));
        }
        rows.sort(Comparator.comparing(row -> clean(row.get("customer_name")).toLowerCase(Locale.ROOT)));
        return map("entity_id", entityId, "rows", rows);
    }

    private Map<String, List<Map<String, Object>>> loadState() {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT data FROM compliance_26as_state WHERE id = ? LIMIT 1", STATE_ROW_ID);
            if (rows.isEmpty()) {
                Map<String, List<Map<String, Object>>> state = emptyState();
                saveState(state);
                return state;
            }
            return normalizeState(rows.get(0).get("data"));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private void saveState(Map<String, List<Map<String, Object>>> state) {
        try {
            jdbc().update("""
                    INSERT INTO compliance_26as_state (id, version, saved_at, data)
                    VALUES (?, 1, NOW(), CAST(? AS jsonb))
                    ON CONFLICT (id)
                    DO UPDATE SET version = EXCLUDED.version,
                                  saved_at = EXCLUDED.saved_at,
                                  data = EXCLUDED.data
                    """, STATE_ROW_ID, json(normalizeState(state)));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, List<Map<String, Object>>> emptyState() {
        Map<String, List<Map<String, Object>>> state = new LinkedHashMap<>();
        for (String key : STATE_ARRAY_KEYS) {
            state.put(key, new ArrayList<>());
        }
        return state;
    }

    private Map<String, List<Map<String, Object>>> normalizeState(Object raw) {
        Object parsed = raw;
        if (raw instanceof String string) {
            parsed = parseJson(string);
        } else if (!(raw instanceof Map<?, ?>) && raw != null) {
            parsed = parseJson(raw.toString());
        }
        Map<String, List<Map<String, Object>>> state = emptyState();
        if (!(parsed instanceof Map<?, ?> map)) {
            return state;
        }
        for (String key : STATE_ARRAY_KEYS) {
            Object value = map.get(key);
            if (!(value instanceof List<?> list)) {
                continue;
            }
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Object item : list) {
                if (item instanceof Map<?, ?> rawRow) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    rawRow.forEach((rowKey, rowValue) -> row.put(String.valueOf(rowKey), normalizeValue(rowValue)));
                    rows.add(row);
                }
            }
            state.put(key, rows);
        }
        return state;
    }

    private Object normalizeValue(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            map.forEach((key, item) -> result.put(String.valueOf(key), normalizeValue(item)));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>();
            for (Object item : list) {
                result.add(normalizeValue(item));
            }
            return result;
        }
        return value;
    }

    private List<Map<String, Object>> copyRows(List<Map<String, Object>> rows) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            result.add(new LinkedHashMap<>(row));
        }
        return result;
    }

    private List<Map<String, Object>> filterByScope(List<Map<String, Object>> rows, Set<String> scope) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            if (rowMatchesScope(row, scope)) {
                result.add(row);
            }
        }
        return result;
    }

    private Set<String> scopeValues(Map<String, String> params) {
        Set<String> values = new LinkedHashSet<>();
        for (String key : List.of("entity_id", "entityId", "clientId", "client_id", "company_id", "companyId")) {
            String value = firstParam(params, key);
            if (!value.isBlank()) {
                values.add(value);
            }
        }
        return values;
    }

    private boolean rowMatchesScope(Map<String, Object> row, Set<String> scope) {
        if (scope.isEmpty()) {
            return true;
        }
        for (String key : List.of("id", "clientId", "client_id", "entity_id", "entityId", "externalEntityId", "external_entity_id", "company_id", "companyId")) {
            if (scope.contains(clean(row.get(key)))) {
                return true;
            }
        }
        return false;
    }

    private double firstAmount(Map<String, Object> row, String... keys) {
        for (String key : keys) {
            Object value = row.get(key);
            if (value != null && !clean(value).isBlank()) {
                return number(value);
            }
        }
        return 0.0;
    }

    private double number(Object value) {
        if (value == null || value instanceof Boolean) {
            return 0.0;
        }
        try {
            return Double.parseDouble(clean(value).replace(",", ""));
        } catch (NumberFormatException exc) {
            return 0.0;
        }
    }

    private boolean asBoolean(Object value) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = clean(value).toLowerCase(Locale.ROOT);
        return Set.of("true", "yes", "y", "1").contains(text);
    }

    private Map<String, Object> createEntity(Map<String, Object> payload) {
        String timestamp = nowIso();
        Map<String, Object> entity = new LinkedHashMap<>();
        entity.put("id", UUID.randomUUID().toString());
        entity.put("createdAt", timestamp);
        entity.put("updatedAt", timestamp);
        entity.putAll(payload);
        return entity;
    }

    private void pushAudit(
            Map<String, List<Map<String, Object>>> state,
            String actorId,
            String action,
            String entityName,
            String entityId,
            Object before,
            Object after,
            Map<String, Object> meta
    ) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("actorId", actorId == null || actorId.isBlank() ? "system" : actorId);
        payload.put("userId", actorId == null || actorId.isBlank() ? "system" : actorId);
        payload.put("action", action);
        payload.put("entityName", entityName);
        payload.put("entityType", entityName);
        payload.put("entityId", entityId);
        payload.put("before", before);
        payload.put("after", after);
        payload.put("timestamp", nowIso());
        payload.put("reconciliationRunId", meta.get("reconciliationRunId"));
        payload.put("clientId", meta.get("clientId"));
        payload.put("clientYearId", meta.get("clientYearId"));
        state.get("auditLogs").add(createEntity(payload));
    }

    private Map<String, Object> findById(List<Map<String, Object>> rows, String rowId) {
        for (Map<String, Object> row : rows) {
            if (clean(row.get("id")).equals(clean(rowId))) {
                return row;
            }
        }
        return null;
    }

    private String normalizeFinancialYear(Object value) {
        String text = clean(value).toUpperCase(Locale.ROOT).replaceAll("^F\\.?\\s*Y\\.?\\s*:?", "").replace(" ", "");
        if (text.isBlank()) {
            return "";
        }
        Matcher full = FULL_FY.matcher(text);
        if (full.find()) {
            String end = full.group(2);
            return full.group(1) + "-" + end.substring(Math.max(0, end.length() - 2));
        }
        Matcher shortMatch = SHORT_FY.matcher(text);
        if (shortMatch.find()) {
            return shortMatch.group(1) + "-" + shortMatch.group(2);
        }
        if (text.length() == 7 && (text.charAt(4) == '-' || text.charAt(4) == '/')) {
            return text.substring(0, 4) + "-" + text.substring(text.length() - 2);
        }
        return text;
    }

    private String assessmentYearFromFy(String financialYear) {
        try {
            int start = Integer.parseInt(clean(financialYear).split("-")[0]);
            int ayStart = start + 1;
            return ayStart + "-" + String.format("%02d", (ayStart + 1) % 100);
        } catch (RuntimeException exc) {
            return "";
        }
    }

    private String profileUploadConfigStatus(Object value) {
        String raw = clean(value).toLowerCase(Locale.ROOT);
        if ("deleted".equals(raw)) {
            return "deleted";
        }
        if ("inactive".equals(raw)) {
            return "inactive";
        }
        return "active";
    }

    private String profileUploadSortKey(Map<String, Object> row) {
        Object payload = row.get("payload");
        if (payload instanceof Map<?, ?> rawMap) {
            Map<String, Object> payloadMap = new LinkedHashMap<>();
            rawMap.forEach((key, value) -> payloadMap.put(String.valueOf(key), value));
            String key = defaultText(payloadMap.get("branch_name"), defaultText(payloadMap.get("tally_name"), row.get("record_key")));
            return key.toLowerCase(Locale.ROOT);
        }
        return clean(row.get("record_key")).toLowerCase(Locale.ROOT);
    }

    private boolean activeCustomerProfile(Map<String, Object> row) {
        return !"deleted".equals(clean(row.getOrDefault("status", "active")).toLowerCase(Locale.ROOT));
    }

    private Object first(Map<String, Object> payload, String... keys) {
        for (String key : keys) {
            if (payload.containsKey(key)) {
                return payload.get(key);
            }
        }
        return null;
    }

    private String firstParam(Map<String, String> params, String... keys) {
        for (String key : keys) {
            String value = params.get(key);
            if (value != null && !value.trim().isBlank()) {
                return value.trim();
            }
        }
        return "";
    }

    private String defaultText(Object value, Object fallback) {
        String text = clean(value);
        return text.isBlank() ? clean(fallback) : text;
    }

    private Map<String, Object> payloadOrEmpty(Map<String, Object> payload) {
        return payload == null ? Map.of() : payload;
    }

    private Object parseJson(String raw) {
        try {
            return objectMapper.readValue(raw, JSON_VALUE);
        } catch (Exception exc) {
            return Map.of();
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value == null ? Map.of() : value);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private String actorId(Authentication authentication) {
        try {
            AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
            return String.valueOf(user.id());
        } catch (RuntimeException exc) {
            return "system";
        }
    }

    private String nowIso() {
        return OffsetDateTime.now(ZoneOffset.UTC).toString().replace("+00:00", "Z");
    }

    private String clean(Object raw) {
        return raw == null ? "" : String.valueOf(raw).trim();
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database profile is not active for Java backend.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not available for 26AS Java routes: " + exc.getMessage());
    }

    private static Map<String, Object> map(Object... values) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < values.length - 1; i += 2) {
            map.put(String.valueOf(values[i]), values[i + 1]);
        }
        return map;
    }
}
