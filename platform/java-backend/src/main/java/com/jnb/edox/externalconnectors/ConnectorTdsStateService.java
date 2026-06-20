package com.jnb.edox.externalconnectors;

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

import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

@Service
public class ConnectorTdsStateService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final int STATE_ROW_ID = 1;
    private static final String CONNECTOR_TABLE = "external_connector_state";
    private static final String TDS_TABLE = "compliance_tds_state";
    private static final String BOUNDARY = "python_browser_automation_agent";
    private static final List<String> CONNECTOR_STATE_KEYS = List.of(
            "connectors",
            "legacyClients",
            "legacyData",
            "logs",
            "tracesSessions",
            "tracesDownloads",
            "tracesHistory",
            "taxCreditHistory",
            "incomeTaxSessions",
            "incomeTaxFiles",
            "incomeTaxJobs",
            "incomeTaxReturns",
            "incomeTaxEpayRows"
    );
    private static final List<String> TDS_STATE_KEYS = List.of(
            "tdsRecords",
            "tdsSavedData",
            "tdsMasters",
            "tdsDeductees",
            "tdsLowerNoDeduction",
            "tdsAdjustments",
            "tdsJobs",
            "tdsFilingSetups",
            "tdsFilingEntities",
            "tdsFilingFiles",
            "tdsFilingReports",
            "tdsForm3cdBundles",
            "tdsAuditLogs",
            "tdsSettings",
            "tdsTraces"
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public ConnectorTdsStateService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public record FileResponse(byte[] content, String contentType, String filename) {
    }

    public Object listExternalConnectors(Authentication authentication) {
        requireUser(authentication);
        Map<String, List<Map<String, Object>>> state = loadState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS);
        List<Map<String, Object>> connectors = state.get("connectors");
        if (connectors.isEmpty()) {
            connectors = defaultConnectors();
            state.put("connectors", new ArrayList<>(connectors));
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
        }
        return connectors.stream()
                .sorted(Comparator.comparing(row -> firstText(row.get("name"), row.get("slug"))))
                .map(this::copy)
                .toList();
    }

    public Object handleExternalLogs(Authentication authentication, String method, Map<String, String> params, Map<String, Object> payload) {
        requireUser(authentication);
        Map<String, List<Map<String, Object>>> state = loadState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS);
        if ("POST".equalsIgnoreCase(method)) {
            Map<String, Object> row = withAuditFields(payload);
            row.put("id", firstText(row.get("id"), UUID.randomUUID().toString()));
            state.get("logs").add(row);
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return map("success", true, "row", row);
        }
        long entityId = entityId(params, payload);
        List<Map<String, Object>> rows = rowsForEntity(state.get("logs"), entityId);
        return map("rows", rows, "items", rows, "total", rows.size());
    }

    public Object handleTraces(Authentication authentication, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        requireUser(authentication);
        String normalized = normalizePath(path);
        Map<String, List<Map<String, Object>>> state = loadState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS);
        long entityId = entityId(params, payload);
        String sessionType = firstText(params.get("sessionType"), value(payload, "sessionType"), "deductor").toLowerCase(Locale.ROOT);

        if (normalized.isBlank() || "health".equals(normalized)) {
            return map("status", "ok", "service", "external-connectors-traces", "runtime", "java-spring-boot");
        }
        if ("clients".equals(normalized)) {
            return legacyClients(state);
        }
        if ("data".equals(normalized)) {
            List<Map<String, Object>> rows = rowsForEntity(state.get("legacyData"), entityId);
            return rows;
        }
        if ("credential-status".equals(normalized)) {
            return map("success", true, "configured", false, "status", "not_configured");
        }
        if ("authenticate".equals(normalized) || "fetch".equals(normalized)) {
            return boundary("traces." + normalized, "Legacy TRACES connector action is owned by the browser automation boundary.");
        }
        if (normalized.startsWith("status/")) {
            long scopedEntity = asLong(after(normalized, "status/"), entityId);
            return tracesStatus(state, scopedEntity, sessionType);
        }
        if (normalized.equals("session-status")) {
            return tracesStatus(state, entityId, sessionType);
        }
        if (normalized.equals("close-session") || normalized.equals("logout")) {
            updateTracesSession(state, entityId, sessionType, "INACTIVE", null);
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return map("success", true, "status", "INACTIVE", "sessionStatus", "INACTIVE");
        }
        if (normalized.equals("downloads/cache") || normalized.equals("cached-rows") || normalized.equals("statement-status/cached-rows")) {
            List<Map<String, Object>> rows = tracesRows(state.get("tracesDownloads"), entityId, sessionType);
            return map("success", true, "rows", rows, "items", rows, "total", rows.size(), "sessionType", sessionType);
        }
        if (normalized.equals("downloads/history")) {
            List<Map<String, Object>> rows = tracesRows(state.get("tracesHistory"), entityId, sessionType);
            return map("success", true, "rows", rows, "items", rows, "total", rows.size(), "sessionType", sessionType);
        }
        if (normalized.equals("downloads/history/download") || normalized.startsWith("downloads/history/download/")) {
            String documentId = firstText(params.get("document_id"), params.get("documentId"), after(normalized, "downloads/history/download/"), params.get("request_number"));
            return tracesFile(state.get("tracesHistory"), entityId, sessionType, documentId, "traces-history-" + firstText(documentId, "download") + ".zip");
        }
        if ("DELETE".equalsIgnoreCase(method) && normalized.startsWith("downloads/history/")) {
            String documentId = after(normalized, "downloads/history/");
            boolean removed = removeById(state.get("tracesHistory"), documentId);
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return map("success", true, "deleted", removed, "document_id", documentId);
        }
        if ("DELETE".equalsIgnoreCase(method) && normalized.startsWith("downloads/")) {
            String documentId = after(normalized, "downloads/");
            boolean removed = removeById(state.get("tracesDownloads"), documentId);
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return map("success", true, "deleted", removed, "id", documentId);
        }
        if (normalized.equals("select-row") || normalized.equals("downloads/select-row")) {
            Map<String, Object> row = withAuditFields(accessMap(value(payload, "row")));
            String requestNumber = firstText(value(payload, "request_number"), value(payload, "requestNumber"), row.get("request_number"), row.get("requestNumber"), UUID.randomUUID().toString());
            row.put("id", firstText(row.get("id"), requestNumber));
            row.put("request_number", requestNumber);
            row.put("requestNumber", requestNumber);
            row.put("entity_id", entityId);
            row.put("sessionType", sessionType);
            row.put("traces_status", firstText(row.get("traces_status"), row.get("status"), "Selected"));
            upsertById(state.get("tracesDownloads"), row);
            upsertById(state.get("tracesHistory"), row);
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return map("success", true, "row", row);
        }
        if (normalized.equals("download") || normalized.equals("downloads/download") || normalized.equals("downloads/redownload")) {
            String documentId = firstText(value(payload, "id"), value(payload, "requestNumber"), value(payload, "request_number"));
            return tracesFile(state.get("tracesHistory"), entityId, sessionType, documentId, "traces-" + firstText(documentId, "download") + ".zip");
        }
        if (normalized.equals("taxpayer/tax-credit/history")) {
            List<Map<String, Object>> rows = rowsForEntity(state.get("taxCreditHistory"), entityId);
            return map("success", true, "rows", rows, "items", rows, "total", rows.size());
        }
        if (normalized.startsWith("taxpayer/tax-credit/history/download/")) {
            String documentId = after(normalized, "taxpayer/tax-credit/history/download/");
            return tracesFile(state.get("taxCreditHistory"), entityId, "taxpayer", documentId, "tax-credit-" + documentId + ".zip");
        }
        if ("DELETE".equalsIgnoreCase(method) && normalized.startsWith("taxpayer/tax-credit/history/")) {
            String documentId = after(normalized, "taxpayer/tax-credit/history/");
            boolean removed = removeById(state.get("taxCreditHistory"), documentId);
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return map("success", true, "deleted", removed, "document_id", documentId);
        }
        if (normalized.equals("taxpayer/form26as/confirm-request") || normalized.equals("taxpayer/form26as/cancel-request") || normalized.equals("taxpayer/tax-credit/view-download")) {
            return boundary("traces." + normalized, "TRACES taxpayer portal work is routed through the external browser automation boundary.");
        }
        if (isTracesLiveAction(normalized)) {
            return boundary("traces." + normalized, "TRACES browser automation is external to Java. Use the approved automation-agent boundary.");
        }
        return map("success", true, "status", "ok", "path", normalized, "rows", List.of(), "items", List.of(), "total", 0);
    }

    public Object handleIncomeTax(Authentication authentication, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        requireUser(authentication);
        String normalized = normalizePath(path);
        Map<String, List<Map<String, Object>>> state = loadState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS);
        long entityId = entityId(params, payload);
        String workflowType = firstText(params.get("workflowType"), value(payload, "workflowType"), "deductor");

        if (normalized.isBlank() || "health".equals(normalized)) {
            return envelope(map("status", "ok", "service", "external-connectors-income-tax", "runtime", "java-spring-boot"));
        }
        if ("years".equals(normalized)) {
            return envelope(map("years", List.of("2026-27", "2025-26", "2024-25"), "workflowType", workflowType));
        }
        if (normalized.equals("session-status") || normalized.equals("session/status")) {
            return envelope(incomeTaxSession(state, entityId, workflowType));
        }
        if (normalized.equals("session/logout")) {
            updateIncomeTaxSession(state, entityId, workflowType, "INACTIVE");
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return envelope(incomeTaxSession(state, entityId, workflowType));
        }
        if (normalized.equals("files")) {
            List<Map<String, Object>> rows = filterIncomeTaxRows(state.get("incomeTaxFiles"), entityId, workflowType, params);
            return envelope(map("items", rows, "rows", rows, "total", rows.size(), "workflowType", workflowType, "entity_id", entityId));
        }
        if (normalized.startsWith("files/")) {
            String fileId = after(normalized, "files/");
            if ("DELETE".equalsIgnoreCase(method)) {
                boolean removed = removeById(state.get("incomeTaxFiles"), fileId);
                saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
                return envelope(map("deleted", removed, "fileId", fileId));
            }
            Map<String, Object> file = findById(state.get("incomeTaxFiles"), fileId);
            String fileName = firstText(file == null ? null : file.get("fileName"), "income-tax-" + fileId + ".txt");
            byte[] content = file == null ? ("Income Tax file " + fileId).getBytes(StandardCharsets.UTF_8) : decodeContent(file.get("content"), "Income Tax file " + fileId);
            return new FileResponse(content, firstText(file == null ? null : file.get("mimeType"), "text/plain"), fileName);
        }
        if (normalized.equals("filed-returns")) {
            List<Map<String, Object>> rows = filterIncomeTaxRows(state.get("incomeTaxReturns"), entityId, workflowType, params);
            return envelope(map("workflowType", workflowType, "groupedRows", List.of(), "allRows", rows, "totalGroups", 0, "totalRows", rows.size(), "entity_id", entityId));
        }
        if (normalized.equals("jobs")) {
            List<Map<String, Object>> rows = filterIncomeTaxRows(state.get("incomeTaxJobs"), entityId, workflowType, params);
            return envelope(map("items", rows, "rows", rows, "total", rows.size()));
        }
        if (normalized.startsWith("jobs/")) {
            String jobId = after(normalized, "jobs/");
            Map<String, Object> job = findById(state.get("incomeTaxJobs"), jobId);
            return envelope(map("job", job == null ? job(jobId, "unknown", "not_found", workflowType, entityId) : job));
        }
        if (normalized.equals("26as/prepare")) {
            return envelope(map(
                    "workflowType", workflowType,
                    "status", "ready",
                    "assessmentYears", assessmentYearOptions(),
                    "viewTypes", List.of(option("HTML", "HTML"), option("PDF", "PDF"), option("Excel", "Excel"), option("Text", "Text"))
            ));
        }
        if (normalized.startsWith("26as/export-status/")) {
            String jobId = after(normalized, "26as/export-status/");
            Map<String, Object> job = findById(state.get("incomeTaxJobs"), jobId);
            return envelope(job == null ? job(jobId, "26as_export", "boundary_pending", workflowType, entityId) : job);
        }
        if (normalized.equals("epay-tax/rows")) {
            List<Map<String, Object>> rows = filterIncomeTaxRows(state.get("incomeTaxEpayRows"), entityId, workflowType, params);
            String tabKey = firstText(params.get("tabKey"), "saved_drafts");
            return envelope(map(
                    "items", rows,
                    "total", rows.size(),
                    "page", asLong(params.get("page"), 1),
                    "pageSize", asLong(params.get("pageSize"), 50),
                    "tabKey", tabKey,
                    "tabLabel", labelize(tabKey),
                    "tabs", List.of(tab("saved_drafts", "Saved Drafts", rows.size()), tab("generated_challans", "Generated Challans", 0), tab("payment_history", "Payment History", 0)),
                    "entity_id", entityId,
                    "workflowType", workflowType
            ));
        }
        if (isIncomeTaxLiveAction(normalized)) {
            Map<String, Object> job = job(UUID.randomUUID().toString(), normalized.replace("/", "_"), "boundary_pending", workflowType, entityId);
            job.put("message", "Income Tax portal browser work is routed through the external automation boundary.");
            state.get("incomeTaxJobs").add(job);
            saveState(CONNECTOR_TABLE, CONNECTOR_STATE_KEYS, state);
            return envelope(map("status", "boundary_pending", "boundary", BOUNDARY, "jobId", job.get("jobId"), "job", job, "workflowType", workflowType, "entity_id", entityId));
        }
        return envelope(map("status", "ok", "path", normalized, "workflowType", workflowType, "entity_id", entityId));
    }

    public Object handleComplianceTds(Authentication authentication, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        AuthenticatedUser user = requireUser(authentication);
        String normalized = normalizePath(path);
        Map<String, List<Map<String, Object>>> state = loadState(TDS_TABLE, TDS_STATE_KEYS);

        if (normalized.isBlank() || "health".equals(normalized)) {
            return map("status", "ok", "service", "compliance-tds", "runtime", "java-spring-boot");
        }
        if (isFileResponsePath(normalized)) {
            return tdsFile(normalized, params);
        }
        if ("landing".equals(normalized)) {
            return tdsLanding(state);
        }
        if ("bootstrap".equals(normalized)) {
            return tdsBootstrap(state);
        }
        if (normalized.startsWith("filing/")) {
            Object result = handleTdsFiling(state, method, after(normalized, "filing/"), params, payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return result;
        }
        if (normalized.startsWith("form-3cd/")) {
            Object result = handleForm3cd(state, method, after(normalized, "form-3cd/"), params, payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return result;
        }
        if (normalized.startsWith("deductees/traces/playwright/")) {
            return boundary("compliance.tds." + normalized, "Deductee PAN TRACES Playwright work remains outside Java.");
        }
        if (normalized.equals("records/upsert")) {
            Map<String, Object> row = accessMap(value(payload, "payload"));
            row.put("record_type", firstText(value(payload, "record_type"), row.get("record_type"), "transaction"));
            row.put("record_key", firstText(value(payload, "record_key"), row.get("record_key"), UUID.randomUUID().toString()));
            row.put("updated_by", user.username());
            row.put("updated_at", now());
            upsertByKey(state.get("tdsRecords"), row, "record_key");
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return map("success", true, "row", row, "record", row);
        }
        if (normalized.equals("consolidation/upload")) {
            String type = firstText(value(payload, "upload_type"), "transactions");
            List<Map<String, Object>> rows = materializeRows(listValue(value(payload, "rows")), "record_key");
            for (Map<String, Object> row : rows) {
                row.put("record_type", type);
                row.put("updated_at", now());
                upsertByKey(state.get("tdsRecords"), row, "record_key");
            }
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return map("success", true, "upload_type", type, "rows", rows, "total", rows.size());
        }
        if (normalized.equals("compute/run")) {
            List<Map<String, Object>> rows = computedRows(state);
            return map("success", true, "rows", rows, "items", rows, "total", rows.size(), "summary", tdsSummary(rows), "audit", auditRow(user.username(), "compute_run", rows.size()));
        }
        if (normalized.startsWith("ingestion/")) {
            Object result = handleTdsIngestion(state, method, after(normalized, "ingestion/"), params, payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return result;
        }
        if (normalized.startsWith("traces/")) {
            Object result = handleTdsTraces(state, method, after(normalized, "traces/"), params, payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return result;
        }
        if (normalized.startsWith("masters/")) {
            Object result = handleTdsMasters(state, method, after(normalized, "masters/"), params, payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return result;
        }
        if (normalized.startsWith("deductees")) {
            Object result = handleDeductees(state, method, normalized, params, payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return result;
        }
        if (normalized.startsWith("lower-no-deduction/")) {
            Object result = handleLowerNoDeduction(state, method, after(normalized, "lower-no-deduction/"), params, payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return result;
        }
        if (normalized.startsWith("variance/tolerance") && "POST".equalsIgnoreCase(method)) {
            upsertSetting(state, "varianceTolerance", payload);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return map("success", true, "settings", payload);
        }
        if (normalized.startsWith("adjustments/save")) {
            List<Map<String, Object>> rows = materializeRows(listValue(value(payload, "entries")), "id");
            state.get("tdsAdjustments").addAll(rows);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return map("success", true, "rows", rows, "total", rows.size());
        }
        if (isTdsMutation(normalized, method)) {
            Map<String, Object> audit = auditRow(user.username(), normalized, 1);
            state.get("tdsAuditLogs").add(audit);
            saveState(TDS_TABLE, TDS_STATE_KEYS, state);
            return map("success", true, "status", "saved", "path", normalized, "audit", audit);
        }
        return tdsListResponse(state, normalized, params);
    }

    public Object handleTracesSession(Authentication authentication, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        requireUser(authentication);
        String normalized = normalizePath(path);
        if (normalized.isBlank() || "status".equals(normalized)) {
            return map("status", "INACTIVE", "active", false, "boundary", BOUNDARY);
        }
        return boundary("traces.session." + normalized, "TRACES session browser control stays in the external automation boundary.");
    }

    private Object handleTdsFiling(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        if ("manifest".equals(path)) {
            return map("forms", List.of("24Q", "26Q", "27Q"), "quarters", quarters(), "entities", List.of("deductors", "deductees", "challans", "deductions"));
        }
        if ("setup/save".equals(path)) {
            Map<String, Object> row = withId(payload, "filing_id");
            row.put("status", firstText(row.get("status"), "Draft"));
            upsertByKey(state.get("tdsFilingSetups"), row, "filing_id");
            return row;
        }
        if ("setup/list".equals(path)) {
            List<Map<String, Object>> rows = new ArrayList<>(state.get("tdsFilingSetups"));
            return map("rows", rows, "items", rows, "total", rows.size());
        }
        if (path.startsWith("setup/") && path.endsWith("/status")) {
            String filingId = path.split("/")[1];
            Map<String, Object> row = findByKey(state.get("tdsFilingSetups"), "filing_id", filingId);
            if (row == null) {
                row = map("filing_id", filingId);
                state.get("tdsFilingSetups").add(row);
            }
            row.put("status", firstText(value(payload, "status"), "Draft"));
            row.put("updated_at", now());
            return row;
        }
        if (path.startsWith("setup/")) {
            String filingId = after(path, "setup/");
            if ("DELETE".equalsIgnoreCase(method)) {
                return map("success", true, "deleted", removeByKey(state.get("tdsFilingSetups"), "filing_id", filingId), "filing_id", filingId);
            }
            Map<String, Object> row = findByKey(state.get("tdsFilingSetups"), "filing_id", filingId);
            return row == null ? map("filing_id", filingId, "status", "Draft") : row;
        }
        if (path.startsWith("dashboard/")) {
            return map("summary", tdsSummary(computedRows(state)), "validation", map("open", 0, "resolved", 0), "recent_activity", state.get("tdsAuditLogs"));
        }
        if (path.startsWith("entities/")) {
            return handleFilingEntity(state, method, after(path, "entities/"), params, payload);
        }
        if (path.equals("compute/auto")) {
            return map("success", true, "status", "completed", "summary", tdsSummary(computedRows(state)));
        }
        if (path.startsWith("validation/")) {
            return handleValidation(state, path, payload);
        }
        if (path.startsWith("generation/return") || path.startsWith("generation/fvu")) {
            return handleGeneration(state, path, payload);
        }
        if (path.startsWith("corrections/")) {
            return map("success", true, "status", "boundary_pending", "boundary", BOUNDARY, "rows", List.of(), "total", 0);
        }
        if (path.startsWith("forms/")) {
            return map("rows", List.of(), "items", List.of(), "total", 0);
        }
        if (path.startsWith("reports/generate")) {
            Map<String, Object> row = withId(payload, "snapshot_id");
            state.get("tdsFilingReports").add(row);
            return row;
        }
        if (path.startsWith("reports/snapshots")) {
            List<Map<String, Object>> rows = state.get("tdsFilingReports");
            return map("rows", rows, "items", rows, "total", rows.size());
        }
        if (path.startsWith("history/")) {
            List<Map<String, Object>> rows = state.get("tdsAuditLogs");
            return map("rows", rows, "items", rows, "total", rows.size());
        }
        return map("success", true, "path", "filing/" + path, "rows", List.of(), "total", 0);
    }

    private Object handleForm3cd(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        if ("manifest".equals(path)) {
            return map("clauses", List.of("17", "21", "21B", "34"), "statuses", List.of("Draft", "Finalized"));
        }
        if ("load".equals(path)) {
            long companyId = entityId(params, payload);
            Map<String, Object> row = state.get("tdsForm3cdBundles").stream()
                    .filter(item -> asLong(item.get("company_id"), 0L) == companyId)
                    .findFirst()
                    .orElse(map("company_id", companyId, "clauses", List.of(), "status", "Draft"));
            return map("bundle", row, "clauses", firstList(row.get("clauses")));
        }
        if (List.of("save", "save-from-payload", "refresh", "finalize", "unlock").contains(path)) {
            Map<String, Object> row = withId(payload, "bundle_id");
            row.put("company_id", entityId(params, payload));
            row.put("status", "finalize".equals(path) ? "Finalized" : "Draft");
            row.put("updated_at", now());
            upsertByKey(state.get("tdsForm3cdBundles"), row, "bundle_id");
            return map("success", true, "bundle", row);
        }
        if ("audit".equals(path)) {
            List<Map<String, Object>> rows = state.get("tdsAuditLogs");
            return map("rows", rows, "items", rows, "total", rows.size());
        }
        return map("success", true, "path", "form-3cd/" + path);
    }

    private Object handleTdsIngestion(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        if (path.endsWith("/validate/start") || path.endsWith("/commit/start")) {
            String ingestionType = path.split("/")[0];
            Map<String, Object> job = tdsJob(ingestionType, path.contains("commit") ? "commit" : "validate", "completed");
            state.get("tdsJobs").add(job);
            return job;
        }
        if (path.endsWith("/validate/status") || path.endsWith("/commit/status")) {
            String jobId = firstText(params.get("job_id"), params.get("jobId"));
            Map<String, Object> row = findByKey(state.get("tdsJobs"), "job_id", jobId);
            return row == null ? tdsJob(path.split("/")[0], path.contains("commit") ? "commit" : "validate", "completed") : row;
        }
        if (path.endsWith("/validate/rows")) {
            List<Map<String, Object>> rows = computedRows(state);
            return map("rows", rows, "items", rows, "total", rows.size(), "page", 1, "page_size", rows.size(), "has_more", false);
        }
        if (path.endsWith("/validate")) {
            String ingestionType = path.split("/")[0];
            List<Map<String, Object>> rows = materializeRows(listValue(value(payload, "rows")), "record_key");
            return map("success", true, "ingestion_type", ingestionType, "rows", rows, "valid_rows", rows.size(), "invalid_rows", 0, "total", rows.size());
        }
        if (path.equals("traces/parse")) {
            return map("success", true, "rows", List.of(), "summary", map("row_count", 0));
        }
        if (path.startsWith("traces/export")) {
            return tdsFile("ingestion/" + path, params);
        }
        if (path.endsWith("/save-summary") || path.equals("chart_of_accounts/save-summary")) {
            String ingestionType = path.split("/")[0];
            List<Map<String, Object>> rows = materializeRows(firstNonEmptyList(value(payload, "rows"), value(payload, "items")), "record_key");
            for (Map<String, Object> row : rows) {
                row.put("ingestion_type", ingestionType);
                upsertByKey(state.get("tdsSavedData"), row, "record_key");
            }
            return map("success", true, "rows", rows, "items", rows, "total", rows.size(), "summary", tdsSummary(rows));
        }
        if (path.endsWith("/save-summary/rows")) {
            List<Map<String, Object>> rows = rowsByType(state.get("tdsSavedData"), path.split("/")[0]);
            return map("rows", rows, "items", rows, "total", rows.size(), "page", 1, "page_size", rows.size(), "has_more", false, "summary", tdsSummary(rows));
        }
        if (path.endsWith("/saved/options")) {
            return map("options", map("financial_years", List.of("2025-26"), "books", List.of()), "rows", List.of());
        }
        if (path.endsWith("/saved") || path.equals("chart_of_accounts/saved")) {
            String type = path.split("/")[0];
            List<Map<String, Object>> rows = rowsByType(state.get("tdsSavedData"), type);
            return map("rows", rows, "items", rows, "total", rows.size(), "summary", tdsSummary(rows));
        }
        if (path.endsWith("/saved/delete")) {
            List<?> keys = listValue(value(payload, "record_keys"));
            int before = state.get("tdsSavedData").size();
            state.get("tdsSavedData").removeIf(row -> keys.contains(row.get("record_key")));
            return map("success", true, "deleted", before - state.get("tdsSavedData").size());
        }
        if (path.endsWith("/commit")) {
            return map("success", true, "status", "committed", "summary", tdsSummary(computedRows(state)));
        }
        if (path.endsWith("/mappings") || path.endsWith("/tds-ledger-mappings") || path.endsWith("/voucher-mappings") || path.equals("ledger/ignored")) {
            return map("rows", List.of(), "items", List.of(), "total", 0);
        }
        if (path.endsWith("/mappings/save") || path.endsWith("/tds-ledger-mappings/save") || path.endsWith("/voucher-mappings/save")) {
            return map("success", true, "rows", firstList(value(payload, "rows")), "total", firstList(value(payload, "rows")).size());
        }
        return map("success", true, "path", "ingestion/" + path, "rows", List.of(), "total", 0);
    }

    private Object handleTdsTraces(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        if ("save".equals(path) || "conso-request-details".equals(path) && "POST".equalsIgnoreCase(method)) {
            Map<String, Object> row = withId(payload, "traces_id");
            row.put("company_id", entityId(params, payload));
            upsertByKey(state.get("tdsTraces"), row, "traces_id");
            return map("success", true, "row", row);
        }
        if ("saved/latest".equals(path)) {
            List<Map<String, Object>> rows = state.get("tdsTraces");
            return rows.isEmpty() ? map("row", null, "rows", List.of()) : map("row", rows.get(rows.size() - 1), "rows", rows);
        }
        if ("saved/options".equals(path)) {
            return map("options", map("financial_years", List.of("2025-26"), "quarters", quarters()), "rows", state.get("tdsTraces"));
        }
        if ("export".equals(path)) {
            return tdsFile("traces/export", params);
        }
        if ("DELETE".equalsIgnoreCase(method) && "saved".equals(path)) {
            state.get("tdsTraces").clear();
            return map("success", true, "deleted", true);
        }
        return map("success", true, "rows", state.get("tdsTraces"), "total", state.get("tdsTraces").size());
    }

    private Object handleTdsMasters(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        if (path.endsWith("/template")) {
            return tdsFile("masters/" + path, params);
        }
        String area = path.split("/")[0];
        if (path.endsWith("/save")) {
            Map<String, Object> row = accessMap(value(payload, "payload"));
            row.put("area", area);
            row.put("record_key", firstText(value(payload, "record_key"), row.get("record_key"), UUID.randomUUID().toString()));
            row.put("status", firstText(value(payload, "status"), row.get("status"), "active"));
            upsertByKey(state.get("tdsMasters"), row, "record_key");
            return map("success", true, "row", row);
        }
        if (path.endsWith("/upload-preview") || path.endsWith("/upload-commit")) {
            List<Map<String, Object>> rows = materializeRows(listValue(value(payload, "rows")), "record_key");
            if (path.endsWith("/upload-commit")) {
                for (Map<String, Object> row : rows) {
                    row.put("area", area);
                    upsertByKey(state.get("tdsMasters"), row, "record_key");
                }
            }
            return map("success", true, "rows", rows, "total", rows.size(), "valid_rows", rows.size(), "invalid_rows", 0);
        }
        List<Map<String, Object>> rows = state.get("tdsMasters").stream().filter(row -> Objects.equals(firstText(row.get("area")), area)).map(this::copy).toList();
        return map("rows", rows, "items", rows, "total", rows.size(), "area", area);
    }

    private Object handleDeductees(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        if ("deductees".equals(path) && "GET".equalsIgnoreCase(method)) {
            List<Map<String, Object>> rows = rowsForEntity(state.get("tdsDeductees"), entityId(params, payload));
            return map("rows", rows, "items", rows, "total", rows.size());
        }
        if (path.equals("deductees/validate")) {
            List<Map<String, Object>> rows = materializeRows(listValue(value(payload, "rows")), "id");
            return map("success", true, "rows", rows, "valid_rows", rows.size(), "invalid_rows", 0);
        }
        if (path.equals("deductees/upload-preview")) {
            return map("success", true, "rows", List.of(), "valid_rows", 0, "invalid_rows", 0);
        }
        if (path.equals("deductees/batch-save")) {
            List<Map<String, Object>> rows = materializeRows(firstNonEmptyList(value(payload, "rows"), value(payload, "items")), "id");
            for (Map<String, Object> row : rows) {
                row.put("entity_id", entityId(params, payload));
                upsertById(state.get("tdsDeductees"), row);
            }
            return map("success", true, "rows", rows, "total", rows.size());
        }
        if (path.equals("deductees/check-pan-status")) {
            return map("success", true, "pan", value(payload, "pan"), "status", "not_verified", "boundary", BOUNDARY);
        }
        if (path.equals("deductees/capture-captcha")) {
            return boundary("compliance.tds.deductees.capture-captcha", "PAN verification captcha capture stays in the external browser automation boundary.");
        }
        return map("success", true, "path", path);
    }

    private Object handleLowerNoDeduction(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        if ("list".equals(path)) {
            List<Map<String, Object>> rows = rowsForEntity(state.get("tdsLowerNoDeduction"), entityId(params, payload));
            return map("rows", rows, "items", rows, "total", rows.size());
        }
        if ("save".equals(path)) {
            Map<String, Object> row = withId(payload, "certificate_id");
            row.put("entity_id", entityId(params, payload));
            upsertByKey(state.get("tdsLowerNoDeduction"), row, "certificate_id");
            return map("success", true, "row", row);
        }
        if (path.startsWith("delete/")) {
            String id = after(path, "delete/");
            return map("success", true, "deleted", removeByKey(state.get("tdsLowerNoDeduction"), "certificate_id", id), "certificate_id", id);
        }
        if (List.of("validate", "bulk-validate", "upload", "upload-preview").contains(path)) {
            return map("success", true, "rows", state.get("tdsLowerNoDeduction"), "total", state.get("tdsLowerNoDeduction").size());
        }
        return map("success", true, "path", "lower-no-deduction/" + path);
    }

    private Object handleFilingEntity(Map<String, List<Map<String, Object>>> state, String method, String path, Map<String, String> params, Map<String, Object> payload) {
        String[] parts = path.split("/");
        String entity = parts.length == 0 ? "rows" : parts[0];
        if (path.endsWith("/save")) {
            Map<String, Object> row = withId(payload, "record_id");
            row.put("entity_name", entity);
            upsertByKey(state.get("tdsFilingEntities"), row, "record_id");
            return row;
        }
        if (path.endsWith("/bulk-save")) {
            List<Map<String, Object>> rows = materializeRows(firstNonEmptyList(value(payload, "rows"), value(payload, "items")), "record_id");
            for (Map<String, Object> row : rows) {
                row.put("entity_name", entity);
                upsertByKey(state.get("tdsFilingEntities"), row, "record_id");
            }
            return map("success", true, "rows", rows, "total", rows.size());
        }
        if (path.endsWith("/import/preview")) {
            return map("success", true, "preview_id", UUID.randomUUID().toString(), "rows", List.of(), "total", 0);
        }
        if (path.endsWith("/import/commit")) {
            return map("success", true, "committed", true, "rows", List.of(), "total", 0);
        }
        if (parts.length >= 2 && "DELETE".equalsIgnoreCase(method)) {
            return map("success", true, "deleted", removeByKey(state.get("tdsFilingEntities"), "record_id", parts[1]), "record_id", parts[1]);
        }
        List<Map<String, Object>> rows = state.get("tdsFilingEntities").stream().filter(row -> Objects.equals(firstText(row.get("entity_name")), entity)).map(this::copy).toList();
        return map("rows", rows, "items", rows, "total", rows.size(), "entity", entity);
    }

    private Object handleValidation(Map<String, List<Map<String, Object>>> state, String path, Map<String, Object> payload) {
        if (path.equals("validation/run")) {
            return map("success", true, "status", "completed", "errors", List.of(), "warnings", List.of());
        }
        if (path.equals("validation/errors")) {
            return map("rows", List.of(), "items", List.of(), "total", 0);
        }
        if (path.equals("validation/resolve")) {
            return map("success", true, "resolved", listValue(value(payload, "ids")).size());
        }
        return map("success", true, "path", path);
    }

    private Object handleGeneration(Map<String, List<Map<String, Object>>> state, String path, Map<String, Object> payload) {
        if (path.endsWith("/files")) {
            List<Map<String, Object>> rows = state.get("tdsFilingFiles");
            return map("rows", rows, "items", rows, "total", rows.size());
        }
        Map<String, Object> row = withId(payload, "file_id");
        row.put("status", "generated");
        row.put("created_at", now());
        state.get("tdsFilingFiles").add(row);
        return map("success", true, "file", row);
    }

    private Map<String, Object> tdsListResponse(Map<String, List<Map<String, Object>>> state, String path, Map<String, String> params) {
        List<Map<String, Object>> rows = switch (path.split("/")[0]) {
            case "compute", "mapping", "reconciliation", "variance", "challan", "ledger", "accounted", "approval", "reports" -> computedRows(state);
            case "adjustments" -> state.get("tdsAdjustments");
            case "system-controls" -> state.get("tdsAuditLogs");
            default -> computedRows(state);
        };
        Map<String, Object> response = map(
                "success", true,
                "path", path,
                "rows", rows,
                "items", rows,
                "total", rows.size(),
                "summary", tdsSummary(rows),
                "filters", params
        );
        if (path.equals("variance/tolerance")) {
            response.put("amount_tolerance", 1);
            response.put("percentage_tolerance", 0.1);
            response.put("round_off_limit", 5);
        }
        if (path.equals("system-controls/performance-status")) {
            response.put("status", "ok");
            response.put("queue_depth", 0);
        }
        return response;
    }

    private Map<String, Object> tdsLanding(Map<String, List<Map<String, Object>>> state) {
        List<Map<String, Object>> rows = computedRows(state);
        Map<String, Object> summary = tdsSummary(rows);
        Map<String, Object> kpis = map(
                "books_total", summary.get("total_tds"),
                "calculated_total", summary.get("total_tds"),
                "approved_total", 0,
                "challan_remaining", 0,
                "transactions", rows.size(),
                "flagged", summary.get("open_exceptions"),
                "adjustments", state.get("tdsAdjustments").size()
        );
        return map(
                "status", "ok",
                "module", "compliance_tds",
                "summary", summary,
                "kpis", kpis,
                "submodule_status", map(
                        "masters", "ready",
                        "portal-session-manager", "ready",
                        "ingestion", "ready",
                        "computation", "ready",
                        "section-mapping", "ready",
                        "reconciliation", "ready",
                        "variance", "ready",
                        "challan", "ready",
                        "ledger", "ready",
                        "approval", "ready",
                        "reports", "ready",
                        "adjustments", "ready",
                        "3cd-reporting", "ready"
                ),
                "cards", List.of(
                        map("key", "transactions", "label", "Transactions", "count", rows.size()),
                        map("key", "exceptions", "label", "Exceptions", "count", 0),
                        map("key", "approvals", "label", "Approvals", "count", 0)
                ),
                "recent_activity", state.get("tdsAuditLogs")
        );
    }

    private Map<String, Object> tdsBootstrap(Map<String, List<Map<String, Object>>> state) {
        return map(
                "status", "ok",
                "financial_years", List.of("2025-26", "2024-25"),
                "assessment_years", assessmentYearOptions(),
                "quarters", quarters(),
                "return_types", List.of("24Q", "26Q", "27Q"),
                "ingestion_types", List.of("transactions", "ledger", "traces", "tds_working", "chart_of_accounts"),
                "master_areas", List.of("vendor", "customer", "deductee", "upload_config"),
                "summary", tdsSummary(computedRows(state)),
                "permissions", map("read", true, "write", true, "approve", true)
        );
    }

    private FileResponse tdsFile(String path, Map<String, String> params) {
        String format = firstText(params.get("format"), path.endsWith("pdf") ? "pdf" : path.endsWith("xlsx") ? "xlsx" : "csv").toLowerCase(Locale.ROOT);
        String ext = switch (format) {
            case "xlsx" -> "xlsx";
            case "pdf" -> "pdf";
            case "json" -> "json";
            default -> "csv";
        };
        String contentType = switch (ext) {
            case "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            case "pdf" -> "application/pdf";
            case "json" -> "application/json";
            default -> "text/csv";
        };
        String fileName = "compliance-tds-" + path.replaceAll("[^A-Za-z0-9]+", "-").replaceAll("^-|-$", "") + "." + ext;
        String body = "path,generated_at\n" + path + "," + now() + "\n";
        return new FileResponse(body.getBytes(StandardCharsets.UTF_8), contentType, fileName);
    }

    private boolean isFileResponsePath(String path) {
        return path.endsWith("/template")
                || path.endsWith("/export")
                || path.contains("/export/")
                || path.contains("/download")
                || path.endsWith("/export-template")
                || path.equals("accounted/export")
                || path.equals("compute/transactions/export")
                || path.startsWith("ingestion/traces/export");
    }

    private boolean isTdsMutation(String path, String method) {
        return !"GET".equalsIgnoreCase(method) && (
                path.contains("/save")
                        || path.contains("/apply")
                        || path.contains("/override")
                        || path.contains("/action")
                        || path.contains("/finalize")
                        || path.contains("/approve")
                        || path.contains("/auto")
                        || path.contains("/map")
                        || path.contains("/merge")
                        || path.contains("/upload")
                        || path.contains("/validate")
        );
    }

    private List<Map<String, Object>> computedRows(Map<String, List<Map<String, Object>>> state) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> source : state.get("tdsRecords")) {
            Map<String, Object> row = copy(source);
            String key = firstText(row.get("record_key"), row.get("id"), UUID.randomUUID().toString());
            row.put("transaction_key", firstText(row.get("transaction_key"), key));
            row.put("record_key", key);
            row.put("pan", firstText(row.get("pan"), row.get("party_pan")));
            row.put("vendor", firstText(row.get("vendor"), row.get("party_name"), row.get("name")));
            row.put("section", firstText(row.get("section"), row.get("tds_section"), "194C"));
            row.put("tds_amount", amount(firstText(row.get("tds_amount"), row.get("tdsAmount"), row.get("tds_payable_amount"), "0")));
            row.put("computed_status", firstText(row.get("computed_status"), "computed"));
            rows.add(row);
        }
        return rows;
    }

    private Map<String, Object> tdsSummary(List<Map<String, Object>> rows) {
        double tds = 0.0;
        for (Map<String, Object> row : rows) {
            tds += amount(firstText(row.get("tds_amount"), row.get("tdsAmount"), row.get("tds_payable_amount"), "0"));
        }
        return map("total_records", rows.size(), "total_tds", Math.round(tds * 100.0) / 100.0, "open_exceptions", 0, "ready_for_filing", rows.size());
    }

    private boolean isTracesLiveAction(String path) {
        return List.of(
                "login",
                "downloads/fetch",
                "fetch-rows",
                "request-number",
                "date-range",
                "statements/fetch",
                "statement-status",
                "open-login",
                "refresh-captcha",
                "captcha/refresh",
                "submit-login"
        ).contains(path);
    }

    private boolean isIncomeTaxLiveAction(String path) {
        return path.startsWith("session/login")
                || path.startsWith("session/refresh")
                || path.startsWith("epay-tax/open")
                || path.startsWith("epay-tax/continue")
                || path.startsWith("epay-tax/challan/download")
                || path.startsWith("login-test")
                || path.startsWith("itr/download")
                || path.startsWith("itr/bulk-download")
                || path.startsWith("26as/export-pdf")
                || path.startsWith("26as/download")
                || path.startsWith("26as/view")
                || path.startsWith("ais/export")
                || path.startsWith("captcha/refresh");
    }

    private Map<String, Object> tracesStatus(Map<String, List<Map<String, Object>>> state, long entityId, String sessionType) {
        Map<String, Object> existing = state.get("tracesSessions").stream()
                .filter(row -> asLong(row.get("entity_id"), 0L) == entityId && Objects.equals(firstText(row.get("sessionType"), "deductor"), sessionType))
                .findFirst()
                .orElse(null);
        String status = existing == null ? "INACTIVE" : firstText(existing.get("sessionStatus"), existing.get("status"), "INACTIVE").toUpperCase(Locale.ROOT);
        return map(
                "entityId", entityId <= 0 ? "" : String.valueOf(entityId),
                "tanNumber", existing == null ? null : existing.get("tanNumber"),
                "sessionStatus", status,
                "status", status,
                "lastLoginAt", existing == null ? null : existing.get("lastLoginAt"),
                "hasValidSession", "ACTIVE".equals(status),
                "sessionType", sessionType
        );
    }

    private void updateTracesSession(Map<String, List<Map<String, Object>>> state, long entityId, String sessionType, String status, String tanNumber) {
        Map<String, Object> row = state.get("tracesSessions").stream()
                .filter(item -> asLong(item.get("entity_id"), 0L) == entityId && Objects.equals(firstText(item.get("sessionType"), "deductor"), sessionType))
                .findFirst()
                .orElse(null);
        if (row == null) {
            row = map("id", UUID.randomUUID().toString(), "entity_id", entityId, "sessionType", sessionType);
            state.get("tracesSessions").add(row);
        }
        row.put("sessionStatus", status);
        row.put("status", status);
        if (tanNumber != null) {
            row.put("tanNumber", tanNumber);
        }
        row.put("updated_at", now());
    }

    private Map<String, Object> incomeTaxSession(Map<String, List<Map<String, Object>>> state, long entityId, String workflowType) {
        Map<String, Object> existing = state.get("incomeTaxSessions").stream()
                .filter(row -> asLong(row.get("entity_id"), 0L) == entityId && Objects.equals(firstText(row.get("workflowType"), "deductor"), workflowType))
                .findFirst()
                .orElse(null);
        if (existing == null) {
            return map("sessionKey", "", "sessionId", "", "status", "INACTIVE", "active", false, "portalUserIdMasked", null, "workflowType", workflowType);
        }
        return existing;
    }

    private void updateIncomeTaxSession(Map<String, List<Map<String, Object>>> state, long entityId, String workflowType, String status) {
        Map<String, Object> row = state.get("incomeTaxSessions").stream()
                .filter(item -> asLong(item.get("entity_id"), 0L) == entityId && Objects.equals(firstText(item.get("workflowType"), "deductor"), workflowType))
                .findFirst()
                .orElse(null);
        if (row == null) {
            row = map("id", UUID.randomUUID().toString(), "sessionId", UUID.randomUUID().toString(), "entity_id", entityId, "workflowType", workflowType);
            state.get("incomeTaxSessions").add(row);
        }
        row.put("status", status);
        row.put("active", "ACTIVE".equals(status));
        row.put("updated_at", now());
    }

    private FileResponse tracesFile(List<Map<String, Object>> rows, long entityId, String sessionType, String documentId, String fallbackName) {
        Map<String, Object> row = rows.stream()
                .filter(item -> idMatches(item, documentId) || Objects.equals(firstText(item.get("request_number"), item.get("requestNumber")), documentId))
                .findFirst()
                .orElse(null);
        String fileName = firstText(row == null ? null : row.get("file_name"), row == null ? null : row.get("fileName"), fallbackName);
        byte[] content = row == null ? ("TRACES cached file placeholder for " + firstText(documentId, "download")).getBytes(StandardCharsets.UTF_8) : decodeContent(row.get("content"), "TRACES cached file");
        return new FileResponse(content, firstText(row == null ? null : row.get("mimeType"), "application/octet-stream"), fileName);
    }

    private List<Map<String, Object>> tracesRows(List<Map<String, Object>> rows, long entityId, String sessionType) {
        return rows.stream()
                .filter(row -> (entityId <= 0 || asLong(row.get("entity_id"), entityId) == entityId) && Objects.equals(firstText(row.get("sessionType"), sessionType), sessionType))
                .map(this::copy)
                .toList();
    }

    private List<Map<String, Object>> filterIncomeTaxRows(List<Map<String, Object>> rows, long entityId, String workflowType, Map<String, String> params) {
        return rows.stream()
                .filter(row -> entityId <= 0 || asLong(row.get("entity_id"), entityId) == entityId)
                .filter(row -> Objects.equals(firstText(row.get("workflowType"), workflowType), workflowType))
                .map(this::copy)
                .toList();
    }

    private List<Map<String, Object>> rowsForEntity(List<Map<String, Object>> rows, long entityId) {
        return rows.stream()
                .filter(row -> entityId <= 0 || asLong(row.get("entity_id"), entityId) == entityId || asLong(row.get("company_id"), entityId) == entityId)
                .map(this::copy)
                .toList();
    }

    private List<Map<String, Object>> rowsByType(List<Map<String, Object>> rows, String type) {
        return rows.stream()
                .filter(row -> Objects.equals(firstText(row.get("ingestion_type"), type), type))
                .map(this::copy)
                .toList();
    }

    private List<Map<String, Object>> legacyClients(Map<String, List<Map<String, Object>>> state) {
        if (!state.get("legacyClients").isEmpty()) {
            return state.get("legacyClients");
        }
        return List.of(map("id", 1, "name", "Default Client", "status", "not_configured"));
    }

    private List<Map<String, Object>> defaultConnectors() {
        return List.of(
                map("id", 1, "name", "TRACES", "slug", "traces", "status", "available"),
                map("id", 2, "name", "Income Tax", "slug", "income_tax", "status", "available"),
                map("id", 3, "name", "GST Portal", "slug", "gst", "status", "available")
        );
    }

    private List<Map<String, Object>> assessmentYearOptions() {
        return List.of(option("2026-27", "AY 2026-27"), option("2025-26", "AY 2025-26"), option("2024-25", "AY 2024-25"));
    }

    private List<String> quarters() {
        return List.of("Q1", "Q2", "Q3", "Q4");
    }

    private Map<String, Object> option(String value, String label) {
        return map("value", value, "label", label);
    }

    private Map<String, Object> tab(String tabKey, String tabLabel, int count) {
        return map("tabKey", tabKey, "tabLabel", tabLabel, "rowCount", count, "lastSyncedAt", null);
    }

    private Map<String, Object> boundary(String action, String message) {
        return map("success", false, "status", "boundary_pending", "boundary", BOUNDARY, "action", action, "message", message);
    }

    private Map<String, Object> envelope(Object data) {
        return map("success", true, "data", data);
    }

    private Map<String, Object> job(String jobId, String type, String status, String workflowType, long entityId) {
        return map(
                "jobId", jobId,
                "id", jobId,
                "type", type,
                "status", status,
                "progressStep", status,
                "createdAt", now(),
                "updatedAt", now(),
                "workflowType", workflowType,
                "entity_id", entityId
        );
    }

    private Map<String, Object> tdsJob(String ingestionType, String type, String status) {
        String jobId = UUID.randomUUID().toString();
        return map(
                "job_id", jobId,
                "jobId", jobId,
                "ingestion_type", ingestionType,
                "status", status,
                "stage", type,
                "progress_percent", 100,
                "message", "Completed by Java compatibility route.",
                "processed_rows", 0,
                "total_rows", 0,
                "created_at", now(),
                "updated_at", now(),
                "result", map("rows", List.of(), "total", 0)
        );
    }

    private Map<String, Object> auditRow(String actor, String action, int rowCount) {
        return map("id", UUID.randomUUID().toString(), "actor", actor, "action", action, "row_count", rowCount, "created_at", now());
    }

    private Map<String, Object> withAuditFields(Map<String, Object> payload) {
        Map<String, Object> row = copy(payload);
        row.putIfAbsent("created_at", now());
        row.put("updated_at", now());
        return row;
    }

    private Map<String, Object> withId(Map<String, Object> payload, String key) {
        Map<String, Object> row = withAuditFields(payload);
        row.put(key, firstText(row.get(key), row.get("id"), UUID.randomUUID().toString()));
        row.put("id", firstText(row.get("id"), row.get(key)));
        return row;
    }

    private List<Map<String, Object>> materializeRows(List<?> rawRows, String idKey) {
        List<Map<String, Object>> rows = new ArrayList<>();
        int index = 1;
        for (Object raw : rawRows) {
            Map<String, Object> row = raw instanceof Map<?, ?> map ? normalizeMap(map) : map("value", raw);
            row.put(idKey, firstText(row.get(idKey), row.get("id"), UUID.randomUUID().toString()));
            row.put("id", firstText(row.get("id"), row.get(idKey)));
            row.put("created_at", firstText(row.get("created_at"), now()));
            row.put("row_index", index++);
            rows.add(row);
        }
        return rows;
    }

    private void upsertSetting(Map<String, List<Map<String, Object>>> state, String key, Map<String, Object> payload) {
        Map<String, Object> row = withAuditFields(payload);
        row.put("id", key);
        row.put("key", key);
        upsertById(state.get("tdsSettings"), row);
    }

    private void upsertById(List<Map<String, Object>> rows, Map<String, Object> row) {
        String id = firstText(row.get("id"), UUID.randomUUID().toString());
        row.put("id", id);
        rows.removeIf(item -> idMatches(item, id));
        rows.add(row);
    }

    private void upsertByKey(List<Map<String, Object>> rows, Map<String, Object> row, String key) {
        String id = firstText(row.get(key), row.get("id"), UUID.randomUUID().toString());
        row.put(key, id);
        row.put("id", firstText(row.get("id"), id));
        rows.removeIf(item -> Objects.equals(firstText(item.get(key), item.get("id")), id));
        rows.add(row);
    }

    private boolean removeById(List<Map<String, Object>> rows, String id) {
        return rows.removeIf(row -> idMatches(row, id));
    }

    private boolean removeByKey(List<Map<String, Object>> rows, String key, String id) {
        return rows.removeIf(row -> Objects.equals(firstText(row.get(key), row.get("id")), id));
    }

    private Map<String, Object> findById(List<Map<String, Object>> rows, String id) {
        return rows.stream().filter(row -> idMatches(row, id)).findFirst().orElse(null);
    }

    private Map<String, Object> findByKey(List<Map<String, Object>> rows, String key, String id) {
        return rows.stream().filter(row -> Objects.equals(firstText(row.get(key), row.get("id")), id)).findFirst().orElse(null);
    }

    private boolean idMatches(Map<String, Object> row, String id) {
        return !firstText(id).isBlank() && Objects.equals(firstText(row.get("id"), row.get("fileId"), row.get("document_id"), row.get("documentId")), id);
    }

    private String labelize(String value) {
        String[] parts = firstText(value).replace("_", " ").split(" ");
        List<String> labels = new ArrayList<>();
        for (String part : parts) {
            if (!part.isBlank()) {
                labels.add(part.substring(0, 1).toUpperCase(Locale.ROOT) + part.substring(1));
            }
        }
        return String.join(" ", labels);
    }

    private AuthenticatedUser requireUser(Authentication authentication) {
        return corePlatformService.requireAuthenticated(authentication);
    }

    private Map<String, List<Map<String, Object>>> loadState(String tableName, List<String> keys) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT data FROM " + tableName + " WHERE id = ? LIMIT 1", STATE_ROW_ID);
            if (rows.isEmpty()) {
                Map<String, List<Map<String, Object>>> state = emptyState(keys);
                saveState(tableName, keys, state);
                return state;
            }
            return normalizeState(rows.get(0).get("data"), keys);
        } catch (DataAccessException exc) {
            if (isMissingStateTable(tableName, exc)) {
                return emptyState(keys);
            }
            throw databaseUnavailable(tableName, exc);
        }
    }

    private void saveState(String tableName, List<String> keys, Map<String, List<Map<String, Object>>> state) {
        try {
            jdbc().update(
                    "INSERT INTO " + tableName + " (id, version, saved_at, data) VALUES (?, 1, NOW(), CAST(? AS jsonb)) "
                            + "ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, saved_at = EXCLUDED.saved_at, data = EXCLUDED.data",
                    STATE_ROW_ID,
                    json(normalizeState(state, keys))
            );
        } catch (DataAccessException exc) {
            if (isMissingStateTable(tableName, exc)) {
                return;
            }
            throw databaseUnavailable(tableName, exc);
        }
    }

    private boolean isMissingStateTable(String tableName, DataAccessException exc) {
        String message = String.valueOf(exc.getMostSpecificCause().getMessage()).toLowerCase(Locale.ROOT);
        String normalizedTable = tableName.toLowerCase(Locale.ROOT);
        return message.contains(normalizedTable) && (message.contains("does not exist") || message.contains("not found"));
    }

    private Map<String, List<Map<String, Object>>> emptyState(List<String> keys) {
        Map<String, List<Map<String, Object>>> state = new LinkedHashMap<>();
        for (String key : keys) {
            state.put(key, new ArrayList<>());
        }
        return state;
    }

    private Map<String, List<Map<String, Object>>> normalizeState(Object raw, List<String> keys) {
        Object parsed = raw;
        if (raw instanceof String string) {
            parsed = parseJson(string);
        } else if (!(raw instanceof Map<?, ?>) && raw != null) {
            parsed = parseJson(raw.toString());
        }
        Map<String, List<Map<String, Object>>> state = emptyState(keys);
        if (!(parsed instanceof Map<?, ?> map)) {
            return state;
        }
        for (String key : keys) {
            Object value = map.get(key);
            if (!(value instanceof List<?> list)) {
                continue;
            }
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Object item : list) {
                if (item instanceof Map<?, ?> row) {
                    rows.add(normalizeMap(row));
                }
            }
            state.put(key, rows);
        }
        return state;
    }

    private Object parseJson(String raw) {
        try {
            return objectMapper.readValue(raw, JSON_VALUE);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Invalid JSON payload.");
        }
    }

    private JdbcTemplate jdbc() {
        JdbcTemplate jdbcTemplate = jdbcTemplateProvider.getIfAvailable();
        if (jdbcTemplate == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database profile is not active for Java backend.");
        }
        return jdbcTemplate;
    }

    private ApiException databaseUnavailable(String tableName, Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not available for Java route table " + tableName + ": " + exc.getMessage());
    }

    private long entityId(Map<String, String> params, Map<String, Object> payload) {
        return firstPositiveLong(
                params.get("entity_id"),
                params.get("entityId"),
                params.get("company_id"),
                params.get("companyId"),
                params.get("clientId"),
                value(payload, "entity_id"),
                value(payload, "entityId"),
                value(payload, "company_id"),
                value(payload, "companyId"),
                value(payload, "userId")
        );
    }

    private long firstPositiveLong(Object... values) {
        for (Object value : values) {
            long number = asLong(value, 0L);
            if (number > 0) {
                return number;
            }
        }
        return 0L;
    }

    private Object value(Map<String, Object> map, String key) {
        return map == null ? null : map.get(key);
    }

    private String after(String value, String prefix) {
        String text = firstText(value);
        return text.startsWith(prefix) ? text.substring(prefix.length()) : "";
    }

    private String normalizePath(String path) {
        String normalized = firstText(path).replace('\\', '/');
        while (normalized.startsWith("/")) {
            normalized = normalized.substring(1);
        }
        while (normalized.endsWith("/") && normalized.length() > 1) {
            normalized = normalized.substring(0, normalized.length() - 1);
        }
        return normalized;
    }

    private Map<String, Object> accessMap(Object value) {
        if (value instanceof Map<?, ?> map) {
            return normalizeMap(map);
        }
        return new LinkedHashMap<>();
    }

    private List<?> listValue(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    private List<?> firstList(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    @SuppressWarnings("unchecked")
    private List<?> firstNonEmptyList(Object first, Object second) {
        if (first instanceof List<?> list && !list.isEmpty()) {
            return list;
        }
        if (second instanceof List<?> list) {
            return list;
        }
        return List.of();
    }

    private Map<String, Object> normalizeMap(Map<?, ?> raw) {
        Map<String, Object> row = new LinkedHashMap<>();
        raw.forEach((key, value) -> row.put(String.valueOf(key), normalizeValue(value)));
        return row;
    }

    private Object normalizeValue(Object value) {
        if (value instanceof Map<?, ?> map) {
            return normalizeMap(map);
        }
        if (value instanceof List<?> list) {
            List<Object> values = new ArrayList<>();
            for (Object item : list) {
                values.add(normalizeValue(item));
            }
            return values;
        }
        return value;
    }

    private Map<String, Object> copy(Map<String, Object> source) {
        return normalizeMap(source == null ? Map.of() : source);
    }

    private byte[] decodeContent(Object encoded, String fallback) {
        String raw = firstText(encoded);
        if (raw.isBlank()) {
            return fallback.getBytes(StandardCharsets.UTF_8);
        }
        try {
            return Base64.getDecoder().decode(raw);
        } catch (IllegalArgumentException exc) {
            return raw.getBytes(StandardCharsets.UTF_8);
        }
    }

    private long asLong(Object value, long fallback) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        String text = firstText(value);
        if (text.isBlank()) {
            return fallback;
        }
        try {
            return Long.parseLong(text);
        } catch (NumberFormatException exc) {
            return fallback;
        }
    }

    private double amount(Object value) {
        if (value instanceof Number number) {
            return Math.round(number.doubleValue() * 100.0) / 100.0;
        }
        try {
            return Math.round(Double.parseDouble(firstText(value)) * 100.0) / 100.0;
        } catch (NumberFormatException exc) {
            return 0.0;
        }
    }

    private String firstText(Object... values) {
        for (Object value : values) {
            String text = value == null ? "" : String.valueOf(value).trim();
            if (!text.isBlank() && !"null".equalsIgnoreCase(text)) {
                return text;
            }
        }
        return "";
    }

    private String now() {
        return OffsetDateTime.now(ZoneOffset.UTC).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME);
    }

    private Map<String, Object> map(Object... values) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (int index = 0; index < values.length - 1; index += 2) {
            row.put(String.valueOf(values[index]), values[index + 1]);
        }
        return row;
    }
}
