package com.jnb.edox.gstportal;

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
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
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
import java.util.Set;
import java.util.UUID;

@Service
public class GstPortalService {

    private static final TypeReference<Object> JSON_VALUE = new TypeReference<>() {
    };
    private static final int STATE_ROW_ID = 1;
    private static final String AUTOMATION_ENGINE_VERSION = "2026-06-20-java-gst-portal-boundary";
    private static final String PAYMENT_MODULE_VERSION = "2026-05-22-payment-workflow-v1";
    private static final List<String> STATE_ARRAY_KEYS = List.of(
            "credentials",
            "captchaSessions",
            "noticeSessions",
            "notices",
            "noticeDocuments",
            "challanSessions",
            "challanRows",
            "automationRuns",
            "automationFiles",
            "ledgerRunData",
            "paymentSettings",
            "paymentVendors",
            "paymentRequests",
            "paymentApprovalHistory",
            "paymentAttachments",
            "paymentExcelImportLogs",
            "paymentUtrMailLogs",
            "paymentAuditTrail"
    );
    private static final List<String> PAYMENT_STATUSES = List.of(
            "Draft",
            "Submitted",
            "Under Review",
            "Approved",
            "Scheduled",
            "Disbursed",
            "Pending for Reconciliation",
            "Reconciled",
            "Closed",
            "Rejected",
            "On Hold",
            "Sent Back for Changes",
            "Cancelled",
            "Deferred",
            "Archived",
            "Pending for Action",
            "Planned"
    );
    private static final List<String> PAYMENT_TYPES = List.of(
            "Advance",
            "Invoice Payment",
            "Loan Repayment",
            "Salaries",
            "Investment",
            "Others / Custom Type"
    );
    private static final List<String> PAYMENT_MODES = List.of(
            "CSV",
            "IMPS",
            "NEFT",
            "RTGS",
            "UPI",
            "Manual",
            "Direct Payment",
            "Net Banking",
            "Others"
    );
    private static final List<String> PAYMENT_URGENCY = List.of("Normal", "High", "Critical");
    private static final List<String> PAYMENT_PERIODICITY = List.of("Weekly", "Monthly", "Quarterly", "Custom");
    private static final Set<String> APPROVAL_VIEW_STATUSES = Set.of("Submitted", "Under Review", "On Hold", "Sent Back for Changes");
    private static final Set<String> CLOSING_VIEW_STATUSES = Set.of("Approved", "Scheduled", "Disbursed", "Pending for Reconciliation", "Reconciled", "Closed", "Deferred", "Cancelled");

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public GstPortalService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public record FileResponse(byte[] content, String contentType, String filename) {
    }

    private record Scope(
            AuthenticatedUser user,
            long workspaceId,
            String workspaceName,
            long companyId,
            String companyName,
            String companyGstin,
            Long entityGstinId,
            String entityGstin
    ) {
    }

    public Map<String, Object> platformContext(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        List<Map<String, Object>> years = financialYears(scope.workspaceId());
        Map<String, Object> activeYear = years.stream()
                .filter(row -> asBoolean(row.get("is_active"), false))
                .findFirst()
                .orElse(years.isEmpty() ? null : years.get(0));
        String selectedGstin = firstText(scope.entityGstin(), scope.companyGstin());
        Map<String, Object> payload = map(
                "workspaceId", scope.workspaceId(),
                "clientId", scope.companyId() > 0 ? scope.companyId() : null,
                "activeFinancialYearId", activeYear == null ? null : activeYear.get("id"),
                "financialYears", years,
                "entityGstinId", scope.entityGstinId(),
                "entity_gstin_id", scope.entityGstinId(),
                "entityGstin", scope.entityGstin(),
                "entity_gstin", scope.entityGstin(),
                "selectedGstin", selectedGstin,
                "selected_gstin", selectedGstin,
                "workspace", map(
                        "id", scope.workspaceId(),
                        "name", scope.workspaceName(),
                        "license_name", scope.workspaceName()
                ),
                "client", map(
                        "id", scope.companyId() > 0 ? scope.companyId() : null,
                        "name", scope.companyName(),
                        "display_name", scope.companyName(),
                        "gstin", selectedGstin,
                        "entity_gstin_id", scope.entityGstinId(),
                        "entity_gstin", scope.entityGstin(),
                        "selected_gstin", selectedGstin,
                        "is_active", scope.companyId() > 0
                )
        );
        return map("data", payload);
    }

    public Map<String, Object> platformEntities(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        List<Map<String, Object>> rows = jdbc().queryForList(
                """
                SELECT id, display_name, tally_company_name, gstin, is_active
                FROM companies
                WHERE workspace_id = ?
                ORDER BY display_name ASC, id ASC
                """,
                scope.workspaceId()
        );
        List<Map<String, Object>> entities = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            long id = asLong(row.get("id"), 0L);
            String name = firstText(row.get("display_name"), row.get("tally_company_name"), row.get("gstin"), "Entity " + id);
            entities.add(map(
                    "id", id,
                    "name", name,
                    "display_name", name,
                    "trade_name", text(row.get("tally_company_name")),
                    "gstin", text(row.get("gstin")),
                    "is_active", asBoolean(row.get("is_active"), true)
            ));
        }
        return map(
                "data", map(
                        "workspace", map("id", scope.workspaceId(), "name", scope.workspaceName()),
                        "entities", entities
                )
        );
    }

    public Map<String, Object> getCredentials(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> row = findCredentials(state, scope);
        return credentialsResponse(row);
    }

    public Map<String, Object> saveCredentials(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        String username = text(payload == null ? null : payload.get("username"));
        String password = stringValue(payload == null ? null : payload.get("password"));
        if (username.isBlank() || password.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Enter GST portal username and password.");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        String key = credentialsKey(scope);
        List<Map<String, Object>> rows = state.get("credentials");
        rows.removeIf(row -> Objects.equals(text(row.get("scope_key")), key));
        Map<String, Object> row = map(
                "id", key,
                "scope_key", key,
                "username", username,
                "password", password,
                "updated_at", now(),
                "workspace_id", scope.workspaceId(),
                "company_id", scope.companyId(),
                "entity_gstin_id", scope.entityGstinId(),
                "updated_by", scope.user().username()
        );
        rows.add(row);
        saveState(state);
        return credentialsResponse(row);
    }

    public Map<String, Object> startCaptchaSession(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        String workflow = firstText(value(payload, "workflow"), "returns");
        String sessionId = UUID.randomUUID().toString();
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = scopeRow(scope, map(
                "id", sessionId,
                "sessionId", sessionId,
                "status", "boundary_pending",
                "workflow", workflow,
                "subWorkflow", text(value(payload, "subWorkflow")),
                "message", "GST Portal browser automation is delegated to the Python collector/agent boundary.",
                "messages", List.of("GST Portal Java boundary session created."),
                "captchaImage", "",
                "captchaInvalid", false,
                "created_by", scope.user().username(),
                "created_at", now(),
                "updated_at", now()
        ));
        state.get("captchaSessions").add(session);
        saveState(state);
        return map(
                "success", true,
                "sessionId", sessionId,
                "status", session.get("status"),
                "message", session.get("message"),
                "messages", session.get("messages"),
                "captchaImage", ""
        );
    }

    public Map<String, Object> refreshCaptchaSession(Authentication authentication, Map<String, Object> payload) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = findById(state.get("captchaSessions"), text(value(payload, "sessionId")));
        if (session == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "GST captcha session not found.");
        }
        session.put("status", "boundary_pending");
        session.put("message", "Captcha refresh is handled by the Python collector/agent boundary.");
        session.put("updated_at", now());
        saveState(state);
        return map("success", true, "captchaImage", "", "sessionId", session.get("id"), "message", "Captcha refresh queued.");
    }

    public Map<String, Object> submitCaptchaAndRun(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        String sessionId = text(value(payload, "sessionId"));
        String workflow = firstText(value(payload, "workflow"), "returns");
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = findById(state.get("captchaSessions"), sessionId);
        if (session == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "GST captcha session not found.");
        }
        Map<String, Object> run = createAutomationRun(state, scope, workflow, valueAsMap(payload, "payload"), "boundary_pending");
        session.put("runId", run.get("id"));
        session.put("status", "running_workflow");
        session.put("message", "Login accepted by Java boundary. Workflow is waiting for the Python collector/agent.");
        session.put("updated_at", now());
        saveState(state);
        return map(
                "success", true,
                "sessionId", sessionId,
                "runId", run.get("id"),
                "status", "running_workflow",
                "message", "Login accepted. Running selected workflow through automation boundary."
        );
    }

    public Map<String, Object> cancelSession(Authentication authentication, Map<String, Object> payload) {
        Map<String, List<Map<String, Object>>> state = loadState();
        String sessionId = text(value(payload, "sessionId"));
        Map<String, Object> session = findById(state.get("captchaSessions"), sessionId);
        if (session != null) {
            session.put("status", "cancelled");
            session.put("message", "Session cancelled.");
            session.put("updated_at", now());
            saveState(state);
        }
        return map("success", true, "sessionId", sessionId, "message", "Session cancelled.");
    }

    public Map<String, Object> startNotices(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        return createNoticeSession(authentication, params, payload, "Notices fetch queued through GST Portal automation boundary.");
    }

    public Map<String, Object> fetchNotices(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        return createNoticeSession(authentication, params, payload, "Notices fetch started.");
    }

    public Map<String, Object> listNotices(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        List<Map<String, Object>> rows = rowsForScope(loadState().get("notices"), scope);
        return map("success", true, "message", "Saved notices loaded.", "rows", rows);
    }

    public Map<String, Object> submitNoticesCaptcha(Authentication authentication, Map<String, Object> payload) {
        String sessionId = text(value(payload, "sessionId"));
        return map("status", "success", "sessionId", sessionId);
    }

    public Map<String, Object> focusNotices(Authentication authentication, Map<String, Object> payload) {
        String sessionId = text(value(payload, "sessionId"));
        return map("status", "success", "sessionId", sessionId);
    }

    public Map<String, Object> noticesTable(Authentication authentication, String sessionId) {
        Map<String, Object> session = findById(loadState().get("noticeSessions"), sessionId);
        if (session == null) {
            return map(
                    "success", false,
                    "sessionId", sessionId,
                    "status", "failed",
                    "rows", List.of(),
                    "messages", List.of("GST notices session not found."),
                    "warning", "",
                    "error", "GST notices session not found.",
                    "captchaImage", ""
            );
        }
        return map(
                "success", !"failed".equalsIgnoreCase(text(session.get("status"))),
                "sessionId", sessionId,
                "status", session.get("status"),
                "rows", session.getOrDefault("rows", List.of()),
                "messages", session.getOrDefault("messages", List.of()),
                "warning", text(session.get("warning")),
                "error", text(session.get("error")),
                "captchaImage", ""
        );
    }

    public Map<String, Object> viewNotice(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        String noticeOrderId = text(value(payload, "noticeOrderId"));
        Map<String, Object> row = rowsForScope(loadState().get("noticeDocuments"), scope).stream()
                .filter(item -> Objects.equals(text(item.get("noticeOrderId")), noticeOrderId))
                .findFirst()
                .orElse(null);
        if (row == null) {
            return map(
                    "success", false,
                    "status", "requires_fetch",
                    "message", "No active GST notices browser session found. Click Fetch first."
            );
        }
        return map(
                "success", true,
                "status", "success",
                "html", text(row.get("html")),
                "text", text(row.get("text")),
                "fileName", text(row.get("fileName"))
        );
    }

    public Map<String, Object> downloadNotice(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Map<String, Object> viewed = viewNotice(authentication, params, payload);
        if (Boolean.TRUE.equals(viewed.get("success"))) {
            return viewed;
        }
        return map(
                "success", false,
                "status", "requires_fetch",
                "message", "No active GST notices browser session found. Click Fetch first."
        );
    }

    public Map<String, Object> fetchChallanHistory(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        String sessionId = UUID.randomUUID().toString();
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = scopeRow(scope, map(
                "id", sessionId,
                "sessionId", sessionId,
                "status", "boundary_pending",
                "rows", rowsForScope(state.get("challanRows"), scope),
                "messages", List.of("Challan history fetch queued through GST Portal automation boundary."),
                "warning", "",
                "error", "",
                "created_at", now(),
                "updated_at", now()
        ));
        state.get("challanSessions").add(session);
        saveState(state);
        return map(
                "success", true,
                "sessionId", sessionId,
                "status", session.get("status"),
                "message", "Challan history fetch started.",
                "rows", session.get("rows"),
                "messages", session.get("messages"),
                "warning", "",
                "error", ""
        );
    }

    public Map<String, Object> challanHistoryTable(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        String sessionId = text(params.get("sessionId"));
        Map<String, Object> session = findById(loadState().get("challanSessions"), sessionId);
        if (session == null) {
            List<Map<String, Object>> rows = rowsForScope(loadState().get("challanRows"), scope);
            return map(
                    "success", true,
                    "sessionId", sessionId,
                    "status", rows.isEmpty() ? "failed" : "completed",
                    "message", "Live challan session was not found. Loaded saved challan rows.",
                    "rows", rows,
                    "messages", List.of("Live challan session was not found. Loaded saved challan rows."),
                    "warning", "Live GST portal session was no longer available; showing saved data.",
                    "error", rows.isEmpty() ? "Challan history automation session not found." : ""
            );
        }
        return map(
                "success", true,
                "sessionId", sessionId,
                "status", session.get("status"),
                "rows", session.getOrDefault("rows", List.of()),
                "messages", session.getOrDefault("messages", List.of()),
                "warning", text(session.get("warning")),
                "error", text(session.get("error"))
        );
    }

    public Map<String, Object> listChallanHistory(Authentication authentication, Map<String, String> params, long clientId) {
        Scope scope = scope(authentication, params);
        ensureCompanyMatches(clientId, scope.companyId());
        return map("success", true, "message", "Saved challan history loaded.", "rows", rowsForScope(loadState().get("challanRows"), scope));
    }

    public Map<String, Object> challanHistoryRow(Authentication authentication, Map<String, String> params, long clientId, String cpin) {
        Scope scope = scope(authentication, params);
        ensureCompanyMatches(clientId, scope.companyId());
        String normalized = normalizeToken(cpin);
        Map<String, Object> row = rowsForScope(loadState().get("challanRows"), scope).stream()
                .filter(item -> Objects.equals(normalizeToken(item.get("cpin")), normalized))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Challan row not found."));
        return map("success", true, "row", row);
    }

    public FileResponse challanHistoryDownload(Authentication authentication, Map<String, String> params, long clientId, String cpin) {
        Map<String, Object> row = accessMap(challanHistoryRow(authentication, params, clientId, cpin).get("row"));
        String fileName = firstText(row.get("file_name"), row.get("fileName"), "challan-" + cpin + ".pdf");
        byte[] bytes = decodeContent(row.get("content_base64"), "Challan report not downloaded yet.");
        return new FileResponse(bytes, "application/pdf", fileName);
    }

    public Map<String, Object> startAutomation(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> run = createAutomationRun(state, scope, "returns", payload == null ? Map.of() : payload, "boundary_pending");
        saveState(state);
        return runSnapshot(run);
    }

    public Map<String, Object> startGstr1JsonUpload(Authentication authentication, Map<String, String> params, MultipartFile file) {
        Scope scope = scope(authentication, params);
        if (file == null || file.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "GSTR-1 JSON file is empty.");
        }
        String fileName = firstText(file.getOriginalFilename(), "gstr1.json");
        if (!fileName.toLowerCase(Locale.ROOT).endsWith(".json")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Upload file must be a JSON file.");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> payload = map(
                "file_name", fileName,
                "financial_year", params.get("financial_year"),
                "return_period", firstText(params.get("return_period"), params.get("returnPeriod")),
                "automation_kind", "gstr1_json_upload",
                "return_type", "GSTR1",
                "action", "upload"
        );
        Map<String, Object> run = createAutomationRun(state, scope, "gstr1_json_upload", payload, "boundary_pending");
        saveState(state);
        return runSnapshot(run);
    }

    public Map<String, Object> startEinvoiceFetch(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> run = createAutomationRun(state, scope, "einvoice", payload == null ? Map.of() : payload, "boundary_pending");
        run.put("automation_kind", "einvoice");
        saveState(state);
        return runSnapshot(run);
    }

    public Map<String, Object> startLedgerFetch(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> run = createAutomationRun(state, scope, "ledgers", payload == null ? Map.of() : payload, "boundary_pending");
        run.put("automation_kind", "ledgers");
        run.put("ledger_type", firstText(value(payload, "ledger_type"), "cash").toLowerCase(Locale.ROOT));
        saveState(state);
        return runSnapshot(run);
    }

    public Map<String, Object> startElectronicLiabilityRegisterFetch(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Map<String, Object> run = startLedgerFetch(authentication, params, payload);
        run.put("ledger_type", "liability");
        run.put("return_type", "LEDGER_LIABILITY");
        updateRun(run);
        return run;
    }

    public Map<String, Object> automationRun(Authentication authentication, String runId) {
        Map<String, Object> run = findById(loadState().get("automationRuns"), runId);
        if (run == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Automation run not found.");
        }
        return runSnapshot(run);
    }

    public Map<String, Object> automationHistory(Authentication authentication, Map<String, String> params) {
        List<Map<String, Object>> runs = new ArrayList<>(loadState().get("automationRuns"));
        runs.sort(Comparator.comparing((Map<String, Object> row) -> text(row.get("created_at"))).reversed());
        int limit = Math.min(Math.max((int) asLong(params.get("limit"), 25L), 1), 100);
        List<Map<String, Object>> limited = runs.subList(0, Math.min(limit, runs.size())).stream().map(this::runSnapshot).toList();
        return map("success", true, "runs", limited, "history", limited);
    }

    public Map<String, Object> automationVersion(Authentication authentication) {
        return map("success", true, "version", AUTOMATION_ENGINE_VERSION, "engine", AUTOMATION_ENGINE_VERSION);
    }

    public Map<String, Object> automationFiles(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        List<Map<String, Object>> rows = rowsForScope(loadState().get("automationFiles"), scope);
        return map("success", true, "rows", rows, "files", rows);
    }

    public Map<String, Object> openAutomationFile(Authentication authentication, Map<String, Object> payload) {
        return map(
                "success", true,
                "message", "File open request recorded. Local OS open remains a Python/desktop boundary operation.",
                "file", text(value(payload, "file")),
                "path", text(value(payload, "path"))
        );
    }

    public Map<String, Object> ledgerRunData(Authentication authentication, String runId) {
        Map<String, Object> run = automationRun(authentication, runId);
        List<Map<String, Object>> rows = loadState().get("ledgerRunData").stream()
                .filter(row -> Objects.equals(text(row.get("run_id")), runId))
                .toList();
        return map(
                "success", true,
                "run", run,
                "rows", rows,
                "summary", map("row_count", rows.size()),
                "data", map("rows", rows)
        );
    }

    public Map<String, Object> paymentBootstrap(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> settings = paymentSettings(state, companyId);
        List<Map<String, Object>> vendors = paymentRows(state, "paymentVendors", companyId);
        List<Map<String, Object>> requests = paymentRows(state, "paymentRequests", companyId);
        Map<String, Object> reports = paymentReports(state, companyId, requests);
        return map(
                "success", true,
                "version", PAYMENT_MODULE_VERSION,
                "company", map("id", companyId, "name", firstText(scope.companyName(), "Entity " + companyId), "gstin", firstText(scope.entityGstin(), scope.companyGstin())),
                "initiated_by", userPayload(scope.user()),
                "settings", settings,
                "capabilities", paymentCapabilities(settings, scope.user()),
                "options", map(
                        "payment_types", PAYMENT_TYPES,
                        "payment_modes", PAYMENT_MODES,
                        "urgency_levels", PAYMENT_URGENCY,
                        "periodicity", PAYMENT_PERIODICITY,
                        "statuses", PAYMENT_STATUSES,
                        "entities", List.of(map("id", companyId, "name", firstText(scope.companyName(), "Entity " + companyId), "gstin", firstText(scope.entityGstin(), scope.companyGstin()))),
                        "vendors", vendors,
                        "ledgers", defaultLedgers(vendors, settings),
                        "employees", List.of(),
                        "addition_types", List.of(map("id", "Tax", "label", "Tax"), map("id", "Freight", "label", "Freight"), map("id", "Insurance", "label", "Insurance"), map("id", "Others", "label", "Others")),
                        "deduction_types", List.of(map("id", "TDS", "label", "TDS"), map("id", "Retention", "label", "Retention"), map("id", "Advance Adjustment", "label", "Advance Adjustment"), map("id", "Others", "label", "Others")),
                        "custom_payment_fields", List.of()
                ),
                "summary", map(
                        "total_requests", requests.size(),
                        "status_counts", reports.get("status_summary"),
                        "pending_approvals_count", listValue(reports.get("pending_approvals")).size(),
                        "planned_count", accessMap(reports.get("planned_payments_summary")).get("total")
                )
        );
    }

    public Map<String, Object> paymentSettings(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, Object> settings = paymentSettings(loadState(), companyId);
        return map("success", true, "settings", settings, "capabilities", paymentCapabilities(settings, scope.user()));
    }

    public Map<String, Object> updatePaymentSettings(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> settings = paymentSettings(state, companyId);
        settings.putAll(accessMap(payload == null ? null : payload.get("settings")));
        upsertCompanyRow(state.get("paymentSettings"), companyId, map("settings", settings, "updated_at", now(), "updated_by", scope.user().username()));
        audit(state, companyId, "settings", scope.user(), "payment_settings_updated", "", "", "Payment settings updated.", map("updated_keys", new ArrayList<>(accessMap(payload == null ? null : payload.get("settings")).keySet())));
        saveState(state);
        return map("success", true, "settings", settings);
    }

    public Map<String, Object> quickCreateVendor(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        String vendorName = text(value(payload, "vendor_name"));
        String ledger = firstText(value(payload, "ledger_name"), value(payload, "ledger"));
        if (vendorName.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Vendor Name is required.");
        }
        if (ledger.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Ledger Name is required.");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        int seq = nextSequence(state.get("paymentVendors"), companyId) + 1;
        String vendorId = "pv-" + companyId + "-" + String.format("%04d", seq);
        String vendorCode = "VEN-" + companyId + "-" + String.format("%04d", seq);
        String gstnOrPan = text(value(payload, "gstn_or_pan"));
        String bankAccountId = vendorCode + "-BANK-1";
        Map<String, Object> vendor = scopeRow(scope, map(
                "vendor_id", vendorId,
                "vendor_name", vendorName,
                "vendor_code", vendorCode,
                "pan", gstnOrPan.length() == 10 ? gstnOrPan.toUpperCase(Locale.ROOT) : "",
                "ledger_name", ledger,
                "default_ledger_mapping", ledger,
                "email", text(value(payload, "email")),
                "phone", "",
                "address", "",
                "is_active", true,
                "gstns", gstnOrPan.length() == 15 ? List.of(map("gstn", normalizeToken(gstnOrPan), "is_default", true, "bank_account_ids", List.of(bankAccountId))) : List.of(),
                "bank_accounts", List.of(map(
                        "bank_account_id", bankAccountId,
                        "bank_name", firstText(value(payload, "bank_name"), "Bank"),
                        "account_number", text(value(payload, "account_number")),
                        "ifsc", text(value(payload, "ifsc")),
                        "gstn", gstnOrPan.length() == 15 ? normalizeToken(gstnOrPan) : "",
                        "is_default", true,
                        "payment_mode", "NEFT"
                )),
                "source", "payment_quick_create",
                "payment_mode_default", "NEFT",
                "created_at", now()
        ));
        state.get("paymentVendors").add(vendor);
        audit(state, companyId, "vendor-master", scope.user(), "payment_vendor_quick_created", "", "", vendorName, map("vendor_code", vendorCode, "ledger_name", ledger));
        saveState(state);
        return map("success", true, "vendor", vendor);
    }

    public Map<String, Object> updateVendorLedger(Authentication authentication, Map<String, String> params, String vendorId, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        String ledger = text(value(payload, "ledger_name"));
        if (ledger.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Ledger Name is required.");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> vendor = paymentRows(state, "paymentVendors", companyId).stream()
                .filter(row -> Objects.equals(text(row.get("vendor_id")), vendorId))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Vendor not found."));
        vendor.put("ledger_name", ledger);
        vendor.put("default_ledger_mapping", ledger);
        vendor.put("updated_at", now());
        audit(state, companyId, "vendor-master", scope.user(), "payment_vendor_ledger_updated", "", "", "Vendor ledger updated.", map("vendor_id", vendorId, "ledger_name", ledger));
        saveState(state);
        return map("success", true, "vendor", vendor);
    }

    public Map<String, Object> deleteVendor(Authentication authentication, Map<String, String> params, String vendorId) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, List<Map<String, Object>>> state = loadState();
        boolean removed = state.get("paymentVendors").removeIf(row -> sameCompany(row, companyId) && Objects.equals(text(row.get("vendor_id")), vendorId));
        if (!removed) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Vendor not found.");
        }
        audit(state, companyId, "vendor-master", scope.user(), "payment_vendor_deleted", "Active", "Deleted", "Vendor deleted: " + vendorId, map("vendor_id", vendorId));
        saveState(state);
        return map("success", true, "deleted_vendor_id", vendorId, "mode", "delete");
    }

    public Map<String, Object> approvalPreview(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, Object> body = accessMap(payload == null ? null : payload.get("payload"));
        double netAmount = amount(firstText(body.get("net_amount"), body.get("gross_amount"), "0"));
        return map(
                "success", true,
                "errors", List.of(),
                "warnings", List.of(),
                "approval", map("required", true, "levels", defaultApprovalFlow()),
                "bank_changed_from_default", asBoolean(body.get("bank_changed_from_default"), false),
                "net_amount", netAmount,
                "planned_payment", asBoolean(body.get("is_planned_payment"), false),
                "company_id", companyId
        );
    }

    public Map<String, Object> uploadAttachment(Authentication authentication, Map<String, String> params, MultipartFile file, String relatedField, String attachmentType, String requestId) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        if (file == null || file.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Attachment file is empty.");
        }
        byte[] content;
        try {
            content = file.getBytes();
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Attachment file could not be read.");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        int seq = nextSequence(state.get("paymentAttachments"), companyId) + 1;
        String attachmentId = "ATT-" + companyId + "-" + String.format("%06d", seq);
        Map<String, Object> row = scopeRow(scope, map(
                "attachment_id", attachmentId,
                "request_id", text(requestId),
                "attachment_type", firstText(attachmentType, "General"),
                "related_field", text(relatedField),
                "file_name", firstText(file.getOriginalFilename(), attachmentId + ".bin"),
                "file_size", content.length,
                "content_base64", Base64.getEncoder().encodeToString(content),
                "uploaded_by_user_id", scope.user().id(),
                "uploaded_by_username", scope.user().username(),
                "uploaded_by_name", scope.user().fullName(),
                "uploaded_at", now(),
                "download_url", "/api/gst-portal/payments/module/attachments/" + attachmentId + "/download?company_id=" + companyId
        ));
        state.get("paymentAttachments").add(row);
        saveState(state);
        return map("success", true, "attachment", row);
    }

    public FileResponse downloadAttachment(Authentication authentication, Map<String, String> params, String attachmentId) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, Object> row = paymentRows(loadState(), "paymentAttachments", companyId).stream()
                .filter(item -> Objects.equals(text(item.get("attachment_id")), attachmentId))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Attachment not found."));
        return new FileResponse(
                decodeContent(row.get("content_base64"), "Attachment file not found."),
                "application/octet-stream",
                firstText(row.get("file_name"), attachmentId + ".bin")
        );
    }

    public Map<String, Object> listPaymentRequests(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        List<Map<String, Object>> rows = filterPaymentRows(paymentRows(loadState(), "paymentRequests", companyId), params, null);
        return map("success", true, "total", rows.size(), "rows", attachPaymentChildren(loadState(), companyId, rows));
    }

    public Map<String, Object> paymentRequest(Authentication authentication, Map<String, String> params, String requestId) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, Object> row = findPaymentRequest(loadState(), companyId, requestId);
        return map("success", true, "row", attachPaymentChildren(loadState(), companyId, List.of(row)).get(0));
    }

    public Map<String, Object> upsertPaymentRequest(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        return savePaymentRequest(authentication, params, payload, false, null);
    }

    public Map<String, Object> submitPaymentRequest(Authentication authentication, Map<String, String> params, String requestId, Map<String, Object> payload) {
        return savePaymentRequest(authentication, params, payload, true, requestId);
    }

    public Map<String, Object> paymentRequestApprovalAction(Authentication authentication, Map<String, String> params, String requestId, Map<String, Object> payload) {
        return executeApprovalAction(authentication, params, requestId, firstText(value(payload, "action"), "approve"), text(value(payload, "remarks")), accessMap(value(payload, "metadata")));
    }

    public Map<String, Object> paymentRequestClosingAction(Authentication authentication, Map<String, String> params, String requestId, Map<String, Object> payload) {
        return executeClosingAction(authentication, params, requestId, firstText(value(payload, "action"), "schedule"), accessMap(value(payload, "payload")));
    }

    public Map<String, Object> approvalList(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        List<Map<String, Object>> rows = filterPaymentRows(paymentRows(loadState(), "paymentRequests", companyId), params, "approval");
        return map("success", true, "total", rows.size(), "summary", paymentApprovalSummary(rows), "rows", attachPaymentChildren(loadState(), companyId, rows));
    }

    public Map<String, Object> approvalDetail(Authentication authentication, Map<String, String> params, String requestId) {
        return paymentRequest(authentication, params, requestId);
    }

    public Map<String, Object> approvalHistory(Authentication authentication, Map<String, String> params, String requestId) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        List<Map<String, Object>> rows = paymentRows(loadState(), "paymentApprovalHistory", companyId).stream()
                .filter(row -> Objects.equals(text(row.get("request_id")), requestId))
                .sorted(Comparator.comparing((Map<String, Object> row) -> text(row.get("created_at"))).reversed())
                .toList();
        return map("success", true, "rows", rows);
    }

    public Map<String, Object> approvalPathAction(Authentication authentication, Map<String, String> params, String requestId, String action, Map<String, Object> payload) {
        return executeApprovalAction(authentication, params, requestId, action, text(value(payload, "remarks")), accessMap(value(payload, "metadata")));
    }

    public Map<String, Object> closingList(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        List<Map<String, Object>> rows = filterPaymentRows(paymentRows(loadState(), "paymentRequests", companyId), params, "closing");
        return map("success", true, "total", rows.size(), "summary", paymentClosingSummary(rows), "rows", attachPaymentChildren(loadState(), companyId, rows));
    }

    public Map<String, Object> closingDetail(Authentication authentication, Map<String, String> params, String requestId) {
        return paymentRequest(authentication, params, requestId);
    }

    public Map<String, Object> closingPathAction(Authentication authentication, Map<String, String> params, String requestId, String action, Map<String, Object> payload) {
        return executeClosingAction(authentication, params, requestId, action, accessMap(value(payload, "payload")));
    }

    public Map<String, Object> closingSendUtrMail(Authentication authentication, Map<String, String> params, String requestId, Map<String, Object> payload) {
        return utrMail(authentication, params, map("request_ids", List.of(requestId), "mode", "individual", "to_email", value(accessMap(value(payload, "payload")), "to_email")));
    }

    public Map<String, Object> closingBulkUtrMail(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        return utrMail(authentication, params, payload);
    }

    public Map<String, Object> paymentReports(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        List<Map<String, Object>> rows = filterPaymentRows(paymentRows(loadState(), "paymentRequests", companyId), params, null);
        Map<String, Object> reports = paymentReports(loadState(), companyId, rows);
        reports.put("success", true);
        return reports;
    }

    public FileResponse bankCsv(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        List<String> requestIds = stringList(value(payload, "request_ids"));
        List<Map<String, Object>> rows = paymentRows(loadState(), "paymentRequests", companyId).stream()
                .filter(row -> requestIds.isEmpty() || requestIds.contains(text(row.get("request_id"))))
                .toList();
        if (rows.isEmpty()) {
            rows = filterPaymentRows(paymentRows(loadState(), "paymentRequests", companyId), Map.of("status", "Approved"), null);
        }
        StringBuilder csv = new StringBuilder("Request ID,Vendor,Net Amount,Scheduled Date,Payment Mode,Bank Account,UTR,Status\n");
        for (Map<String, Object> row : rows) {
            csv.append(csvCell(row.get("request_id"))).append(',')
                    .append(csvCell(row.get("vendor_name"))).append(',')
                    .append(csvCell(row.get("net_amount"))).append(',')
                    .append(csvCell(row.get("scheduled_date"))).append(',')
                    .append(csvCell(row.get("payment_mode"))).append(',')
                    .append(csvCell(row.get("bank_account_number"))).append(',')
                    .append(csvCell(row.get("utr_reference"))).append(',')
                    .append(csvCell(row.get("status"))).append('\n');
        }
        return new FileResponse(csv.toString().getBytes(StandardCharsets.UTF_8), "text/csv", "payment-bank-csv-" + companyId + ".csv");
    }

    public Map<String, Object> utrMail(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, List<Map<String, Object>>> state = loadState();
        List<String> requestIds = stringList(value(payload, "request_ids"));
        String mode = firstText(value(payload, "mode"), "individual");
        String toEmail = text(value(payload, "to_email"));
        List<Map<String, Object>> mailed = new ArrayList<>();
        for (Map<String, Object> row : paymentRows(state, "paymentRequests", companyId)) {
            if (!requestIds.isEmpty() && !requestIds.contains(text(row.get("request_id")))) {
                continue;
            }
            String email = firstText(toEmail, row.get("vendor_email"));
            if (email.isBlank()) {
                continue;
            }
            Map<String, Object> log = scopeRow(scope, map(
                    "mail_log_id", "UTR-" + companyId + "-" + UUID.randomUUID(),
                    "request_id", row.get("request_id"),
                    "vendor_email", email,
                    "mail_status", "Queued",
                    "sent_at", now(),
                    "sent_by", scope.user().username(),
                    "mode", mode
            ));
            state.get("paymentUtrMailLogs").add(log);
            mailed.add(map(
                    "request_id", row.get("request_id"),
                    "vendor", row.get("vendor_name"),
                    "email", email,
                    "utr_reference", text(row.get("utr_reference")),
                    "amount", amount(row.get("net_amount")),
                    "mail_log_id", log.get("mail_log_id"),
                    "mail_status", "Queued"
            ));
        }
        saveState(state);
        return map("success", true, "queued_count", mailed.size(), "rows", mailed, "mode", mode);
    }

    public FileResponse excelTemplate(Authentication authentication, Map<String, String> params) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        String csv = "Scheduled Date,Vendor Name,Vendor Code,Payment Type,Ledger,Gross Amount,Additions,Deductions,Urgency,Remarks,Payment Mode,GSTN,Bank Account,Is Recurring,Periodicity,Recurring Date,Expected Amount,Invoice No,Invoice Date,Invoice Amount,Documentary Reference No,Reference Date\n";
        return new FileResponse(csv.getBytes(StandardCharsets.UTF_8), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "payment-request-template-" + companyId + ".xlsx");
    }

    public Map<String, Object> excelPreview(Authentication authentication, Map<String, String> params, MultipartFile file) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        if (file == null || file.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Excel file is empty.");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        String previewId = "IMP-" + companyId + "-" + UUID.randomUUID();
        Map<String, Object> log = scopeRow(scope, map(
                "preview_id", previewId,
                "file_name", firstText(file.getOriginalFilename(), "payment-import.xlsx"),
                "created_at", now(),
                "created_by", scope.user().username(),
                "status", "previewed",
                "total_rows", 0,
                "valid_rows", 0,
                "invalid_rows", 0,
                "rows", List.of(),
                "valid_payloads", List.of()
        ));
        state.get("paymentExcelImportLogs").add(log);
        saveState(state);
        return map("success", true, "preview_id", previewId, "total_rows", 0, "valid_rows", 0, "invalid_rows", 0, "rows", List.of());
    }

    public Map<String, Object> excelImport(Authentication authentication, Map<String, String> params, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        String previewId = text(value(payload, "preview_id"));
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> log = paymentRows(state, "paymentExcelImportLogs", companyId).stream()
                .filter(row -> Objects.equals(text(row.get("preview_id")), previewId))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Excel preview log not found."));
        if ("imported".equalsIgnoreCase(text(log.get("status")))) {
            return map("success", true, "message", "Preview already imported.", "created_request_ids", listValue(log.get("created_request_ids")));
        }
        List<String> created = new ArrayList<>();
        for (Object item : listValue(log.get("valid_payloads"))) {
            if (item instanceof Map<?, ?> raw) {
                Map<String, Object> request = savePaymentRequest(scope, state, companyId, map("payload", normalizeMap(raw)), false, null);
                created.add(text(accessMap(request.get("row")).get("request_id")));
            }
        }
        log.put("status", "imported");
        log.put("imported_at", now());
        log.put("imported_by", scope.user().username());
        log.put("created_request_ids", created);
        saveState(state);
        return map("success", true, "preview_id", previewId, "created_count", created.size(), "created_request_ids", created);
    }

    private Map<String, Object> createNoticeSession(Authentication authentication, Map<String, String> params, Map<String, Object> payload, String message) {
        Scope scope = scope(authentication, params);
        String sessionId = UUID.randomUUID().toString();
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = scopeRow(scope, map(
                "id", sessionId,
                "sessionId", sessionId,
                "status", "boundary_pending",
                "rows", rowsForScope(state.get("notices"), scope),
                "messages", List.of(message),
                "warning", "",
                "error", "",
                "created_at", now(),
                "updated_at", now()
        ));
        state.get("noticeSessions").add(session);
        saveState(state);
        return map(
                "success", true,
                "sessionId", sessionId,
                "status", session.get("status"),
                "message", message,
                "rows", session.get("rows"),
                "messages", session.get("messages"),
                "warning", "",
                "error", ""
        );
    }

    private Map<String, Object> savePaymentRequest(Authentication authentication, Map<String, String> params, Map<String, Object> payload, boolean submit, String forcedRequestId) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> result = savePaymentRequest(scope, state, companyId, payload, submit, forcedRequestId);
        saveState(state);
        return result;
    }

    private Map<String, Object> savePaymentRequest(Scope scope, Map<String, List<Map<String, Object>>> state, long companyId, Map<String, Object> payload, boolean submit, String forcedRequestId) {
        Map<String, Object> body = accessMap(payload == null ? null : payload.get("payload"));
        String requestId = firstText(forcedRequestId, value(payload, "request_id"), body.get("request_id"));
        String lookupRequestId = requestId;
        Map<String, Object> existing = lookupRequestId.isBlank() ? null : paymentRows(state, "paymentRequests", companyId).stream()
                .filter(row -> Objects.equals(text(row.get("request_id")), lookupRequestId))
                .findFirst()
                .orElse(null);
        if (requestId.isBlank()) {
            requestId = "PAY-" + companyId + "-" + String.format("%06d", nextSequence(state.get("paymentRequests"), companyId) + 1);
        }
        Map<String, Object> row = existing == null ? new LinkedHashMap<>() : existing;
        row.putAll(body);
        row.put("request_id", requestId);
        row.put("company_id", companyId);
        row.put("workspace_id", scope.workspaceId());
        row.put("entity_id", asLong(row.get("entity_id"), companyId));
        row.put("entity_name", firstText(row.get("entity_name"), scope.companyName(), "Entity " + companyId));
        row.put("vendor_name", text(row.get("vendor_name")));
        row.put("payment_type", firstText(row.get("payment_type"), "Invoice Payment"));
        row.put("ledger_name", text(row.get("ledger_name")));
        row.put("gross_amount", amount(row.get("gross_amount")));
        row.put("net_amount", amount(firstText(row.get("net_amount"), row.get("gross_amount"), "0")));
        row.put("payment_mode", firstText(row.get("payment_mode"), "NEFT"));
        row.put("urgency", firstText(row.get("urgency"), "Normal"));
        row.put("scheduled_date", firstText(row.get("scheduled_date"), LocalDate.now().toString()));
        row.put("status", submit ? "Submitted" : firstText(row.get("status"), "Draft"));
        row.put("display_status", row.get("status"));
        row.put("approval_required", true);
        row.put("current_approval_level", submit ? 1 : 0);
        row.put("approval_flow", firstNonEmptyList(row.get("approval_flow"), defaultApprovalFlow()));
        row.put("attachments", firstNonEmptyList(row.get("attachments"), List.of()));
        row.put("additions", firstNonEmptyList(row.get("additions"), List.of()));
        row.put("deductions", firstNonEmptyList(row.get("deductions"), List.of()));
        row.put("updated_at", now());
        row.putIfAbsent("created_at", now());
        row.put("last_action_by", scope.user().username());
        if (existing == null) {
            row.put("created_by_user_id", scope.user().id());
            row.put("created_by_username", scope.user().username());
            state.get("paymentRequests").add(row);
        }
        if (submit) {
            appendApprovalHistory(state, scope, companyId, requestId, "submit", 1, text(row.get("remarks")), "Draft", text(row.get("status")), map("approval_required", true));
        }
        return map("success", true, "warnings", List.of(), "row", row);
    }

    private Map<String, Object> executeApprovalAction(Authentication authentication, Map<String, String> params, String requestId, String action, String remarks, Map<String, Object> metadata) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> row = findPaymentRequest(state, companyId, requestId);
        String from = text(row.get("status"));
        String normalizedAction = normalizeAction(action);
        String to = switch (normalizedAction) {
            case "approve" -> "Approved";
            case "reject" -> "Rejected";
            case "hold" -> "On Hold";
            case "send_back" -> "Sent Back for Changes";
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported approval action.");
        };
        row.put("status", to);
        row.put("display_status", to);
        row.put("approval_remarks", remarks);
        row.put("updated_at", now());
        row.put("last_action_by", scope.user().username());
        appendApprovalHistory(state, scope, companyId, requestId, normalizedAction, asLong(row.get("current_approval_level"), 1L), remarks, from, to, metadata);
        saveState(state);
        return map("success", true, "row", row);
    }

    private Map<String, Object> executeClosingAction(Authentication authentication, Map<String, String> params, String requestId, String action, Map<String, Object> payload) {
        Scope scope = scope(authentication, params);
        long companyId = paymentCompanyId(params, scope);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> row = findPaymentRequest(state, companyId, requestId);
        String from = text(row.get("status"));
        String normalizedAction = normalizeAction(action);
        String to = switch (normalizedAction) {
            case "schedule" -> "Scheduled";
            case "disburse" -> "Disbursed";
            case "mark_pending_reconciliation" -> "Pending for Reconciliation";
            case "reconcile" -> "Reconciled";
            case "close" -> "Closed";
            case "defer" -> "Deferred";
            case "cancel" -> "Cancelled";
            case "push_next_date" -> "Scheduled";
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported closing action.");
        };
        row.put("status", to);
        row.put("display_status", to);
        row.put("closing_payload", payload);
        if (payload.containsKey("scheduled_date")) {
            row.put("scheduled_date", payload.get("scheduled_date"));
        }
        if (payload.containsKey("utr_reference")) {
            row.put("utr_reference", payload.get("utr_reference"));
        }
        row.put("updated_at", now());
        row.put("last_action_by", scope.user().username());
        audit(state, companyId, requestId, scope.user(), "payment_closing_" + normalizedAction, from, to, text(payload.get("remarks")), payload);
        saveState(state);
        return map("success", true, "row", row);
    }

    private Scope scope(Authentication authentication, Map<String, String> params) {
        AuthenticatedUser user = corePlatformService.requireAuthenticated(authentication);
        Long workspaceHint = firstLong(params, "workspace_id", "workspaceId", "license_id", "licenseId");
        long workspaceId = workspaceHint != null && workspaceHint > 0
                ? workspaceHint
                : firstPositiveLong(user.workspaceId(), user.licenseId());
        if (workspaceId <= 0) {
            workspaceId = fallbackWorkspaceId(user);
        }
        Map<String, Object> workspace = workspaceRow(workspaceId);
        Long companyHint = firstLong(params, "company_id", "companyId", "client_id", "clientId");
        Map<String, Object> company = resolveCompany(workspaceId, companyHint);
        long companyId = asLong(company.get("id"), companyHint == null ? 0L : companyHint);
        Long gstinHint = firstLong(params, "entity_gstin_id", "entityGstinId", "gstin_id", "gstinId");
        Map<String, Object> gstin = resolveGstin(companyId, gstinHint);
        return new Scope(
                user,
                workspaceId,
                firstText(workspace.get("license_name"), workspace.get("name"), "Workspace " + workspaceId),
                companyId,
                firstText(company.get("display_name"), company.get("tally_company_name"), "Entity " + companyId),
                text(company.get("gstin")),
                asNullableLong(gstin.get("id")),
                text(gstin.get("gstin"))
        );
    }

    private long fallbackWorkspaceId(AuthenticatedUser user) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT workspace_id AS id
                    FROM workspace_user_access
                    WHERE user_id = ? AND is_active IS TRUE
                    ORDER BY workspace_id DESC
                    LIMIT 1
                    """,
                    user.id()
            );
            if (!rows.isEmpty()) {
                return asLong(rows.get(0).get("id"), 0L);
            }
            if (user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role())) {
                List<Map<String, Object>> fallbackRows = jdbc().queryForList("SELECT id FROM workspace_licenses ORDER BY id DESC LIMIT 1");
                if (!fallbackRows.isEmpty()) {
                    return asLong(fallbackRows.get(0).get("id"), 0L);
                }
            }
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
        throw new ApiException(HttpStatus.FORBIDDEN, "No license access found. Please ask license owner to add your user.");
    }

    private Map<String, Object> workspaceRow(long workspaceId) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT * FROM workspace_licenses WHERE id = ? LIMIT 1", workspaceId);
            if (rows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, "Workspace license not found.");
            }
            return normalizeMap(rows.get(0));
        } catch (ApiException exc) {
            throw exc;
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> resolveCompany(long workspaceId, Long companyHint) {
        try {
            if (companyHint != null && companyHint > 0) {
                List<Map<String, Object>> rows = jdbc().queryForList(
                        "SELECT * FROM companies WHERE workspace_id = ? AND id = ? LIMIT 1",
                        workspaceId,
                        companyHint
                );
                if (!rows.isEmpty()) {
                    return normalizeMap(rows.get(0));
                }
                return map("id", companyHint, "display_name", "Entity " + companyHint, "gstin", "");
            }
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT *
                    FROM companies
                    WHERE workspace_id = ?
                    ORDER BY is_active DESC, display_name ASC, id ASC
                    LIMIT 1
                    """,
                    workspaceId
            );
            return rows.isEmpty() ? map("id", 0L, "display_name", "", "gstin", "") : normalizeMap(rows.get(0));
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> resolveGstin(long companyId, Long gstinHint) {
        if (companyId <= 0) {
            return Map.of();
        }
        try {
            if (gstinHint != null && gstinHint > 0) {
                List<Map<String, Object>> rows = jdbc().queryForList(
                        "SELECT id, gstin FROM entity_gstins WHERE entity_id = ? AND id = ? LIMIT 1",
                        companyId,
                        gstinHint
                );
                if (!rows.isEmpty()) {
                    return normalizeMap(rows.get(0));
                }
            }
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT id, gstin
                    FROM entity_gstins
                    WHERE entity_id = ? AND is_active IS TRUE
                    ORDER BY id ASC
                    LIMIT 1
                    """,
                    companyId
            );
            return rows.isEmpty() ? Map.of() : normalizeMap(rows.get(0));
        } catch (DataAccessException exc) {
            return Map.of();
        }
    }

    private List<Map<String, Object>> financialYears(long workspaceId) {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList(
                    """
                    SELECT id, name, fy_year, start_date, end_date, is_active
                    FROM admin_financial_years
                    WHERE workspace_id = ?
                    ORDER BY start_date DESC NULLS LAST, id DESC
                    """,
                    workspaceId
            );
            return rows.stream().map(row -> map(
                    "id", asLong(row.get("id"), 0L),
                    "name", firstText(row.get("name"), row.get("fy_year")),
                    "fy_year", text(row.get("fy_year")),
                    "label", firstText(row.get("name"), row.get("fy_year")),
                    "start_date", text(row.get("start_date")),
                    "end_date", text(row.get("end_date")),
                    "is_active", asBoolean(row.get("is_active"), false)
            )).toList();
        } catch (DataAccessException exc) {
            throw databaseUnavailable(exc);
        }
    }

    private Map<String, Object> createAutomationRun(Map<String, List<Map<String, Object>>> state, Scope scope, String workflow, Map<String, Object> payload, String status) {
        String runId = UUID.randomUUID().toString().replace("-", "");
        String message = switch (workflow) {
            case "gstr1_json_upload" -> "Opening GST Portal for GSTR-1 JSON upload...";
            case "ledgers" -> "Opening GST Portal for Electronic Ledger...";
            case "einvoice" -> "Opening GST Portal for E-Invoice...";
            default -> "Opening GST Portal...";
        };
        Map<String, Object> run = scopeRow(scope, map(
                "id", runId,
                "status", status,
                "progress", 0,
                "messages", List.of(message, "Java GST Portal route reached; browser automation remains a collector/agent boundary."),
                "log_entries", List.of(map("at", now(), "message", message), map("at", now(), "message", "Automation Engine: " + AUTOMATION_ENGINE_VERSION)),
                "downloaded_files", List.of(),
                "download_records", List.of(),
                "tracker", map("current_quarter", "", "current_month", "", "current_return_type", firstText(payload.get("return_type"), ""), "downloaded_files_count", 0, "failed_downloads_count", 0),
                "error", "",
                "company_name", scope.companyName(),
                "gstin", firstText(scope.entityGstin(), scope.companyGstin()),
                "financial_year", firstText(payload.get("financial_year"), payload.get("financialYear")),
                "return_type", firstText(payload.get("return_type"), payload.get("returnType")),
                "return_types", firstNonEmptyList(payload.get("return_types"), firstNonEmptyList(payload.get("returnTypes"), List.of())),
                "selected_periods", firstNonEmptyList(payload.get("selected_periods"), firstNonEmptyList(payload.get("selectedPeriods"), List.of())),
                "action", text(payload.get("action")),
                "automation_kind", workflow,
                "process_mode", firstText(payload.get("process_mode"), "single_period"),
                "quarter", text(payload.get("quarter")),
                "month", text(payload.get("month")),
                "months", firstNonEmptyList(payload.get("months"), List.of()),
                "created_by", scope.user().username(),
                "created_at", now(),
                "updated_at", now(),
                "engine", AUTOMATION_ENGINE_VERSION,
                "boundary", "python_collector_agent"
        ));
        state.get("automationRuns").add(run);
        return run;
    }

    private void updateRun(Map<String, Object> replacement) {
        Map<String, List<Map<String, Object>>> state = loadState();
        String id = text(replacement.get("id"));
        Map<String, Object> existing = findById(state.get("automationRuns"), id);
        if (existing != null) {
            existing.putAll(replacement);
            saveState(state);
        }
    }

    private Map<String, Object> runSnapshot(Map<String, Object> run) {
        Map<String, Object> snapshot = new LinkedHashMap<>(run);
        snapshot.put("messages", new ArrayList<>(listValue(run.get("messages"))));
        snapshot.put("log_entries", new ArrayList<>(listValue(run.get("log_entries"))));
        snapshot.put("downloaded_files", new ArrayList<>(listValue(run.get("downloaded_files"))));
        snapshot.put("download_records", new ArrayList<>(listValue(run.get("download_records"))));
        snapshot.put("tracker", new LinkedHashMap<>(accessMap(run.get("tracker"))));
        return snapshot;
    }

    private Map<String, Object> paymentSettings(Map<String, List<Map<String, Object>>> state, long companyId) {
        Map<String, Object> row = state.get("paymentSettings").stream()
                .filter(item -> sameCompany(item, companyId))
                .findFirst()
                .orElse(null);
        if (row == null) {
            return defaultPaymentSettings();
        }
        Map<String, Object> settings = accessMap(row.get("settings"));
        if (settings.isEmpty()) {
            return defaultPaymentSettings();
        }
        Map<String, Object> merged = defaultPaymentSettings();
        merged.putAll(settings);
        return merged;
    }

    private Map<String, Object> defaultPaymentSettings() {
        return map(
                "approval_levels", defaultApprovalFlow(),
                "allow_backdated_entry", false,
                "bank_account_change_approval_required", true,
                "default_payment_mode", "NEFT",
                "attachment_limit_mb", 10,
                "allowed_attachment_types", List.of("pdf", "png", "jpg", "jpeg", "xlsx", "xls", "csv", "doc", "docx"),
                "notification_preferences", map("email", true, "sms", false, "in_app", true),
                "maker_checker_enabled", true,
                "payment_carry_forward_enabled", true,
                "recurring_variance_threshold_percent", 10.0,
                "default_ledger_mapping", "",
                "expense_module_active", false,
                "role_assignments", map("checker", List.of(), "approver", List.of(), "finance_disburser", List.of(), "admin", List.of()),
                "approval_mandatory_for_payments", true
        );
    }

    private List<Map<String, Object>> defaultApprovalFlow() {
        return List.of(
                map("sequence", 1, "role", "checker", "title", "Checker", "min_amount", 0, "max_amount", null),
                map("sequence", 2, "role", "finance_manager", "title", "Finance Manager", "min_amount", 100000, "max_amount", null),
                map("sequence", 3, "role", "entity_approver", "title", "Entity Approver", "min_amount", 500000, "max_amount", null)
        );
    }

    private Map<String, Object> paymentCapabilities(Map<String, Object> settings, AuthenticatedUser user) {
        boolean admin = user.isMasterAdmin() || "ADMIN".equalsIgnoreCase(user.role());
        return map("maker", true, "checker", admin, "approver", admin, "finance_disburser", admin, "admin", admin);
    }

    private List<Map<String, Object>> defaultLedgers(List<Map<String, Object>> vendors, Map<String, Object> settings) {
        List<Map<String, Object>> ledgers = new ArrayList<>();
        String defaultLedger = text(settings.get("default_ledger_mapping"));
        if (!defaultLedger.isBlank()) {
            ledgers.add(map("ledger_name", defaultLedger, "source", "settings"));
        }
        for (Map<String, Object> vendor : vendors) {
            String ledger = text(vendor.get("ledger_name"));
            if (!ledger.isBlank() && ledgers.stream().noneMatch(row -> Objects.equals(text(row.get("ledger_name")), ledger))) {
                ledgers.add(map("ledger_name", ledger, "source", "vendor"));
            }
        }
        return ledgers;
    }

    private long paymentCompanyId(Map<String, String> params, Scope scope) {
        Long requested = firstLong(params, "company_id", "companyId");
        if (requested == null || requested <= 0) {
            return scope.companyId();
        }
        ensureCompanyMatches(requested, scope.companyId());
        return requested;
    }

    private List<Map<String, Object>> paymentRows(Map<String, List<Map<String, Object>>> state, String key, long companyId) {
        return state.get(key).stream().filter(row -> sameCompany(row, companyId)).toList();
    }

    private List<Map<String, Object>> filterPaymentRows(List<Map<String, Object>> rows, Map<String, String> params, String view) {
        String statusFilter = text(params.get("status")).toLowerCase(Locale.ROOT);
        String vendorFilter = text(params.get("vendor")).toLowerCase(Locale.ROOT);
        String paymentTypeFilter = text(params.get("payment_type")).toLowerCase(Locale.ROOT);
        String ledgerFilter = text(params.get("ledger")).toLowerCase(Locale.ROOT);
        List<Map<String, Object>> filtered = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            String status = firstText(row.get("status"), "Draft");
            if ("approval".equals(view) && !APPROVAL_VIEW_STATUSES.contains(status)) {
                continue;
            }
            if ("closing".equals(view) && !CLOSING_VIEW_STATUSES.contains(status)) {
                continue;
            }
            if (!statusFilter.isBlank() && !status.toLowerCase(Locale.ROOT).contains(statusFilter)) {
                continue;
            }
            if (!vendorFilter.isBlank() && !text(row.get("vendor_name")).toLowerCase(Locale.ROOT).contains(vendorFilter)) {
                continue;
            }
            if (!paymentTypeFilter.isBlank() && !text(row.get("payment_type")).toLowerCase(Locale.ROOT).contains(paymentTypeFilter)) {
                continue;
            }
            if (!ledgerFilter.isBlank() && !text(row.get("ledger_name")).toLowerCase(Locale.ROOT).contains(ledgerFilter)) {
                continue;
            }
            filtered.add(row);
        }
        filtered.sort(Comparator.comparing((Map<String, Object> row) -> text(row.get("updated_at"))).reversed());
        return filtered;
    }

    private List<Map<String, Object>> attachPaymentChildren(Map<String, List<Map<String, Object>>> state, long companyId, List<Map<String, Object>> rows) {
        List<Map<String, Object>> attachments = paymentRows(state, "paymentAttachments", companyId);
        return rows.stream().map(row -> {
            Map<String, Object> copy = new LinkedHashMap<>(row);
            String requestId = text(row.get("request_id"));
            List<Map<String, Object>> rowAttachments = attachments.stream()
                    .filter(item -> Objects.equals(text(item.get("request_id")), requestId))
                    .toList();
            if (!rowAttachments.isEmpty()) {
                copy.put("attachments", rowAttachments);
            }
            return copy;
        }).toList();
    }

    private Map<String, Object> paymentReports(Map<String, List<Map<String, Object>>> state, long companyId, List<Map<String, Object>> rows) {
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            String status = firstText(row.get("status"), "Draft");
            counts.put(status, counts.getOrDefault(status, 0) + 1);
        }
        List<Map<String, Object>> pendingApprovals = rows.stream().filter(row -> APPROVAL_VIEW_STATUSES.contains(firstText(row.get("status"), ""))).toList();
        List<Map<String, Object>> planned = rows.stream().filter(row -> asBoolean(row.get("is_planned_payment"), false)).toList();
        List<Map<String, Object>> auditRows = paymentRows(state, "paymentAuditTrail", companyId);
        return map(
                "payment_register", rows,
                "pending_approvals", pendingApprovals,
                "recurring_variance_report", List.of(),
                "planned_payments_summary", map("total", planned.size(), "rows", planned, "deferred_count", planned.stream().filter(row -> "Deferred".equals(text(row.get("status")))).count()),
                "payment_calendar", rows.stream().map(row -> map("request_id", row.get("request_id"), "date", row.get("scheduled_date"), "status", row.get("status"), "vendor", row.get("vendor_name"), "amount", row.get("net_amount"))).toList(),
                "audit_trail", auditRows,
                "advances_dashboard", map("total_advance_payments", 0, "total_advance_amount", 0.0, "adjusted_amount", 0.0, "balance_advance", 0.0),
                "status_summary", counts
        );
    }

    private Map<String, Object> paymentApprovalSummary(List<Map<String, Object>> rows) {
        Map<String, Object> summary = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            String status = firstText(row.get("status"), "Submitted");
            summary.put(status, asLong(summary.get(status), 0L) + 1);
        }
        return summary;
    }

    private Map<String, Object> paymentClosingSummary(List<Map<String, Object>> rows) {
        double total = 0;
        for (Map<String, Object> row : rows) {
            total += amount(row.get("net_amount"));
        }
        return map("count", rows.size(), "amount", total, "status_summary", paymentApprovalSummary(rows));
    }

    private Map<String, Object> findPaymentRequest(Map<String, List<Map<String, Object>>> state, long companyId, String requestId) {
        return paymentRows(state, "paymentRequests", companyId).stream()
                .filter(row -> Objects.equals(text(row.get("request_id")), requestId))
                .findFirst()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Payment request not found."));
    }

    private void appendApprovalHistory(Map<String, List<Map<String, Object>>> state, Scope scope, long companyId, String requestId, String action, long level, String remarks, String from, String to, Map<String, Object> metadata) {
        Map<String, Object> row = scopeRow(scope, map(
                "history_id", "APH-" + companyId + "-" + UUID.randomUUID(),
                "request_id", requestId,
                "action", action,
                "approval_level", level,
                "remarks", remarks,
                "status_from", from,
                "status_to", to,
                "actor_user_id", scope.user().id(),
                "actor_username", scope.user().username(),
                "actor_name", scope.user().fullName(),
                "metadata", metadata,
                "created_at", now()
        ));
        state.get("paymentApprovalHistory").add(row);
    }

    private void audit(Map<String, List<Map<String, Object>>> state, long companyId, String requestId, AuthenticatedUser user, String eventType, String from, String to, String remarks, Map<String, Object> metadata) {
        Map<String, Object> row = map(
                "audit_id", "AUD-" + companyId + "-" + UUID.randomUUID(),
                "company_id", companyId,
                "request_id", requestId,
                "event_type", eventType,
                "status_from", from,
                "status_to", to,
                "remarks", remarks,
                "actor_user_id", user.id(),
                "actor_username", user.username(),
                "actor_name", user.fullName(),
                "metadata", metadata,
                "created_at", now()
        );
        state.get("paymentAuditTrail").add(row);
    }

    private Map<String, Object> findCredentials(Map<String, List<Map<String, Object>>> state, Scope scope) {
        String key = credentialsKey(scope);
        String companyKey = scope.workspaceId() + ":" + scope.companyId() + ":0";
        return state.get("credentials").stream()
                .filter(row -> Objects.equals(text(row.get("scope_key")), key) || Objects.equals(text(row.get("scope_key")), companyKey))
                .findFirst()
                .orElse(null);
    }

    private String credentialsKey(Scope scope) {
        return scope.workspaceId() + ":" + scope.companyId() + ":" + (scope.entityGstinId() == null ? 0 : scope.entityGstinId());
    }

    private Map<String, Object> credentialsResponse(Map<String, Object> row) {
        if (row == null) {
            return map("configured", false, "username", "", "password", "", "updated_at", "", "updatedAt", "");
        }
        String updatedAt = text(row.get("updated_at"));
        return map(
                "configured", !text(row.get("username")).isBlank() && !stringValue(row.get("password")).isBlank(),
                "username", text(row.get("username")),
                "password", stringValue(row.get("password")),
                "updated_at", updatedAt,
                "updatedAt", updatedAt
        );
    }

    private Map<String, Object> scopeRow(Scope scope, Map<String, Object> row) {
        row.put("workspace_id", scope.workspaceId());
        row.put("company_id", scope.companyId());
        row.put("entity_gstin_id", scope.entityGstinId());
        row.put("entity_gstin", scope.entityGstin());
        row.put("company_gstin", scope.companyGstin());
        return row;
    }

    private List<Map<String, Object>> rowsForScope(List<Map<String, Object>> rows, Scope scope) {
        return rows.stream()
                .filter(row -> {
                    long rowWorkspace = asLong(row.get("workspace_id"), scope.workspaceId());
                    long rowCompany = asLong(row.get("company_id"), scope.companyId());
                    if (rowWorkspace != scope.workspaceId() || rowCompany != scope.companyId()) {
                        return false;
                    }
                    String rowGstin = normalizeToken(firstText(row.get("entity_gstin"), row.get("company_gstin")));
                    String scopeGstin = normalizeToken(firstText(scope.entityGstin(), scope.companyGstin()));
                    return scopeGstin.isBlank() || rowGstin.isBlank() || Objects.equals(rowGstin, scopeGstin);
                })
                .toList();
    }

    private Map<String, List<Map<String, Object>>> loadState() {
        try {
            List<Map<String, Object>> rows = jdbc().queryForList("SELECT data FROM gst_portal_state WHERE id = ? LIMIT 1", STATE_ROW_ID);
            if (rows.isEmpty()) {
                Map<String, List<Map<String, Object>>> state = emptyState();
                saveState(state);
                return state;
            }
            return normalizeState(rows.get(0).get("data"));
        } catch (DataAccessException exc) {
            if (isMissingStateTable(exc)) {
                return emptyState();
            }
            throw databaseUnavailable(exc);
        }
    }

    private void saveState(Map<String, List<Map<String, Object>>> state) {
        try {
            jdbc().update(
                    """
                    INSERT INTO gst_portal_state (id, version, saved_at, data)
                    VALUES (?, 1, NOW(), CAST(? AS jsonb))
                    ON CONFLICT (id)
                    DO UPDATE SET version = EXCLUDED.version,
                                  saved_at = EXCLUDED.saved_at,
                                  data = EXCLUDED.data
                    """,
                    STATE_ROW_ID,
                    json(normalizeState(state))
            );
        } catch (DataAccessException exc) {
            if (isMissingStateTable(exc)) {
                return;
            }
            throw databaseUnavailable(exc);
        }
    }

    private boolean isMissingStateTable(DataAccessException exc) {
        String message = String.valueOf(exc.getMostSpecificCause().getMessage()).toLowerCase(Locale.ROOT);
        return message.contains("gst_portal_state") && (message.contains("does not exist") || message.contains("not found"));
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

    private ApiException databaseUnavailable(Exception exc) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Database is not available for GST Portal Java routes: " + exc.getMessage());
    }

    private void ensureCompanyMatches(long requested, long scoped) {
        if (requested > 0 && scoped > 0 && requested != scoped) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "company_id does not match selected company scope.");
        }
    }

    private void upsertCompanyRow(List<Map<String, Object>> rows, long companyId, Map<String, Object> row) {
        rows.removeIf(item -> sameCompany(item, companyId));
        row.put("company_id", companyId);
        rows.add(row);
    }

    private boolean sameCompany(Map<String, Object> row, long companyId) {
        return asLong(row.get("company_id"), companyId) == companyId;
    }

    private int nextSequence(List<Map<String, Object>> rows, long companyId) {
        return (int) rows.stream().filter(row -> sameCompany(row, companyId)).count();
    }

    private Map<String, Object> userPayload(AuthenticatedUser user) {
        return map("user_id", user.id(), "username", user.username(), "full_name", user.fullName(), "role", user.role());
    }

    private String normalizeAction(String value) {
        return text(value).toLowerCase(Locale.ROOT).replace("-", "_").replace(" ", "_");
    }

    private String normalizeToken(Object value) {
        return text(value).replaceAll("[^0-9A-Za-z]+", "").toUpperCase(Locale.ROOT);
    }

    private byte[] decodeContent(Object encoded, String missingMessage) {
        String content = stringValue(encoded);
        if (content.isBlank()) {
            throw new ApiException(HttpStatus.NOT_FOUND, missingMessage);
        }
        try {
            return Base64.getDecoder().decode(content);
        } catch (IllegalArgumentException exc) {
            return content.getBytes(StandardCharsets.UTF_8);
        }
    }

    private String csvCell(Object value) {
        String raw = stringValue(value);
        if (raw.contains(",") || raw.contains("\"") || raw.contains("\n")) {
            return "\"" + raw.replace("\"", "\"\"") + "\"";
        }
        return raw;
    }

    private Object value(Map<String, Object> map, String key) {
        return map == null ? null : map.get(key);
    }

    private Map<String, Object> valueAsMap(Map<String, Object> map, String key) {
        return accessMap(value(map, key));
    }

    private List<String> stringList(Object value) {
        List<String> values = new ArrayList<>();
        for (Object item : listValue(value)) {
            String text = text(item);
            if (!text.isBlank()) {
                values.add(text);
            }
        }
        return values;
    }

    private List<?> listValue(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> firstNonEmptyList(Object value, Object fallback) {
        if (value instanceof List<?> list && !list.isEmpty()) {
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Object item : list) {
                if (item instanceof Map<?, ?> map) {
                    rows.add(normalizeMap(map));
                }
            }
            if (!rows.isEmpty()) {
                return rows;
            }
            return (List<Map<String, Object>>) list;
        }
        if (fallback instanceof List<?> fallbackList) {
            return (List<Map<String, Object>>) fallbackList;
        }
        return List.of();
    }

    private Map<String, Object> accessMap(Object value) {
        if (value instanceof Map<?, ?> map) {
            return normalizeMap(map);
        }
        return new LinkedHashMap<>();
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

    private Map<String, Object> findById(List<Map<String, Object>> rows, String id) {
        if (id == null || id.isBlank()) {
            return null;
        }
        return rows.stream()
                .filter(row -> Objects.equals(text(row.get("id")), id) || Objects.equals(text(row.get("sessionId")), id))
                .findFirst()
                .orElse(null);
    }

    private Long firstLong(Map<String, String> params, String... keys) {
        for (String key : keys) {
            Long value = asNullableLong(params.get(key));
            if (value != null && value > 0) {
                return value;
            }
        }
        return null;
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

    private Long asNullableLong(Object value) {
        long parsed = asLong(value, Long.MIN_VALUE);
        return parsed == Long.MIN_VALUE ? null : parsed;
    }

    private long asLong(Object value, long fallback) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        String text = text(value);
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
            return Math.round(Double.parseDouble(text(value)) * 100.0) / 100.0;
        } catch (NumberFormatException exc) {
            return 0.0;
        }
    }

    private boolean asBoolean(Object value, boolean fallback) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        String text = text(value).toLowerCase(Locale.ROOT);
        if (text.isBlank()) {
            return fallback;
        }
        return Set.of("true", "1", "yes", "y").contains(text);
    }

    private String firstText(Object... values) {
        for (Object value : values) {
            String text = text(value);
            if (!text.isBlank() && !"null".equalsIgnoreCase(text)) {
                return text;
            }
        }
        return "";
    }

    private String text(Object value) {
        return stringValue(value).trim();
    }

    private String stringValue(Object value) {
        return value == null ? "" : String.valueOf(value);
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
