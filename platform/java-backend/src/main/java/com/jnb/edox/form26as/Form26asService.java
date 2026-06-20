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
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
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
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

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
    private static final Pattern PAN_RE = Pattern.compile("^[A-Z]{5}[0-9]{4}[A-Z]$");
    private static final Pattern TAN_RE = Pattern.compile("^[A-Z]{4}[0-9]{5}[A-Z]$");
    private static final Set<String> TAXBRIDGE_CONNECT_ACTIONS = Set.of("connect", "auto_connect", "split_connect", "bulk_connect");
    private static final Set<String> TAXBRIDGE_ACTIONS = Set.of("connect", "auto_connect", "split_connect", "review", "ignore", "bulk_connect");
    private static final Set<String> FORM26AS_PORTAL_STATUSES = Set.of(
            "Not Started",
            "Login Required",
            "OTP Required",
            "CAPTCHA Required",
            "Downloading",
            "Parsing",
            "Preview Ready",
            "Saved",
            "Failed",
            "Retry Required",
            "Manual Upload Required"
    );
    private static final List<String> BOOKS_COLUMNS = List.of(
            "Accounting date",
            "Vch type",
            "vch no",
            "Invoice date",
            "Invoice no",
            "Party name",
            "Party PAN",
            "Party TAN",
            "Party A/cs Classification",
            "Party - Head Classification",
            "Books Ledger Name",
            "Expense A/cs Classification",
            "Expense - Head Classification",
            "taxable value",
            "gst amount",
            "other",
            "Total invoice amount",
            "TDS Payable amount",
            "TDS Receivable amount",
            "narration"
    );
    private static final List<String> BOOKS_MUTABLE_FIELDS = List.of(
            "accounting_date",
            "voucher_type",
            "voucher_no",
            "invoice_date",
            "invoice_no",
            "party_name",
            "party_pan",
            "party_tan",
            "party_accounts_classification",
            "party_head_classification",
            "books_ledger_name",
            "expense_accounts_classification",
            "expense_head_classification",
            "taxable_value",
            "gst_amount",
            "other",
            "total_invoice_amount",
            "tds_payable_amount",
            "tds_receivable_amount",
            "narration",
            "data_source"
    );
    private static final Set<String> BOOKS_NUMERIC_FIELDS = Set.of(
            "taxable_value",
            "gst_amount",
            "other",
            "total_invoice_amount",
            "tds_payable_amount",
            "tds_receivable_amount"
    );
    private static final Map<String, String> BOOKS_HEADER_ALIASES = Map.ofEntries(
            Map.entry("accountingdate", "accounting_date"),
            Map.entry("accounting_date", "accounting_date"),
            Map.entry("vchtype", "voucher_type"),
            Map.entry("vouchertype", "voucher_type"),
            Map.entry("voucher_type", "voucher_type"),
            Map.entry("vchno", "voucher_no"),
            Map.entry("voucherno", "voucher_no"),
            Map.entry("voucher_no", "voucher_no"),
            Map.entry("invoicedate", "invoice_date"),
            Map.entry("invoice_date", "invoice_date"),
            Map.entry("invoiceno", "invoice_no"),
            Map.entry("invoice_no", "invoice_no"),
            Map.entry("partyname", "party_name"),
            Map.entry("party_name", "party_name"),
            Map.entry("partypan", "party_pan"),
            Map.entry("party_pan", "party_pan"),
            Map.entry("partytan", "party_tan"),
            Map.entry("party_tan", "party_tan"),
            Map.entry("partyacsclassification", "party_accounts_classification"),
            Map.entry("partyaccountsclassification", "party_accounts_classification"),
            Map.entry("party_accounts_classification", "party_accounts_classification"),
            Map.entry("partyheadclassification", "party_head_classification"),
            Map.entry("party_head_classification", "party_head_classification"),
            Map.entry("booksledgername", "books_ledger_name"),
            Map.entry("books_ledger_name", "books_ledger_name"),
            Map.entry("expenseacsclassification", "expense_accounts_classification"),
            Map.entry("expenseaccountsclassification", "expense_accounts_classification"),
            Map.entry("expense_accounts_classification", "expense_accounts_classification"),
            Map.entry("expenseheadclassification", "expense_head_classification"),
            Map.entry("expense_head_classification", "expense_head_classification"),
            Map.entry("taxablevalue", "taxable_value"),
            Map.entry("taxable_value", "taxable_value"),
            Map.entry("gstamount", "gst_amount"),
            Map.entry("gst_amount", "gst_amount"),
            Map.entry("other", "other"),
            Map.entry("totalinvoiceamount", "total_invoice_amount"),
            Map.entry("total_invoice_amount", "total_invoice_amount"),
            Map.entry("tdspayableamount", "tds_payable_amount"),
            Map.entry("tds_payable_amount", "tds_payable_amount"),
            Map.entry("tdsreceivableamount", "tds_receivable_amount"),
            Map.entry("tds_receivable_amount", "tds_receivable_amount"),
            Map.entry("narration", "narration"),
            Map.entry("datasource", "data_source"),
            Map.entry("data_source", "data_source"),
            Map.entry("bookssource", "data_source"),
            Map.entry("books_source", "data_source"),
            Map.entry("source", "data_source")
    );

    private final ObjectProvider<JdbcTemplate> jdbcTemplateProvider;
    private final CorePlatformService corePlatformService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    public Form26asService(ObjectProvider<JdbcTemplate> jdbcTemplateProvider, CorePlatformService corePlatformService) {
        this.jdbcTemplateProvider = jdbcTemplateProvider;
        this.corePlatformService = corePlatformService;
    }

    public record FileResponse(byte[] content, String contentType, String filename) {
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

    public FileResponse booksTemplate(String format) {
        List<String> sample = List.of(
                "2026-04-01",
                "Journal",
                "JV-001",
                "2026-04-01",
                "INV-001",
                "ABC Traders",
                "ABCDE1234F",
                "ABCD12345E",
                "Sundry Creditors",
                "Trade Payables",
                "Expenses Ledger",
                "Direct Expense",
                "Professional Fees",
                "10000",
                "1800",
                "200",
                "12000",
                "1000",
                "0",
                "Sample narration"
        );
        String csvBody = String.join(",", BOOKS_COLUMNS) + "\n" + csvLine(sample) + "\n";
        return booksFile(csvBody, format, "books_data_template");
    }

    public Map<String, Object> uploadBooksPreview(Authentication authentication, MultipartFile file, Map<String, String> params) {
        if (file == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Books file is required"));
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        String source = normalizeBooksSource(firstParam(params, "data_source", "books_source"));
        if (source.isBlank()) {
            source = "edox_books";
        }
        List<Map<String, Object>> rows = parseBooksUploadRows(file, source);
        List<Map<String, Object>> validatedRows = validateBooksRows(rows);
        String sessionId = firstParam(params, "preview_session_id");
        if (sessionId.isBlank()) {
            sessionId = "BOOKS-PREVIEW-" + nowIso().replaceAll("[^0-9]", "");
        }
        Map<String, Object> draftPayload = new LinkedHashMap<>();
        draftPayload.put("clientId", firstParam(params, "clientId"));
        draftPayload.put("clientYearId", firstParam(params, "clientYearId"));
        draftPayload.put("entity_id", firstParam(params, "entity_id"));
        draftPayload.put("entity_name", firstParam(params, "entity_name"));
        draftPayload.put("financial_year", firstParam(params, "financial_year"));
        draftPayload.put("assessment_year", firstParam(params, "assessment_year"));
        draftPayload.put("preview_session_id", sessionId);
        draftPayload.put("fileName", file.getOriginalFilename());
        draftPayload.put("rows", validatedRows);
        Map<String, Object> draft = createEntity(draftPayload);
        state.get("booksUploadDrafts").add(draft);

        List<Map<String, Object>> errors = new ArrayList<>();
        for (Map<String, Object> row : validatedRows) {
            for (String message : stringList(row.get("_errors"))) {
                errors.add(map("row", row.get("_row_no"), "message", message));
            }
        }
        pushAudit(
                state,
                actorId(authentication),
                "BOOKS_UPLOAD_PREVIEW",
                "BooksUploadDraft",
                clean(draft.get("id")),
                null,
                map("rows", validatedRows.size(), "errors", errors.size()),
                map("clientId", firstParam(params, "clientId"), "clientYearId", firstParam(params, "clientYearId"))
        );
        saveState(state);
        return map(
                "draft_id", draft.get("id"),
                "preview_session_id", sessionId,
                "rows", validatedRows,
                "total_rows", validatedRows.size(),
                "error_count", errors.size(),
                "errors", errors
        );
    }

    public Map<String, Object> booksPreview(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        String clientId = firstParam(params, "client_id", "clientId");
        String clientYearId = firstParam(params, "client_year_id", "clientYearId");
        String entityId = firstParam(params, "entity_id", "entityId");
        String financialYear = firstParam(params, "financial_year", "financialYear");
        String requestedSessionId = firstParam(params, "preview_session_id");
        ClientYearScope scope = resolveClientYearScope(state, clientId, clientYearId, financialYear);

        List<Map<String, Object>> scopedDrafts = new ArrayList<>();
        for (Map<String, Object> draft : state.get("booksUploadDrafts")) {
            if (matchesBooksScope(draft, scope, entityId)) {
                scopedDrafts.add(draft);
            }
        }
        scopedDrafts.sort(Comparator.comparing(this::updatedSortKey).reversed());

        if (scopedDrafts.isEmpty()) {
            List<Map<String, Object>> savedRows = new ArrayList<>();
            for (Map<String, Object> row : state.get("booksDataEntries")) {
                if (matchesBooksScope(row, scope, entityId)) {
                    savedRows.add(row);
                }
            }
            savedRows.sort(Comparator.comparing(this::updatedSortKey).reversed());
            if (savedRows.isEmpty()) {
                throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Books preview not found for selected scope"));
            }
            List<Map<String, Object>> rows = new ArrayList<>();
            int index = 1;
            for (Map<String, Object> row : savedRows) {
                Map<String, Object> preview = new LinkedHashMap<>();
                for (String field : BOOKS_MUTABLE_FIELDS) {
                    if ("data_source".equals(field)) {
                        continue;
                    }
                    Object value = row.get(field);
                    preview.put(field, BOOKS_NUMERIC_FIELDS.contains(field) ? booksNumber(value) : clean(value));
                }
                preview.put("_row_no", index++);
                preview.put("_errors", List.of());
                preview.put("_is_valid", true);
                preview.put("_source", "saved_db");
                rows.add(preview);
            }
            return map(
                    "preview_session_id", "SAVED_DB",
                    "draft_ids", List.of(),
                    "draft_count", 0,
                    "rows", rows,
                    "total_rows", rows.size(),
                    "valid_rows", rows.size(),
                    "invalid_rows", 0,
                    "updated_at", updatedSortKey(savedRows.getFirst()),
                    "preview_source", "saved_db"
            );
        }

        String resolvedSessionId = requestedSessionId.isBlank() ? clean(scopedDrafts.getFirst().get("preview_session_id")) : requestedSessionId;
        List<Map<String, Object>> selectedDrafts = new ArrayList<>();
        for (Map<String, Object> draft : scopedDrafts) {
            if (resolvedSessionId.isBlank() || clean(draft.get("preview_session_id")).equals(resolvedSessionId)) {
                selectedDrafts.add(draft);
            }
        }
        if (selectedDrafts.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Books preview session not found for selected scope"));
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> draft : selectedDrafts) {
            rows.addAll(copyRows(mapList(draft.get("rows"))));
        }
        long invalidRows = rows.stream().filter(row -> !asBoolean(row.get("_is_valid"))).count();
        String latest = "";
        for (Map<String, Object> draft : selectedDrafts) {
            String key = updatedSortKey(draft);
            if (key.compareTo(latest) > 0) {
                latest = key;
            }
        }
        List<Object> draftIds = new ArrayList<>();
        for (Map<String, Object> draft : selectedDrafts) {
            draftIds.add(draft.get("id"));
        }
        return map(
                "preview_session_id", resolvedSessionId,
                "draft_ids", draftIds,
                "draft_count", selectedDrafts.size(),
                "rows", rows,
                "total_rows", rows.size(),
                "valid_rows", rows.size() - invalidRows,
                "invalid_rows", invalidRows,
                "updated_at", latest,
                "preview_source", "draft"
        );
    }

    public Map<String, Object> booksSaveSummary(Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        List<Map<String, Object>> rawRows = mapList(input.get("rows"));
        String requestSource = normalizeBooksSource(defaultText(first(input, "data_source", "books_source"), "edox_books"));
        String clientId = clean(first(input, "clientId", "client_id"));
        String clientYearId = clean(first(input, "clientYearId", "client_year_id"));
        String entityId = clean(first(input, "entity_id"));
        String financialYear = clean(first(input, "financial_year"));
        ClientYearScope scope = resolveClientYearScope(state, clientId, clientYearId, financialYear);

        List<Map<String, Object>> rowsForValidation = new ArrayList<>();
        for (Map<String, Object> row : rawRows) {
            Map<String, Object> normalized = normalizeBooksRowInput(row);
            normalized.put("data_source", normalizeBooksSource(defaultText(first(row, "data_source", "source"), requestSource)));
            rowsForValidation.add(normalized);
        }

        List<Map<String, Object>> validatedRows = validateBooksRows(rowsForValidation);
        for (int index = 0; index < validatedRows.size(); index++) {
            Map<String, Object> source = index < rawRows.size() ? rawRows.get(index) : Map.of();
            Map<String, Object> row = validatedRows.get(index);
            row.put("_local_id", defaultText(source.get("_local_id"), "books-row-" + (index + 1)));
            row.put("_row_deleted", asBoolean(source.get("_row_deleted")));
            row.put("_row_no", intValue(defaultText(source.get("_row_no"), row.get("_row_no")), index + 1));
        }

        Map<String, List<Map<String, Object>>> savedByKey = new LinkedHashMap<>();
        for (Map<String, Object> row : state.get("booksDataEntries")) {
            if (matchesBooksScope(row, scope, entityId)) {
                String key = buildBooksRecordKey(row);
                if (!key.isBlank()) {
                    savedByKey.computeIfAbsent(key, ignored -> new ArrayList<>()).add(row);
                }
            }
        }

        List<Map<String, Object>> summaryRows = new ArrayList<>();
        for (Map<String, Object> row : validatedRows) {
            String key = buildBooksRecordKey(row);
            List<Map<String, Object>> matches = savedByKey.getOrDefault(key, List.of());
            Map<String, Object> existing = matches.isEmpty() ? null : matches.getFirst();
            List<String> changedFields = existing == null ? List.of() : compareBooksRowFields(row, existing);
            List<String> errors = new ArrayList<>(stringList(row.get("_errors")));
            Map<String, Object> existingData = existing == null ? Map.of() : normalizeBooksRowInput(existing);
            Map<String, Object> newData = normalizeBooksRowInput(row);
            String category = "new";
            boolean saveable = true;
            String rowStatus = "New";

            if (asBoolean(row.get("_row_deleted"))) {
                if (existing != null) {
                    category = "deleted";
                    rowStatus = "Deleted";
                } else {
                    category = "invalid";
                    saveable = false;
                    rowStatus = "Delete Skipped";
                    errors.add("Deleted row has no matching saved record in current scope.");
                }
            } else if (!asBoolean(row.get("_is_valid"))) {
                category = "invalid";
                saveable = false;
                rowStatus = "Invalid";
            } else if (existing != null) {
                category = changedFields.isEmpty() ? "duplicate" : "modified";
                rowStatus = changedFields.isEmpty() ? "Duplicate" : "Modified";
            }

            summaryRows.add(map(
                    "local_id", row.get("_local_id"),
                    "row_no", intValue(row.get("_row_no"), 0),
                    "category", category,
                    "row_status", rowStatus,
                    "saveable", saveable,
                    "record_key", key,
                    "changed_fields", changedFields,
                    "validation_errors", errors,
                    "existing_id", existing == null ? null : existing.get("id"),
                    "existing_data", existingData,
                    "new_data", newData,
                    "row_payload", newData
            ));
        }

        Map<String, Object> counts = new LinkedHashMap<>();
        for (String key : List.of("total", "new", "modified", "deleted", "duplicate", "invalid", "saveable")) {
            counts.put(key, 0);
        }
        for (Map<String, Object> row : summaryRows) {
            increment(counts, "total");
            increment(counts, clean(row.get("category")));
            if (asBoolean(row.get("saveable"))) {
                increment(counts, "saveable");
            }
        }
        return map("summary_rows", summaryRows, "counts", counts);
    }

    public Map<String, Object> commitBooksSummary(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        List<Map<String, Object>> items = mapList(input.get("items"));
        Set<String> selectedLocalIds = new LinkedHashSet<>();
        for (Object value : objectList(input.get("selected_local_ids"))) {
            selectedLocalIds.add(clean(value));
        }
        String duplicateMode = "append".equals(booksText(defaultText(input.get("duplicate_mode"), "overwrite")).toLowerCase(Locale.ROOT)) ? "append" : "overwrite";
        String clientId = clean(first(input, "clientId", "client_id"));
        String clientYearId = clean(first(input, "clientYearId", "client_year_id"));
        String entityId = clean(first(input, "entity_id"));
        String entityName = clean(first(input, "entity_name"));
        String financialYear = clean(first(input, "financial_year"));
        String assessmentYear = clean(first(input, "assessment_year"));
        String requestSource = normalizeBooksSource(defaultText(first(input, "data_source", "books_source"), "edox_books"));
        ClientYearScope scope = resolveClientYearScope(state, clientId, clientYearId, financialYear);
        Map<String, Object> selectedYear = findById(state.get("clientYears"), clientYearId);
        String resolvedClientId = clientId.isBlank() && selectedYear != null ? clean(selectedYear.get("clientId")) : clientId;
        String resolvedClientYearId = clientYearId.isBlank() && selectedYear != null ? clean(selectedYear.get("id")) : clientYearId;

        List<Map<String, Object>> selectedItems = new ArrayList<>();
        for (Map<String, Object> item : items) {
            String localId = clean(item.get("local_id"));
            if ((!selectedLocalIds.isEmpty() && selectedLocalIds.contains(localId)) || (selectedLocalIds.isEmpty() && asBoolean(item.get("selected")))) {
                selectedItems.add(item);
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("inserted", 0);
        result.put("updated", 0);
        result.put("deleted", 0);
        result.put("skipped", 0);
        result.put("failed", 0);
        result.put("errors", new ArrayList<Map<String, Object>>());

        for (Map<String, Object> item : selectedItems) {
            String localId = clean(item.get("local_id"));
            String category = booksText(defaultText(item.get("category"), "new")).toLowerCase(Locale.ROOT);
            if (Boolean.FALSE.equals(item.get("saveable")) || "invalid".equals(category)) {
                increment(result, "skipped");
                continue;
            }

            Map<String, Object> rawPayload = firstMap(item, "row_payload", "row");
            Map<String, Object> payloadRow = normalizeBooksRowInput(rawPayload);
            payloadRow.put("data_source", normalizeBooksSource(defaultText(payloadRow.get("data_source"), requestSource)));
            Map<String, Object> validated = validateBooksRows(List.of(payloadRow)).getFirst();
            String key = buildBooksRecordKey(validated);
            List<Map<String, Object>> matchingRows = matchingBooksRows(state.get("booksDataEntries"), scope, entityId, key);

            if ("deleted".equals(category)) {
                if (matchingRows.isEmpty()) {
                    increment(result, "skipped");
                    continue;
                }
                result.put("deleted", intValue(result.get("deleted"), 0) + removeRowsByIds(state.get("booksDataEntries"), rowIds(matchingRows)));
                continue;
            }

            if (!asBoolean(validated.get("_is_valid"))) {
                increment(result, "failed");
                errors(result).add(map("local_id", localId, "message", "Row is invalid and cannot be saved."));
                continue;
            }

            Map<String, Object> normalizedPayload = booksNormalizedPayload(validated, requestSource);
            if ("modified".equals(category) && !matchingRows.isEmpty() && "overwrite".equals(duplicateMode)) {
                Map<String, Object> target = matchingRows.getFirst();
                target.putAll(normalizedPayload);
                target.put("updatedAt", nowIso());
                if (matchingRows.size() > 1) {
                    result.put("deleted", intValue(result.get("deleted"), 0) + removeRowsByIds(state.get("booksDataEntries"), rowIds(matchingRows.subList(1, matchingRows.size()))));
                }
                increment(result, "updated");
                continue;
            }

            if (!matchingRows.isEmpty() && "overwrite".equals(duplicateMode)) {
                result.put("deleted", intValue(result.get("deleted"), 0) + removeRowsByIds(state.get("booksDataEntries"), rowIds(matchingRows)));
            }
            Map<String, Object> entryPayload = new LinkedHashMap<>();
            entryPayload.put("clientId", resolvedClientId);
            entryPayload.put("clientYearId", resolvedClientYearId);
            entryPayload.put("entity_id", entityId);
            entryPayload.put("entity_name", entityName);
            entryPayload.put("financial_year", financialYear);
            entryPayload.put("assessment_year", assessmentYear);
            entryPayload.putAll(normalizedPayload);
            state.get("booksDataEntries").add(createEntity(entryPayload));
            increment(result, "inserted");
        }

        Map<String, Object> auditAfter = new LinkedHashMap<>();
        auditAfter.put("duplicate_mode", duplicateMode);
        auditAfter.put("selected_count", selectedItems.size());
        auditAfter.putAll(result);
        pushAudit(
                state,
                actorId(authentication),
                "BOOKS_DATA_COMMIT_SUMMARY",
                "BooksData",
                (resolvedClientId.isBlank() ? "NA" : resolvedClientId) + "::" + (resolvedClientYearId.isBlank() ? "NA" : resolvedClientYearId),
                null,
                auditAfter,
                Map.of()
        );
        saveState(state);
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("detail", "Books summary committed");
        response.put("duplicate_mode", duplicateMode);
        response.putAll(result);
        return response;
    }

    public Map<String, Object> saveBooksDraft(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> draft = findById(state.get("booksUploadDrafts"), clean(input.get("draft_id")));
        if (draft == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Upload draft not found"));
        }
        List<Map<String, Object>> rows = mapList(draft.get("rows"));
        long invalidRows = rows.stream().filter(row -> !asBoolean(row.get("_is_valid"))).count();
        if (invalidRows > 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Resolve validation errors before saving", "invalid_rows", invalidRows));
        }
        String clientId = defaultText(first(input, "clientId", "client_id"), draft.get("clientId"));
        String clientYearId = defaultText(first(input, "clientYearId", "client_year_id"), draft.get("clientYearId"));
        String financialYear = clean(first(input, "financial_year"));
        String assessmentYear = clean(first(input, "assessment_year"));
        String entityId = clean(first(input, "entity_id"));
        String entityName = clean(first(input, "entity_name"));
        String requestSource = normalizeBooksSource(defaultText(first(input, "data_source", "books_source"), "edox_books"));
        int savedCount = 0;
        for (Map<String, Object> row : rows) {
            Map<String, Object> entryPayload = new LinkedHashMap<>();
            entryPayload.put("clientId", clientId);
            entryPayload.put("clientYearId", clientYearId);
            entryPayload.put("entity_id", entityId);
            entryPayload.put("entity_name", entityName);
            entryPayload.put("financial_year", financialYear);
            entryPayload.put("assessment_year", assessmentYear);
            entryPayload.putAll(booksNormalizedPayload(row, defaultText(row.get("data_source"), requestSource)));
            state.get("booksDataEntries").add(createEntity(entryPayload));
            savedCount += 1;
        }
        pushAudit(
                state,
                actorId(authentication),
                "BOOKS_DATA_SAVE",
                "BooksData",
                clean(draft.get("id")),
                null,
                map("saved", savedCount, "clientId", clientId, "clientYearId", clientYearId),
                Map.of()
        );
        saveState(state);
        return map("saved_count", savedCount, "clientId", clientId, "clientYearId", clientYearId);
    }

    public Map<String, Object> savedBooks(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        ClientYearScope scope = resolveClientYearScope(
                state,
                firstParam(params, "client_id", "clientId"),
                firstParam(params, "client_year_id", "clientYearId"),
                firstParam(params, "financial_year", "financialYear")
        );
        String fromDate = firstParam(params, "from_date");
        String toDate = firstParam(params, "to_date");
        String partyName = firstParam(params, "party_name").toLowerCase(Locale.ROOT);
        String pan = firstParam(params, "pan").toLowerCase(Locale.ROOT);
        String invoiceNo = firstParam(params, "invoice_no").toLowerCase(Locale.ROOT);
        String voucherType = firstParam(params, "voucher_type").toLowerCase(Locale.ROOT);
        List<Map<String, Object>> rows = new ArrayList<>();
        Map<String, Object> totals = map(
                "taxable_value", 0.0,
                "gst_amount", 0.0,
                "total_invoice_amount", 0.0,
                "tds_payable_amount", 0.0,
                "tds_receivable_amount", 0.0
        );
        for (Map<String, Object> row : state.get("booksDataEntries")) {
            if (!matchesBooksScope(row, scope, "")) {
                continue;
            }
            if (!fromDate.isBlank() && clean(row.get("accounting_date")).compareTo(fromDate) < 0) {
                continue;
            }
            if (!toDate.isBlank() && clean(row.get("accounting_date")).compareTo(toDate) > 0) {
                continue;
            }
            if (!partyName.isBlank() && !clean(row.get("party_name")).toLowerCase(Locale.ROOT).contains(partyName)) {
                continue;
            }
            if (!pan.isBlank() && !clean(row.get("party_pan")).toLowerCase(Locale.ROOT).contains(pan)) {
                continue;
            }
            if (!invoiceNo.isBlank() && !clean(row.get("invoice_no")).toLowerCase(Locale.ROOT).contains(invoiceNo)) {
                continue;
            }
            if (!voucherType.isBlank() && !clean(row.get("voucher_type")).toLowerCase(Locale.ROOT).contains(voucherType)) {
                continue;
            }
            rows.add(new LinkedHashMap<>(row));
            for (String key : List.of("taxable_value", "gst_amount", "total_invoice_amount", "tds_payable_amount", "tds_receivable_amount")) {
                totals.put(key, booksNumber(totals.get(key)) + booksNumber(row.get(key)));
            }
        }
        return map("rows", rows, "totals", totals, "total_rows", rows.size());
    }

    public Map<String, Object> updateSavedBooksRow(String rowId, Map<String, Object> payload) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> row = findById(state.get("booksDataEntries"), rowId);
        if (row == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Books row not found"));
        }
        row.putAll(payloadOrEmpty(payload));
        row.put("updatedAt", nowIso());
        saveState(state);
        return new LinkedHashMap<>(row);
    }

    public Map<String, Object> deleteSavedBooksRow(String rowId) {
        Map<String, List<Map<String, Object>>> state = loadState();
        int deleted = removeRowsByIds(state.get("booksDataEntries"), Set.of(clean(rowId)));
        saveState(state);
        return map("deleted", deleted);
    }

    public FileResponse exportSavedBooks(String exportFormat, Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        ClientYearScope scope = resolveClientYearScope(
                state,
                firstParam(params, "client_id", "clientId"),
                firstParam(params, "client_year_id", "clientYearId"),
                firstParam(params, "financial_year", "financialYear")
        );
        List<String> csvRows = new ArrayList<>();
        csvRows.add(String.join(",", BOOKS_COLUMNS));
        for (Map<String, Object> row : state.get("booksDataEntries")) {
            if (!matchesBooksScope(row, scope, "")) {
                continue;
            }
            List<Object> values = new ArrayList<>();
            for (String field : BOOKS_MUTABLE_FIELDS) {
                if (!"data_source".equals(field)) {
                    values.add(row.get(field));
                }
            }
            csvRows.add(csvLine(values));
        }
        return booksFile(String.join("\n", csvRows), exportFormat, "books_saved_data");
    }

    public Map<String, Object> uploadForm26asZip(Authentication authentication, MultipartFile file, Map<String, String> params) {
        if (file == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "File is required"));
        }
        String filename = clean(file.getOriginalFilename());
        if (filename.isBlank() || !filename.toLowerCase(Locale.ROOT).endsWith(".zip")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Only .zip files are supported"));
        }

        Map<String, List<Map<String, Object>>> state = loadState();
        String importBatchId = defaultText(firstParam(params, "import_batch_id"), "BATCH-" + nowIso().replaceAll("[^0-9]", ""));
        ZipCandidate selected = readForm26asZip(file, params);
        String rawText = decodeBytes(selected.content());
        Map<String, Object> parsed = parseForm26asText(rawText, params);
        int totalRecords = parsedSummary(parsed).stream().mapToInt(row -> intValue(row.get("record_count"), 0)).sum();
        if (totalRecords <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Empty 26AS or parsing failed"));
        }

        Map<String, Object> header = asObjectMap(parsed.get("header"));
        String financialYear = normalizeFinancialYear(defaultText(header.get("financial_year"), firstParam(params, "financial_year", "financialYear")));
        String assessmentYear = normalizeFinancialYear(defaultText(header.get("assessment_year"), firstParam(params, "assessment_year", "assessmentYear")));
        if (assessmentYear.isBlank()) {
            assessmentYear = assessmentYearFromFy(financialYear);
        }

        removeByImportBatchId(state.get("form26ASImportBatch"), importBatchId);
        removeByImportBatchId(state.get("form26ASDocument"), importBatchId);
        Map<String, Object> batch = createEntity(map(
                "import_batch_id", importBatchId,
                "entity_id", firstParam(params, "entity_id"),
                "entity_name", defaultText(firstParam(params, "entity_name"), header.get("name_of_assessee")),
                "client_id", firstParam(params, "client_id"),
                "client_year_id", firstParam(params, "client_year_id"),
                "pan", defaultText(firstParam(params, "pan"), header.get("pan")),
                "financial_year", financialYear,
                "assessment_year", assessmentYear,
                "uploaded_file_name", filename,
                "extracted_file_name", selected.name(),
                "upload_status", "Uploaded",
                "parse_status", "Parsed",
                "save_status", "Pending",
                "total_records", totalRecords,
                "tds_records", mapList(asObjectMap(parsed.get("normalized")).get("tds")).size(),
                "tcs_records", mapList(asObjectMap(parsed.get("normalized")).get("tcs")).size(),
                "default_records", mapList(asObjectMap(parsed.get("normalized")).get("defaults")).size(),
                "error_count", 0,
                "created_by", actorId(authentication)
        ));
        state.get("form26ASImportBatch").add(batch);
        state.get("form26ASDocument").add(createEntity(map(
                "import_batch_id", importBatchId,
                "source_file_name", filename,
                "extracted_file_name", selected.name(),
                "raw_text", rawText,
                "parsed_json", parsed
        )));
        pushAudit(state, actorId(authentication), "FORM26AS_FILE_PARSED", "Form26ASImportBatch", importBatchId, null, map("records", totalRecords), Map.of());
        saveState(state);

        List<Map<String, Object>> previewRows = new ArrayList<>();
        Map<String, Object> normalized = asObjectMap(parsed.get("normalized"));
        previewRows.addAll(mapList(normalized.get("tds")));
        previewRows.addAll(mapList(normalized.get("tcs")));
        previewRows.addAll(mapList(normalized.get("defaults")));
        return map(
                "import_batch_id", importBatchId,
                "header", header,
                "candidates", selected.candidates(),
                "selected_file", selected.name(),
                "parts", parsed.get("parts"),
                "summary", parsed.get("summary"),
                "preview_rows", previewRows
        );
    }

    public Map<String, Object> form26asPreview(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        String importBatchId = firstParam(params, "import_batch_id");
        if (!importBatchId.isBlank()) {
            return withImportBatchId(importBatchId, form26asPreviewFromDocument(state, importBatchId));
        }

        String clientId = firstParam(params, "client_id", "clientId");
        String clientYearId = firstParam(params, "client_year_id", "clientYearId");
        String entityId = firstParam(params, "entity_id", "entityId");
        String financialYear = firstParam(params, "financial_year", "financialYear");
        String pan = clean(firstParam(params, "pan")).toUpperCase(Locale.ROOT);
        ClientYearScope scope = resolveClientYearScope(state, clientId, clientYearId, financialYear);

        List<Map<String, Object>> matchingBatches = new ArrayList<>();
        for (Map<String, Object> batch : state.get("form26ASImportBatch")) {
            if (matchesForm26asScope(batch, scope, entityId, pan)) {
                matchingBatches.add(batch);
            }
        }
        matchingBatches.sort(Comparator.comparing(this::updatedSortKey).reversed());
        for (Map<String, Object> batch : matchingBatches) {
            String batchId = clean(batch.get("import_batch_id"));
            if (hasForm26asDocument(state, batchId)) {
                Map<String, Object> parsed = form26asPreviewFromDocument(state, batchId);
                Map<String, Object> result = withImportBatchId(batchId, parsed);
                result.put("preview_source", "parsed_batch");
                return result;
            }
        }

        List<Map<String, Object>> tdsRows = new ArrayList<>();
        List<Map<String, Object>> tcsRows = new ArrayList<>();
        List<Map<String, Object>> defaultRows = new ArrayList<>();
        for (Map<String, Object> row : state.get("form26ASData")) {
            if (matchesForm26asScope(row, scope, entityId, pan)) {
                tdsRows.add(row);
            }
        }
        for (Map<String, Object> row : state.get("form26ASTCSData")) {
            if (matchesForm26asScope(row, scope, entityId, pan)) {
                tcsRows.add(row);
            }
        }
        for (Map<String, Object> row : state.get("form26ASDefaultData")) {
            if (matchesForm26asScope(row, scope, entityId, pan)) {
                defaultRows.add(row);
            }
        }
        if (tdsRows.isEmpty() && tcsRows.isEmpty() && defaultRows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "26AS preview not found for selected scope"));
        }
        List<Map<String, Object>> savedRows = new ArrayList<>();
        savedRows.addAll(tdsRows);
        savedRows.addAll(tcsRows);
        savedRows.addAll(defaultRows);
        savedRows.sort(Comparator.comparing((Map<String, Object> row) -> defaultText(row.get("updatedAt"), defaultText(row.get("updated_at"), defaultText(row.get("createdAt"), row.get("created_at"))))).reversed());
        return saved26asPreview(tdsRows, tcsRows, defaultRows, savedRows.getFirst(), financialYear);
    }

    public Map<String, Object> form26asPreviewByBatch(String importBatchId) {
        return withImportBatchId(importBatchId, form26asPreviewFromDocument(loadState(), importBatchId));
    }

    public Map<String, Object> saveForm26asPreview(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        String importBatchId = clean(input.get("import_batch_id"));
        Map<String, Object> batch = findByImportBatchId(state.get("form26ASImportBatch"), importBatchId);
        if (batch == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Import batch not found"));
        }

        putIfPresent(batch, input, "entity_id");
        putIfPresent(batch, input, "entity_name");
        putIfPresent(batch, input, "client_id");
        putIfPresent(batch, input, "client_year_id");
        if (input.containsKey("financial_year")) {
            batch.put("financial_year", normalizeFinancialYear(input.get("financial_year")));
        }
        if (input.containsKey("assessment_year")) {
            batch.put("assessment_year", normalizeFinancialYear(input.get("assessment_year")));
        }

        Map<String, Object> parsed = form26asPreviewFromDocument(state, importBatchId);
        Map<String, Object> header = asObjectMap(parsed.get("header"));
        String parsedFinancialYear = normalizeFinancialYear(header.get("financial_year"));
        String parsedAssessmentYear = normalizeFinancialYear(header.get("assessment_year"));
        if (!parsedFinancialYear.isBlank()) {
            batch.put("financial_year", parsedFinancialYear);
        }
        if (!parsedAssessmentYear.isBlank()) {
            batch.put("assessment_year", parsedAssessmentYear);
        }

        persistForm26asParseTables(state, importBatchId, parsed);
        Set<String> existingKeys = existingForm26asDuplicateKeys(state, batch);
        List<Map<String, Object>> normalizedRows = form26asNormalizedRows(parsed);
        List<Map<String, Object>> duplicates = new ArrayList<>();
        for (Map<String, Object> row : normalizedRows) {
            if (existingKeys.contains(form26asDuplicateKey(row, batch))) {
                duplicates.add(row);
            }
        }
        String duplicateAction = clean(input.get("duplicate_action"));
        if (!duplicates.isEmpty() && duplicateAction.isBlank()) {
            return map(
                    "duplicate_warning", true,
                    "duplicate_count", duplicates.size(),
                    "options", List.of("skip", "overwrite_all", "append", "replace", "new_version")
            );
        }

        if (Set.of("replace", "overwrite_all").contains(duplicateAction)) {
            state.get("form26ASData").removeIf(row -> inBatchScope(row, batch));
            state.get("form26ASTCSData").removeIf(row -> inBatchScope(row, batch));
            state.get("form26ASDefaultData").removeIf(row -> inBatchScope(row, batch));
        }

        Set<String> skipSet = new LinkedHashSet<>();
        if ("skip".equals(duplicateAction)) {
            for (Map<String, Object> row : duplicates) {
                skipSet.add(form26asDuplicateKey(row, batch));
            }
        }

        Map<String, Object> normalized = asObjectMap(parsed.get("normalized"));
        String timestamp = nowIso();
        for (Map<String, Object> row : mapList(normalized.get("tds"))) {
            Map<String, Object> keyRow = new LinkedHashMap<>(row);
            keyRow.put("amount", row.get("amount_paid_or_credited"));
            keyRow.put("tax_value", row.get("tds_deducted"));
            keyRow.put("booking_date", row.get("booking_date"));
            if (skipSet.contains(form26asDuplicateKey(keyRow, batch))) {
                continue;
            }
            Map<String, Object> entry = baseSaved26asRecord(batch, importBatchId, timestamp);
            entry.put("source_type", "ZIP Upload");
            entry.put("source_file_name", batch.get("uploaded_file_name"));
            entry.put("deductor_name", row.get("deductor_name"));
            entry.put("tan", row.get("tan"));
            entry.put("section_code", row.get("section_code"));
            entry.put("transaction_date", row.get("transaction_date"));
            entry.put("booking_status", row.get("booking_status"));
            entry.put("booking_date", row.get("booking_date"));
            entry.put("remarks", row.get("remarks"));
            entry.put("amount_paid_or_credited", row.get("amount_paid_or_credited"));
            entry.put("tds_deducted", row.get("tds_deducted"));
            entry.put("tds_deposited", row.get("tds_deposited"));
            entry.put("raw_row", row.get("raw_row"));
            state.get("form26ASData").add(createEntity(entry));
        }

        for (Map<String, Object> row : mapList(normalized.get("tcs"))) {
            Map<String, Object> keyRow = new LinkedHashMap<>(row);
            keyRow.put("amount", row.get("amount_paid_or_debited"));
            keyRow.put("tax_value", row.get("tax_collected"));
            keyRow.put("booking_date", row.get("booking_date"));
            if (skipSet.contains(form26asDuplicateKey(keyRow, batch))) {
                continue;
            }
            Map<String, Object> entry = baseSaved26asRecord(batch, importBatchId, timestamp);
            entry.put("source_type", "ZIP Upload");
            entry.put("source_file_name", batch.get("uploaded_file_name"));
            entry.put("collector_name", row.get("collector_name"));
            entry.put("tan", row.get("tan"));
            entry.put("section_code", row.get("section_code"));
            entry.put("transaction_date", row.get("transaction_date"));
            entry.put("booking_status", row.get("booking_status"));
            entry.put("booking_date", row.get("booking_date"));
            entry.put("remarks", row.get("remarks"));
            entry.put("amount_paid_or_debited", row.get("amount_paid_or_debited"));
            entry.put("tax_collected", row.get("tax_collected"));
            entry.put("tcs_deposited", row.get("tcs_deposited"));
            entry.put("raw_row", row.get("raw_row"));
            state.get("form26ASTCSData").add(createEntity(entry));
        }

        for (Map<String, Object> row : mapList(normalized.get("defaults"))) {
            Map<String, Object> entry = baseSaved26asRecord(batch, importBatchId, timestamp);
            entry.put("source_file_name", batch.get("uploaded_file_name"));
            entry.put("tan", row.get("tan"));
            entry.putAll(row);
            entry.put("raw_row", row.get("raw_row"));
            state.get("form26ASDefaultData").add(createEntity(entry));
        }

        batch.put("save_status", "Saved");
        batch.put("error_count", 0);
        batch.put("updatedAt", nowIso());
        pushAudit(state, actorId(authentication), "FORM26AS_RECORDS_SAVED", "Form26ASImportBatch", importBatchId, null, map("duplicate_action", duplicateAction.isBlank() ? "none" : duplicateAction), Map.of());
        saveState(state);
        return map("import_batch_id", importBatchId, "saved", true, "duplicate_count", duplicates.size());
    }

    public List<Map<String, Object>> form26asImportBatches() {
        return copyRows(loadState().get("form26ASImportBatch"));
    }

    public FileResponse downloadForm26asExcel(Authentication authentication, String importBatchId) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> batch = findByImportBatchId(state.get("form26ASImportBatch"), importBatchId);
        if (batch == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Batch not found"));
        }
        List<Map<String, Object>> partI = new ArrayList<>();
        List<Map<String, Object>> partVi = new ArrayList<>();
        for (Map<String, Object> row : state.get("form26ASData")) {
            if (clean(row.get("import_batch_id")).equals(importBatchId)) {
                partI.add(row);
            }
        }
        for (Map<String, Object> row : state.get("form26ASTCSData")) {
            if (clean(row.get("import_batch_id")).equals(importBatchId)) {
                partVi.add(row);
            }
        }
        FileResponse response = form26asCsvExportResponse(batch, partI, partVi);
        pushAudit(state, actorId(authentication), "FORM26AS_DOWNLOAD_EXCEL", "Form26ASImportBatch", importBatchId, null, map("fileName", response.filename()), Map.of());
        saveState(state);
        return response;
    }

    public Map<String, Object> parseTracesTdsFile(MultipartFile file) {
        if (file == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "File is required"));
        }
        try {
            return parseTracesText(decodeBytes(file.getBytes()));
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Unable to parse TRACES file"));
        }
    }

    public FileResponse exportTracesTdsFile(MultipartFile file) {
        Map<String, Object> parsed = parseTracesTdsFile(file);
        return tracesExportResponse(parsed, file.getOriginalFilename());
    }

    public Map<String, Object> reconHubSavedTable(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = reconHubScope(params);
        if (scope.get("entityId").isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "entity_id is required");
        }
        Map<String, Object> record = latestReconHubSnapshot(state, scope);
        return map("found", record != null, "record", record);
    }

    public Map<String, Object> saveReconHubSavedTable(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = reconHubScope(input);
        if (scope.get("entityId").isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "entity_id is required");
        }
        Map<String, Object> table = firstMap(input, "table");
        if (!(table.get("rows") instanceof List<?>)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "table.rows is required");
        }
        String actor = actorId(authentication);
        String timestamp = nowIso();
        Map<String, Object> snapshot = map(
                "entity_id", scope.get("entityId"),
                "entity_name", defaultText(input.get("entity_name"), input.get("entityName")),
                "entity_pan", defaultText(input.get("entity_pan"), input.get("entityPan")),
                "client_id", defaultText(input.get("client_id"), input.get("clientId")),
                "client_year_id", scope.get("clientYearId"),
                "financial_year", scope.get("financialYear"),
                "assessment_year", defaultText(input.get("assessment_year"), input.get("assessmentYear")),
                "books_source", defaultText(input.get("books_source"), input.get("booksSource")),
                "period", firstMap(input, "period"),
                "grouping", firstMap(input, "grouping"),
                "filters", firstMap(input, "filters"),
                "sort", firstMap(input, "sort"),
                "visible_columns", input.containsKey("visible_columns") ? objectList(input.get("visible_columns")) : objectList(input.get("visibleColumns")),
                "table", table,
                "dashboard", firstMap(input, "dashboard"),
                "snapshot", firstMap(input, "snapshot"),
                "saved_at", timestamp,
                "saved_by", actor
        );

        List<Map<String, Object>> snapshots = state.get("reconHubSavedSnapshots");
        Map<String, Object> before = null;
        Map<String, Object> record = null;
        for (int index = 0; index < snapshots.size(); index++) {
            Map<String, Object> row = snapshots.get(index);
            if (!matchesReconHubScope(row, scope)) {
                continue;
            }
            before = new LinkedHashMap<>(row);
            record = new LinkedHashMap<>(row);
            record.putAll(snapshot);
            record.put("id", row.get("id"));
            record.put("createdAt", row.get("createdAt"));
            record.put("updatedAt", timestamp);
            snapshots.set(index, record);
            break;
        }
        if (record == null) {
            record = createEntity(snapshot);
            snapshots.add(record);
        }
        pushAudit(
                state,
                actor,
                "RECONHUB_TABLE_SAVE",
                "ReconHubSavedSnapshot",
                clean(record.get("id")),
                before,
                record,
                map("clientId", scope.get("entityId"), "clientYearId", scope.get("clientYearId"))
        );
        saveState(state);
        return map("saved", true, "persisted", true, "record", record);
    }

    public Map<String, Object> credilinkWorkspace(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = taxbridgeScope(state, params);
        Map<String, Object> workspace = taxbridgeWorkspace(state, scope, periodFromParams(params));
        List<Map<String, Object>> booksFiltered = taxbridgeFilterRows(
                mapList(workspace.get("booksRows")),
                map(
                        "search", params.get("books_search"),
                        "section", params.get("books_section"),
                        "party", params.get("books_party"),
                        "status", params.get("books_status"),
                        "amount_min", params.get("amount_min"),
                        "amount_max", params.get("amount_max"),
                        "date_from", params.get("books_date_from"),
                        "date_to", params.get("books_date_to"),
                        "voucher_no", params.get("books_voucher_no"),
                        "voucher_type", params.get("books_voucher_type"),
                        "ref_no", params.get("books_ref_no"),
                        "ref_type", params.get("books_ref_type"),
                        "edox_id", params.get("books_edox_id"),
                        "branch", params.get("books_branch")
                ),
                "books"
        );
        List<Map<String, Object>> dockFiltered = taxbridgeSortDockRows(
                taxbridgeFilterRows(
                        mapList(workspace.get("dataDockRows")),
                        map("search", params.get("dock_search"), "section", params.get("dock_section")),
                        "dock"
                ),
                defaultText(params.get("dock_sort"), "date-desc")
        );
        return map(
                "scope", scope,
                "dashboard", workspace.get("dashboard"),
                "books", withTotalUnfiltered(taxbridgePaginate(booksFiltered, params.get("books_page"), params.get("books_page_size")), mapList(workspace.get("booksRows")).size()),
                "dataDock", withTotalUnfiltered(taxbridgePaginate(dockFiltered, params.get("dock_page"), params.get("dock_page_size")), mapList(workspace.get("dataDockRows")).size()),
                "suggestions", workspace.get("suggestions"),
                "mappings", workspace.get("mappings"),
                "filters", map(
                        "books_sections", uniqueSorted(mapList(workspace.get("booksRows")), "section"),
                        "books_parties", uniqueSorted(mapList(workspace.get("booksRows")), "partyName"),
                        "books_branches", uniqueSorted(mapList(workspace.get("booksRows")), "branch"),
                        "books_voucher_types", uniqueSorted(mapList(workspace.get("booksRows")), "voucherType"),
                        "books_ref_types", uniqueSorted(mapList(workspace.get("booksRows")), "refType"),
                        "dock_sections", uniqueSorted(mapList(workspace.get("dataDockRows")), "section")
                )
        );
    }

    public Map<String, Object> credilinkReport(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = taxbridgeScope(state, params);
        Map<String, Object> workspace = taxbridgeWorkspace(state, scope, periodFromParams(params));
        List<Map<String, Object>> booksRows = mapList(workspace.get("booksRows"));
        List<Map<String, Object>> dockRows = mapList(workspace.get("dataDockRows"));
        List<Map<String, Object>> booksMapped = statusIn(booksRows, Set.of("Connected", "Partial"));
        List<Map<String, Object>> booksUnmapped = statusIn(booksRows, Set.of("Unlinked"));
        List<Map<String, Object>> booksExceptions = statusIn(booksRows, Set.of("Review Required", "Ignored"));
        List<Map<String, Object>> dockMapped = statusIn(dockRows, Set.of("Linked"));
        List<Map<String, Object>> dockUnmapped = statusIn(dockRows, Set.of("Available"));
        List<Map<String, Object>> dockExceptions = statusIn(dockRows, Set.of("Exception", "Ignored"));
        return map(
                "scope", scope,
                "summary", map(
                        "booksMapped", booksMapped.size(),
                        "booksUnmapped", booksUnmapped.size(),
                        "booksExceptions", booksExceptions.size(),
                        "dataDockMapped", dockMapped.size(),
                        "dataDockUnmapped", dockUnmapped.size(),
                        "dataDockExceptions", dockExceptions.size(),
                        "booksMappedTds", sumTds(booksMapped),
                        "booksUnmappedTds", sumTds(booksUnmapped),
                        "dataDockMappedTds", sumTds(dockMapped),
                        "dataDockUnmappedTds", sumTds(dockUnmapped)
                ),
                "books", map("mapped", booksMapped, "unmapped", booksUnmapped, "exceptions", booksExceptions),
                "dataDock", map("mapped", dockMapped, "unmapped", dockUnmapped, "exceptions", dockExceptions),
                "mappings", workspace.get("mappings")
        );
    }

    public Map<String, Object> credilinkAudit(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = taxbridgeScope(state, params);
        List<Map<String, Object>> mappings = taxbridgeMappings(state, scope);
        Set<String> mappingIds = new LinkedHashSet<>();
        for (Map<String, Object> mapping : mappings) {
            String id = clean(mapping.get("id"));
            if (!id.isBlank()) {
                mappingIds.add(id);
            }
        }
        List<Map<String, Object>> audit = new ArrayList<>();
        for (Map<String, Object> row : state.get("auditLogs")) {
            if (!"TaxBridgeMapping".equals(clean(first(row, "entityName", "entityType")))) {
                continue;
            }
            if (!mappingIds.isEmpty() && !mappingIds.contains(clean(row.get("entityId")))) {
                continue;
            }
            audit.add(new LinkedHashMap<>(row));
        }
        audit.sort(Comparator.comparing((Map<String, Object> row) -> defaultText(row.get("timestamp"), row.get("createdAt"))).reversed());
        int limit = intValue(params.get("limit"), 100);
        return map("audit", audit.subList(0, Math.min(Math.max(limit, 0), audit.size())), "mappings", mappings);
    }

    public FileResponse exportCredilink(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = taxbridgeScope(state, params);
        Map<String, Object> workspace = taxbridgeWorkspace(state, scope, periodFromParams(params));
        Map<String, Map<String, Map<String, String>>> statusMaps = taxbridgeStatusMaps(mapList(workspace.get("mappings")));
        List<String> csvRows = new ArrayList<>();
        csvRows.add(csvLine(List.of("Date", "Branch", "EDOX ID", "Vch Type", "Vch No", "Ref Type", "Ref No", "Party Name", "TAN", "Section", "Gross Amount", "Books TDS", "Status", "Mapping Type", "Confidence", "Mapped 26AS IDs", "Variance")));
        for (Map<String, Object> book : mapList(workspace.get("booksRows"))) {
            Map<String, String> mappingState = statusMaps.get("books").get(clean(book.get("id")));
            Map<String, Object> mapping = mappingById(mapList(workspace.get("mappings")), mappingState == null ? "" : mappingState.get("mapping_id"));
            List<Object> values = new ArrayList<>();
            values.add(clean(book.get("date")));
            values.add(clean(book.get("branch")));
            values.add(clean(book.get("edoxId")));
            values.add(clean(book.get("voucherType")));
            values.add(clean(book.get("voucherNo")));
            values.add(clean(book.get("refType")));
            values.add(clean(book.get("refNo")));
            values.add(clean(book.get("partyName")));
            values.add(clean(book.get("tan")));
            values.add(clean(book.get("section")));
            values.add(book.get("grossAmount"));
            values.add(book.get("tdsAmount"));
            values.add(clean(book.get("status")));
            values.add(mapping == null ? "" : mapping.get("mapping_type"));
            values.add(mapping == null ? "" : mapping.get("confidence"));
            values.add(mapping == null ? "" : String.join("|", stringList(mapping.get("data_dock_ids"))));
            values.add(mapping == null ? "" : mapping.get("variance"));
            csvRows.add(csvLine(values));
        }
        return new FileResponse(
                String.join("\n", csvRows).getBytes(StandardCharsets.UTF_8),
                "text/csv; charset=utf-8",
                "taxbridge-creditlink-" + defaultText(scope.get("financialYear"), "export") + ".csv"
        );
    }

    public Map<String, Object> saveCredilinkMapping(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = taxbridgeScope(state, input);
        if (scope.get("entityId").isBlank() && scope.get("clientId").isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "entity_id or client_id is required");
        }

        String action = taxbridgeAction(input.get("action"));
        List<String> booksIds = taxbridgeIdList(input.containsKey("books_ids") ? input.get("books_ids") : input.get("booksIds"));
        List<String> dataDockIds = taxbridgeIdList(input.containsKey("data_dock_ids") ? input.get("data_dock_ids") : input.get("dataDockIds"));
        if (booksIds.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "At least one Books transaction is required");
        }
        if (TAXBRIDGE_CONNECT_ACTIONS.contains(action) && dataDockIds.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "At least one 26AS transaction is required");
        }

        Map<String, Object> workspace = taxbridgeWorkspace(state, scope, firstMap(input, "period"));
        Set<String> booksIdSet = new LinkedHashSet<>(booksIds);
        Set<String> dataDockIdSet = new LinkedHashSet<>(dataDockIds);
        List<Map<String, Object>> selectedBooks = new ArrayList<>();
        for (Map<String, Object> row : mapList(workspace.get("booksRows"))) {
            if (booksIdSet.contains(clean(row.get("id")))) {
                selectedBooks.add(row);
            }
        }
        List<Map<String, Object>> selectedDock = new ArrayList<>();
        for (Map<String, Object> row : mapList(workspace.get("dataDockRows"))) {
            if (dataDockIdSet.contains(clean(row.get("id")))) {
                selectedDock.add(row);
            }
        }
        if (selectedBooks.size() != booksIdSet.size()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "One or more Books transactions were not found for the selected scope");
        }
        if (!dataDockIds.isEmpty() && selectedDock.size() != dataDockIdSet.size()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "One or more 26AS transactions were not found for the selected scope");
        }

        Map<String, Boolean> indicators = selectedDock.isEmpty()
                ? zeroTaxbridgeIndicators()
                : taxbridgeIndicators(selectedBooks, selectedDock);
        double suppliedConfidence = number(input.get("confidence"));
        Object confidence;
        if (suppliedConfidence == 0.0) {
            confidence = taxbridgeConfidence(indicators, selectedBooks, selectedDock);
        } else {
            confidence = round2(suppliedConfidence);
        }
        double booksAmount = sumTds(selectedBooks);
        double dataDockAmount = sumTds(selectedDock);
        String mappingType = defaultText(first(input, "mapping_type", "mappingType"), taxbridgeMappingType(selectedBooks.size(), selectedDock.size()));
        String statusValue = taxbridgeStatusForAction(action);
        List<Map<String, Object>> allocations = taxbridgeAllocations(input.get("allocations"), selectedDock);
        if ("split_connect".equals(action) && !selectedDock.isEmpty() && allocations.isEmpty()) {
            for (Map<String, Object> row : selectedDock) {
                allocations.add(map(
                        "data_dock_id", clean(row.get("id")),
                        "amount", round2(number(row.get("tdsAmount"))),
                        "notes", "Auto allocation from selected 26AS row amount"
                ));
            }
        }

        Map<String, Object> record = createEntity(map(
                "entity_id", firstNonBlank(scope.get("entityId"), scope.get("clientId")),
                "client_id", firstNonBlank(scope.get("clientId"), scope.get("entityId")),
                "client_year_id", scope.get("clientYearId"),
                "financial_year", scope.get("financialYear"),
                "assessment_year", scope.get("assessmentYear"),
                "books_source", scope.get("booksSource"),
                "action", action,
                "status", statusValue,
                "mapping_type", mappingType,
                "confidence", confidence,
                "indicators", indicators,
                "books_ids", booksIds,
                "data_dock_ids", dataDockIds,
                "books_amount", booksAmount,
                "data_dock_amount", dataDockAmount,
                "variance", round2(Math.abs(booksAmount - dataDockAmount)),
                "allocations", allocations,
                "notes", clean(input.get("notes"))
        ));
        state.get("taxBridgeMappings").add(record);
        for (Map<String, Object> allocation : allocations) {
            state.get("taxBridgeSplitAllocations").add(createEntity(map(
                    "mapping_id", record.get("id"),
                    "entity_id", record.get("entity_id"),
                    "financial_year", record.get("financial_year"),
                    "data_dock_id", allocation.get("data_dock_id"),
                    "amount", allocation.get("amount"),
                    "notes", allocation.get("notes")
            )));
        }

        pushAudit(
                state,
                actorId(authentication),
                "TAXBRIDGE_MAPPING_SAVE",
                "TaxBridgeMapping",
                clean(record.get("id")),
                null,
                record,
                map("clientId", record.get("entity_id"), "clientYearId", record.get("client_year_id"))
        );
        saveState(state);
        return map("saved", true, "persisted", true, "mapping", record);
    }

    public Map<String, Object> deleteCredilinkMapping(Authentication authentication, String mappingId) {
        Map<String, List<Map<String, Object>>> state = loadState();
        List<Map<String, Object>> mappings = state.get("taxBridgeMappings");
        int foundIndex = -1;
        for (int index = 0; index < mappings.size(); index++) {
            if (clean(mappings.get(index).get("id")).equals(clean(mappingId))) {
                foundIndex = index;
                break;
            }
        }
        if (foundIndex < 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Mapping not found");
        }
        Map<String, Object> before = new LinkedHashMap<>(mappings.remove(foundIndex));
        String deletedId = clean(before.get("id"));
        state.get("taxBridgeSplitAllocations").removeIf(row -> clean(row.get("mapping_id")).equals(deletedId));
        pushAudit(
                state,
                actorId(authentication),
                "TAXBRIDGE_MAPPING_DELETE",
                "TaxBridgeMapping",
                deletedId,
                before,
                null,
                map("clientId", before.get("entity_id"), "clientYearId", before.get("client_year_id"))
        );
        saveState(state);
        return map("deleted", true, "persisted", true, "mapping", before);
    }

    public Map<String, Object> runReconciliation(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, Object> config = firstMap(input, "config");
        Map<String, Object> scopeInput = new LinkedHashMap<>(config);
        scopeInput.putAll(input);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, String> scope = taxbridgeScope(state, scopeInput);
        Map<String, List<Map<String, Object>>> sourceRows = taxbridgeSourceRows(state, scope, Map.of());
        String timestamp = nowIso();
        Map<String, Object> run = createEntity(map(
                "clientId", firstNonBlank(firstInput(input, "clientId", "client_id"), scope.get("clientId")),
                "clientYearId", firstNonBlank(firstInput(input, "clientYearId", "client_year_id"), scope.get("clientYearId")),
                "entity_id", scope.get("entityId"),
                "financial_year", scope.get("financialYear"),
                "assessment_year", scope.get("assessmentYear"),
                "books_source", scope.get("booksSource"),
                "initiatedBy", firstNonBlank(clean(input.get("initiatedBy")), actorId(authentication)),
                "preset", input.get("preset"),
                "config", config,
                "status", "Completed",
                "startedAt", timestamp,
                "completedAt", timestamp,
                "total26Rows", sourceRows.get("dataDockRows").size(),
                "totalBooksRows", sourceRows.get("booksRows").size()
        ));
        double tolerance = number(config.get("tdsTolerance"));
        if (tolerance == 0.0) {
            tolerance = 1.0;
        }
        Map<String, List<Map<String, Object>>> rows = runSimpleReconciliation(state, scope, clean(run.get("id")), tolerance);
        List<Map<String, Object>> matches = rows.get("matches");
        List<Map<String, Object>> mismatches = rows.get("mismatches");
        run.put("matchedCount", matches.size());
        run.put("mismatchCount", mismatches.size());
        int denominator = Math.max(Math.max(sourceRows.get("booksRows").size(), sourceRows.get("dataDockRows").size()), Math.max(matches.size() + mismatches.size(), 1));
        run.put("matchPercentage", round2((matches.size() / (double) denominator) * 100));
        state.get("reconciliationRuns").add(run);
        state.get("matchResults").addAll(matches);
        state.get("mismatches").addAll(mismatches);
        pushAudit(
                state,
                actorId(authentication),
                "RECONCILIATION_RUN",
                "ReconciliationRun",
                clean(run.get("id")),
                null,
                run,
                map("clientId", run.get("clientId"), "clientYearId", run.get("clientYearId"), "reconciliationRunId", run.get("id"))
        );
        saveState(state);
        return run;
    }

    public List<Map<String, Object>> listReconciliationRuns(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        return reconciliationRuns(
                state,
                firstParam(params, "clientId", "client_id"),
                firstParam(params, "clientYearId", "client_year_id")
        );
    }

    public Map<String, Object> reconciliationMetrics(String runId) {
        Map<String, Object> metrics = reconciliationMetrics(loadState(), runId);
        if (metrics == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Reconciliation run not found");
        }
        return metrics;
    }

    public Map<String, Object> reconciliationDashboard(Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        List<Map<String, Object>> runs = reconciliationRuns(
                state,
                firstParam(params, "clientId", "client_id"),
                firstParam(params, "clientYearId", "client_year_id")
        );
        if (runs.isEmpty()) {
            return zeroReconciliationDashboard();
        }
        Map<String, Object> metrics = reconciliationMetrics(state, clean(runs.getFirst().get("id")));
        if (metrics == null) {
            return zeroReconciliationDashboard();
        }
        Map<String, Object> impact = firstMap(metrics, "reconciliationImpact");
        return map(
                "total26Rows", metrics.getOrDefault("total26Rows", 0),
                "totalBooksRows", metrics.getOrDefault("totalBooksRows", 0),
                "matchedCount", metrics.getOrDefault("matchedCount", 0),
                "partialCount", metrics.getOrDefault("partialCount", 0),
                "needsReviewCount", metrics.getOrDefault("needsReviewCount", 0),
                "missingBooksCount", metrics.getOrDefault("missingBooksCount", 0),
                "missing26ASCount", metrics.getOrDefault("missing26ASCount", 0),
                "duplicateCount", metrics.getOrDefault("duplicateCount", 0),
                "groupedMatchCount", metrics.getOrDefault("groupedMatchCount", 0),
                "totalMismatchValue", metrics.getOrDefault("totalMismatchValue", 0),
                "total26ASTDS", metrics.getOrDefault("total26ASTDS", 0),
                "totalBooksTDS", metrics.getOrDefault("totalBooksTDS", 0),
                "claimableTDS", firstNonZero(impact.get("claimableTds"), impact.get("claimableTDS")),
                "blockedTDS", firstNonZero(impact.get("blockedTds"), impact.get("blockedTDS")),
                "matchPercentage", metrics.getOrDefault("matchPercentage", 0),
                "riskScore", firstNonZero(impact.get("clientRiskScore"), metrics.get("riskScore")),
                "riskLevel", defaultText(impact.get("riskLevel"), defaultText(metrics.get("riskLevel"), "Low")),
                "run", runs.getFirst()
        );
    }

    public Map<String, Object> reconciliationResults(String runId) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> run = findById(state.get("reconciliationRuns"), runId);
        if (run == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Reconciliation run not found");
        }
        return map("run", run, "matches", runMatches(state, runId), "mismatches", runMismatches(state, runId));
    }

    public Map<String, Object> reconciliationMatch(String matchId) {
        Map<String, Object> match = findById(loadState().get("matchResults"), matchId);
        if (match == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Match result not found");
        }
        return match;
    }

    public Map<String, Object> confirmReconciliationMatch(Authentication authentication, String matchId, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> match = findById(state.get("matchResults"), matchId);
        if (match == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Match result not found");
        }
        Map<String, Object> before = new LinkedHashMap<>(match);
        String timestamp = nowIso();
        match.put("status", "Matched");
        match.put("manualOverride", true);
        match.put("confirmedBy", actorId(authentication));
        match.put("confirmedAt", timestamp);
        match.put("updatedAt", timestamp);
        pushAudit(
                state,
                actorId(authentication),
                "MANUAL_MATCH_OVERRIDE",
                "MatchResult",
                clean(match.get("id")),
                before,
                match,
                map("reconciliationRunId", match.get("runId"), "clientId", input.get("clientId"), "clientYearId", input.get("clientYearId"))
        );
        saveState(state);
        return match;
    }

    public Map<String, Object> rejectReconciliationMatch(Authentication authentication, String matchId, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> match = findById(state.get("matchResults"), matchId);
        if (match == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Match result not found");
        }
        Map<String, Object> before = new LinkedHashMap<>(match);
        String timestamp = nowIso();
        match.put("status", "Needs Review");
        match.put("manualOverride", true);
        match.put("rejectedBy", actorId(authentication));
        match.put("rejectedAt", timestamp);
        match.put("rejectionReason", defaultText(input.get("reason"), "Rejected by reviewer"));
        match.put("updatedAt", timestamp);
        pushAudit(
                state,
                actorId(authentication),
                "MANUAL_MATCH_REJECT",
                "MatchResult",
                clean(match.get("id")),
                before,
                match,
                map("reconciliationRunId", match.get("runId"))
        );
        saveState(state);
        return match;
    }

    public Map<String, Object> createManualMatch(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = new LinkedHashMap<>(payloadOrEmpty(payload));
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> match = createEntity(input);
        match.put("matchType", defaultText(match.get("matchType"), "Manual"));
        match.put("matchingType", "Manual match");
        match.put("status", "Matched");
        match.put("confidence", 100);
        match.put("finalScore", 100);
        match.put("explanation", defaultText(input.get("explanation"), "Manual override"));
        match.put("matchReasonCodes", List.of("MANUAL_OVERRIDE"));
        match.put("trace", "Manual override");
        state.get("matchResults").add(match);
        pushAudit(
                state,
                actorId(authentication),
                "MANUAL_MATCH",
                "MatchResult",
                clean(match.get("id")),
                null,
                match,
                map("reconciliationRunId", match.get("runId"))
        );
        saveState(state);
        return match;
    }

    public Map<String, Object> manualUnmatch(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> match = findById(state.get("matchResults"), clean(input.get("matchResultId")));
        if (match == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Match result not found");
        }
        Map<String, Object> before = new LinkedHashMap<>(match);
        match.put("status", "Needs Review");
        match.put("matchingType", "Manual unmatch");
        match.put("manualOverride", true);
        match.put("updatedAt", nowIso());
        pushAudit(
                state,
                actorId(authentication),
                "MANUAL_UNMATCH",
                "MatchResult",
                clean(match.get("id")),
                before,
                match,
                map("reconciliationRunId", match.get("runId"))
        );
        saveState(state);
        return match;
    }

    public List<Map<String, Object>> listGaps(Map<String, String> params) {
        return gapResponseRows(loadState(), params == null ? Map.of() : params);
    }

    public Map<String, Object> reviewGap(Authentication authentication, String gapId, Map<String, Object> payload) {
        return updateGap(authentication, gapId, payload, "review", "GAP_STATUS_CHANGED");
    }

    public Map<String, Object> ignoreGap(Authentication authentication, String gapId, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        if (clean(input.get("reason")).isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Ignore reason required");
        }
        return updateGap(authentication, gapId, input, "ignore", "GAP_STATUS_CHANGED");
    }

    public Map<String, Object> resolveGap(Authentication authentication, String gapId, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        if (clean(input.get("reason")).isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Resolution reason required");
        }
        return updateGap(authentication, gapId, input, "resolve", "GAP_STATUS_CHANGED");
    }

    public Map<String, Object> assignGap(Authentication authentication, String gapId, Map<String, Object> payload) {
        return updateGap(authentication, gapId, payload, "assign", "GAP_ASSIGNED");
    }

    public Map<String, Object> commentGap(Authentication authentication, String gapId, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        String comment = clean(input.get("comment"));
        if (comment.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Comment is required");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> gap = findById(state.get("mismatches"), gapId);
        if (gap == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Mismatch not found");
        }
        Map<String, Object> before = new LinkedHashMap<>(gap);
        List<Object> comments = new ArrayList<>(objectList(gap.get("reviewerComments")));
        comments.add(comment);
        gap.put("reviewerComments", comments);
        gap.put("updatedAt", nowIso());
        pushAudit(
                state,
                actorId(authentication),
                "REVIEWER_COMMENT_ADDED",
                "Mismatch",
                clean(gap.get("id")),
                before,
                gap,
                map("reconciliationRunId", gap.get("runId"))
        );
        saveState(state);
        return gap;
    }

    public Map<String, Object> bulkUpdateGaps(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        List<String> ids = taxbridgeIdList(input.get("ids"));
        if (ids.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ids are required");
        }
        String action = clean(input.get("action")).toLowerCase(Locale.ROOT);
        if (!Set.of("assign", "resolve", "ignore", "review").contains(action)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported bulk action");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        Set<String> idSet = new LinkedHashSet<>(ids);
        List<Map<String, Object>> updated = new ArrayList<>();
        for (Map<String, Object> gap : state.get("mismatches")) {
            if (!idSet.contains(clean(gap.get("id")))) {
                continue;
            }
            Map<String, Object> before = new LinkedHashMap<>(gap);
            applyGapAction(gap, action, input, actorId(authentication));
            pushAudit(
                    state,
                    actorId(authentication),
                    "GAP_BULK_UPDATED",
                    "Mismatch",
                    clean(gap.get("id")),
                    before,
                    gap,
                    map("reconciliationRunId", gap.get("runId"))
            );
            updated.add(new LinkedHashMap<>(gap));
        }
        saveState(state);
        return map("updatedCount", updated.size(), "rows", updated);
    }

    public FileResponse exportGaps(Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Set<String> ids = new LinkedHashSet<>(taxbridgeIdList(input.get("ids")));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : loadState().get("mismatches")) {
            if (ids.isEmpty() || ids.contains(clean(row.get("id")))) {
                rows.add(new LinkedHashMap<>(row));
            }
        }
        return gapsCsvResponse(rows);
    }

    public Map<String, Object> portalForm26asStatuses() {
        List<String> statuses = new ArrayList<>(FORM26AS_PORTAL_STATUSES);
        Collections.sort(statuses);
        return map("statuses", statuses);
    }

    public Map<String, Object> portalForm26asHistory() {
        Map<String, List<Map<String, Object>>> state = loadState();
        List<Map<String, Object>> sessions = copyRows(state.get("form26ASSyncSessions"));
        sessions.sort(Comparator.comparing(this::portalTimelineSortKey).reversed());
        List<Map<String, Object>> history = copyRows(state.get("form26ASSyncHistory"));
        history.sort(Comparator.comparing(this::portalTimelineSortKey).reversed());
        List<Map<String, Object>> audit = new ArrayList<>();
        for (Map<String, Object> row : state.get("auditLogs")) {
            String action = clean(row.get("action"));
            if (action.startsWith("PORTAL_") || "FORM26AS_SAVE".equals(action)) {
                audit.add(new LinkedHashMap<>(row));
            }
        }
        audit.sort(Comparator.comparing(this::portalAuditSortKey).reversed());
        return map("sessions", sessions, "history", history, "audit", audit);
    }

    public Map<String, Object> portalForm26asPreview(Map<String, String> params) {
        return portalPreviewResponse(loadState(), params == null ? Map.of() : params);
    }

    public Map<String, Object> startPortalForm26asSync(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        String actorId = actorId(authentication);
        Map<String, Object> session = portalSessionFromPayload(state, input);
        state.get("form26ASSyncSessions").add(session);
        portalAppendHistory(state, session, actorId);
        portalStoreConsentAndCredential(state, session, input, actorId);
        pushAudit(state, actorId, "PORTAL_SYNC_TRIGGER", "Form26ASSyncSession", clean(session.get("id")), null, session, map("clientId", session.get("client_id")));
        saveState(state);
        return session;
    }

    public Map<String, Object> progressPortalForm26asSync(Authentication authentication, String sessionId, Map<String, Object> payload) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = findById(state.get("form26ASSyncSessions"), sessionId);
        if (session == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Sync session not found");
        }
        Map<String, Object> result = portalProgressSession(state, session, payloadOrEmpty(payload), actorId(authentication));
        saveState(state);
        return result;
    }

    public Map<String, Object> uploadPortalForm26asFallback(Authentication authentication, String sessionId, MultipartFile file, String sourceType) {
        if (file == null || file.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Upload file is required");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = findById(state.get("form26ASSyncSessions"), sessionId);
        if (session == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Sync session not found");
        }
        String rawText;
        try {
            rawText = decodeBytes(file.getBytes());
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Upload file could not be read");
        }
        if (rawText.startsWith("\uFEFF")) {
            rawText = rawText.substring(1);
        }
        Map<String, Object> result = portalAttachAndParseFile(
                state,
                session,
                defaultText(file.getOriginalFilename(), "form26as_upload.txt"),
                rawText,
                defaultText(sourceType, "Manual Upload"),
                actorId(authentication)
        );
        saveState(state);
        return result;
    }

    public Map<String, Object> savePortalForm26asBatch(Authentication authentication, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        String syncBatchId = clean(first(input, "sync_batch_id", "syncBatchId"));
        if (syncBatchId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "sync_batch_id is required");
        }
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> result = portalSaveBatch(state, syncBatchId, actorId(authentication));
        saveState(state);
        return result;
    }

    public FileResponse downloadPortalForm26asBatch(String syncBatchId, String formatValue) {
        return portalDownloadResponse(loadState(), syncBatchId, formatValue);
    }

    public Map<String, Object> portalForm26asSourceFile(String syncBatchId) {
        Map<String, Object> sourceFile = portalSourceFile(loadState(), syncBatchId);
        if (sourceFile == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Source file not found");
        }
        return sourceFile;
    }

    public Map<String, Object> retryPortalForm26asSync(Authentication authentication, String sessionId, Map<String, Object> payload) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> session = findById(state.get("form26ASSyncSessions"), sessionId);
        if (session == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Sync session not found");
        }
        Map<String, Object> before = new LinkedHashMap<>(session);
        portalSetSessionStatus(session, "Retry Required", defaultText(first(input, "error_message", "errorMessage"), "Retry requested"));
        String actorId = actorId(authentication);
        portalAppendHistory(state, session, actorId);
        pushAudit(state, actorId, "PORTAL_SYNC_RETRY", "Form26ASSyncSession", clean(session.get("id")), before, session, map("clientId", session.get("client_id")));
        saveState(state);
        return session;
    }

    public Map<String, Object> deletePortalForm26asCredentials(Authentication authentication, String sessionId) {
        Map<String, List<Map<String, Object>>> state = loadState();
        List<Map<String, Object>> before = copyRows(state.get("portalCredentialVault"));
        List<Map<String, Object>> remaining = new ArrayList<>();
        for (Map<String, Object> row : state.get("portalCredentialVault")) {
            String rowSession = firstNonBlank(
                    clean(row.get("connectionId")),
                    clean(row.get("connection_id")),
                    clean(row.get("session_id")),
                    clean(row.get("id"))
            );
            if (!rowSession.equals(clean(sessionId))) {
                remaining.add(row);
            }
        }
        state.put("portalCredentialVault", remaining);
        int deleted = before.size() - remaining.size();
        pushAudit(
                state,
                actorId(authentication),
                "PORTAL_CREDENTIAL_DELETED",
                "PortalCredential",
                sessionId,
                map("count", before.size()),
                map("deleted", deleted),
                Map.of()
        );
        saveState(state);
        return map("deleted", deleted, "session_id", sessionId);
    }

    public Map<String, Object> startPortalForm26asAutomation(Authentication authentication, Map<String, Object> payload) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> run = portalCreateAutomationRun(state, payloadOrEmpty(payload), actorId(authentication));
        saveState(state);
        return run;
    }

    public Map<String, Object> portalForm26asAutomationStatus(String runId) {
        Map<String, Object> run = findById(loadState().get("portalAutomationRuns"), runId);
        if (run == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Automation run not found");
        }
        return run;
    }

    public Map<String, Object> submitPortalForm26asAutomationOtp(Authentication authentication, String runId, Map<String, Object> payload) {
        return updatePortalForm26asAutomation(authentication, runId, payload, "otp");
    }

    public Map<String, Object> submitPortalForm26asAutomationCaptcha(Authentication authentication, String runId, Map<String, Object> payload) {
        return updatePortalForm26asAutomation(authentication, runId, payload, "captcha");
    }

    private Map<String, Object> updatePortalForm26asAutomation(Authentication authentication, String runId, Map<String, Object> payload, String action) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> run = findById(state.get("portalAutomationRuns"), runId);
        if (run == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Automation run not found");
        }
        Map<String, Object> result = portalUpdateAutomationRun(state, run, payloadOrEmpty(payload), action, actorId(authentication));
        saveState(state);
        return result;
    }

    private Map<String, Object> portalPreviewResponse(Map<String, List<Map<String, Object>>> state, Map<String, String> query) {
        List<Map<String, Object>> rows = copyRows(state.get("form26ASData"));
        String financialYear = normalizeFinancialYear(firstParam(query, "financial_year", "financialYear"));
        String entityId = firstParam(query, "entity_id", "entityId");
        String tan = clean(query.get("tan")).toUpperCase(Locale.ROOT);
        String sectionCode = clean(firstParam(query, "section_code", "sectionCode")).toUpperCase(Locale.ROOT);
        String search = clean(query.get("search")).toLowerCase(Locale.ROOT);
        if (!financialYear.isBlank()) {
            rows.removeIf(row -> !normalizeFinancialYear(first(row, "financial_year", "financialYear")).equals(financialYear));
        }
        if (!entityId.isBlank()) {
            rows.removeIf(row -> !Set.of(clean(first(row, "entity_id", "entityId")), clean(first(row, "client_id", "clientId"))).contains(entityId));
        }
        if (!tan.isBlank()) {
            rows.removeIf(row -> !clean(row.get("tan")).toUpperCase(Locale.ROOT).equals(tan));
        }
        if (!sectionCode.isBlank()) {
            rows.removeIf(row -> !clean(first(row, "section_code", "section")).toUpperCase(Locale.ROOT).equals(sectionCode));
        }
        if (!search.isBlank()) {
            rows.removeIf(row -> !portalPreviewSearchText(row).contains(search));
        }
        String sortBy = defaultText(firstParam(query, "sortBy", "sort_by"), "transaction_date");
        String sortOrder = defaultText(firstParam(query, "sortOrder", "sort_order"), "desc").toLowerCase(Locale.ROOT);
        Set<String> numericFields = Set.of("amount_paid_or_credited", "tds_deducted", "tds_deposited");
        Comparator<Map<String, Object>> comparator = numericFields.contains(sortBy)
                ? Comparator.comparingDouble(row -> number(row.get(sortBy)))
                : Comparator.comparing(row -> clean(row.get(sortBy)));
        rows.sort("desc".equals(sortOrder) ? comparator.reversed() : comparator);
        int page = Math.max(1, intValue(firstParam(query, "page"), 1));
        int pageSize = Math.min(500, Math.max(1, intValue(firstParam(query, "pageSize", "page_size"), 50)));
        int total = rows.size();
        int offset = (page - 1) * pageSize;
        int end = Math.min(offset + pageSize, rows.size());
        List<Map<String, Object>> pageRows = offset >= rows.size() ? List.of() : rows.subList(offset, end);
        return map("rows", pageRows, "total", total, "page", page, "pageSize", pageSize);
    }

    private Map<String, Object> portalSessionFromPayload(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload) {
        String financialYear = normalizeFinancialYear(portalPayloadValue(payload, "financial_year", "financialYear"));
        String pan = clean(portalPayloadValue(payload, "pan", "panOrLoginId", "login_id", "loginId")).toUpperCase(Locale.ROOT);
        if (financialYear.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Financial year is required");
        }
        if (pan.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "PAN / User ID is required");
        }
        String portalType = defaultText(portalPayloadValue(payload, "portal_type", "portalType"), "TRACES").toUpperCase(Locale.ROOT);
        String clientId = clean(portalPayloadValue(payload, "client_id", "clientId"));
        String clientYearId = defaultText(portalPayloadValue(payload, "client_year_id", "clientYearId"), portalResolveClientYearId(state, clientId, financialYear));
        String entityId = defaultText(portalPayloadValue(payload, "entity_id", "entityId"), clientId);
        Map<String, Object> session = createEntity(map(
                "entity_id", entityId,
                "entity_name", clean(portalPayloadValue(payload, "entity_name", "entityName")),
                "client_id", clientId,
                "client_year_id", clientYearId,
                "pan", pan,
                "financial_year", financialYear,
                "assessment_year", defaultText(portalPayloadValue(payload, "assessment_year", "assessmentYear"), assessmentYearFromFy(financialYear)),
                "portal_type", portalType,
                "source_type", portalSourceType(portalType),
                "status", "Login Required",
                "sync_date_time", nowIso(),
                "error_message", "",
                "source_file_name", "",
                "record_count", 0
        ));
        session.put("sync_batch_id", portalSyncBatchId(clean(session.get("id"))));
        return session;
    }

    private void portalStoreConsentAndCredential(Map<String, List<Map<String, Object>>> state, Map<String, Object> session, Map<String, Object> payload, String actorId) {
        state.get("portalConsents").add(createEntity(map(
                "session_id", session.get("id"),
                "sync_batch_id", session.get("sync_batch_id"),
                "client_id", session.get("client_id"),
                "entity_id", session.get("entity_id"),
                "pan", session.get("pan"),
                "portal_type", session.get("portal_type"),
                "consent", true,
                "consented_at", nowIso(),
                "actor_id", actorId
        )));
        String password = clean(payload.get("password"));
        boolean saveCredentials = asBoolean(payload.get("save_credentials")) || asBoolean(payload.get("saveCredentials"));
        if (!saveCredentials || password.isBlank()) {
            return;
        }
        Map<String, Object> credential = createEntity(map(
                "connectionId", session.get("id"),
                "connection_id", session.get("id"),
                "session_id", session.get("id"),
                "client_id", session.get("client_id"),
                "entity_id", session.get("entity_id"),
                "panOrLoginId", session.get("pan"),
                "pan_or_login_id", session.get("pan"),
                "portal_type", session.get("portal_type"),
                "encrypted_password", Base64.getEncoder().encodeToString(password.getBytes(StandardCharsets.UTF_8)),
                "consent", true,
                "saved_at", nowIso()
        ));
        state.get("portalCredentialVault").add(credential);
        pushAudit(state, actorId, "PORTAL_CREDENTIAL_SAVED", "PortalCredential", clean(credential.get("id")), null, credential, map("clientId", session.get("client_id")));
    }

    private Map<String, Object> portalProgressSession(Map<String, List<Map<String, Object>>> state, Map<String, Object> session, Map<String, Object> payload, String actorId) {
        String step = clean(payload.get("step")).toLowerCase(Locale.ROOT);
        if (!Set.of("login", "otp", "captcha", "download").contains(step)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Unsupported sync step");
        }
        Map<String, Object> before = new LinkedHashMap<>(session);
        if ("login".equals(step)) {
            String nextStatus = "TRACES".equals(clean(session.get("portal_type")).toUpperCase(Locale.ROOT)) ? "CAPTCHA Required" : "OTP Required";
            portalSetSessionStatus(session, nextStatus, "");
        } else if ("otp".equals(step)) {
            String otp = clean(payload.get("otp"));
            portalSetSessionStatus(session, otp.length() < 4 ? "Retry Required" : "CAPTCHA Required", otp.length() < 4 ? "OTP failure" : "");
        } else if ("captcha".equals(step)) {
            String captcha = clean(payload.get("captcha"));
            portalSetSessionStatus(session, captcha.length() < 4 ? "Retry Required" : "Downloading", captcha.length() < 4 ? "CAPTCHA failure" : "");
        } else if ("download".equals(step)) {
            portalSetSessionStatus(session, "Parsing", "");
        }
        portalAppendHistory(state, session, actorId);
        pushAudit(state, actorId, "PORTAL_SYNC_STEP", "Form26ASSyncSession", clean(session.get("id")), before, session, map("clientId", session.get("client_id")));
        return session;
    }

    private Map<String, Object> portalAttachAndParseFile(
            Map<String, List<Map<String, Object>>> state,
            Map<String, Object> session,
            String fileName,
            String rawText,
            String sourceType,
            String actorId
    ) {
        List<Map<String, Object>> parsedRows = portalParseRawText(rawText);
        String timestamp = nowIso();
        Map<String, Object> sourceFile = createEntity(map(
                "session_id", session.get("id"),
                "sync_batch_id", session.get("sync_batch_id"),
                "entity_id", session.get("entity_id"),
                "client_id", session.get("client_id"),
                "pan", session.get("pan"),
                "financial_year", session.get("financial_year"),
                "source_file_name", fileName,
                "source_type", sourceType,
                "raw_text", rawText,
                "content_type", fileName.toLowerCase(Locale.ROOT).endsWith(".pdf") ? "application/pdf" : "text/plain"
        ));
        state.get("form26ASSourceFiles").add(sourceFile);
        Map<String, Object> before = new LinkedHashMap<>(session);
        session.put("source_file_name", fileName);
        session.put("record_count", parsedRows.size());
        portalSetSessionStatus(session, parsedRows.isEmpty() ? "Failed" : "Preview Ready", parsedRows.isEmpty() ? "No 26AS rows parsed" : "");
        String syncBatchId = clean(session.get("sync_batch_id"));
        state.get("form26ASData").removeIf(row -> clean(row.get("sync_batch_id")).equals(syncBatchId) && "Preview".equals(defaultText(row.get("save_state"), "Saved")));
        List<Map<String, Object>> savedRows = new ArrayList<>();
        for (Map<String, Object> row : parsedRows) {
            Map<String, Object> savedRow = createEntity(map(
                    "entity_id", session.get("entity_id"),
                    "entity_name", session.get("entity_name"),
                    "client_id", session.get("client_id"),
                    "client_year_id", session.get("client_year_id"),
                    "pan", session.get("pan"),
                    "financial_year", session.get("financial_year"),
                    "assessment_year", session.get("assessment_year"),
                    "source_type", sourceType,
                    "source_file_name", fileName,
                    "sync_batch_id", session.get("sync_batch_id"),
                    "tan", row.get("tan"),
                    "deductor_name", row.get("deductor_name"),
                    "section_code", row.get("section_code"),
                    "transaction_date", row.get("transaction_date"),
                    "booking_date", row.get("booking_date"),
                    "amount_paid_or_credited", row.get("amount_paid_or_credited"),
                    "tds_deducted", row.get("tds_deducted"),
                    "tds_deposited", row.get("tds_deposited"),
                    "quarter", row.get("quarter"),
                    "status", row.get("status"),
                    "remarks", row.get("remarks"),
                    "raw_row", row.get("raw_row"),
                    "save_state", "Preview",
                    "created_at", timestamp,
                    "updated_at", timestamp
            ));
            savedRows.add(savedRow);
            state.get("form26ASData").add(savedRow);
        }
        state.get("uploadedDocuments").add(createEntity(map(
                "clientId", session.get("client_id"),
                "clientYearId", session.get("client_year_id"),
                "name", fileName,
                "type", "26AS",
                "sourceTag", "Manual Upload".equals(sourceType) ? "Manual Upload" : "Portal Download",
                "version", 1,
                "archived", false,
                "fileSize", rawText.getBytes(StandardCharsets.UTF_8).length,
                "sync_batch_id", session.get("sync_batch_id")
        )));
        portalAppendHistory(state, session, actorId);
        pushAudit(state, actorId, "PORTAL_SYNC_PARSED", "Form26ASSyncSession", clean(session.get("id")), before, session, map("clientId", session.get("client_id")));
        return map("session", session, "parsedRows", savedRows, "sourceFile", sourceFile);
    }

    private Map<String, Object> portalSaveBatch(Map<String, List<Map<String, Object>>> state, String syncBatchId, String actorId) {
        List<Map<String, Object>> rows = portalRowsForBatch(state, syncBatchId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "No 26AS rows found for sync batch");
        }
        List<String> missingRequired = new ArrayList<>();
        for (String key : List.of("entity_id", "client_id", "pan", "financial_year", "assessment_year")) {
            if (clean(rows.getFirst().get(key)).isBlank()) {
                missingRequired.add(key);
            }
        }
        if (!missingRequired.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Missing required fields before save: " + String.join(", ", missingRequired));
        }
        String timestamp = nowIso();
        for (Map<String, Object> row : rows) {
            row.put("status", "Saved");
            row.put("save_state", "Saved");
            row.put("updated_at", timestamp);
            row.put("updatedAt", timestamp);
        }
        Map<String, Object> session = null;
        for (Map<String, Object> item : state.get("form26ASSyncSessions")) {
            if (clean(item.get("sync_batch_id")).equals(clean(syncBatchId))) {
                session = item;
                break;
            }
        }
        Map<String, Object> before = session == null ? null : new LinkedHashMap<>(session);
        if (session != null) {
            session.put("record_count", rows.size());
            portalSetSessionStatus(session, "Saved", "");
            portalAppendHistory(state, session, actorId);
        }
        Map<String, Object> result = map("syncBatchId", syncBatchId, "sync_batch_id", syncBatchId, "status", "Saved", "recordsSaved", rows.size());
        pushAudit(
                state,
                actorId,
                "FORM26AS_SAVE",
                "Form26ASData",
                syncBatchId,
                before,
                map("session", session, "rows", rows.size()),
                map("clientId", rows.getFirst().get("client_id"))
        );
        return result;
    }

    private FileResponse portalDownloadResponse(Map<String, List<Map<String, Object>>> state, String syncBatchId, String formatValue) {
        List<Map<String, Object>> rows = portalRowsForBatch(state, syncBatchId);
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "No 26AS rows found for sync batch");
        }
        Map<String, Object> first = rows.getFirst();
        String normalizedFormat = defaultText(formatValue, "xlsx").toLowerCase(Locale.ROOT);
        String safeEntity = defaultText(first.get("entity_name"), defaultText(first.get("pan"), "ENTITY")).replaceAll("[^A-Za-z0-9]+", "_").replaceAll("^_+|_+$", "");
        if (safeEntity.isBlank()) {
            safeEntity = "ENTITY";
        }
        if ("pdf".equals(normalizedFormat)) {
            List<String> lines = new ArrayList<>(List.of(
                    "Form 26AS Export",
                    "Entity: " + defaultText(first.get("entity_name"), ""),
                    "PAN: " + defaultText(first.get("pan"), ""),
                    "Financial Year: " + defaultText(first.get("financial_year"), ""),
                    ""
            ));
            for (Map<String, Object> row : rows) {
                lines.add(String.join(" | ", List.of(
                        clean(row.get("tan")),
                        clean(row.get("deductor_name")),
                        clean(row.get("section_code")),
                        clean(row.get("transaction_date")),
                        clean(row.get("amount_paid_or_credited")),
                        clean(row.get("tds_deducted")),
                        clean(row.get("tds_deposited")),
                        clean(row.get("status"))
                )));
            }
            return new FileResponse(
                    String.join("\n", lines).getBytes(StandardCharsets.UTF_8),
                    "application/pdf",
                    "26AS_" + first.get("financial_year") + "_" + safeEntity + ".pdf"
            );
        }
        List<String> headers = List.of(
                "TAN",
                "Deductor Name",
                "Section",
                "Transaction Date",
                "Booking Date",
                "Amount Paid/Credited",
                "TDS Deducted",
                "TDS Deposited",
                "Quarter",
                "Status",
                "Remarks",
                "Source File"
        );
        List<String> csvRows = new ArrayList<>();
        csvRows.add(String.join(",", headers));
        for (Map<String, Object> row : rows) {
            csvRows.add(csvLine(List.of(
                    row.get("tan"),
                    row.get("deductor_name"),
                    row.get("section_code"),
                    row.get("transaction_date"),
                    row.get("booking_date"),
                    row.get("amount_paid_or_credited"),
                    row.get("tds_deducted"),
                    row.get("tds_deposited"),
                    row.get("quarter"),
                    row.get("status"),
                    row.get("remarks"),
                    row.get("source_file_name")
            )));
        }
        return new FileResponse(
                String.join("\n", csvRows).getBytes(StandardCharsets.UTF_8),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "26AS_" + first.get("financial_year") + "_" + safeEntity + ".xlsx"
        );
    }

    private Map<String, Object> portalCreateAutomationRun(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, String actorId) {
        String sessionId = clean(first(payload, "session_id", "sessionId"));
        Map<String, Object> session = sessionId.isBlank() ? Map.of() : findById(state.get("form26ASSyncSessions"), sessionId);
        if (session == null) {
            session = Map.of();
        }
        Map<String, Object> run = createEntity(map(
                "session_id", sessionId,
                "sync_batch_id", session.get("sync_batch_id"),
                "portal_type", defaultText(first(payload, "portal_type", "portalType"), defaultText(session.get("portal_type"), "TRACES")).toUpperCase(Locale.ROOT),
                "pan", defaultText(payload.get("pan"), session.get("pan")).toUpperCase(Locale.ROOT),
                "financial_year", normalizeFinancialYear(defaultText(first(payload, "financial_year", "financialYear"), session.get("financial_year"))),
                "assessment_year", defaultText(first(payload, "assessment_year", "assessmentYear"), session.get("assessment_year")),
                "status", "Manual Upload Required",
                "message", "Portal browser automation must run through the workstation agent. Continue with manual upload fallback from this screen.",
                "error", "",
                "debugPath", "",
                "actor_id", actorId
        ));
        state.get("portalAutomationRuns").add(run);
        pushAudit(state, actorId, "PORTAL_AUTOMATION_STARTED", "PortalAutomationRun", clean(run.get("id")), null, run, map("clientId", session.get("client_id")));
        return run;
    }

    private Map<String, Object> portalUpdateAutomationRun(Map<String, List<Map<String, Object>>> state, Map<String, Object> run, Map<String, Object> payload, String action, String actorId) {
        Map<String, Object> before = new LinkedHashMap<>(run);
        Map<String, Object> session = findById(state.get("form26ASSyncSessions"), clean(run.get("session_id")));
        if ("otp".equals(action)) {
            if (clean(payload.get("otp")).length() < 4) {
                run.put("status", "Failed");
                run.put("error", "OTP failure");
                if (session != null) {
                    portalSetSessionStatus(session, "Retry Required", "OTP failure");
                }
            } else {
                run.put("status", "CAPTCHA Required");
                run.put("error", "");
                if (session != null) {
                    portalSetSessionStatus(session, "CAPTCHA Required", "");
                }
            }
        } else if ("captcha".equals(action)) {
            if (clean(payload.get("captcha")).length() < 4) {
                run.put("status", "Failed");
                run.put("error", "CAPTCHA failure");
                if (session != null) {
                    portalSetSessionStatus(session, "Retry Required", "CAPTCHA failure");
                }
            } else {
                run.put("status", "Manual Upload Required");
                run.put("error", "");
                run.put("message", "CAPTCHA accepted in workflow state. Use manual upload fallback unless the workstation agent downloads the file.");
                if (session != null) {
                    portalSetSessionStatus(session, "Manual Upload Required", "");
                }
            }
        }
        run.put("updatedAt", nowIso());
        if (session != null) {
            portalAppendHistory(state, session, actorId);
        }
        pushAudit(state, actorId, "PORTAL_AUTOMATION_UPDATED", "PortalAutomationRun", clean(run.get("id")), before, run, map("clientId", session == null ? "" : session.get("client_id")));
        return run;
    }

    private List<Map<String, Object>> portalParseRawText(String rawText) {
        List<Map<String, Object>> rows = new ArrayList<>();
        List<String> lines = new ArrayList<>();
        for (String line : defaultText(rawText, "").split("\\R")) {
            String trimmed = line.trim();
            if (!trimmed.isBlank()) {
                lines.add(trimmed);
            }
        }
        if (!lines.isEmpty() && lines.getFirst().toUpperCase(Locale.ROOT).contains("TAN") && lines.getFirst().toUpperCase(Locale.ROOT).contains("DEDUCTOR")) {
            lines = new ArrayList<>(lines.subList(1, lines.size()));
        }
        String today = LocalDate.now(ZoneOffset.UTC).toString();
        for (int index = 0; index < lines.size(); index++) {
            String line = lines.get(index);
            String[] parts = line.split("\\|", -1);
            rows.add(map(
                    "tan", portalPart(parts, 0, "TAN00000" + index).toUpperCase(Locale.ROOT),
                    "deductor_name", portalPart(parts, 1, "Deductor " + (index + 1)),
                    "section_code", portalPart(parts, 2, "194C").toUpperCase(Locale.ROOT),
                    "transaction_date", portalPart(parts, 3, today),
                    "booking_date", portalPart(parts, 4, today),
                    "amount_paid_or_credited", number(portalPart(parts, 5, "0")),
                    "tds_deducted", number(portalPart(parts, 6, "0")),
                    "tds_deposited", number(portalPart(parts, 7, "0")),
                    "quarter", portalPart(parts, 8, "Q1"),
                    "status", "Preview Ready",
                    "remarks", portalPart(parts, 9, ""),
                    "raw_row", line
            ));
        }
        return rows;
    }

    private List<Map<String, Object>> portalRowsForBatch(Map<String, List<Map<String, Object>>> state, String syncBatchId) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("form26ASData")) {
            if (clean(row.get("sync_batch_id")).equals(clean(syncBatchId))) {
                rows.add(row);
            }
        }
        return rows;
    }

    private Map<String, Object> portalSourceFile(Map<String, List<Map<String, Object>>> state, String syncBatchId) {
        List<Map<String, Object>> matches = new ArrayList<>();
        for (Map<String, Object> row : state.get("form26ASSourceFiles")) {
            if (clean(row.get("sync_batch_id")).equals(clean(syncBatchId))) {
                matches.add(row);
            }
        }
        matches.sort(Comparator.comparing(this::updatedSortKey).reversed());
        return matches.isEmpty() ? null : new LinkedHashMap<>(matches.getFirst());
    }

    private void portalAppendHistory(Map<String, List<Map<String, Object>>> state, Map<String, Object> session, String actorId) {
        state.get("form26ASSyncHistory").add(createEntity(map(
                "session_id", session.get("id"),
                "sync_session_id", session.get("id"),
                "sync_batch_id", session.get("sync_batch_id"),
                "entity_id", session.get("entity_id"),
                "entity_name", session.get("entity_name"),
                "client_id", session.get("client_id"),
                "client_year_id", session.get("client_year_id"),
                "pan", session.get("pan"),
                "financial_year", session.get("financial_year"),
                "assessment_year", session.get("assessment_year"),
                "portal_type", session.get("portal_type"),
                "source_type", session.get("source_type"),
                "sync_date_time", nowIso(),
                "status", session.get("status"),
                "error_message", defaultText(session.get("error_message"), ""),
                "source_file_name", defaultText(session.get("source_file_name"), ""),
                "record_count", session.getOrDefault("record_count", 0),
                "actor_id", actorId
        )));
    }

    private void portalSetSessionStatus(Map<String, Object> session, String statusValue, String errorMessage) {
        session.put("status", statusValue);
        session.put("error_message", defaultText(errorMessage, ""));
        session.put("updatedAt", nowIso());
    }

    private String portalResolveClientYearId(Map<String, List<Map<String, Object>>> state, String clientId, String financialYear) {
        String normalizedFy = normalizeFinancialYear(financialYear);
        for (Map<String, Object> row : state.get("clientYears")) {
            if (clean(first(row, "clientId", "client_id")).equals(clientId)
                    && normalizeFinancialYear(first(row, "financialYear", "financial_year")).equals(normalizedFy)) {
                return clean(row.get("id"));
            }
        }
        return "";
    }

    private String portalPayloadValue(Map<String, Object> payload, String... keys) {
        for (String key : keys) {
            Object value = payload.get(key);
            if (value != null && !clean(value).isBlank()) {
                return clean(value);
            }
        }
        return "";
    }

    private String portalSourceType(Object portalType) {
        return "TRACES".equals(clean(portalType).toUpperCase(Locale.ROOT)) ? "TRACES Portal" : "Income Tax Portal";
    }

    private String portalSyncBatchId(String sessionId) {
        String digits = nowIso().replaceAll("[^0-9]", "");
        String compactTime = digits.substring(0, Math.min(17, digits.length()));
        return "SYNC-" + compactTime + "-" + clean(sessionId).substring(0, Math.min(8, clean(sessionId).length()));
    }

    private String portalPart(String[] parts, int index, String fallback) {
        if (index >= parts.length || parts[index].trim().isBlank()) {
            return fallback;
        }
        return parts[index].trim();
    }

    private String portalPreviewSearchText(Map<String, Object> row) {
        StringBuilder builder = new StringBuilder();
        for (String key : List.of("deductor_name", "tan", "section_code", "transaction_date", "booking_date", "remarks", "source_file_name")) {
            builder.append(clean(row.get(key)).toLowerCase(Locale.ROOT)).append(" ");
        }
        return builder.toString();
    }

    private String portalTimelineSortKey(Map<String, Object> row) {
        return firstNonBlank(clean(row.get("sync_date_time")), clean(row.get("updatedAt")), clean(row.get("createdAt")));
    }

    private String portalAuditSortKey(Map<String, Object> row) {
        return firstNonBlank(clean(row.get("timestamp")), clean(row.get("updatedAt")), clean(row.get("createdAt")));
    }

    public Map<String, Object> tdsReceivablesChartOfAccounts(Map<String, String> params) {
        return tdsrChartOfAccountsResponse(loadState(), params == null ? Map.of() : params);
    }

    public Map<String, Object> tdsReceivablesTransactions(Map<String, String> params) {
        return tdsrResponse(loadState(), params == null ? Map.of() : params, null);
    }

    public Map<String, Object> tdsReceivablesDeducted(Map<String, String> params) {
        return tdsrResponse(loadState(), params == null ? Map.of() : params, "deducted");
    }

    public Map<String, Object> tdsReceivablesPaid(Map<String, String> params) {
        return tdsrResponse(loadState(), params == null ? Map.of() : params, "paid");
    }

    public Map<String, Object> tdsReceivablesReconciliation(Map<String, String> params) {
        return tdsrResponse(loadState(), params == null ? Map.of() : params, "reconciliation");
    }

    public Map<String, Object> saveTdsReceivablesWithoutExpenseTags(Authentication authentication, Map<String, Object> payload, Map<String, String> params) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> result = tdsrApplyWithoutExpenseTags(state, input, params == null ? Map.of() : params);
        String companyId = defaultText(tdsrCompanyId(input), tdsrCompanyId(params));
        pushAudit(
                state,
                actorId(authentication),
                "TDS_RECEIVABLES_WITHOUT_EXPENSE_TAGS_SAVE",
                "TdsReceivablesFinalRows",
                companyId,
                null,
                result,
                map("clientId", companyId)
        );
        saveState(state);
        return result;
    }

    public Map<String, Object> tdsReceivablesSectionMaps(Map<String, String> params) {
        Map<String, String> query = params == null ? Map.of() : params;
        String companyId = tdsrCompanyId(query);
        if (companyId.isBlank()) {
            return map("rows", List.of());
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : loadState().get("tdsReceivablesSectionMaps")) {
            if (clean(first(row, "company_id", "entity_id")).equals(companyId)) {
                rows.add(new LinkedHashMap<>(row));
            }
        }
        rows.sort(Comparator.comparing(this::updatedSortKey));
        return map("rows", rows);
    }

    public Map<String, Object> saveTdsReceivablesSectionMaps(Authentication authentication, Map<String, Object> payload, Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> result = tdsrSaveSectionMaps(state, payloadOrEmpty(payload), params == null ? Map.of() : params, actorId(authentication));
        saveState(state);
        return result;
    }

    public Map<String, Object> saveTdsReceivablesFinalRows(Authentication authentication, Map<String, Object> payload, Map<String, String> params) {
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> result = tdsrSaveFinalRows(state, payloadOrEmpty(payload), params == null ? Map.of() : params);
        pushAudit(
                state,
                actorId(authentication),
                "TDS_RECEIVABLES_FINAL_ROWS_SAVE",
                "TdsReceivablesFinalRows",
                clean(result.get("company_id")),
                null,
                result,
                map("clientId", result.get("company_id"))
        );
        saveState(state);
        return result;
    }

    public FileResponse exportTdsReceivables(Map<String, String> params) {
        Map<String, String> query = params == null ? Map.of() : params;
        Map<String, Object> response = tdsrResponse(loadState(), query, null);
        String view = defaultText(query.get("view"), asObjectMap(response.get("filters")).get("table"));
        if (view.isBlank()) {
            view = "deducted";
        }
        String exportFormat = defaultText(query.get("format"), "csv").toLowerCase(Locale.ROOT);
        List<String> rows = new ArrayList<>();
        List<String> headers = List.of(
                "Date",
                "Branch",
                "Voucher Type",
                "Voucher No",
                "Ref Type",
                "Ref No",
                "Party Name",
                "Party PAN",
                "Party TAN",
                "Ledger",
                "Section",
                "Taxable Value",
                "TDS Receivable",
                "Books Source",
                "Remarks"
        );
        rows.add(String.join(",", headers));
        for (Map<String, Object> row : mapList(response.get("rows"))) {
            rows.add(csvLine(List.of(
                    row.get("accounting_date"),
                    row.get("branch"),
                    row.get("voucher_type"),
                    row.get("voucher_no"),
                    row.get("ref_type"),
                    row.get("ref_no"),
                    row.get("party_name"),
                    row.get("party_pan"),
                    row.get("party_tan"),
                    defaultText(row.get("tds_ledger_name"), row.get("nature_of_transaction_ledger_name")),
                    defaultText(row.get("section_map"), row.get("section")),
                    row.get("taxable_value"),
                    firstNonZero(row.get("tds_accounted"), row.get("tds_receivable_amount")),
                    row.get("books_source"),
                    row.get("remarks")
            )));
        }
        boolean asXlsx = "xlsx".equals(exportFormat);
        return new FileResponse(
                String.join("\n", rows).getBytes(StandardCharsets.UTF_8),
                asXlsx ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8",
                "tds_receivables_" + view + (asXlsx ? ".xlsx" : ".csv")
        );
    }

    private Map<String, Object> tdsrResponse(Map<String, List<Map<String, Object>>> state, Map<String, String> query, String tableOverride) {
        String companyId = tdsrCompanyId(query);
        String financialYear = normalizeFinancialYear(firstParam(query, "financial_year", "tax_year"));
        String booksSource = normalizeBooksSource(firstParam(query, "books_source", "booksSource"));
        String table = tableOverride == null ? defaultText(firstParam(query, "table"), "all") : tableOverride;
        if (!Set.of("deducted", "paid", "reconciliation", "all").contains(table)) {
            table = "all";
        }
        String deductedSubview = defaultText(firstParam(query, "deducted_subview"), "all");
        if (!Set.of("all", "with_expense_party", "with_expense_without_party", "without_expense", "final").contains(deductedSubview)) {
            deductedSubview = "all";
        }

        List<Map<String, Object>> rows = tdsrFilterRows(tdsrSelectEntries(state, companyId, financialYear, booksSource), query);
        List<Map<String, Object>> finalRows = copyRows(rows.stream().filter(this::tdsrIsFinal).toList());
        List<Map<String, Object>> withoutExpenseRows = copyRows(rows.stream().filter(this::tdsrWithoutExpense).toList());
        List<Map<String, Object>> withExpenseRows = copyRows(rows.stream().filter(row -> !tdsrWithoutExpense(row)).toList());
        List<Map<String, Object>> withExpenseWithoutPartyRows = copyRows(withExpenseRows.stream()
                .filter(row -> clean(row.get("party_name")).isBlank())
                .toList());
        List<Map<String, Object>> paidRows = List.of();
        List<Map<String, Object>> reconciliationRows = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            double tdsAccounted = number(row.get("tds_accounted"));
            reconciliationRows.add(map(
                    "branch", row.get("branch"),
                    "tds_ledger_name", row.get("tds_ledger_name"),
                    "financial_year", row.get("financial_year"),
                    "total_tds_deducted", row.get("tds_accounted"),
                    "total_tds_paid", 0,
                    "difference", row.get("tds_accounted"),
                    "reconciliation_status", tdsAccounted == 0.0 ? "Matched" : "Mismatch"
            ));
        }

        List<Map<String, Object>> activeRows;
        if ("paid".equals(table)) {
            activeRows = paidRows;
        } else if ("reconciliation".equals(table)) {
            activeRows = reconciliationRows;
        } else if ("final".equals(deductedSubview)) {
            activeRows = finalRows;
        } else if ("without_expense".equals(deductedSubview)) {
            activeRows = withoutExpenseRows;
        } else if ("with_expense_party".equals(deductedSubview)) {
            activeRows = copyRows(withExpenseRows.stream().filter(row -> !clean(row.get("party_name")).isBlank()).toList());
        } else if ("with_expense_without_party".equals(deductedSubview)) {
            activeRows = withExpenseWithoutPartyRows;
        } else {
            activeRows = rows;
        }
        String selectedYear = financialYear;
        if (selectedYear.isBlank() && !rows.isEmpty()) {
            selectedYear = clean(rows.getFirst().get("financial_year"));
        }

        return map(
                "filters", map(
                        "financial_year", selectedYear,
                        "tax_year", selectedYear,
                        "assessment_year", assessmentYearFromFy(selectedYear),
                        "month", defaultText(query.get("month"), "all"),
                        "branch", defaultText(query.get("branch"), ""),
                        "tds_ledger_name", defaultText(query.get("tds_ledger_name"), ""),
                        "books_source", defaultText(query.get("books_source"), ""),
                        "table", table
                ),
                "options", tdsrOptions(rows),
                "summary", tdsrSummary(rows, paidRows, finalRows),
                "deducted_rows", Set.of("deducted", "all").contains(table) ? activeRows : List.of(),
                "deducted_with_expense_rows", "all".equals(deductedSubview) ? withExpenseRows : List.of(),
                "deducted_with_expense_without_party_rows", "all".equals(deductedSubview) ? withExpenseWithoutPartyRows : List.of(),
                "deducted_without_expense_rows", "all".equals(deductedSubview) ? withoutExpenseRows : List.of(),
                "deducted_final_rows", Set.of("all", "final").contains(deductedSubview) ? finalRows : List.of(),
                "paid_rows", Set.of("paid", "all").contains(table) ? paidRows : List.of(),
                "reconciliation_rows", Set.of("reconciliation", "all").contains(table) ? reconciliationRows : List.of(),
                "opening_balance_details", List.of(),
                "uploaded_closing_balance_details", List.of(),
                "rows", activeRows,
                "count", activeRows.size(),
                "opening_closing_reconciliation", Map.of(),
                "meta", map(
                        "fast_mode", asBoolean(query.get("fast")),
                        "deducted_subview", Set.of("deducted", "all").contains(table) ? deductedSubview : "all",
                        "tds_mapping_category", "tds_receivable",
                        "tds_receivable_mapping_required", false,
                        "tds_receivable_mapping_count", state.get("tdsReceivablesSectionMaps").size(),
                        "tds_receivable_mapping_missing", false,
                        "tds_receivable_mapping_message", "",
                        "source", "platform_26as_state"
                )
        );
    }

    private Map<String, Object> tdsrSaveFinalRows(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, Map<String, String> query) {
        String companyId = defaultText(tdsrCompanyId(payload), tdsrCompanyId(query));
        if (companyId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Company/entity id is required to save final TDS Receivable rows.");
        }
        List<Map<String, Object>> inputRows = mapList(payload.get("rows"));
        String financialYear = normalizeFinancialYear(firstNonBlank(
                firstInput(payload, "financial_year", "financialYear", "tax_year"),
                firstParam(query, "financial_year", "tax_year")
        ));
        if (financialYear.isBlank()) {
            for (Map<String, Object> row : inputRows) {
                financialYear = tdsrFinancialYear(row);
                if (!financialYear.isBlank()) {
                    break;
                }
            }
        }
        String booksSource = normalizeBooksSource(firstNonBlank(
                firstInput(payload, "books_source", "booksSource"),
                firstParam(query, "books_source", "booksSource")
        ));
        if (inputRows.isEmpty()) {
            return map("received", 0, "saved", 0, "company_id", companyId, "financial_year", financialYear, "books_source", booksSource, "rows", List.of());
        }

        List<Map<String, Object>> scopedRows = new ArrayList<>();
        for (int index = 0; index < inputRows.size(); index++) {
            Map<String, Object> row = inputRows.get(index);
            if (tdsrHasTaxableValue(row)) {
                scopedRows.add(tdsrMaterializeRow(row, companyId, financialYear, booksSource, index));
            }
        }

        int existingIndex = -1;
        List<Map<String, Object>> finalRows = state.get("tdsReceivablesFinalRows");
        for (int index = 0; index < finalRows.size(); index++) {
            Map<String, Object> entry = finalRows.get(index);
            if (clean(first(entry, "company_id", "entity_id")).equals(companyId)
                    && normalizeFinancialYear(entry.get("financial_year")).equals(financialYear)
                    && normalizeBooksSource(first(entry, "books_source", "booksSource")).equals(booksSource)) {
                existingIndex = index;
                break;
            }
        }

        Map<String, Object> entryPayload = map(
                "company_id", companyId,
                "entity_id", companyId,
                "financial_year", financialYear,
                "books_source", booksSource,
                "books_source_label", booksSource.isBlank() ? "All Sources" : tdsrBooksSourceLabel(booksSource),
                "source_module", "26as_tds_receivables",
                "rows", scopedRows,
                "row_count", scopedRows.size(),
                "cachedAt", System.currentTimeMillis()
        );
        if (existingIndex >= 0) {
            finalRows.get(existingIndex).putAll(entryPayload);
            finalRows.get(existingIndex).put("updatedAt", nowIso());
        } else {
            finalRows.add(createEntity(entryPayload));
        }
        List<Map<String, Object>> persisted = tdsrSelectEntries(state, companyId, financialYear, booksSource);
        return map(
                "received", inputRows.size(),
                "skipped", Math.max(inputRows.size() - persisted.size(), 0),
                "saved", persisted.size(),
                "company_id", companyId,
                "financial_year", financialYear,
                "books_source", booksSource,
                "rows", persisted
        );
    }

    private Map<String, Object> tdsrSaveSectionMaps(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, Map<String, String> query, String actorId) {
        String companyId = defaultText(tdsrCompanyId(payload), tdsrCompanyId(query));
        if (companyId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Company/entity id is required to save TDS Receivables section maps.");
        }
        List<Map<String, Object>> inputRows = mapList(payload.get("rows"));
        int inserted = 0;
        int updated = 0;
        int skipped = 0;
        List<Map<String, Object>> changedRows = new ArrayList<>();
        for (int index = 0; index < inputRows.size(); index++) {
            Map<String, Object> row = inputRows.get(index);
            String recordKey = tdsrRecordKey(row, index);
            if (recordKey.isBlank()) {
                skipped++;
                continue;
            }
            Map<String, Object> nextPayload = tdsrSectionMapPayload(row, companyId, recordKey);
            Map<String, Object> existing = null;
            for (Map<String, Object> entry : state.get("tdsReceivablesSectionMaps")) {
                if (clean(first(entry, "company_id", "entity_id")).equals(companyId) && clean(entry.get("record_key")).equals(recordKey)) {
                    existing = entry;
                    break;
                }
            }
            if (existing != null) {
                Map<String, Object> before = new LinkedHashMap<>(existing);
                existing.putAll(nextPayload);
                existing.put("updatedAt", nowIso());
                changedRows.add(new LinkedHashMap<>(existing));
                updated++;
                pushAudit(state, actorId, "update", "tdsReceivablesSectionMap", clean(existing.get("id")), before, existing, map("clientId", companyId));
                continue;
            }
            Map<String, Object> created = createEntity(nextPayload);
            state.get("tdsReceivablesSectionMaps").add(created);
            changedRows.add(new LinkedHashMap<>(created));
            inserted++;
            pushAudit(state, actorId, "create", "tdsReceivablesSectionMap", clean(created.get("id")), null, created, map("clientId", companyId));
        }

        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("tdsReceivablesSectionMaps")) {
            if (clean(first(row, "company_id", "entity_id")).equals(companyId)) {
                rows.add(new LinkedHashMap<>(row));
            }
        }
        rows.sort(Comparator.comparing(this::updatedSortKey));
        return map("received", inputRows.size(), "inserted", inserted, "updated", updated, "skipped", skipped, "rows", rows, "changed_rows", changedRows);
    }

    private Map<String, Object> tdsrApplyWithoutExpenseTags(Map<String, List<Map<String, Object>>> state, Map<String, Object> payload, Map<String, String> query) {
        String companyId = defaultText(tdsrCompanyId(payload), tdsrCompanyId(query));
        if (companyId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "company_id is required");
        }
        List<Map<String, Object>> inputRows = mapList(payload.get("rows"));
        int updated = 0;
        int inserted = 0;
        int skipped = 0;
        for (Map<String, Object> row : inputRows) {
            String recordKey = tdsrRecordKey(row, 0);
            boolean matched = false;
            for (Map<String, Object> entry : state.get("tdsReceivablesFinalRows")) {
                if (!clean(first(entry, "company_id", "entity_id")).equals(companyId)) {
                    continue;
                }
                for (Map<String, Object> savedRow : mapListRef(entry, "rows")) {
                    if (!tdsrRecordKey(savedRow, 0).equals(recordKey)) {
                        continue;
                    }
                    for (Map.Entry<String, Object> item : row.entrySet()) {
                        if (item.getValue() != null && !clean(item.getValue()).isBlank()) {
                            savedRow.put(item.getKey(), item.getValue());
                        }
                    }
                    savedRow.put("updatedAt", nowIso());
                    entry.put("updatedAt", nowIso());
                    matched = true;
                    updated++;
                    break;
                }
                if (matched) {
                    break;
                }
            }
            if (matched) {
                continue;
            }
            Map<String, Object> materialized = tdsrMaterializeRow(row, companyId, tdsrFinancialYear(row), tdsrBooksSource(row), 0);
            Map<String, Object> targetEntry = null;
            for (Map<String, Object> entry : state.get("tdsReceivablesFinalRows")) {
                if (clean(first(entry, "company_id", "entity_id")).equals(companyId)
                        && normalizeFinancialYear(entry.get("financial_year")).equals(tdsrFinancialYear(materialized))
                        && normalizeBooksSource(entry.get("books_source")).equals(tdsrBooksSource(materialized))) {
                    targetEntry = entry;
                    break;
                }
            }
            if (targetEntry == null) {
                targetEntry = createEntity(map(
                        "company_id", companyId,
                        "entity_id", companyId,
                        "financial_year", tdsrFinancialYear(materialized),
                        "books_source", tdsrBooksSource(materialized),
                        "source_module", "26as_tds_receivables",
                        "rows", new ArrayList<Map<String, Object>>(),
                        "row_count", 0
                ));
                state.get("tdsReceivablesFinalRows").add(targetEntry);
            }
            List<Map<String, Object>> targetRows = mapListRef(targetEntry, "rows");
            targetRows.add(materialized);
            targetEntry.put("row_count", targetRows.size());
            targetEntry.put("updatedAt", nowIso());
            inserted++;
        }
        return map("detail", "Saved", "received", inputRows.size(), "inserted", inserted, "updated", updated, "skipped", skipped);
    }

    private Map<String, Object> tdsrChartOfAccountsResponse(Map<String, List<Map<String, Object>>> state, Map<String, String> query) {
        String companyId = tdsrCompanyId(query);
        String view = defaultText(query.get("view"), "all");
        String search = clean(query.get("search")).toLowerCase(Locale.ROOT);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : tdsrSelectEntries(state, companyId, "", "")) {
            String ledgerName = firstNonBlank(
                    clean(row.get("tds_ledger_name")),
                    clean(row.get("nature_of_transaction_ledger_name")),
                    clean(row.get("party_name"))
            );
            if (ledgerName.isBlank()) {
                continue;
            }
            Map<String, Object> out = map(
                    "record_key", row.get("record_key"),
                    "ledger_name", ledgerName,
                    "Ledger Name", ledgerName,
                    "books_ledger_name", ledgerName,
                    "Books Ledger Name", ledgerName,
                    "branch", row.get("branch"),
                    "party_name", row.get("party_name"),
                    "Party Name", row.get("party_name"),
                    "pan", defaultText(row.get("party_pan"), row.get("pan")),
                    "PAN", defaultText(row.get("party_pan"), row.get("pan")),
                    "tan", defaultText(row.get("party_tan"), row.get("tan")),
                    "TAN", defaultText(row.get("party_tan"), row.get("tan")),
                    "category", "TDS Receivable",
                    "source_module", "26as_tds_receivables"
            );
            StringBuilder haystack = new StringBuilder();
            for (Object value : out.values()) {
                haystack.append(clean(value).toLowerCase(Locale.ROOT)).append(" | ");
            }
            if (search.isBlank() || haystack.toString().contains(search)) {
                rows.add(out);
            }
        }
        List<Map<String, Object>> mappings = new ArrayList<>();
        for (Map<String, Object> row : state.get("tdsReceivablesSectionMaps")) {
            if (!companyId.isBlank() && !clean(first(row, "company_id", "entity_id")).equals(companyId)) {
                continue;
            }
            mappings.add(map(
                    "record_key", row.get("record_key"),
                    "ledger_name", defaultText(row.get("tds_ledger_name"), row.get("party_name")),
                    "section", row.get("section_map"),
                    "section_code", row.get("section_map"),
                    "mapping_update", defaultText(row.get("section_map_status"), "Manual"),
                    "branch", row.get("branch")
            ));
        }
        return map(
                "ingestion_type", "chart_of_accounts",
                "view", view,
                "found", !rows.isEmpty() || !mappings.isEmpty(),
                "rows", Set.of("all", "preview").contains(view) ? rows : List.of(),
                "count", rows.size(),
                "mappings", Set.of("all", "mapping").contains(view) ? mappings : List.of(),
                "mapping_count", mappings.size()
        );
    }

    private List<Map<String, Object>> tdsrSelectEntries(Map<String, List<Map<String, Object>>> state, String companyId, String financialYear, String booksSource) {
        String requestedFinancialYear = normalizeFinancialYear(financialYear);
        String requestedBooksSource = normalizeBooksSource(booksSource);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> entry : state.get("tdsReceivablesFinalRows")) {
            String entryCompanyId = clean(first(entry, "company_id", "entity_id"));
            if (!companyId.isBlank() && !entryCompanyId.equals(companyId)) {
                continue;
            }
            String entryFinancialYear = normalizeFinancialYear(first(entry, "financial_year", "financialYear"));
            if (!requestedFinancialYear.isBlank() && !entryFinancialYear.isBlank() && !entryFinancialYear.equals(requestedFinancialYear)) {
                continue;
            }
            String entryBooksSource = normalizeBooksSource(first(entry, "books_source", "booksSource"));
            if (!requestedBooksSource.isBlank() && !entryBooksSource.isBlank() && !entryBooksSource.equals(requestedBooksSource)) {
                continue;
            }
            List<Map<String, Object>> entryRows = mapList(entry.get("rows"));
            for (int index = 0; index < entryRows.size(); index++) {
                rows.add(tdsrMaterializeRow(
                        entryRows.get(index),
                        defaultText(companyId, entryCompanyId),
                        defaultText(entryFinancialYear, requestedFinancialYear),
                        defaultText(entryBooksSource, requestedBooksSource),
                        index
                ));
            }
        }
        return tdsrDedupeRows(rows);
    }

    private List<Map<String, Object>> tdsrFilterRows(List<Map<String, Object>> rows, Map<String, String> query) {
        List<Map<String, Object>> result = new ArrayList<>(rows);
        String financialYear = normalizeFinancialYear(firstParam(query, "financial_year", "tax_year"));
        if (!financialYear.isBlank()) {
            result.removeIf(row -> !tdsrFinancialYear(row).isBlank() && !tdsrFinancialYear(row).equals(financialYear));
        }
        String month = clean(query.get("month"));
        if (!month.isBlank() && !"all".equalsIgnoreCase(month)) {
            String paddedMonth = month.length() == 1 ? "0" + month : month;
            result.removeIf(row -> {
                String rowMonth = tdsrMonthValue(row);
                return !rowMonth.equals(month) && !rowMonth.endsWith("-" + paddedMonth);
            });
        }
        String branch = clean(query.get("branch"));
        if (!branch.isBlank()) {
            result.removeIf(row -> !clean(row.get("branch")).equals(branch));
        }
        String ledgerName = clean(query.get("tds_ledger_name"));
        if (!ledgerName.isBlank()) {
            result.removeIf(row -> !clean(row.get("tds_ledger_name")).equals(ledgerName));
        }
        String booksSource = normalizeBooksSource(firstParam(query, "books_source", "booksSource"));
        if (!booksSource.isBlank()) {
            result.removeIf(row -> !tdsrBooksSource(row).isBlank() && !tdsrBooksSource(row).equals(booksSource));
        }
        return result;
    }

    private List<Map<String, Object>> tdsrDedupeRows(List<Map<String, Object>> rows) {
        Set<String> seen = new LinkedHashSet<>();
        List<Map<String, Object>> deduped = new ArrayList<>();
        for (int index = 0; index < rows.size(); index++) {
            Map<String, Object> row = rows.get(index);
            String key = tdsrRecordKey(row, index);
            if (seen.add(key)) {
                deduped.add(row);
            }
        }
        return deduped;
    }

    private Map<String, Object> tdsrMaterializeRow(Map<String, Object> row, String companyId, String financialYear, String booksSource, int index) {
        Map<String, Object> sourceRow = new LinkedHashMap<>(row);
        String rowFinancialYear = defaultText(tdsrFinancialYear(sourceRow), normalizeFinancialYear(financialYear));
        String sourceLabel = defaultText(tdsrPick(sourceRow, "books_source", "booksSource", "data_source", "source"), tdsrBooksSourceLabel(booksSource));
        String recordKey = tdsrRecordKey(sourceRow, index);
        String accountingDate = dateKey(tdsrPick(sourceRow, "accounting_date", "transaction_date", "invoice_date", "date"));
        String section = clean(tdsrPick(
                sourceRow,
                "section_map",
                "manual_section",
                "section",
                "section_code",
                "section_no",
                "sectionNo",
                "section_number",
                "mapped_section",
                "applicable_section",
                "tds_section",
                "tds_section_code",
                "tds_tcs_section"
        )).toUpperCase(Locale.ROOT);
        double taxableValue = tdsrAmount(
                sourceRow,
                "taxable_value",
                "taxableValue",
                "booksTaxable",
                "taxableAmount",
                "transaction_section_taxable_value",
                "mapped_taxable_value",
                "amount_paid_or_credited",
                "total_invoice_amount"
        );
        double tdsAmount = tdsrAmount(
                sourceRow,
                "tds_accounted",
                "tds_tcs_accounted",
                "tdsTcsAccounted",
                "tds_receivable_amount",
                "tds_deducted",
                "tdsDeducted",
                "tds_amount",
                "tdsAmount",
                "tax_deducted",
                "booksTdsAmount"
        );
        String partyName = clean(tdsrPick(sourceRow, "party_name", "partyName", "Party Name", "deductee_name", "vendor_name", "customer_name", "name"));
        String partyTan = clean(tdsrPick(sourceRow, "party_tan", "partyTan", "Party TAN", "tan", "TAN")).toUpperCase(Locale.ROOT);
        String partyPan = clean(tdsrPick(sourceRow, "party_pan", "partyPan", "Party PAN", "pan", "PAN")).toUpperCase(Locale.ROOT);
        String status = clean(first(sourceRow, "section_map_status", "status"));
        Map<String, Object> materialized = new LinkedHashMap<>(sourceRow);
        materialized.put("id", defaultText(sourceRow.get("id"), recordKey));
        materialized.put("source", sourceLabel);
        materialized.put("source_tag", defaultText(sourceRow.get("source_tag"), "TDS_RECEIVABLES"));
        materialized.put("record_key", recordKey);
        materialized.put("receivable_record_key", recordKey);
        materialized.put("company_id", companyId);
        materialized.put("entity_id", companyId);
        materialized.put("client_id", firstNonBlank(clean(sourceRow.get("client_id")), clean(sourceRow.get("clientId")), companyId));
        materialized.put("financial_year", rowFinancialYear);
        materialized.put("assessment_year", defaultText(sourceRow.get("assessment_year"), assessmentYearFromFy(rowFinancialYear)));
        materialized.put("books_source", defaultText(sourceRow.get("books_source"), sourceLabel));
        materialized.put("data_source", defaultText(sourceRow.get("data_source"), sourceLabel));
        materialized.put("accounting_date", defaultText(accountingDate, tdsrPick(sourceRow, "accounting_date", "transaction_date", "date")));
        materialized.put("transaction_date", defaultText(accountingDate, tdsrPick(sourceRow, "transaction_date", "accounting_date", "date")));
        materialized.put("invoice_date", defaultText(sourceRow.get("invoice_date"), accountingDate));
        materialized.put("branch", clean(tdsrPick(sourceRow, "branch", "Branch")));
        materialized.put("edox_id", clean(tdsrPick(sourceRow, "edox_id", "edoxId", "EDOX ID", "Edox ID")));
        materialized.put("voucher_type", clean(tdsrPick(sourceRow, "voucher_type", "voucherType", "Voucher Type")));
        materialized.put("voucher_no", clean(tdsrPick(sourceRow, "voucher_no", "voucherNo", "Voucher Number")));
        materialized.put("ref_type", clean(tdsrPick(sourceRow, "ref_type", "refType", "Reference Type")));
        materialized.put("ref_no", clean(tdsrPick(sourceRow, "ref_no", "refNo", "Reference Number")));
        materialized.put("party_name", partyName);
        materialized.put("party_tan", partyTan);
        materialized.put("tan", partyTan);
        materialized.put("party_pan", partyPan);
        materialized.put("pan", partyPan);
        materialized.put("tds_ledger_name", clean(tdsrPick(sourceRow, "tds_ledger_name", "tdsLedgerName", "TDS/TCS Ledger Name")));
        materialized.put("nature_of_transaction_ledger_name", clean(tdsrPick(
                sourceRow,
                "nature_of_transaction_ledger_name",
                "natureOfTransactionLedgerName",
                "mapped_nature_of_expense",
                "nature_of_expense",
                "expense_ledger_name",
                "sales_ledger_name",
                "income_ledger_name",
                "against_ledger"
        )));
        materialized.put("section_map", section);
        materialized.put("section_map_status", "manual".equalsIgnoreCase(status) ? "Manual" : defaultText(sourceRow.get("section_map_status"), "Auto"));
        materialized.put("section", section);
        materialized.put("section_code", section);
        materialized.put("taxable_value", round2(taxableValue));
        materialized.put("taxableAmount", round2(taxableValue));
        materialized.put("booksTaxable", round2(taxableValue));
        materialized.put("amount_paid_or_credited", round2(taxableValue));
        materialized.put("total_invoice_amount", round2(taxableValue));
        materialized.put("tds_accounted", round2(tdsAmount));
        materialized.put("tds_tcs_accounted", round2(tdsAmount));
        materialized.put("tds_receivable_amount", round2(tdsAmount));
        materialized.put("tds_payable_amount", 0);
        materialized.put("tds_deducted", round2(tdsAmount));
        materialized.put("tdsDeducted", round2(tdsAmount));
        materialized.put("booksTdsAmount", round2(tdsAmount));
        materialized.put("remarks", clean(sourceRow.get("remarks")));
        materialized.put("source_module", defaultText(sourceRow.get("source_module"), "26as_tds_receivables"));
        return materialized;
    }

    private Map<String, Object> tdsrSectionMapPayload(Map<String, Object> row, String companyId, String recordKey) {
        return map(
                "company_id", companyId,
                "entity_id", companyId,
                "record_key", recordKey,
                "edox_id", clean(tdsrPick(row, "edox_id", "edoxId", "EDOX ID", "Edox ID")),
                "branch", clean(tdsrPick(row, "branch", "Branch")),
                "accounting_date", clean(tdsrPick(row, "accounting_date", "transaction_date", "date")),
                "voucher_type", clean(tdsrPick(row, "voucher_type", "voucherType", "Voucher Type")),
                "voucher_no", clean(tdsrPick(row, "voucher_no", "voucherNo", "Voucher Number")),
                "ref_type", clean(tdsrPick(row, "ref_type", "refType", "Reference Type")),
                "ref_no", clean(tdsrPick(row, "ref_no", "refNo", "Reference Number")),
                "party_name", clean(tdsrPick(row, "party_name", "partyName", "Party Name")),
                "party_tan", clean(tdsrPick(row, "party_tan", "partyTan", "Party TAN", "party_pan", "partyPan", "Party PAN")).toUpperCase(Locale.ROOT),
                "tds_ledger_name", clean(tdsrPick(row, "tds_ledger_name", "tdsLedgerName", "TDS/TCS Ledger Name")),
                "source", tdsrPick(row, "source", "books_source", "data_source"),
                "books_source", tdsrPick(row, "books_source", "data_source", "source"),
                "data_source", tdsrPick(row, "data_source", "books_source", "source"),
                "taxable_value", tdsrAmount(row, "taxable_value", "taxableAmount", "mapped_taxable_value", "amount_paid_or_credited"),
                "tds_accounted", tdsrAmount(row, "tds_accounted", "tds_tcs_accounted", "tds_receivable_amount", "tds_deducted", "tds_amount"),
                "section_map", clean(tdsrPick(row, "section_map", "section", "section_code", "manual_section")).toUpperCase(Locale.ROOT),
                "section_map_status", "manual".equalsIgnoreCase(clean(first(row, "section_map_status", "status"))) ? "Manual" : "Auto",
                "remarks", clean(row.get("remarks")),
                "financial_year", tdsrFinancialYear(row),
                "month_bucket", defaultText(row.get("month_bucket"), row.get("month")),
                "month_label", clean(row.get("month_label")),
                "source_module", "26as_tds_receivables"
        );
    }

    private Map<String, Object> tdsrOptions(List<Map<String, Object>> rows) {
        List<String> years = tdsrUniqueSorted(rows.stream().map(this::tdsrFinancialYear).toList());
        List<String> months = tdsrUniqueSorted(rows.stream().map(this::tdsrMonthValue).toList());
        List<Map<String, Object>> monthOptions = new ArrayList<>();
        monthOptions.add(map("value", "all", "label", "All"));
        for (String month : months) {
            if (!month.isBlank()) {
                monthOptions.add(map("value", month, "label", month));
            }
        }
        return map(
                "financial_years", years,
                "tax_years", years,
                "months", monthOptions,
                "branches", tdsrUniqueSorted(rows.stream().map(row -> clean(row.get("branch"))).toList()),
                "tds_ledger_names", tdsrUniqueSorted(rows.stream().map(row -> clean(row.get("tds_ledger_name"))).toList()),
                "books_sources", tdsrUniqueSorted(rows.stream().map(row -> defaultText(row.get("books_source"), row.get("data_source"))).toList())
        );
    }

    private Map<String, Object> tdsrSummary(List<Map<String, Object>> deductedRows, List<Map<String, Object>> paidRows, List<Map<String, Object>> finalRows) {
        double totalDeducted = round2(deductedRows.stream()
                .mapToDouble(row -> number(firstNonZero(row.get("tds_accounted"), row.get("tds_receivable_amount"), row.get("tds_deducted"))))
                .sum());
        double totalPaid = round2(paidRows.stream()
                .mapToDouble(row -> number(firstNonZero(row.get("tds_paid"), row.get("paid_amount"))))
                .sum());
        double difference = round2(totalDeducted - totalPaid);
        List<Map<String, Object>> withoutExpense = deductedRows.stream().filter(this::tdsrWithoutExpense).toList();
        List<Map<String, Object>> withExpense = deductedRows.stream().filter(row -> !tdsrWithoutExpense(row)).toList();
        return map(
                "opening_balance", 0,
                "opening_balance_calculated", 0,
                "uploaded_opening_balance", 0,
                "total_tds_deducted", totalDeducted,
                "closing_balance_calculated", difference,
                "calculated_closing_balance", difference,
                "total_tds_paid", totalPaid,
                "uploaded_closing_balance", 0,
                "difference", difference,
                "reconciliation_status", Math.abs(difference) <= 1 ? "Matched" : "Mismatch",
                "closing_difference_vs_uploaded", difference,
                "closing_balance_matches_uploaded", Math.abs(difference) <= 1,
                "tds_deducted_total", totalDeducted,
                "tds_paid_total", totalPaid,
                "deducted_count", deductedRows.size(),
                "deducted_with_expense_count", withExpense.size(),
                "deducted_with_expense_without_party_count", withExpense.stream().filter(row -> clean(row.get("party_name")).isBlank()).count(),
                "deducted_without_expense_count", withoutExpense.size(),
                "deducted_final_count", finalRows.size(),
                "paid_count", paidRows.size(),
                "active_count", deductedRows.size()
        );
    }

    private boolean tdsrHasTaxableValue(Map<String, Object> row) {
        return Math.abs(tdsrAmount(
                row,
                "taxable_value",
                "taxableValue",
                "booksTaxable",
                "taxableAmount",
                "transaction_section_taxable_value",
                "mapped_taxable_value",
                "amount_paid_or_credited",
                "total_invoice_amount"
        )) > 1e-9;
    }

    private boolean tdsrIsFinal(Map<String, Object> row) {
        return tdsrHasTaxableValue(row) && !clean(first(row, "section_map", "section", "section_code")).isBlank();
    }

    private boolean tdsrWithoutExpense(Map<String, Object> row) {
        return clean(first(row, "nature_of_transaction_ledger_name", "mapped_nature_of_expense", "expense_tag")).isBlank();
    }

    private String tdsrCompanyId(Object source) {
        if (!(source instanceof Map<?, ?> rawMap)) {
            return "";
        }
        Map<String, Object> map = new LinkedHashMap<>();
        rawMap.forEach((key, value) -> map.put(String.valueOf(key), value));
        return clean(first(map, "company_id", "companyId", "entity_id", "entityId", "client_id", "clientId"));
    }

    private String tdsrRecordKey(Map<String, Object> row, int index) {
        String explicit = clean(tdsrPick(
                row,
                "record_key",
                "receivable_record_key",
                "without_expense_record_key",
                "voucher_key",
                "edox_id",
                "edoxId",
                "EDOX ID",
                "Edox ID"
        ));
        if (!explicit.isBlank()) {
            return explicit.startsWith("RCV|") ? explicit : "RCV|" + explicit;
        }
        List<String> parts = List.of(
                clean(tdsrPick(row, "branch", "Branch")),
                clean(tdsrPick(row, "accounting_date", "accountingDate", "Accounting Date", "transaction_date", "date")),
                clean(tdsrPick(row, "voucher_type", "voucherType", "Voucher Type")),
                clean(tdsrPick(row, "voucher_no", "voucherNo", "Voucher Number")),
                clean(tdsrPick(row, "ref_type", "refType", "Reference Type")),
                clean(tdsrPick(row, "ref_no", "refNo", "Reference Number")),
                clean(tdsrPick(row, "party_name", "partyName", "Party Name")),
                clean(tdsrPick(row, "party_tan", "partyTan", "Party TAN", "party_pan", "partyPan", "Party PAN")),
                clean(tdsrPick(row, "tds_ledger_name", "tdsLedgerName", "TDS/TCS Ledger Name"))
        );
        if (parts.stream().anyMatch(part -> !part.isBlank())) {
            return "RCV|" + String.join("|", parts);
        }
        return "RCV|row-" + (index + 1);
    }

    private String tdsrFinancialYear(Map<String, Object> row) {
        String explicit = normalizeFinancialYear(first(row, "financial_year", "financialYear", "tax_year", "taxYear"));
        if (!explicit.isBlank()) {
            return explicit;
        }
        String dateValue = dateKey(tdsrPick(row, "accounting_date", "transaction_date", "invoice_date", "date"));
        if (dateValue.length() < 7) {
            return "";
        }
        try {
            int year = Integer.parseInt(dateValue.substring(0, 4));
            int month = Integer.parseInt(dateValue.substring(5, 7));
            int start = month >= 4 ? year : year - 1;
            return start + "-" + String.format("%02d", (start + 1) % 100);
        } catch (RuntimeException exc) {
            return "";
        }
    }

    private String tdsrBooksSource(Map<String, Object> row) {
        return normalizeBooksSource(tdsrPick(
                row,
                "books_source",
                "booksSource",
                "data_source",
                "dataSource",
                "source",
                "Source",
                "transaction_section_source",
                "ledger_transaction_source"
        ));
    }

    private String tdsrBooksSourceLabel(Object value) {
        String normalized = normalizeBooksSource(value);
        return switch (normalized) {
            case "edox_connector" -> "Edox Connector";
            case "edox_books" -> "Edox Books";
            case "tally_ledger" -> "Tally-Ledger";
            case "tally_transaction" -> "Tally-Transaction";
            case "zoho_ledger" -> "Zoho-Ledger";
            case "zoho_transaction" -> "Zoho-Transaction";
            case "tally" -> "Tally";
            case "zoho" -> "Zoho";
            default -> clean(value);
        };
    }

    private double tdsrAmount(Map<String, Object> row, String... keys) {
        return firstAmount(row, keys);
    }

    private String tdsrMonthValue(Map<String, Object> row) {
        String explicit = defaultText(row.get("month_bucket"), row.get("month"));
        if (!explicit.isBlank() && !"all".equalsIgnoreCase(explicit)) {
            return explicit;
        }
        String dateValue = dateKey(first(row, "accounting_date", "transaction_date", "invoice_date"));
        return dateValue.length() >= 7 ? dateValue.substring(0, 7) : "";
    }

    private Object tdsrPick(Map<String, Object> row, String... keys) {
        for (String key : keys) {
            Object value = row.get(key);
            if (value != null && !clean(value).isBlank()) {
                return value;
            }
        }
        Map<String, Object> lookup = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            lookup.put(tdsrToken(entry.getKey()), entry.getValue());
        }
        for (String key : keys) {
            Object value = lookup.get(tdsrToken(key));
            if (value != null && !clean(value).isBlank()) {
                return value;
            }
        }
        return "";
    }

    private String tdsrToken(String key) {
        return clean(key).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "");
    }

    private List<String> tdsrUniqueSorted(List<String> values) {
        Set<String> unique = new LinkedHashSet<>();
        for (String value : values) {
            String text = clean(value);
            if (!text.isBlank()) {
                unique.add(text);
            }
        }
        List<String> result = new ArrayList<>(unique);
        Collections.sort(result);
        return result;
    }

    private record ClientYearScope(String clientId, String financialYear, Set<String> clientYearIds, boolean hasYearFilter) {
    }

    private record ZipCandidate(String name, byte[] content, List<String> candidates) {
    }

    private ZipCandidate readForm26asZip(MultipartFile file, Map<String, String> params) {
        Map<String, byte[]> files = new LinkedHashMap<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(file.getBytes()))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    continue;
                }
                String name = entry.getName();
                if (!name.toLowerCase(Locale.ROOT).matches(".*\\.(txt|html|htm|csv)$")) {
                    continue;
                }
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                zip.transferTo(output);
                files.put(name, output.toByteArray());
            }
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Invalid or corrupted ZIP file"));
        }
        if (files.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "No text/html/pdf file found inside ZIP"));
        }
        List<String> candidates = new ArrayList<>(files.keySet());
        String selected = firstParam(params, "selected_file");
        if (selected.isBlank()) {
            selected = candidates.stream().filter(name -> name.toLowerCase(Locale.ROOT).endsWith(".txt")).findFirst().orElse(candidates.getFirst());
        }
        if (!files.containsKey(selected)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Selected file not found inside ZIP"));
        }
        return new ZipCandidate(selected, files.get(selected), candidates);
    }

    private String decodeBytes(byte[] bytes) {
        return new String(bytes == null ? new byte[0] : bytes, StandardCharsets.UTF_8);
    }

    private Map<String, Object> parseForm26asText(String rawText, Map<String, String> payload) {
        Map<String, List<Map<String, Object>>> rows = parseForm26asRowsFromText(rawText);
        String upper = clean(rawText).toUpperCase(Locale.ROOT);
        Matcher panMatcher = PAN_RE.matcher(upper);
        String pan = clean(firstParam(payload, "pan")).toUpperCase(Locale.ROOT);
        if (pan.isBlank() && panMatcher.find()) {
            pan = panMatcher.group(0);
        }
        String financialYear = normalizeFinancialYear(firstParam(payload, "financial_year", "financialYear"));
        if (financialYear.isBlank()) {
            Matcher fyMatcher = Pattern.compile("(20\\d{2})[-/](\\d{2,4})").matcher(rawText == null ? "" : rawText);
            financialYear = fyMatcher.find() ? normalizeFinancialYear(fyMatcher.group(0)) : "";
        }
        String assessmentYear = normalizeFinancialYear(firstParam(payload, "assessment_year", "assessmentYear"));
        if (assessmentYear.isBlank()) {
            assessmentYear = assessmentYearFromFy(financialYear);
        }
        Map<String, Object> header = map(
                "pan", pan,
                "financial_year", financialYear,
                "assessment_year", assessmentYear,
                "name_of_assessee", firstParam(payload, "entity_name", "entityName"),
                "file_creation_date", "",
                "address", ""
        );
        List<Map<String, Object>> parts = List.of(
                form26asPart(
                        "PART-I",
                        "TDS Details",
                        List.of("deductor_name", "tan", "section_code", "transaction_date", "booking_status", "booking_date", "remarks", "amount_paid_or_credited", "tds_deducted", "tds_deposited"),
                        rows.get("tds"),
                        1
                ),
                form26asPart(
                        "PART-VI",
                        "TCS Details",
                        List.of("collector_name", "tan", "section_code", "transaction_date", "booking_status", "booking_date", "remarks", "amount_paid_or_debited", "tax_collected", "tcs_deposited"),
                        rows.get("tcs"),
                        2
                ),
                form26asPart(
                        "PART-X",
                        "Defaults",
                        List.of("financial_year", "tan", "short_payment", "short_deduction_or_collection", "interest_payment_default", "interest_deduction_collection_default", "late_filing_fee_234e", "interest_220_2", "total_default"),
                        rows.get("defaults"),
                        3
                )
        );
        List<Map<String, Object>> summary = form26asSummary(parts);
        return map("header", header, "parts", parts, "summary", summary, "normalized", rows);
    }

    private Map<String, List<Map<String, Object>>> parseForm26asRowsFromText(String rawText) {
        String text = stripHtmlText(rawText);
        List<String> lines = new ArrayList<>();
        for (String line : text.split("\\R")) {
            if (!line.trim().isBlank()) {
                lines.add(line.trim());
            }
        }
        Map<String, List<Map<String, Object>>> parsed = new LinkedHashMap<>();
        parsed.put("tds", new ArrayList<>());
        parsed.put("tcs", new ArrayList<>());
        parsed.put("defaults", new ArrayList<>());
        if (lines.isEmpty()) {
            return parsed;
        }
        char delimiter = '|';
        for (char candidate : new char[]{'|', ',', '\t', '^'}) {
            boolean found = false;
            for (int index = 0; index < Math.min(10, lines.size()); index++) {
                if (lines.get(index).indexOf(candidate) >= 0) {
                    found = true;
                    break;
                }
            }
            if (found) {
                delimiter = candidate;
                break;
            }
        }
        List<List<String>> matrix = parseDelimitedLines(lines, delimiter);
        if (matrix.isEmpty()) {
            return parsed;
        }
        Set<String> firstTokens = new LinkedHashSet<>();
        for (String cell : matrix.getFirst()) {
            firstTokens.add(form26asHeaderToken(cell));
        }
        boolean hasHeader = !Collections.disjoint(firstTokens, Set.of("tan", "deductor", "deductorname", "nameofdeductor", "collector", "collectorname", "section", "sectioncode"));
        List<String> headers = hasHeader ? matrix.getFirst() : List.of();
        List<List<String>> rows = hasHeader ? matrix.subList(1, matrix.size()) : matrix;
        List<String> headerKeys = new ArrayList<>(headers);
        if (headerKeys.isEmpty()) {
            int max = 0;
            for (List<String> row : rows) {
                max = Math.max(max, row.size());
            }
            for (int index = 0; index < max; index++) {
                headerKeys.add("col" + index);
            }
        }
        String today = LocalDate.now(ZoneOffset.UTC).toString();
        for (int rowIndex = 0; rowIndex < rows.size(); rowIndex++) {
            List<String> cells = rows.get(rowIndex);
            Map<String, Object> data = new LinkedHashMap<>();
            for (int index = 0; index < cells.size(); index++) {
                data.put(index < headerKeys.size() ? headerKeys.get(index) : "col" + index, cells.get(index));
            }
            String rawRow = String.join(String.valueOf(delimiter), cells);
            String section = defaultText(form26asPick(data, cells, 2, "section", "section_code", "sectioncode", "section no"), "194C").toUpperCase(Locale.ROOT);
            String tan = form26asPick(data, cells, 0, "tan", "tan_of_deductor", "deductor_tan", "tan of deductor", "tan_of_collector", "collector_tan").toUpperCase(Locale.ROOT);
            String name = defaultText(form26asPick(data, cells, 1, "deductor", "deductor_name", "deductorname", "name_of_deductor", "collector", "collector_name", "name_of_collector"), "Deductor " + (rowIndex + 1));
            String transactionDate = defaultText(dateKey(form26asPick(data, cells, 3, "transaction_date", "transactiondate", "date", "date of payment")), today);
            String bookingDate = defaultText(dateKey(form26asPick(data, cells, 4, "booking_date", "bookingdate", "date of booking")), transactionDate);
            String remarks = form26asPick(data, cells, 9, "remarks", "status", "booking_status");
            boolean isTcs = firstTokens.stream().anyMatch(Set.of("collector", "collectorname", "nameofcollector", "taxcollected", "tcsdeposited", "amountpaidorcrediteddebited")::contains) || section.startsWith("206");
            boolean isDefault = firstTokens.stream().anyMatch(token -> token.contains("default")) || cells.stream().limit(3).anyMatch(cell -> cell.toLowerCase(Locale.ROOT).contains("default"));
            if (isDefault) {
                parsed.get("defaults").add(map(
                        "financial_year", "",
                        "tan", tan,
                        "short_payment", number(form26asPick(data, cells, 2, "short_payment", "short payment")),
                        "short_deduction_or_collection", number(form26asPick(data, cells, 3, "short_deduction_or_collection", "short deduction", "short collection")),
                        "interest_payment_default", number(form26asPick(data, cells, 4, "interest_payment_default", "interest payment default")),
                        "interest_deduction_collection_default", number(form26asPick(data, cells, 5, "interest_deduction_collection_default", "interest deduction collection default")),
                        "late_filing_fee_234e", number(form26asPick(data, cells, 6, "late_filing_fee_234e", "late filing fee")),
                        "interest_220_2", number(form26asPick(data, cells, 7, "interest_220_2", "interest 220")),
                        "total_default", number(form26asPick(data, cells, 8, "total_default", "total default")),
                        "raw_row", rawRow
                ));
            } else if (isTcs) {
                parsed.get("tcs").add(map(
                        "collector_name", name,
                        "tan", tan,
                        "section_code", section,
                        "transaction_date", transactionDate,
                        "booking_status", remarks,
                        "booking_date", bookingDate,
                        "remarks", remarks,
                        "amount_paid_or_debited", number(form26asPick(data, cells, 5, "amount_paid_or_debited", "amount_paid_debited", "amount", "amount paid/debited")),
                        "tax_collected", number(form26asPick(data, cells, 6, "tax_collected", "tax collected", "tcs", "tax")),
                        "tcs_deposited", number(form26asPick(data, cells, 7, "tcs_deposited", "deposited", "tax deposited")),
                        "raw_row", rawRow
                ));
            } else {
                parsed.get("tds").add(map(
                        "deductor_name", name,
                        "tan", tan,
                        "section_code", section,
                        "transaction_date", transactionDate,
                        "booking_status", remarks,
                        "booking_date", bookingDate,
                        "remarks", remarks,
                        "amount_paid_or_credited", number(form26asPick(data, cells, 5, "amount_paid_or_credited", "amount_paid_credited", "amount", "amount paid/credited")),
                        "tds_deducted", number(form26asPick(data, cells, 6, "tds_deducted", "tax_deducted", "tds", "tax")),
                        "tds_deposited", number(form26asPick(data, cells, 7, "tds_deposited", "deposited", "tax deposited")),
                        "raw_row", rawRow
                ));
            }
        }
        return parsed;
    }

    private List<List<String>> parseDelimitedLines(List<String> lines, char delimiter) {
        List<List<String>> rows = new ArrayList<>();
        for (String line : lines) {
            List<String> row = new ArrayList<>();
            for (String cell : line.split(Pattern.quote(String.valueOf(delimiter)), -1)) {
                row.add(booksText(cell));
            }
            if (row.stream().anyMatch(cell -> !cell.isBlank())) {
                rows.add(row);
            }
        }
        return rows;
    }

    private String stripHtmlText(String rawText) {
        String text = rawText == null ? "" : rawText;
        text = text.replaceAll("(?is)<script.*?</script>|<style.*?</style>", "\n");
        text = text.replaceAll("(?i)<br\\s*/?>|</tr>|</p>|</div>", "\n");
        text = text.replaceAll("(?s)<[^>]+>", " ");
        return text.replaceAll("[ \\t]+", " ");
    }

    private String form26asPick(Map<String, Object> row, List<String> cells, int index, String... headers) {
        Map<String, Object> lookup = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            lookup.put(form26asHeaderToken(entry.getKey()), entry.getValue());
        }
        for (String header : headers) {
            String value = clean(lookup.get(form26asHeaderToken(header)));
            if (!value.isBlank()) {
                return value;
            }
        }
        return index < cells.size() ? clean(cells.get(index)) : "";
    }

    private String form26asHeaderToken(Object value) {
        return booksText(value).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "");
    }

    private Map<String, Object> form26asPart(String partName, String title, List<String> columns, List<Map<String, Object>> rows, int orderNo) {
        return map(
                "part_name", partName,
                "part_title", title,
                "status", rows == null || rows.isEmpty() ? "NO_TRANSACTIONS" : "HAS_DATA",
                "order_no", orderNo,
                "tables", rows == null || rows.isEmpty() ? List.of() : List.of(map("table_name", "Parsed Transactions", "columns", columns, "rows", rows))
        );
    }

    private List<Map<String, Object>> form26asSummary(List<Map<String, Object>> parts) {
        List<Map<String, Object>> summary = new ArrayList<>();
        for (Map<String, Object> part : parts) {
            int recordCount = 0;
            for (Map<String, Object> table : mapList(part.get("tables"))) {
                recordCount += mapList(table.get("rows")).size();
            }
            summary.add(map(
                    "part_name", part.get("part_name"),
                    "part_title", part.get("part_title"),
                    "status", part.get("status"),
                    "table_count", mapList(part.get("tables")).size(),
                    "record_count", recordCount
            ));
        }
        return summary;
    }

    private Map<String, Object> parseTracesText(String rawText) {
        List<String> lines = new ArrayList<>();
        for (String line : (rawText == null ? "" : rawText).split("\\R")) {
            if (!booksText(line).isBlank()) {
                lines.add(line);
            }
        }

        List<Map<String, Object>> batches = new ArrayList<>();
        List<Map<String, Object>> unlinkedDeductees = new ArrayList<>();
        Map<String, Object> fileHeader = null;
        Map<String, Object> currentBatch = null;
        Map<String, Object> currentChallan = null;

        for (int index = 0; index < lines.size(); index++) {
            int lineNo = index + 1;
            List<String> cells = new ArrayList<>();
            for (String cell : lines.get(index).split("\\^", -1)) {
                cells.add(booksText(cell));
            }
            String recordType = cells.isEmpty() ? "" : booksText(cells.getFirst()).toUpperCase(Locale.ROOT);
            if ("FH".equals(recordType)) {
                fileHeader = map(
                        "lineNo", lineNo,
                        "fileVersion", cell(cells, 1),
                        "fileCreationDate", tracesDate(cell(cells, 2)),
                        "raw", new ArrayList<>(cells)
                );
                continue;
            }
            if ("BH".equals(recordType)) {
                currentBatch = map(
                        "lineNo", lineNo,
                        "tan", cell(cells, 1),
                        "name", cell(cells, 2),
                        "address", cell(cells, 3),
                        "challans", new ArrayList<Map<String, Object>>()
                );
                batches.add(currentBatch);
                currentChallan = null;
                continue;
            }
            if ("CD".equals(recordType)) {
                Map<String, Object> challan = map(
                        "lineNo", lineNo,
                        "challanNumber", cell(cells, 1),
                        "bsrCode", cell(cells, 2),
                        "challanDate", tracesDate(cell(cells, 3)),
                        "totalAmount", number(cell(cells, 4)),
                        "totalTds", number(cell(cells, 5)),
                        "deductees", new ArrayList<Map<String, Object>>()
                );
                if (currentBatch == null) {
                    currentBatch = map(
                            "lineNo", lineNo,
                            "tan", "",
                            "name", "",
                            "address", "",
                            "challans", new ArrayList<Map<String, Object>>()
                    );
                    batches.add(currentBatch);
                }
                mapListRef(currentBatch, "challans").add(challan);
                currentChallan = challan;
                continue;
            }
            if ("DD".equals(recordType)) {
                Map<String, Object> deductee = map(
                        "lineNo", lineNo,
                        "serialNo", cell(cells, 1),
                        "name", cell(cells, 2),
                        "pan", cell(cells, 3),
                        "sectionCode", cell(cells, 4),
                        "transactionDate", tracesDate(cell(cells, 5)),
                        "amountPaid", number(cell(cells, 6)),
                        "tdsDeducted", number(cell(cells, 7)),
                        "tdsDeposited", number(cell(cells, 8))
                );
                if (currentChallan == null) {
                    unlinkedDeductees.add(deductee);
                } else {
                    mapListRef(currentChallan, "deductees").add(deductee);
                }
            }
        }

        List<Map<String, Object>> exportRows = new ArrayList<>();
        int challanCount = 0;
        int deducteeCount = 0;
        double totalTax = 0.0;
        for (Map<String, Object> batch : batches) {
            for (Map<String, Object> challan : mapList(batch.get("challans"))) {
                challanCount += 1;
                totalTax += number(challan.get("totalTds"));
                List<Map<String, Object>> deductees = mapList(challan.get("deductees"));
                if (deductees.isEmpty()) {
                    exportRows.add(tracesExportRow(batch, challan, null));
                    continue;
                }
                for (Map<String, Object> deductee : deductees) {
                    deducteeCount += 1;
                    exportRows.add(tracesExportRow(batch, challan, deductee));
                }
            }
        }

        return map(
                "fileHeader", fileHeader,
                "batches", batches,
                "unlinkedDeductees", unlinkedDeductees,
                "summary", map(
                        "challanCount", challanCount,
                        "deducteeCount", deducteeCount,
                        "totalTax", totalTax,
                        "unlinkedDeductees", unlinkedDeductees.size()
                ),
                "exportRows", exportRows
        );
    }

    private Map<String, Object> tracesExportRow(Map<String, Object> batch, Map<String, Object> challan, Map<String, Object> deductee) {
        return map(
                "batch_tan", batch.get("tan"),
                "batch_name", batch.get("name"),
                "challan_number", challan.get("challanNumber"),
                "challan_bsr_code", challan.get("bsrCode"),
                "challan_date", challan.get("challanDate"),
                "challan_total_amount", challan.get("totalAmount"),
                "challan_total_tds", challan.get("totalTds"),
                "deductee_name", deductee == null ? "" : deductee.get("name"),
                "deductee_pan", deductee == null ? "" : deductee.get("pan"),
                "section_code", deductee == null ? "" : deductee.get("sectionCode"),
                "transaction_date", deductee == null ? "" : deductee.get("transactionDate"),
                "amount_paid", deductee == null ? 0 : deductee.get("amountPaid"),
                "tds_deducted", deductee == null ? 0 : deductee.get("tdsDeducted"),
                "tds_deposited", deductee == null ? 0 : deductee.get("tdsDeposited")
        );
    }

    private FileResponse tracesExportResponse(Map<String, Object> parsed, String filename) {
        List<String> columns = List.of(
                "batch_tan",
                "batch_name",
                "challan_number",
                "challan_bsr_code",
                "challan_date",
                "challan_total_amount",
                "challan_total_tds",
                "deductee_name",
                "deductee_pan",
                "section_code",
                "transaction_date",
                "amount_paid",
                "tds_deducted",
                "tds_deposited"
        );
        List<String> csvRows = new ArrayList<>();
        csvRows.add(String.join(",", columns));
        for (Map<String, Object> row : mapList(parsed.get("exportRows"))) {
            List<Object> values = new ArrayList<>();
            for (String column : columns) {
                values.add(row.get(column));
            }
            csvRows.add(csvLine(values));
        }
        return new FileResponse(
                String.join("\n", csvRows).getBytes(StandardCharsets.UTF_8),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                tracesBaseName(filename) + ".xlsx"
        );
    }

    private String tracesBaseName(String filename) {
        String baseName = clean(filename);
        if (baseName.isBlank()) {
            return "traces";
        }
        baseName = baseName.replaceAll("\\.[^.]+$", "");
        return baseName.isBlank() ? "traces" : baseName;
    }

    private String tracesDate(Object value) {
        String text = booksText(value);
        String digits = text.replaceAll("\\D", "");
        if (digits.matches("^\\d{8}$")) {
            return digits.substring(4, 8) + "-" + digits.substring(2, 4) + "-" + digits.substring(0, 2);
        }
        return text;
    }

    private String cell(List<String> cells, int index) {
        return index < cells.size() ? booksText(cells.get(index)) : "";
    }

    private Map<String, String> reconHubScope(Map<?, ?> input) {
        return Map.of(
                "entityId", firstInput(input, "entity_id", "entityId", "client_id", "clientId"),
                "clientYearId", firstInput(input, "client_year_id", "clientYearId"),
                "financialYear", normalizeFinancialYear(firstInput(input, "financial_year", "financialYear"))
        );
    }

    private boolean matchesReconHubScope(Map<String, Object> row, Map<String, String> scope) {
        if (!scope.get("entityId").isBlank() && !clean(first(row, "entity_id", "entityId")).equals(scope.get("entityId"))) {
            return false;
        }
        if (!scope.get("clientYearId").isBlank() && !clean(first(row, "client_year_id", "clientYearId")).equals(scope.get("clientYearId"))) {
            return false;
        }
        return scope.get("financialYear").isBlank()
                || normalizeFinancialYear(first(row, "financial_year", "financialYear")).equals(scope.get("financialYear"));
    }

    private Map<String, Object> latestReconHubSnapshot(Map<String, List<Map<String, Object>>> state, Map<String, String> scope) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("reconHubSavedSnapshots")) {
            if (matchesReconHubScope(row, scope)) {
                rows.add(new LinkedHashMap<>(row));
            }
        }
        rows.sort(Comparator.comparing((Map<String, Object> row) -> defaultText(row.get("saved_at"), defaultText(row.get("updatedAt"), row.get("createdAt")))).reversed());
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private Map<String, String> taxbridgeScope(Map<String, List<Map<String, Object>>> state, Map<?, ?> input) {
        String requestedYearId = firstInput(input, "client_year_id", "clientYearId");
        Map<String, Object> selectedYear = findById(state.get("clientYears"), requestedYearId);
        String requestedEntityId = firstNonBlank(
                firstInput(input, "entity_id", "entityId", "client_id", "clientId"),
                selectedYear == null ? "" : clean(first(selectedYear, "clientId", "client_id"))
        );
        Map<String, Object> selectedClient = taxbridgeFindClient(
                state,
                requestedEntityId,
                firstInput(input, "pan", "entity_pan", "entityPan")
        );
        String externalEntityId = selectedClient == null ? "" : clean(first(selectedClient, "externalEntityId", "external_entity_id"));
        String entityId = firstNonBlank(externalEntityId, requestedEntityId);
        String clientId = firstNonBlank(
                firstInput(input, "client_id", "clientId"),
                selectedYear == null ? "" : clean(first(selectedYear, "clientId", "client_id")),
                selectedClient == null ? "" : clean(selectedClient.get("id")),
                entityId
        );
        String clientYearId = firstNonBlank(requestedYearId, selectedYear == null ? "" : clean(selectedYear.get("id")));
        String financialYear = normalizeFinancialYear(firstNonBlank(
                firstInput(input, "financial_year", "financialYear"),
                selectedYear == null ? "" : clean(first(selectedYear, "financialYear", "financial_year"))
        ));
        String assessmentYear = firstNonBlank(firstInput(input, "assessment_year", "assessmentYear"), assessmentYearFromFy(financialYear));
        String booksSource = normalizeBooksSource(firstNonBlank(firstInput(input, "books_source", "booksSource"), "edox_connector"));
        return Map.of(
                "entityId", entityId,
                "clientId", clientId,
                "clientYearId", clientYearId,
                "financialYear", financialYear,
                "assessmentYear", assessmentYear,
                "booksSource", booksSource
        );
    }

    private Map<String, Object> taxbridgeFindClient(Map<String, List<Map<String, Object>>> state, String... values) {
        Set<String> candidates = new LinkedHashSet<>();
        Set<String> panCandidates = new LinkedHashSet<>();
        for (String value : values) {
            String cleaned = clean(value);
            if (!cleaned.isBlank()) {
                candidates.add(cleaned);
            }
            String pan = profilePan(cleaned);
            if (!pan.isBlank()) {
                panCandidates.add(pan);
            }
        }
        if (candidates.isEmpty() && panCandidates.isEmpty()) {
            return null;
        }
        for (Map<String, Object> row : state.get("clients")) {
            if (candidates.contains(clean(row.get("id"))) || candidates.contains(clean(first(row, "externalEntityId", "external_entity_id")))) {
                return row;
            }
            String pan = profilePan(defaultText(row.get("pan"), row.get("entity_pan")));
            if (!pan.isBlank() && panCandidates.contains(pan)) {
                return row;
            }
        }
        return null;
    }

    private boolean taxbridgeMappingMatchesScope(Map<String, Object> row, Map<String, String> scope) {
        String rowEntity = clean(first(row, "entity_id", "entityId", "client_id", "clientId"));
        String rowClient = clean(first(row, "client_id", "clientId"));
        if (!scope.get("entityId").isBlank() && !Set.of(scope.get("entityId"), scope.get("clientId")).contains(rowEntity)) {
            return false;
        }
        if (!scope.get("clientId").isBlank() && !rowClient.isBlank() && !rowClient.equals(scope.get("clientId")) && !rowClient.equals(scope.get("entityId"))) {
            return false;
        }
        String rowClientYear = clean(first(row, "client_year_id", "clientYearId"));
        if (!scope.get("clientYearId").isBlank() && !rowClientYear.isBlank() && !rowClientYear.equals(scope.get("clientYearId"))) {
            return false;
        }
        String rowFinancialYear = normalizeFinancialYear(first(row, "financial_year", "financialYear"));
        if (!scope.get("financialYear").isBlank() && !rowFinancialYear.isBlank() && !rowFinancialYear.equals(scope.get("financialYear"))) {
            return false;
        }
        String rowSource = normalizeBooksSource(defaultText(row.get("books_source"), row.get("booksSource")));
        return scope.get("booksSource").isBlank() || rowSource.isBlank() || rowSource.equals(scope.get("booksSource"));
    }

    private List<Map<String, Object>> taxbridgeMappings(Map<String, List<Map<String, Object>>> state, Map<String, String> scope) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("taxBridgeMappings")) {
            if (taxbridgeMappingMatchesScope(row, scope)) {
                rows.add(new LinkedHashMap<>(row));
            }
        }
        rows.sort(Comparator.comparing((Map<String, Object> row) -> defaultText(row.get("updatedAt"), row.get("createdAt"))).reversed());
        return rows;
    }

    private List<Map<String, Object>> reconciliationRuns(Map<String, List<Map<String, Object>>> state, String clientId, String clientYearId) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("reconciliationRuns")) {
            if (!clean(clientId).isBlank() && !clean(first(row, "clientId", "client_id")).equals(clean(clientId))) {
                continue;
            }
            if (!clean(clientYearId).isBlank() && !clean(first(row, "clientYearId", "client_year_id")).equals(clean(clientYearId))) {
                continue;
            }
            rows.add(new LinkedHashMap<>(row));
        }
        rows.sort(Comparator.comparing((Map<String, Object> row) -> defaultText(row.get("startedAt"), defaultText(row.get("createdAt"), row.get("updatedAt")))).reversed());
        return rows;
    }

    private List<Map<String, Object>> runMatches(Map<String, List<Map<String, Object>>> state, String runId) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("matchResults")) {
            if (clean(row.get("runId")).equals(clean(runId))) {
                rows.add(new LinkedHashMap<>(row));
            }
        }
        return rows;
    }

    private List<Map<String, Object>> runMismatches(Map<String, List<Map<String, Object>>> state, String runId) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("mismatches")) {
            if (clean(row.get("runId")).equals(clean(runId))) {
                rows.add(new LinkedHashMap<>(row));
            }
        }
        return rows;
    }

    private Map<String, Object> impactSummary(Map<String, List<Map<String, Object>>> state, String runId) {
        for (Map<String, Object> row : state.get("reconciliationImpactSummaries")) {
            if (clean(first(row, "runId", "reconciliationRunId")).equals(clean(runId))) {
                return new LinkedHashMap<>(row);
            }
        }
        return Map.of();
    }

    private Map<String, Object> reconciliationMetrics(Map<String, List<Map<String, Object>>> state, String runId) {
        Map<String, Object> run = findById(state.get("reconciliationRuns"), runId);
        if (run == null) {
            return null;
        }
        List<Map<String, Object>> matches = runMatches(state, runId);
        List<Map<String, Object>> mismatches = runMismatches(state, runId);
        Map<String, Object> impact = impactSummary(state, runId);
        int matchedCount = 0;
        int partialCount = 0;
        for (Map<String, Object> row : matches) {
            String status = defaultText(row.get("status"), "Matched").toLowerCase(Locale.ROOT);
            if (Set.of("matched", "confirmed", "auto matched").contains(status)) {
                matchedCount += 1;
            }
            String typeText = (clean(row.get("matchType")) + " " + clean(row.get("matchingType")) + " " + clean(row.get("status"))).toLowerCase(Locale.ROOT);
            if (typeText.contains("partial")) {
                partialCount += 1;
            }
        }
        int needsReviewCount = 0;
        for (Map<String, Object> row : combinedRows(matches, mismatches)) {
            String status = defaultText(row.get("workflowStatus"), row.get("status")).toLowerCase(Locale.ROOT);
            if (Set.of("needs review", "in review", "review required").contains(status)) {
                needsReviewCount += 1;
            }
        }
        int missingBooksCount = 0;
        int missing26asCount = 0;
        int duplicateCount = 0;
        for (Map<String, Object> row : mismatches) {
            String type = gapType(row).toLowerCase(Locale.ROOT);
            if (type.contains("book")) {
                missingBooksCount += 1;
            }
            if (type.contains("26") || type.contains("form") || type.contains("as")) {
                missing26asCount += 1;
            }
            if (type.contains("duplicate")) {
                duplicateCount += 1;
            }
        }
        int groupedMatchCount = 0;
        for (Map<String, Object> row : matches) {
            if ((clean(row.get("matchType")) + " " + clean(row.get("matchingType"))).toLowerCase(Locale.ROOT).contains("group")) {
                groupedMatchCount += 1;
            }
        }
        double totalMismatchValue = 0.0;
        for (Map<String, Object> row : mismatches) {
            totalMismatchValue += gapFinancialImpact(row);
        }
        int total26Rows = (int) number(firstNonZero(run.get("total26Rows"), run.get("total26ASRows"), run.get("total_26as_rows")));
        if (total26Rows == 0) {
            total26Rows = matches.size() + missingBooksCount;
        }
        int totalBooksRows = (int) number(firstNonZero(run.get("totalBooksRows"), run.get("total_books_rows")));
        if (totalBooksRows == 0) {
            totalBooksRows = matches.size() + missing26asCount;
        }
        int denominator = Math.max(Math.max(total26Rows, totalBooksRows), Math.max(matches.size() + mismatches.size(), 1));
        double matchPercentage = number(firstNonZero(run.get("matchPercentage"), run.get("match_percentage")));
        if (matchPercentage == 0.0) {
            matchPercentage = round2((matchedCount / (double) denominator) * 100);
        }
        Map<String, Double> taxTotals = reconciliationTaxTotals(matches, mismatches, impact);
        double riskScore = number(firstNonZero(impact.get("clientRiskScore"), run.get("riskScore"), run.get("risk_score")));
        if (riskScore == 0.0 && !mismatches.isEmpty()) {
            int highCount = 0;
            for (Map<String, Object> row : mismatches) {
                if ("high".equals(clean(row.get("riskLevel")).toLowerCase(Locale.ROOT))) {
                    highCount += 1;
                }
            }
            riskScore = Math.min(100, highCount * 20 + mismatches.size() * 5);
        }
        return map(
                "run", run,
                "total26Rows", total26Rows,
                "totalBooksRows", totalBooksRows,
                "matchedCount", matchedCount,
                "partialCount", partialCount,
                "needsReviewCount", needsReviewCount,
                "missingBooksCount", missingBooksCount,
                "missing26ASCount", missing26asCount,
                "duplicateCount", duplicateCount,
                "groupedMatchCount", groupedMatchCount,
                "totalMismatchValue", round2(totalMismatchValue),
                "total26ASTDS", taxTotals.get("total26AS"),
                "totalBooksTDS", taxTotals.get("totalBooks"),
                "matchPercentage", matchPercentage,
                "reconciliationImpact", impact,
                "riskScore", riskScore,
                "riskLevel", defaultText(impact.get("riskLevel"), defaultText(run.get("riskLevel"), riskLevelFromScore(riskScore)))
        );
    }

    private Map<String, Double> reconciliationTaxTotals(List<Map<String, Object>> matches, List<Map<String, Object>> mismatches, Map<String, Object> impact) {
        double impact26as = number(firstNonZero(impact.get("total26AS"), impact.get("total26as"), impact.get("total26ASTDS")));
        double impactBooks = number(firstNonZero(impact.get("totalBooks"), impact.get("totalBooksTDS")));
        if (impact26as != 0.0 || impactBooks != 0.0) {
            return Map.of("total26AS", round2(impact26as), "totalBooks", round2(impactBooks));
        }
        double total26as = 0.0;
        for (Map<String, Object> row : combinedRows(matches, mismatches)) {
            total26as += firstAmount(row, "row26Tds", "row26ASTds", "tdsDelta", "tdsAmount", "tds_amount");
        }
        double totalBooks = 0.0;
        for (Map<String, Object> row : matches) {
            totalBooks += firstAmount(row, "rowBooksTds", "booksTds", "booksAmount", "tdsAmount", "tds_amount");
        }
        return Map.of("total26AS", round2(total26as), "totalBooks", round2(totalBooks));
    }

    private List<Map<String, Object>> combinedRows(List<Map<String, Object>> firstRows, List<Map<String, Object>> secondRows) {
        List<Map<String, Object>> rows = new ArrayList<>(firstRows);
        rows.addAll(secondRows);
        return rows;
    }

    private String gapType(Map<String, Object> row) {
        return clean(first(row, "type", "gapType"));
    }

    private double gapFinancialImpact(Map<String, Object> row) {
        return firstAmount(row, "financialImpact", "tdsImpact", "tdsDelta", "row26Tds", "amount");
    }

    private List<Map<String, Object>> gapResponseRows(Map<String, List<Map<String, Object>>> state, Map<?, ?> query) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : state.get("mismatches")) {
            rows.add(new LinkedHashMap<>(row));
        }
        String runId = firstInput(query, "runId");
        if (!runId.isBlank()) {
            rows.removeIf(row -> !clean(row.get("runId")).equals(runId));
        }
        String risk = firstInput(query, "risk");
        if (!risk.isBlank()) {
            rows.removeIf(row -> !clean(row.get("riskLevel")).equals(risk));
        }
        String gapType = firstInput(query, "type", "gapType");
        if (!gapType.isBlank()) {
            rows.removeIf(row -> !gapType(row).equals(gapType));
        }
        String status = firstInput(query, "status");
        if (!status.isBlank()) {
            rows.removeIf(row -> !defaultText(row.get("workflowStatus"), row.get("status")).equals(status));
        }
        String owner = firstInput(query, "owner");
        if (!owner.isBlank()) {
            rows.removeIf(row -> !contains(row.get("assignedTo"), owner));
        }
        String priority = firstInput(query, "priority");
        if (!priority.isBlank()) {
            rows.removeIf(row -> !clean(row.get("priority")).equals(priority));
        }
        String section = firstInput(query, "section");
        if (!section.isBlank()) {
            rows.removeIf(row -> !contains(row.get("sectionGroup"), section));
        }
        String deductor = firstInput(query, "deductor");
        if (!deductor.isBlank()) {
            rows.removeIf(row -> !contains(row.get("deductorGroup"), deductor));
        }
        if (!firstInput(query, "minImpact").isBlank()) {
            rows.removeIf(row -> gapFinancialImpact(row) < number(firstInput(query, "minImpact")));
        }
        if (!firstInput(query, "maxImpact").isBlank()) {
            rows.removeIf(row -> gapFinancialImpact(row) > number(firstInput(query, "maxImpact")));
        }
        return rows;
    }

    private Map<String, Object> updateGap(Authentication authentication, String gapId, Map<String, Object> payload, String action, String auditAction) {
        Map<String, Object> input = payloadOrEmpty(payload);
        Map<String, List<Map<String, Object>>> state = loadState();
        Map<String, Object> gap = findById(state.get("mismatches"), gapId);
        if (gap == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Mismatch not found");
        }
        Map<String, Object> before = new LinkedHashMap<>(gap);
        applyGapAction(gap, action, input, actorId(authentication));
        pushAudit(
                state,
                actorId(authentication),
                auditAction,
                "Mismatch",
                clean(gap.get("id")),
                before,
                gap,
                map("reconciliationRunId", gap.get("runId"))
        );
        saveState(state);
        return gap;
    }

    private void applyGapAction(Map<String, Object> gap, String action, Map<String, Object> payload, String actor) {
        String timestamp = nowIso();
        if ("review".equals(action)) {
            gap.put("workflowStatus", "In Review");
            gap.put("status", "In Review");
            gap.put("reviewed", true);
            List<Object> comments = new ArrayList<>(objectList(gap.get("reviewerComments")));
            comments.add(defaultText(payload.get("comment"), "Marked as In Review"));
            gap.put("reviewerComments", comments);
        } else if ("ignore".equals(action)) {
            gap.put("ignored", true);
            gap.put("ignoreReason", defaultText(payload.get("reason"), gap.get("ignoreReason")));
            gap.put("workflowStatus", "Ignored");
            gap.put("status", "Ignored");
        } else if ("resolve".equals(action)) {
            gap.put("workflowStatus", "Resolved");
            gap.put("status", "Resolved");
            gap.put("resolutionReason", defaultText(payload.get("reason"), gap.get("resolutionReason")));
            gap.put("reviewed", true);
        } else if ("assign".equals(action)) {
            gap.put("assignedTo", payload.get("assignedTo"));
        }
        gap.put("reviewedBy", actor);
        gap.put("reviewedAt", timestamp);
        gap.put("updatedAt", timestamp);
    }

    private FileResponse gapsCsvResponse(List<Map<String, Object>> rows) {
        List<String> csvRows = new ArrayList<>();
        csvRows.add("Gap ID,Type,Risk,Status,Owner,Financial Impact,TDS Impact,Description,Suggested Action");
        for (Map<String, Object> row : rows) {
            csvRows.add(csvLine(List.of(
                    row.get("id"),
                    first(row, "type", "gapType"),
                    row.get("riskLevel"),
                    defaultText(row.get("workflowStatus"), row.get("status")),
                    row.get("assignedTo"),
                    row.get("financialImpact"),
                    first(row, "tdsImpact", "tdsDelta"),
                    row.get("description"),
                    row.get("suggestedAction")
            )));
        }
        return new FileResponse(
                String.join("\n", csvRows).getBytes(StandardCharsets.UTF_8),
                "text/csv; charset=utf-8",
                "gaps_export.csv"
        );
    }

    private String riskLevelFromScore(double score) {
        if (score >= 70) {
            return "High";
        }
        if (score >= 30) {
            return "Medium";
        }
        return "Low";
    }

    private Map<String, Object> zeroReconciliationDashboard() {
        return map(
                "total26Rows", 0,
                "totalBooksRows", 0,
                "matchedCount", 0,
                "partialCount", 0,
                "needsReviewCount", 0,
                "missingBooksCount", 0,
                "missing26ASCount", 0,
                "duplicateCount", 0,
                "groupedMatchCount", 0,
                "totalMismatchValue", 0,
                "total26ASTDS", 0,
                "totalBooksTDS", 0,
                "claimableTDS", 0,
                "blockedTDS", 0,
                "matchPercentage", 0,
                "riskScore", 0,
                "riskLevel", "Low"
        );
    }

    private Map<String, List<Map<String, Object>>> runSimpleReconciliation(Map<String, List<Map<String, Object>>> state, Map<String, String> scope, String runId, double tolerance) {
        Map<String, Object> workspace = taxbridgeWorkspace(state, scope, Map.of());
        List<Map<String, Object>> booksRows = mapList(workspace.get("booksRows"));
        List<Map<String, Object>> remainingDock = new ArrayList<>(mapList(workspace.get("dataDockRows")));
        List<Map<String, Object>> matches = new ArrayList<>();
        List<Map<String, Object>> mismatches = new ArrayList<>();
        for (Map<String, Object> book : booksRows) {
            List<Map<String, Object>> candidates = new ArrayList<>();
            for (Map<String, Object> dock : remainingDock) {
                if (clean(dock.get("tan")).equalsIgnoreCase(clean(book.get("tan"))) && clean(dock.get("section")).equalsIgnoreCase(clean(book.get("section")))) {
                    candidates.add(dock);
                }
            }
            candidates.sort(Comparator.comparingDouble(dock -> Math.abs(number(dock.get("tdsAmount")) - number(book.get("tdsAmount")))));
            Map<String, Object> best = candidates.isEmpty() ? null : candidates.getFirst();
            if (best != null && Math.abs(number(best.get("tdsAmount")) - number(book.get("tdsAmount"))) <= tolerance) {
                String dockId = clean(best.get("id"));
                remainingDock.removeIf(dock -> clean(dock.get("id")).equals(dockId));
                Map<String, Boolean> indicators = taxbridgeIndicators(List.of(book), List.of(best));
                int confidence = taxbridgeConfidence(indicators, List.of(book), List.of(best));
                matches.add(createEntity(map(
                        "runId", runId,
                        "rowBooksId", book.get("id"),
                        "row26ASId", best.get("id"),
                        "rowBooksTds", book.get("tdsAmount"),
                        "row26Tds", best.get("tdsAmount"),
                        "matchType", "Auto",
                        "matchingType", "Auto match",
                        "status", "Matched",
                        "confidence", confidence,
                        "finalScore", confidence,
                        "explanation", "Matched by TAN, section, and TDS amount tolerance",
                        "matchReasonCodes", List.of("TAN_SECTION_TDS_MATCH"),
                        "trace", "Native platform reconciliation"
                )));
            } else {
                mismatches.add(createEntity(map(
                        "runId", runId,
                        "type", "Missing 26AS",
                        "gapType", "Missing 26AS",
                        "riskLevel", "Medium",
                        "workflowStatus", "Needs Review",
                        "status", "Needs Review",
                        "sectionGroup", book.get("section"),
                        "deductorGroup", book.get("partyName"),
                        "financialImpact", book.get("tdsAmount"),
                        "tdsImpact", book.get("tdsAmount"),
                        "rowBooksId", book.get("id"),
                        "rowBooksTds", book.get("tdsAmount"),
                        "description", "Books TDS row was not matched with a 26AS row",
                        "suggestedAction", "Review 26AS data or mark as timing difference"
                )));
            }
        }
        for (Map<String, Object> dock : remainingDock) {
            mismatches.add(createEntity(map(
                    "runId", runId,
                    "type", "Missing Books",
                    "gapType", "Missing Books",
                    "riskLevel", "Medium",
                    "workflowStatus", "Needs Review",
                    "status", "Needs Review",
                    "sectionGroup", dock.get("section"),
                    "deductorGroup", dock.get("deductorName"),
                    "financialImpact", dock.get("tdsAmount"),
                    "tdsImpact", dock.get("tdsAmount"),
                    "row26ASId", dock.get("id"),
                    "row26Tds", dock.get("tdsAmount"),
                    "description", "26AS row was not matched with a Books row",
                    "suggestedAction", "Review books entry or claim treatment"
            )));
        }
        return Map.of("matches", matches, "mismatches", mismatches);
    }

    private String taxbridgeAction(Object value) {
        String action = defaultText(value, "connect").toLowerCase(Locale.ROOT).replaceAll("[\\s-]+", "_");
        return TAXBRIDGE_ACTIONS.contains(action) ? action : "connect";
    }

    private List<String> taxbridgeIdList(Object value) {
        List<String> result = new ArrayList<>();
        if (value instanceof List<?> list) {
            for (Object item : list) {
                String id = clean(item);
                if (!id.isBlank()) {
                    result.add(id);
                }
            }
            return result;
        }
        if (value instanceof String string && !string.isBlank()) {
            for (String item : string.split(",")) {
                String id = clean(item);
                if (!id.isBlank()) {
                    result.add(id);
                }
            }
        }
        return result;
    }

    private String taxbridgeMappingType(int bookCount, int dockCount) {
        if (bookCount > 1 && dockCount > 1) {
            return "Many-to-many";
        }
        if (bookCount > 1) {
            return "Many-to-one";
        }
        if (dockCount > 1) {
            return "One-to-many";
        }
        return "One-to-one";
    }

    private String taxbridgeStatusForAction(String action) {
        if ("review".equals(action)) {
            return "Review Required";
        }
        if ("ignore".equals(action)) {
            return "Ignored";
        }
        if ("split_connect".equals(action)) {
            return "Partial";
        }
        return "Connected";
    }

    private Map<String, Boolean> zeroTaxbridgeIndicators() {
        return Map.of(
                "amountMatch", false,
                "taxableAmountMatch", false,
                "tdsAmountMatch", false,
                "sectionMatch", false,
                "tanMatch", false,
                "dateMatch", false
        );
    }

    private List<Map<String, Object>> taxbridgeAllocations(Object allocations, List<Map<String, Object>> selectedDock) {
        if (!(allocations instanceof List<?> list)) {
            return new ArrayList<>();
        }
        Set<String> dockIds = new LinkedHashSet<>();
        for (Map<String, Object> row : selectedDock) {
            dockIds.add(clean(row.get("id")));
        }
        List<Map<String, Object>> normalized = new ArrayList<>();
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> rawMap)) {
                continue;
            }
            Map<String, Object> row = new LinkedHashMap<>();
            rawMap.forEach((key, rowValue) -> row.put(String.valueOf(key), rowValue));
            String dockId = clean(first(row, "data_dock_id", "dataDockId", "id"));
            if (!dockIds.contains(dockId)) {
                continue;
            }
            normalized.add(map(
                    "data_dock_id", dockId,
                    "amount", round2(number(row.get("amount"))),
                    "notes", clean(row.get("notes"))
            ));
        }
        return normalized;
    }

    private Map<String, Map<String, Map<String, String>>> taxbridgeStatusMaps(List<Map<String, Object>> mappings) {
        Map<String, Map<String, String>> books = new LinkedHashMap<>();
        Map<String, Map<String, String>> dock = new LinkedHashMap<>();
        for (Map<String, Object> mapping : mappings) {
            Map<String, String> state = Map.of(
                    "status", clean(mapping.get("status")),
                    "action", clean(mapping.get("action")),
                    "mapping_id", clean(mapping.get("id")),
                    "mappedAt", defaultText(mapping.get("updatedAt"), mapping.get("createdAt"))
            );
            for (String id : stringList(mapping.get("books_ids"))) {
                if (!id.isBlank()) {
                    books.putIfAbsent(id, state);
                }
            }
            for (String id : stringList(mapping.get("data_dock_ids"))) {
                if (!id.isBlank()) {
                    dock.putIfAbsent(id, state);
                }
            }
        }
        return Map.of("books", books, "dock", dock);
    }

    private Map<String, Object> taxbridgeWorkspace(Map<String, List<Map<String, Object>>> state, Map<String, String> scope, Map<String, Object> period) {
        Map<String, List<Map<String, Object>>> sourceRows = taxbridgeSourceRows(state, scope, period);
        List<Map<String, Object>> mappings = taxbridgeMappings(state, scope);
        Map<String, Map<String, Map<String, String>>> statusMaps = taxbridgeStatusMaps(mappings);
        List<Map<String, Object>> booksRows = new ArrayList<>();
        for (Map<String, Object> row : sourceRows.get("booksRows")) {
            Map<String, Object> decorated = new LinkedHashMap<>(row);
            Map<String, String> status = statusMaps.get("books").get(clean(row.get("id")));
            decorated.put("status", taxbridgeBookStatus(status));
            decorated.put("mappingId", status == null ? null : status.get("mapping_id"));
            booksRows.add(decorated);
        }
        List<Map<String, Object>> dockRows = new ArrayList<>();
        for (Map<String, Object> row : sourceRows.get("dataDockRows")) {
            Map<String, Object> decorated = new LinkedHashMap<>(row);
            Map<String, String> status = statusMaps.get("dock").get(clean(row.get("id")));
            decorated.put("status", taxbridgeDockStatus(status));
            decorated.put("mappingId", status == null ? null : status.get("mapping_id"));
            dockRows.add(decorated);
        }
        return map(
                "booksRows", booksRows,
                "dataDockRows", dockRows,
                "mappings", mappings,
                "suggestions", taxbridgeSuggestions(booksRows, dockRows, mappings),
                "dashboard", taxbridgeDashboard(booksRows, dockRows, mappings)
        );
    }

    private Map<String, List<Map<String, Object>>> taxbridgeSourceRows(Map<String, List<Map<String, Object>>> state, Map<String, String> scope, Map<String, Object> period) {
        ClientYearScope backendScope = resolveClientYearScope(state, scope.get("clientId"), scope.get("clientYearId"), scope.get("financialYear"));
        String entityId = scope.get("entityId");
        List<Map<String, Object>> booksRows = new ArrayList<>();
        for (Map<String, Object> row : state.get("booksDataEntries")) {
            if (!matchesBooksScope(row, backendScope, entityId)) {
                continue;
            }
            String rowSource = normalizeBooksSource(defaultText(first(row, "books_source", "data_source"), row.get("source")));
            if (!scope.get("booksSource").isBlank() && !rowSource.isBlank() && !rowSource.equals(scope.get("booksSource"))) {
                continue;
            }
            Map<String, Object> taxbridgeRow = taxbridgeBookRow(row, scope);
            if (number(taxbridgeRow.get("tdsAmount")) > 0 && taxbridgeDateInPeriod(clean(taxbridgeRow.get("date")), period)) {
                booksRows.add(taxbridgeRow);
            }
        }
        List<Map<String, Object>> dockRows = new ArrayList<>();
        for (Map<String, Object> row : state.get("form26ASData")) {
            if (matchesForm26asScope(row, backendScope, entityId, "")) {
                Map<String, Object> taxbridgeRow = taxbridgeDockRow(row, scope, "PART-I");
                if (number(taxbridgeRow.get("tdsAmount")) > 0 && taxbridgeDateInPeriod(clean(taxbridgeRow.get("transactionDate")), period)) {
                    dockRows.add(taxbridgeRow);
                }
            }
        }
        for (Map<String, Object> row : state.get("form26ASTCSData")) {
            if (matchesForm26asScope(row, backendScope, entityId, "")) {
                Map<String, Object> taxbridgeRow = taxbridgeDockRow(row, scope, "PART-VI");
                if (number(taxbridgeRow.get("tdsAmount")) > 0 && taxbridgeDateInPeriod(clean(taxbridgeRow.get("transactionDate")), period)) {
                    dockRows.add(taxbridgeRow);
                }
            }
        }
        return Map.of("booksRows", booksRows, "dataDockRows", dockRows);
    }

    private Map<String, Object> taxbridgeBookRow(Map<String, Object> row, Map<String, String> scope) {
        String dateValue = dateKey(first(row, "accounting_date", "transaction_date", "invoice_date", "date"));
        double tdsAmount = firstAmount(row, "tds_receivable_amount", "tds_accounted", "tds_tcs_accounted", "tdsDeducted", "tds_amount");
        double grossAmount = firstAmount(row, "taxable_value", "taxableAmount", "total_invoice_amount", "amount_paid_or_credited", "grossAmount");
        String fallbackId = clean(row.get("party_tan")) + "-" + dateValue + "-" + tdsAmount;
        return map(
                "id", defaultText(first(row, "id", "record_key", "receivable_record_key"), fallbackId),
                "source_id", clean(row.get("id")),
                "date", dateValue,
                "partyName", defaultText(first(row, "party_name", "deductorName", "deductor_name"), "-"),
                "tan", clean(first(row, "party_tan", "tan")).toUpperCase(Locale.ROOT),
                "pan", clean(first(row, "party_pan", "pan")).toUpperCase(Locale.ROOT),
                "section", defaultText(first(row, "section", "section_code"), "-").toUpperCase(Locale.ROOT),
                "grossAmount", round2(grossAmount),
                "tdsAmount", round2(tdsAmount),
                "status", "Unlinked",
                "voucherNo", clean(first(row, "voucher_no", "voucherNo", "ref_no", "invoice_no")),
                "voucherType", clean(first(row, "voucher_type", "voucherType", "manual_voucher_type")),
                "refNo", clean(first(row, "ref_no", "refNo", "reference_no", "referenceNo")),
                "refType", clean(first(row, "ref_type", "refType", "reference_type", "referenceType")),
                "edoxId", clean(first(row, "edox_id", "edoxId", "EDOX ID")),
                "branch", clean(first(row, "branch", "Branch")),
                "financialYear", normalizeFinancialYear(defaultText(first(row, "financial_year", "financialYear"), scope.get("financialYear"))),
                "assessmentYear", defaultText(first(row, "assessment_year", "assessmentYear"), scope.get("assessmentYear")),
                "booksSource", normalizeBooksSource(defaultText(first(row, "books_source", "data_source", "source"), scope.get("booksSource"))),
                "raw", row
        );
    }

    private Map<String, Object> taxbridgeDockRow(Map<String, Object> row, Map<String, String> scope, String sourceType) {
        boolean isTcs = "PART-VI".equals(sourceType) || !clean(row.get("collector_name")).isBlank() || !clean(row.get("tax_collected")).isBlank() || !clean(row.get("amount_paid_or_debited")).isBlank();
        String dateValue = dateKey(first(row, "transaction_date", "date"));
        double tdsAmount = firstAmount(row, "tax_collected", "tds_deducted", "tdsDeducted", "tax", "tds_amount");
        double grossAmount = firstAmount(row, "amount_paid_or_debited", "amount_paid_or_credited", "taxableAmount", "amountPaidCredited", "grossAmount");
        String fallbackId = clean(row.get("tan")) + "-" + dateValue + "-" + tdsAmount;
        return map(
                "id", defaultText(first(row, "id", "record_key", "raw_row"), fallbackId),
                "source_id", clean(row.get("id")),
                "source_type", isTcs ? "PART-VI" : "PART-I",
                "deductorName", defaultText(first(row, "collector_name", "deductor_name", "name_of_collector", "name_of_deductor", "deductorName"), "-"),
                "tan", clean(first(row, "tan", "collector_tan", "deductor_tan")).toUpperCase(Locale.ROOT),
                "section", defaultText(first(row, "section_code", "section"), "-").toUpperCase(Locale.ROOT),
                "transactionDate", dateValue,
                "grossAmount", round2(grossAmount),
                "tdsAmount", round2(tdsAmount),
                "assessmentYear", defaultText(first(row, "assessment_year", "assessmentYear"), scope.get("assessmentYear")),
                "financialYear", normalizeFinancialYear(defaultText(first(row, "financial_year", "financialYear"), scope.get("financialYear"))),
                "importBatch", clean(first(row, "import_batch_id", "importBatchId")),
                "pan", clean(row.get("pan")).toUpperCase(Locale.ROOT),
                "raw", row
        );
    }

    private boolean taxbridgeDateInPeriod(String dateValue, Map<String, Object> period) {
        if (period == null || period.isEmpty()) {
            return true;
        }
        String fromDate = dateKey(defaultText(period.get("from_date"), period.get("fromDate")));
        String toDate = dateKey(defaultText(period.get("to_date"), period.get("toDate")));
        if (!fromDate.isBlank() && (dateValue.isBlank() || dateValue.compareTo(fromDate) < 0)) {
            return false;
        }
        return toDate.isBlank() || (!dateValue.isBlank() && dateValue.compareTo(toDate) <= 0);
    }

    private String taxbridgeBookStatus(Map<String, String> mappingState) {
        if (mappingState == null) {
            return "Unlinked";
        }
        if ("review".equals(mappingState.get("action"))) {
            return "Review Required";
        }
        if ("ignore".equals(mappingState.get("action"))) {
            return "Ignored";
        }
        if ("split_connect".equals(mappingState.get("action"))) {
            return "Partial";
        }
        return "Connected";
    }

    private String taxbridgeDockStatus(Map<String, String> mappingState) {
        if (mappingState == null) {
            return "Available";
        }
        if ("review".equals(mappingState.get("action"))) {
            return "Exception";
        }
        if ("ignore".equals(mappingState.get("action"))) {
            return "Ignored";
        }
        return "Linked";
    }

    private List<Map<String, Object>> taxbridgeSuggestions(List<Map<String, Object>> booksRows, List<Map<String, Object>> dockRows, List<Map<String, Object>> mappings) {
        Map<String, Map<String, Map<String, String>>> statusMaps = taxbridgeStatusMaps(mappings);
        List<Map<String, Object>> suggestions = new ArrayList<>();
        Set<String> usedDock = new LinkedHashSet<>();
        for (Map<String, Object> book : booksRows) {
            if (statusMaps.get("books").containsKey(clean(book.get("id")))) {
                continue;
            }
            List<Map<String, Object>> candidates = new ArrayList<>();
            for (Map<String, Object> dock : dockRows) {
                String dockId = clean(dock.get("id"));
                if (statusMaps.get("dock").containsKey(dockId) || usedDock.contains(dockId)) {
                    continue;
                }
                if (clean(dock.get("tan")).equalsIgnoreCase(clean(book.get("tan"))) && clean(dock.get("section")).equalsIgnoreCase(clean(book.get("section")))) {
                    candidates.add(dock);
                }
            }
            if (candidates.isEmpty()) {
                continue;
            }
            candidates.sort(Comparator.comparingDouble(dock -> Math.abs(number(dock.get("tdsAmount")) - number(book.get("tdsAmount")))));
            Map<String, Object> dock = candidates.getFirst();
            usedDock.add(clean(dock.get("id")));
            Map<String, Boolean> indicators = taxbridgeIndicators(List.of(book), List.of(dock));
            suggestions.add(map(
                    "books_ids", List.of(book.get("id")),
                    "data_dock_ids", List.of(dock.get("id")),
                    "mappingType", "One-to-one",
                    "confidence", taxbridgeConfidence(indicators, List.of(book), List.of(dock)),
                    "variance", round2(Math.abs(number(book.get("tdsAmount")) - number(dock.get("tdsAmount")))),
                    "indicators", indicators
            ));
        }
        return suggestions.subList(0, Math.min(100, suggestions.size()));
    }

    private Map<String, Object> taxbridgeDashboard(List<Map<String, Object>> booksRows, List<Map<String, Object>> dockRows, List<Map<String, Object>> mappings) {
        Set<String> connectedBookIds = new LinkedHashSet<>();
        Set<String> reviewedBookIds = new LinkedHashSet<>();
        for (Map<String, Object> mapping : mappings) {
            String action = clean(mapping.get("action"));
            if (TAXBRIDGE_CONNECT_ACTIONS.contains(action)) {
                connectedBookIds.addAll(stringList(mapping.get("books_ids")));
            }
            if ("review".equals(action)) {
                reviewedBookIds.addAll(stringList(mapping.get("books_ids")));
            }
        }
        double totalBooksTds = sumTds(booksRows);
        double total26asTds = sumTds(dockRows);
        double connectedAmount = 0.0;
        int exceptions = 0;
        for (Map<String, Object> row : booksRows) {
            if (connectedBookIds.contains(clean(row.get("id")))) {
                connectedAmount += number(row.get("tdsAmount"));
            }
            if (Set.of("Partial", "Review Required").contains(clean(row.get("status"))) || reviewedBookIds.contains(clean(row.get("id")))) {
                exceptions += 1;
            }
        }
        double pendingAmount = Math.max(0.0, totalBooksTds - connectedAmount);
        return map(
                "totalBooksTds", round2(totalBooksTds),
                "total26asTds", round2(total26asTds),
                "connectedAmount", round2(connectedAmount),
                "pendingAmount", round2(pendingAmount),
                "exceptions", exceptions,
                "progress", totalBooksTds == 0 ? 0 : round2((connectedAmount / totalBooksTds) * 100)
        );
    }

    private Map<String, Boolean> taxbridgeIndicators(List<Map<String, Object>> booksRows, List<Map<String, Object>> dockRows) {
        double booksTds = sumTds(booksRows);
        double dockTds = sumTds(dockRows);
        double booksGross = sumAmount(booksRows, "grossAmount");
        double dockGross = sumAmount(dockRows, "grossAmount");
        Set<String> bookSections = upperValues(booksRows, "section");
        Set<String> dockSections = upperValues(dockRows, "section");
        Set<String> bookTans = upperValues(booksRows, "tan");
        Set<String> dockTans = upperValues(dockRows, "tan");
        Set<String> bookDates = stringValues(booksRows, "date");
        Set<String> dockDates = stringValues(dockRows, "transactionDate");
        return Map.of(
                "amountMatch", Math.abs(booksGross - dockGross) <= 1,
                "taxableAmountMatch", Math.abs(booksGross - dockGross) <= 1,
                "tdsAmountMatch", Math.abs(booksTds - dockTds) <= 1,
                "sectionMatch", intersects(bookSections, dockSections),
                "tanMatch", intersects(bookTans, dockTans),
                "dateMatch", intersects(bookDates, dockDates)
        );
    }

    private int taxbridgeConfidence(Map<String, Boolean> indicators, List<Map<String, Object>> booksRows, List<Map<String, Object>> dockRows) {
        if (booksRows.isEmpty() || dockRows.isEmpty()) {
            return 0;
        }
        int score = 20;
        score += Boolean.TRUE.equals(indicators.get("tdsAmountMatch")) ? 30 : 0;
        score += Boolean.TRUE.equals(indicators.get("tanMatch")) ? 20 : 0;
        score += Boolean.TRUE.equals(indicators.get("sectionMatch")) ? 15 : 0;
        score += Boolean.TRUE.equals(indicators.get("dateMatch")) ? 10 : 0;
        score += Boolean.TRUE.equals(indicators.get("taxableAmountMatch")) ? 5 : 0;
        return Math.min(100, score);
    }

    private List<Map<String, Object>> taxbridgeFilterRows(List<Map<String, Object>> rows, Map<String, Object> filters, String rowType) {
        List<Map<String, Object>> result = new ArrayList<>(rows);
        String search = clean(filters.get("search"));
        if (!search.isBlank()) {
            result.removeIf(row -> !(contains(row.get("partyName"), search) || contains(row.get("deductorName"), search) || contains(row.get("tan"), search) || contains(row.get("section"), search) || contains(row.get("voucherNo"), search) || contains(row.get("refNo"), search) || contains(row.get("edoxId"), search)));
        }
        if (!clean(filters.get("section")).isBlank()) {
            result.removeIf(row -> !contains(row.get("section"), filters.get("section")));
        }
        if ("books".equals(rowType)) {
            if (!clean(filters.get("party")).isBlank()) {
                result.removeIf(row -> !contains(row.get("partyName"), filters.get("party")));
            }
            if (!clean(filters.get("status")).isBlank()) {
                result.removeIf(row -> !clean(row.get("status")).equals(clean(filters.get("status"))));
            }
            for (Map.Entry<String, String> entry : Map.of(
                    "voucher_no", "voucherNo",
                    "voucher_type", "voucherType",
                    "ref_no", "refNo",
                    "ref_type", "refType",
                    "edox_id", "edoxId",
                    "branch", "branch"
            ).entrySet()) {
                if (!clean(filters.get(entry.getKey())).isBlank()) {
                    result.removeIf(row -> !contains(row.get(entry.getValue()), filters.get(entry.getKey())));
                }
            }
            String dateFrom = dateKey(filters.get("date_from"));
            String dateTo = dateKey(filters.get("date_to"));
            if (!dateFrom.isBlank()) {
                result.removeIf(row -> clean(row.get("date")).compareTo(dateFrom) < 0);
            }
            if (!dateTo.isBlank()) {
                result.removeIf(row -> clean(row.get("date")).compareTo(dateTo) > 0);
            }
        }
        if (!clean(filters.get("amount_min")).isBlank()) {
            result.removeIf(row -> number(row.get("tdsAmount")) < number(filters.get("amount_min")));
        }
        if (!clean(filters.get("amount_max")).isBlank()) {
            result.removeIf(row -> number(row.get("tdsAmount")) > number(filters.get("amount_max")));
        }
        return result;
    }

    private List<Map<String, Object>> taxbridgeSortDockRows(List<Map<String, Object>> rows, String sortValue) {
        List<Map<String, Object>> result = new ArrayList<>(rows);
        boolean reverse = !clean(sortValue).endsWith("-asc");
        Comparator<Map<String, Object>> comparator = clean(sortValue).startsWith("amount")
                ? Comparator.comparingDouble(row -> number(row.get("tdsAmount")))
                : Comparator.comparing(row -> defaultText(dateKey(row.get("transactionDate")), row.get("transactionDate")));
        result.sort(reverse ? comparator.reversed() : comparator);
        return result;
    }

    private Map<String, Object> taxbridgePaginate(List<Map<String, Object>> rows, Object pageRaw, Object pageSizeRaw) {
        int page = Math.max(1, intValue(pageRaw, 1));
        int pageSize = Math.min(500, Math.max(10, intValue(pageSizeRaw, 100)));
        int start = Math.min(rows.size(), (page - 1) * pageSize);
        int end = Math.min(rows.size(), start + pageSize);
        return map(
                "rows", rows.subList(start, end),
                "page", page,
                "page_size", pageSize,
                "total", rows.size(),
                "total_pages", Math.max(1, (rows.size() + pageSize - 1) / pageSize)
        );
    }

    private Map<String, Object> withTotalUnfiltered(Map<String, Object> payload, int total) {
        Map<String, Object> result = new LinkedHashMap<>(payload);
        result.put("total_unfiltered", total);
        return result;
    }

    private Map<String, Object> periodFromParams(Map<String, String> params) {
        return map("from_date", params.get("from_date"), "to_date", params.get("to_date"));
    }

    private List<String> uniqueSorted(List<Map<String, Object>> rows, String key) {
        Set<String> values = new java.util.TreeSet<>();
        for (Map<String, Object> row : rows) {
            String value = clean(row.get(key));
            if (!value.isBlank()) {
                values.add(value);
            }
        }
        return new ArrayList<>(values);
    }

    private List<Map<String, Object>> statusIn(List<Map<String, Object>> rows, Set<String> statuses) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            if (statuses.contains(clean(row.get("status")))) {
                result.add(row);
            }
        }
        return result;
    }

    private Map<String, Object> mappingById(List<Map<String, Object>> mappings, String mappingId) {
        for (Map<String, Object> mapping : mappings) {
            if (clean(mapping.get("id")).equals(clean(mappingId))) {
                return mapping;
            }
        }
        return null;
    }

    private boolean contains(Object value, Object needle) {
        return clean(value).toLowerCase(Locale.ROOT).contains(clean(needle).toLowerCase(Locale.ROOT));
    }

    private double sumTds(List<Map<String, Object>> rows) {
        return round2(sumAmount(rows, "tdsAmount"));
    }

    private double sumAmount(List<Map<String, Object>> rows, String key) {
        double total = 0.0;
        for (Map<String, Object> row : rows) {
            total += number(row.get(key));
        }
        return total;
    }

    private Set<String> upperValues(List<Map<String, Object>> rows, String key) {
        Set<String> values = new LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            String value = clean(row.get(key)).toUpperCase(Locale.ROOT);
            if (!value.isBlank()) {
                values.add(value);
            }
        }
        return values;
    }

    private Set<String> stringValues(List<Map<String, Object>> rows, String key) {
        Set<String> values = new LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            String value = clean(row.get(key));
            if (!value.isBlank()) {
                values.add(value);
            }
        }
        return values;
    }

    private boolean intersects(Set<String> left, Set<String> right) {
        for (String value : left) {
            if (right.contains(value)) {
                return true;
            }
        }
        return false;
    }

    private String profilePan(Object value) {
        String pan = clean(value).toUpperCase(Locale.ROOT);
        return PAN_RE.matcher(pan).matches() ? pan : "";
    }

    private String firstInput(Map<?, ?> input, String... keys) {
        for (String key : keys) {
            Object value = input.get(key);
            if (value != null && !clean(value).isBlank()) {
                return clean(value);
            }
        }
        return "";
    }

    private String firstNonBlank(String... values) {
        for (String value : values) {
            if (!clean(value).isBlank()) {
                return clean(value);
            }
        }
        return "";
    }

    private Object firstNonZero(Object... values) {
        for (Object value : values) {
            if (number(value) != 0.0) {
                return value;
            }
        }
        return 0;
    }

    private double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    private List<Map<String, Object>> parsedSummary(Map<String, Object> parsed) {
        return mapList(parsed.get("summary"));
    }

    private Map<String, Object> form26asPreviewFromDocument(Map<String, List<Map<String, Object>>> state, String importBatchId) {
        Map<String, Object> batch = findByImportBatchId(state.get("form26ASImportBatch"), importBatchId);
        if (batch == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Import batch not found"));
        }
        Map<String, Object> document = null;
        for (Map<String, Object> row : state.get("form26ASDocument")) {
            if (clean(row.get("import_batch_id")).equals(importBatchId)) {
                document = row;
                break;
            }
        }
        if (document == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Document not found"));
        }
        Map<String, Object> parsed = asObjectMap(document.get("parsed_json"));
        if (parsed.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, map("error", "Parsed document not found"));
        }
        return new LinkedHashMap<>(parsed);
    }

    private Map<String, Object> withImportBatchId(String importBatchId, Map<String, Object> parsed) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("import_batch_id", importBatchId);
        result.putAll(parsed);
        return result;
    }

    private boolean hasForm26asDocument(Map<String, List<Map<String, Object>>> state, String importBatchId) {
        for (Map<String, Object> document : state.get("form26ASDocument")) {
            if (clean(document.get("import_batch_id")).equals(importBatchId)) {
                return true;
            }
        }
        return false;
    }

    private boolean matchesForm26asScope(Map<String, Object> row, ClientYearScope scope, String entityId, String pan) {
        if (matchesBooksScope(
                map(
                        "clientId", first(row, "client_id", "clientId"),
                        "clientYearId", first(row, "client_year_id", "clientYearId"),
                        "financial_year", first(row, "financial_year", "financialYear"),
                        "entity_id", first(row, "entity_id", "entityId")
                ),
                scope,
                entityId
        )) {
            return true;
        }
        String scopedPan = clean(pan).toUpperCase(Locale.ROOT);
        if (scope.financialYear().isBlank() || !PAN_RE.matcher(scopedPan).matches()) {
            return false;
        }
        return normalizeFinancialYear(first(row, "financial_year", "financialYear")).equals(scope.financialYear())
                && clean(row.get("pan")).toUpperCase(Locale.ROOT).equals(scopedPan);
    }

    private Map<String, Object> saved26asPreview(List<Map<String, Object>> tdsRows, List<Map<String, Object>> tcsRows, List<Map<String, Object>> defaultRows, Map<String, Object> latest, String financialYear) {
        String latestBatchId = clean(latest.get("import_batch_id"));
        List<Map<String, Object>> scopedTds = latestBatchId.isBlank() ? tdsRows : tdsRows.stream().filter(row -> clean(row.get("import_batch_id")).equals(latestBatchId)).toList();
        List<Map<String, Object>> scopedTcs = latestBatchId.isBlank() ? tcsRows : tcsRows.stream().filter(row -> clean(row.get("import_batch_id")).equals(latestBatchId)).toList();
        List<Map<String, Object>> scopedDefaults = latestBatchId.isBlank() ? defaultRows : defaultRows.stream().filter(row -> clean(row.get("import_batch_id")).equals(latestBatchId)).toList();
        Map<String, Object> normalized = map(
                "tds", scopedTds.stream().map(this::normalSavedTds).toList(),
                "tcs", scopedTcs.stream().map(this::normalSavedTcs).toList(),
                "defaults", scopedDefaults.stream().map(this::normalSavedDefault).toList()
        );
        List<Map<String, Object>> parts = List.of(
                saved26asPart("PART-I", "TDS Details", List.of("deductor_name", "tan", "section_code", "transaction_date", "booking_status", "booking_date", "remarks", "amount_paid_or_credited", "tds_deducted", "tds_deposited"), mapList(normalized.get("tds")), 1),
                saved26asPart("PART-VI", "TCS Details", List.of("collector_name", "tan", "section_code", "transaction_date", "booking_status", "booking_date", "remarks", "amount_paid_or_debited", "tax_collected", "tcs_deposited"), mapList(normalized.get("tcs")), 2),
                saved26asPart("PART-X", "Defaults", List.of("financial_year", "tan", "short_payment", "short_deduction_or_collection", "interest_payment_default", "interest_deduction_collection_default", "late_filing_fee_234e", "interest_220_2", "total_default"), mapList(normalized.get("defaults")), 3)
        );
        return map(
                "import_batch_id", "",
                "preview_source", "saved_db",
                "header", map(
                        "pan", clean(latest.get("pan")),
                        "financial_year", defaultText(latest.get("financial_year"), financialYear),
                        "assessment_year", clean(latest.get("assessment_year")),
                        "name_of_assessee", clean(latest.get("entity_name")),
                        "file_creation_date", "",
                        "address", ""
                ),
                "parts", parts,
                "summary", form26asSummary(parts),
                "normalized", normalized
        );
    }

    private Map<String, Object> saved26asPart(String partName, String title, List<String> columns, List<Map<String, Object>> rows, int orderNo) {
        return map(
                "part_name", partName,
                "part_title", title,
                "status", rows.isEmpty() ? "NO_TRANSACTIONS" : "HAS_DATA",
                "order_no", orderNo,
                "tables", rows.isEmpty() ? List.of() : List.of(map("table_name", "Saved Preview", "columns", columns, "rows", rows))
        );
    }

    private Map<String, Object> normalSavedTds(Map<String, Object> row) {
        return map(
                "deductor_name", clean(row.get("deductor_name")),
                "tan", clean(row.get("tan")),
                "section_code", clean(row.get("section_code")),
                "transaction_date", clean(row.get("transaction_date")),
                "booking_status", clean(row.get("booking_status")),
                "booking_date", clean(row.get("booking_date")),
                "remarks", clean(row.get("remarks")),
                "amount_paid_or_credited", number(row.get("amount_paid_or_credited")),
                "tds_deducted", number(row.get("tds_deducted")),
                "tds_deposited", number(row.get("tds_deposited")),
                "raw_row", clean(row.get("raw_row"))
        );
    }

    private Map<String, Object> normalSavedTcs(Map<String, Object> row) {
        return map(
                "collector_name", clean(row.get("collector_name")),
                "tan", clean(row.get("tan")),
                "section_code", clean(row.get("section_code")),
                "transaction_date", clean(row.get("transaction_date")),
                "booking_status", clean(row.get("booking_status")),
                "booking_date", clean(row.get("booking_date")),
                "remarks", clean(row.get("remarks")),
                "amount_paid_or_debited", number(row.get("amount_paid_or_debited")),
                "tax_collected", number(row.get("tax_collected")),
                "tcs_deposited", number(row.get("tcs_deposited")),
                "raw_row", clean(row.get("raw_row"))
        );
    }

    private Map<String, Object> normalSavedDefault(Map<String, Object> row) {
        return map(
                "financial_year", clean(row.get("financial_year")),
                "tan", clean(row.get("tan")),
                "short_payment", number(row.get("short_payment")),
                "short_deduction_or_collection", number(row.get("short_deduction_or_collection")),
                "interest_payment_default", number(row.get("interest_payment_default")),
                "interest_deduction_collection_default", number(row.get("interest_deduction_collection_default")),
                "late_filing_fee_234e", number(row.get("late_filing_fee_234e")),
                "interest_220_2", number(row.get("interest_220_2")),
                "total_default", number(row.get("total_default")),
                "raw_row", clean(row.get("raw_row"))
        );
    }

    private void persistForm26asParseTables(Map<String, List<Map<String, Object>>> state, String importBatchId, Map<String, Object> parsed) {
        removeByImportBatchId(state.get("form26ASPart"), importBatchId);
        removeByImportBatchId(state.get("form26ASTable"), importBatchId);
        removeByImportBatchId(state.get("form26ASRow"), importBatchId);
        for (Map<String, Object> part : mapList(parsed.get("parts"))) {
            Map<String, Object> partEntity = createEntity(map(
                    "import_batch_id", importBatchId,
                    "part_name", part.get("part_name"),
                    "part_title", part.get("part_title"),
                    "status", part.get("status"),
                    "order_no", part.get("order_no"),
                    "created_at", nowIso()
            ));
            state.get("form26ASPart").add(partEntity);
            int tableOrder = 0;
            for (Map<String, Object> table : mapList(part.get("tables"))) {
                tableOrder += 1;
                Map<String, Object> tableEntity = createEntity(map(
                        "import_batch_id", importBatchId,
                        "part_id", partEntity.get("id"),
                        "table_name", table.get("table_name"),
                        "columns_json", objectList(table.get("columns")),
                        "row_count", mapList(table.get("rows")).size(),
                        "order_no", tableOrder,
                        "created_at", nowIso()
                ));
                state.get("form26ASTable").add(tableEntity);
                String parentRowId = null;
                int rowIndex = 0;
                for (Map<String, Object> row : mapList(table.get("rows"))) {
                    rowIndex += 1;
                    Map<String, Object> rowEntity = createEntity(map(
                            "import_batch_id", importBatchId,
                            "part_id", partEntity.get("id"),
                            "table_id", tableEntity.get("id"),
                            "parent_row_id", "Summary".equals(table.get("table_name")) ? null : parentRowId,
                            "row_index", rowIndex,
                            "row_data_json", row,
                            "raw_row", row.get("raw_row"),
                            "created_at", nowIso()
                    ));
                    if ("Summary".equals(table.get("table_name")) && rowIndex == 1) {
                        parentRowId = clean(rowEntity.get("id"));
                    }
                    state.get("form26ASRow").add(rowEntity);
                }
            }
        }
    }

    private Set<String> existingForm26asDuplicateKeys(Map<String, List<Map<String, Object>>> state, Map<String, Object> batch) {
        Set<String> keys = new LinkedHashSet<>();
        for (Map<String, Object> record : state.get("form26ASData")) {
            if (inBatchScope(record, batch)) {
                keys.add(form26asDuplicateKey(map(
                        "tan", record.get("tan"),
                        "section_code", record.get("section_code"),
                        "transaction_date", record.get("transaction_date"),
                        "amount", defaultText(record.get("amount_paid_or_credited"), record.get("amount_paid_or_debited")),
                        "tax_value", record.get("tds_deducted") != null ? record.get("tds_deducted") : record.get("tax_collected"),
                        "booking_date", record.get("booking_date")
                ), batch));
            }
        }
        for (Map<String, Object> record : state.get("form26ASTCSData")) {
            if (inBatchScope(record, batch)) {
                keys.add(form26asDuplicateKey(map(
                        "tan", record.get("tan"),
                        "section_code", record.get("section_code"),
                        "transaction_date", record.get("transaction_date"),
                        "amount", defaultText(record.get("amount_paid_or_credited"), record.get("amount_paid_or_debited")),
                        "tax_value", record.get("tds_deducted") != null ? record.get("tds_deducted") : record.get("tax_collected"),
                        "booking_date", record.get("booking_date")
                ), batch));
            }
        }
        for (Map<String, Object> record : state.get("form26ASDefaultData")) {
            if (inBatchScope(record, batch)) {
                keys.add(form26asDuplicateKey(map(
                        "tan", record.get("tan"),
                        "section_code", "",
                        "transaction_date", "",
                        "amount", record.get("short_payment"),
                        "tax_value", record.get("short_deduction_or_collection"),
                        "booking_date", ""
                ), batch));
            }
        }
        return keys;
    }

    private List<Map<String, Object>> form26asNormalizedRows(Map<String, Object> parsed) {
        Map<String, Object> normalized = asObjectMap(parsed.get("normalized"));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : mapList(normalized.get("tds"))) {
            Map<String, Object> copy = new LinkedHashMap<>(row);
            copy.put("part", "PART-I");
            copy.put("amount", row.get("amount_paid_or_credited"));
            copy.put("tax_value", row.get("tds_deducted"));
            copy.put("booking_date", row.get("booking_date"));
            rows.add(copy);
        }
        for (Map<String, Object> row : mapList(normalized.get("tcs"))) {
            Map<String, Object> copy = new LinkedHashMap<>(row);
            copy.put("part", "PART-VI");
            copy.put("amount", row.get("amount_paid_or_debited"));
            copy.put("tax_value", row.get("tax_collected"));
            copy.put("booking_date", row.get("booking_date"));
            rows.add(copy);
        }
        for (Map<String, Object> row : mapList(normalized.get("defaults"))) {
            Map<String, Object> copy = new LinkedHashMap<>(row);
            copy.put("part", "PART-X");
            copy.put("amount", row.get("short_payment"));
            copy.put("tax_value", row.get("short_deduction_or_collection"));
            copy.put("booking_date", "");
            rows.add(copy);
        }
        return rows;
    }

    private String form26asDuplicateKey(Map<String, Object> record, Map<String, Object> batch) {
        return String.join(
                "|",
                clean(batch.get("pan")),
                clean(batch.get("financial_year")),
                clean(record.get("tan")),
                clean(record.get("section_code")),
                clean(record.get("transaction_date")),
                clean(record.get("amount")),
                clean(record.get("tax_value")),
                clean(record.get("booking_date"))
        );
    }

    private boolean inBatchScope(Map<String, Object> record, Map<String, Object> batch) {
        return clean(record.get("pan")).equals(clean(batch.get("pan")))
                && clean(record.get("financial_year")).equals(clean(batch.get("financial_year")));
    }

    private Map<String, Object> baseSaved26asRecord(Map<String, Object> batch, String importBatchId, String timestamp) {
        return map(
                "entity_id", batch.get("entity_id"),
                "entity_name", batch.get("entity_name"),
                "client_id", batch.get("client_id"),
                "client_year_id", defaultText(batch.get("client_year_id"), ""),
                "pan", batch.get("pan"),
                "financial_year", batch.get("financial_year"),
                "assessment_year", batch.get("assessment_year"),
                "import_batch_id", importBatchId,
                "status", "Saved",
                "created_at", timestamp,
                "updated_at", timestamp
        );
    }

    private FileResponse form26asCsvExportResponse(Map<String, Object> batch, List<Map<String, Object>> partI, List<Map<String, Object>> partVi) {
        List<Map<String, Object>> exportRows = new ArrayList<>();
        for (Map<String, Object> row : partI) {
            exportRows.add(map(
                    "part", "PART-I",
                    "name", row.get("deductor_name"),
                    "tan", row.get("tan"),
                    "section", row.get("section_code"),
                    "transaction_date", row.get("transaction_date"),
                    "booking_date", row.get("booking_date"),
                    "booking_status", row.get("booking_status"),
                    "remarks", row.get("remarks"),
                    "amount", row.get("amount_paid_or_credited"),
                    "tax", row.get("tds_deducted"),
                    "deposited", row.get("tds_deposited"),
                    "status", row.get("status")
            ));
        }
        for (Map<String, Object> row : partVi) {
            exportRows.add(map(
                    "part", "PART-VI",
                    "name", row.get("collector_name"),
                    "tan", row.get("tan"),
                    "section", row.get("section_code"),
                    "transaction_date", row.get("transaction_date"),
                    "booking_date", row.get("booking_date"),
                    "booking_status", row.get("booking_status"),
                    "remarks", row.get("remarks"),
                    "amount", row.get("amount_paid_or_debited"),
                    "tax", row.get("tax_collected"),
                    "deposited", row.get("tcs_deposited"),
                    "status", row.get("status")
            ));
        }
        List<String> csvRows = new ArrayList<>();
        csvRows.add("Entity Name,PAN,Financial Year,Assessment Year,Part,Deductor/Collector Name,TAN,Section,Transaction Date,Booking Date,Booking Status,Remarks,Amount,TDS/TCS,Deposited,Source File,Status");
        for (Map<String, Object> row : exportRows) {
            List<Object> values = new ArrayList<>();
            values.add(batch.get("entity_name"));
            values.add(batch.get("pan"));
            values.add(batch.get("financial_year"));
            values.add(batch.get("assessment_year"));
            values.add(row.get("part"));
            values.add(row.get("name"));
            values.add(row.get("tan"));
            values.add(row.get("section"));
            values.add(row.get("transaction_date"));
            values.add(row.get("booking_date"));
            values.add(row.get("booking_status"));
            values.add(row.get("remarks"));
            values.add(row.get("amount"));
            values.add(row.get("tax"));
            values.add(row.get("deposited"));
            values.add(batch.get("uploaded_file_name"));
            values.add(row.get("status"));
            csvRows.add(csvLine(values));
        }
        String entityName = clean(batch.get("entity_name")).replaceAll("[^a-zA-Z0-9]", "_");
        if (entityName.isBlank()) {
            entityName = "ENTITY";
        }
        String filename = "26AS_" + clean(batch.get("financial_year")) + "_" + entityName + ".xlsx";
        return new FileResponse(
                String.join("\n", csvRows).getBytes(StandardCharsets.UTF_8),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                filename
        );
    }

    private String dateKey(Object value) {
        String text = booksText(value);
        if (text.isBlank() || "-".equals(text)) {
            return "";
        }
        if (text.matches("^\\d{4}-\\d{2}-\\d{2}$")) {
            return text;
        }
        Matcher match = Pattern.compile("^(\\d{1,2})[-/](\\d{1,2}|[A-Za-z]{3,9})[-/](\\d{2,4})$", Pattern.CASE_INSENSITIVE).matcher(text);
        if (match.find()) {
            Map<String, String> months = Map.ofEntries(
                    Map.entry("jan", "01"), Map.entry("january", "01"),
                    Map.entry("feb", "02"), Map.entry("february", "02"),
                    Map.entry("mar", "03"), Map.entry("march", "03"),
                    Map.entry("apr", "04"), Map.entry("april", "04"),
                    Map.entry("may", "05"),
                    Map.entry("jun", "06"), Map.entry("june", "06"),
                    Map.entry("jul", "07"), Map.entry("july", "07"),
                    Map.entry("aug", "08"), Map.entry("august", "08"),
                    Map.entry("sep", "09"), Map.entry("sept", "09"), Map.entry("september", "09"),
                    Map.entry("oct", "10"), Map.entry("october", "10"),
                    Map.entry("nov", "11"), Map.entry("november", "11"),
                    Map.entry("dec", "12"), Map.entry("december", "12")
            );
            String monthToken = match.group(2).toLowerCase(Locale.ROOT);
            String month = months.get(monthToken);
            if (month == null && monthToken.matches("\\d+")) {
                month = String.format("%02d", Integer.parseInt(monthToken));
            }
            if (month == null || month.isBlank()) {
                return "";
            }
            String year = match.group(3).length() == 2 ? "20" + match.group(3) : match.group(3);
            return year + "-" + month + "-" + String.format("%02d", Integer.parseInt(match.group(1)));
        }
        try {
            return OffsetDateTime.parse(text.replace("Z", "+00:00")).toLocalDate().toString();
        } catch (DateTimeParseException ignored) {
        }
        try {
            return LocalDateTime.parse(text).toLocalDate().toString();
        } catch (DateTimeParseException ignored) {
        }
        return text;
    }

    private void putIfPresent(Map<String, Object> target, Map<String, Object> source, String key) {
        if (source.containsKey(key)) {
            target.put(key, source.get(key));
        }
    }

    private void removeByImportBatchId(List<Map<String, Object>> rows, String importBatchId) {
        rows.removeIf(row -> clean(row.get("import_batch_id")).equals(importBatchId));
    }

    private Map<String, Object> findByImportBatchId(List<Map<String, Object>> rows, String importBatchId) {
        for (Map<String, Object> row : rows) {
            if (clean(row.get("import_batch_id")).equals(clean(importBatchId))) {
                return row;
            }
        }
        return null;
    }

    private FileResponse booksFile(String csvBody, String format, String baseName) {
        boolean asXlsx = "xlsx".equals(booksText(format).toLowerCase(Locale.ROOT));
        return new FileResponse(
                csvBody.getBytes(StandardCharsets.UTF_8),
                asXlsx ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv",
                baseName + (asXlsx ? ".xlsx" : ".csv")
        );
    }

    private String csvLine(List<?> values) {
        List<String> cells = new ArrayList<>();
        for (Object value : values) {
            cells.add(csvCell(value));
        }
        return String.join(",", cells);
    }

    private String csvCell(Object value) {
        String text;
        if (value instanceof Number number) {
            double parsed = number.doubleValue();
            text = Math.rint(parsed) == parsed ? String.valueOf(number.longValue()) : String.valueOf(parsed);
        } else {
            text = clean(value);
        }
        return "\"" + text.replace("\"", "\"\"") + "\"";
    }

    private List<Map<String, Object>> parseBooksUploadRows(MultipartFile file, String fallbackSource) {
        String content;
        try {
            content = new String(file.getBytes(), StandardCharsets.UTF_8);
        } catch (IOException exc) {
            throw new ApiException(HttpStatus.BAD_REQUEST, map("error", "Unable to parse Books upload"));
        }
        List<List<String>> records = parseCsvRecords(content);
        if (records.isEmpty()) {
            return List.of();
        }
        List<String> headers = records.getFirst();
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int index = 1; index < records.size(); index++) {
            List<String> values = records.get(index);
            if (values.stream().allMatch(String::isBlank)) {
                continue;
            }
            Map<String, Object> raw = new LinkedHashMap<>();
            for (int column = 0; column < headers.size(); column++) {
                raw.put(headers.get(column), column < values.size() ? values.get(column) : "");
            }
            Map<String, Object> normalized = normalizeBooksRowInput(raw);
            normalized.put("data_source", defaultText(normalized.get("data_source"), normalizeBooksSource(fallbackSource)));
            rows.add(normalized);
        }
        return rows;
    }

    private List<List<String>> parseCsvRecords(String content) {
        if (content == null || content.isBlank()) {
            return List.of();
        }
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder cell = new StringBuilder();
        boolean inQuotes = false;
        for (int index = 0; index < content.length(); index++) {
            char ch = content.charAt(index);
            if (inQuotes) {
                if (ch == '"') {
                    if (index + 1 < content.length() && content.charAt(index + 1) == '"') {
                        cell.append('"');
                        index += 1;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    cell.append(ch);
                }
                continue;
            }
            if (ch == '"') {
                inQuotes = true;
            } else if (ch == ',') {
                row.add(cell.toString());
                cell.setLength(0);
            } else if (ch == '\n') {
                row.add(cell.toString());
                cell.setLength(0);
                rows.add(row);
                row = new ArrayList<>();
            } else if (ch != '\r') {
                cell.append(ch);
            }
        }
        if (!row.isEmpty() || !cell.isEmpty()) {
            row.add(cell.toString());
            rows.add(row);
        }
        return rows;
    }

    private List<Map<String, Object>> validateBooksRows(List<Map<String, Object>> rows) {
        Map<String, Integer> duplicateCount = new LinkedHashMap<>();
        for (Map<String, Object> row : rows) {
            String invoice = booksText(row.get("invoice_no")).toUpperCase(Locale.ROOT);
            if (!invoice.isBlank()) {
                duplicateCount.put(invoice, duplicateCount.getOrDefault(invoice, 0) + 1);
            }
        }

        List<Map<String, Object>> validatedRows = new ArrayList<>();
        for (int index = 0; index < rows.size(); index++) {
            Map<String, Object> row = new LinkedHashMap<>(rows.get(index));
            List<String> errors = new ArrayList<>();
            for (String field : List.of("accounting_date", "voucher_type", "voucher_no", "invoice_date", "invoice_no", "party_name", "party_pan")) {
                if (booksText(row.get(field)).isBlank()) {
                    errors.add(field.replace("_", " ") + " is required");
                }
            }
            if (!booksText(row.get("accounting_date")).isBlank() && !isValidDateLike(row.get("accounting_date"))) {
                errors.add("Invalid accounting date");
            }
            if (!booksText(row.get("invoice_date")).isBlank() && !isValidDateLike(row.get("invoice_date"))) {
                errors.add("Invalid invoice date");
            }

            String pan = booksText(row.get("party_pan")).toUpperCase(Locale.ROOT);
            String tan = booksText(row.get("party_tan")).toUpperCase(Locale.ROOT);
            if (!pan.isBlank() && !PAN_RE.matcher(pan).matches()) {
                errors.add("Invalid Party PAN format");
            }
            if (!tan.isBlank() && !TAN_RE.matcher(tan).matches()) {
                errors.add("Invalid Party TAN format");
            }

            for (String field : BOOKS_NUMERIC_FIELDS) {
                if (!booksText(row.get(field)).isBlank() && doubleOrNull(row.get(field)) == null) {
                    errors.add(field.replace("_", " ") + " must be numeric");
                }
            }
            Double taxable = doubleOrNull(defaultText(row.get("taxable_value"), "0"));
            Double gst = doubleOrNull(defaultText(row.get("gst_amount"), "0"));
            Double other = doubleOrNull(defaultText(row.get("other"), "0"));
            Double total = doubleOrNull(defaultText(row.get("total_invoice_amount"), "0"));
            if (taxable != null && gst != null && other != null && total != null && Math.abs(taxable + gst + other - total) > 0.01) {
                errors.add("Total invoice amount must equal taxable value + gst amount + other");
            }

            String invoice = booksText(row.get("invoice_no")).toUpperCase(Locale.ROOT);
            if (!invoice.isBlank() && duplicateCount.getOrDefault(invoice, 0) > 1) {
                errors.add("Duplicate invoice number in upload");
            }
            row.put("party_pan", pan);
            row.put("party_tan", tan);
            row.put("_row_no", index + 2);
            row.put("_errors", errors);
            row.put("_is_valid", errors.isEmpty());
            validatedRows.add(row);
        }
        return validatedRows;
    }

    private boolean isValidDateLike(Object value) {
        String text = booksText(value);
        if (text.isBlank()) {
            return false;
        }
        try {
            OffsetDateTime.parse(text.replace("Z", "+00:00"));
            return true;
        } catch (DateTimeParseException ignored) {
        }
        try {
            java.time.LocalDateTime.parse(text);
            return true;
        } catch (DateTimeParseException ignored) {
        }
        for (DateTimeFormatter formatter : List.of(
                DateTimeFormatter.ISO_LOCAL_DATE,
                DateTimeFormatter.ofPattern("yyyy/MM/dd"),
                DateTimeFormatter.ofPattern("dd-MM-yyyy"),
                DateTimeFormatter.ofPattern("dd/MM/yyyy"),
                DateTimeFormatter.ofPattern("MM/dd/yyyy")
        )) {
            try {
                LocalDate.parse(text, formatter);
                return true;
            } catch (DateTimeParseException ignored) {
            }
        }
        return false;
    }

    private Double doubleOrNull(Object value) {
        try {
            double parsed = Double.parseDouble(clean(value).replace(",", ""));
            return Double.isFinite(parsed) ? parsed : null;
        } catch (NumberFormatException exc) {
            return null;
        }
    }

    private Map<String, Object> normalizeBooksRowInput(Map<String, Object> row) {
        Map<String, Object> normalized = new LinkedHashMap<>();
        for (String field : BOOKS_MUTABLE_FIELDS) {
            normalized.put(field, "");
        }
        for (Map.Entry<String, Object> entry : row.entrySet()) {
            String token = booksHeaderToken(entry.getKey());
            String field = BOOKS_HEADER_ALIASES.get(token);
            if (field == null && BOOKS_MUTABLE_FIELDS.contains(token)) {
                field = token;
            }
            if (field != null && !field.isBlank()) {
                normalized.put(field, entry.getValue());
            }
        }
        return normalized;
    }

    private String booksHeaderToken(Object value) {
        return booksText(value).toLowerCase(Locale.ROOT).replace("&", "and").replaceAll("[^a-z0-9_]+", "");
    }

    private String normalizeBooksSource(Object value) {
        String text = booksText(value).toLowerCase(Locale.ROOT).replace("-", "_");
        if (text.contains("tally") && text.contains("ledger")) {
            return "tally_ledger";
        }
        if (text.contains("tally") && text.contains("transaction")) {
            return "tally_transaction";
        }
        if (text.contains("zoho") && text.contains("ledger")) {
            return "zoho_ledger";
        }
        if (text.contains("zoho") && text.contains("transaction")) {
            return "zoho_transaction";
        }
        if (text.contains("tally")) {
            return "tally";
        }
        if (text.contains("zoho")) {
            return "zoho";
        }
        if ("edox_connector".equals(text)) {
            return "edox_connector";
        }
        if ("edox_books".equals(text)) {
            return "edox_books";
        }
        return text;
    }

    private String buildBooksRecordKey(Map<String, Object> row) {
        return String.join(
                "|",
                booksText(row.get("accounting_date")),
                booksText(row.get("voucher_type")).toUpperCase(Locale.ROOT),
                booksText(row.get("voucher_no")).toUpperCase(Locale.ROOT),
                booksText(row.get("invoice_no")).toUpperCase(Locale.ROOT),
                booksText(row.get("party_pan")).toUpperCase(Locale.ROOT)
        );
    }

    private List<String> compareBooksRowFields(Map<String, Object> nextRow, Map<String, Object> existingRow) {
        List<String> changed = new ArrayList<>();
        for (String field : BOOKS_MUTABLE_FIELDS) {
            if (BOOKS_NUMERIC_FIELDS.contains(field)) {
                if (Math.abs(booksNumber(nextRow.get(field)) - booksNumber(existingRow.get(field))) > 0.01) {
                    changed.add(field);
                }
            } else if (!booksText(nextRow.get(field)).equals(booksText(existingRow.get(field)))) {
                changed.add(field);
            }
        }
        return changed;
    }

    private ClientYearScope resolveClientYearScope(Map<String, List<Map<String, Object>>> state, String clientId, String clientYearId, String financialYear) {
        Map<String, Object> selectedYear = findById(state.get("clientYears"), clientYearId);
        String scopedClientId = defaultText(clientId, selectedYear == null ? "" : first(selectedYear, "clientId", "client_id"));
        String scopedFinancialYear = normalizeFinancialYear(defaultText(financialYear, selectedYear == null ? "" : first(selectedYear, "financialYear", "financial_year")));
        Set<String> clientYearIds = new LinkedHashSet<>();
        if (!clientYearId.isBlank()) {
            clientYearIds.add(clientYearId);
        }
        if (!scopedClientId.isBlank() && !scopedFinancialYear.isBlank()) {
            for (Map<String, Object> row : state.get("clientYears")) {
                if (!clean(first(row, "clientId", "client_id")).equals(scopedClientId)) {
                    continue;
                }
                if (!normalizeFinancialYear(first(row, "financialYear", "financial_year")).equals(scopedFinancialYear)) {
                    continue;
                }
                String id = clean(row.get("id"));
                if (!id.isBlank()) {
                    clientYearIds.add(id);
                }
            }
        }
        return new ClientYearScope(scopedClientId, scopedFinancialYear, clientYearIds, !clientYearId.isBlank() || !scopedFinancialYear.isBlank());
    }

    private boolean matchesBooksScope(Map<String, Object> row, ClientYearScope scope, String entityId) {
        String rowClientId = clean(first(row, "clientId", "client_id"));
        String rowClientYearId = clean(first(row, "clientYearId", "client_year_id"));
        String rowFinancialYear = normalizeFinancialYear(first(row, "financialYear", "financial_year"));
        String rowEntityId = clean(first(row, "entity_id", "entityId"));
        String scopedEntityId = clean(entityId);

        if (!scope.clientId().isBlank() && !scopedEntityId.isBlank()) {
            if (!rowClientId.equals(scope.clientId()) && !rowEntityId.equals(scopedEntityId)) {
                return false;
            }
        } else if (!scope.clientId().isBlank()) {
            if (!rowClientId.equals(scope.clientId())) {
                return false;
            }
        } else if (!scopedEntityId.isBlank() && !rowEntityId.equals(scopedEntityId)) {
            return false;
        }

        if (!scope.hasYearFilter()) {
            return true;
        }
        if (!rowClientYearId.isBlank() && scope.clientYearIds().contains(rowClientYearId)) {
            return true;
        }
        return !scope.financialYear().isBlank() && !rowFinancialYear.isBlank() && rowFinancialYear.equals(scope.financialYear());
    }

    private Map<String, Object> booksNormalizedPayload(Map<String, Object> row, String fallbackSource) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("accounting_date", booksText(row.get("accounting_date")));
        payload.put("voucher_type", booksText(row.get("voucher_type")));
        payload.put("voucher_no", booksText(row.get("voucher_no")));
        payload.put("invoice_date", booksText(row.get("invoice_date")));
        payload.put("invoice_no", booksText(row.get("invoice_no")));
        payload.put("party_name", booksText(row.get("party_name")));
        payload.put("party_pan", booksText(row.get("party_pan")).toUpperCase(Locale.ROOT));
        payload.put("party_tan", booksText(row.get("party_tan")).toUpperCase(Locale.ROOT));
        payload.put("party_accounts_classification", booksText(row.get("party_accounts_classification")));
        payload.put("party_head_classification", booksText(row.get("party_head_classification")));
        payload.put("books_ledger_name", booksText(row.get("books_ledger_name")));
        payload.put("expense_accounts_classification", booksText(row.get("expense_accounts_classification")));
        payload.put("expense_head_classification", booksText(row.get("expense_head_classification")));
        payload.put("taxable_value", booksNumber(row.get("taxable_value")));
        payload.put("gst_amount", booksNumber(row.get("gst_amount")));
        payload.put("other", booksNumber(row.get("other")));
        payload.put("total_invoice_amount", booksNumber(row.get("total_invoice_amount")));
        payload.put("tds_payable_amount", booksNumber(row.get("tds_payable_amount")));
        payload.put("tds_receivable_amount", booksNumber(row.get("tds_receivable_amount")));
        payload.put("narration", booksText(row.get("narration")));
        payload.put("data_source", normalizeBooksSource(defaultText(row.get("data_source"), fallbackSource)));
        return payload;
    }

    private List<Map<String, Object>> matchingBooksRows(List<Map<String, Object>> rows, ClientYearScope scope, String entityId, String key) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            if (matchesBooksScope(row, scope, entityId) && buildBooksRecordKey(row).equals(key)) {
                result.add(row);
            }
        }
        return result;
    }

    private Set<String> rowIds(List<Map<String, Object>> rows) {
        Set<String> ids = new LinkedHashSet<>();
        for (Map<String, Object> row : rows) {
            String id = clean(row.get("id"));
            if (!id.isBlank()) {
                ids.add(id);
            }
        }
        return ids;
    }

    private int removeRowsByIds(List<Map<String, Object>> rows, Set<String> rowIds) {
        int before = rows.size();
        rows.removeIf(row -> rowIds.contains(clean(row.get("id"))));
        return before - rows.size();
    }

    private String updatedSortKey(Map<String, Object> row) {
        return defaultText(row.get("updatedAt"), row.get("createdAt"));
    }

    private double booksNumber(Object value) {
        return number(value);
    }

    private String booksText(Object value) {
        return clean(value);
    }

    private void increment(Map<String, Object> counts, String key) {
        counts.put(key, intValue(counts.get(key), 0) + 1);
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> errors(Map<String, Object> result) {
        Object errors = result.get("errors");
        return errors instanceof List<?> ? (List<Map<String, Object>>) errors : new ArrayList<>();
    }

    private int intValue(Object value, int fallback) {
        try {
            return Integer.parseInt(clean(value));
        } catch (NumberFormatException exc) {
            return fallback;
        }
    }

    private Map<String, Object> firstMap(Map<String, Object> payload, String... keys) {
        for (String key : keys) {
            Object value = payload.get(key);
            if (value instanceof Map<?, ?> rawMap) {
                Map<String, Object> result = new LinkedHashMap<>();
                rawMap.forEach((rowKey, rowValue) -> result.put(String.valueOf(rowKey), rowValue));
                return result;
            }
        }
        return Map.of();
    }

    private Map<String, Object> asObjectMap(Object value) {
        if (value instanceof Map<?, ?> rawMap) {
            Map<String, Object> result = new LinkedHashMap<>();
            rawMap.forEach((key, rowValue) -> result.put(String.valueOf(key), normalizeValue(rowValue)));
            return result;
        }
        if (value instanceof String string && !string.isBlank()) {
            Object parsed = parseJson(string);
            if (parsed instanceof Map<?, ?> rawMap) {
                Map<String, Object> result = new LinkedHashMap<>();
                rawMap.forEach((key, rowValue) -> result.put(String.valueOf(key), normalizeValue(rowValue)));
                return result;
            }
        }
        return Map.of();
    }

    private List<Map<String, Object>> mapList(Object value) {
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (Object item : list) {
            if (item instanceof Map<?, ?> rawMap) {
                Map<String, Object> row = new LinkedHashMap<>();
                rawMap.forEach((key, rowValue) -> row.put(String.valueOf(key), rowValue));
                result.add(row);
            }
        }
        return result;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> mapListRef(Map<String, Object> source, String key) {
        Object value = source.get(key);
        if (value instanceof List<?>) {
            return (List<Map<String, Object>>) value;
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        source.put(key, rows);
        return rows;
    }

    private List<Object> objectList(Object value) {
        if (value instanceof List<?> list) {
            return new ArrayList<>(list);
        }
        return List.of();
    }

    private List<String> stringList(Object value) {
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        List<String> result = new ArrayList<>();
        for (Object item : list) {
            result.add(clean(item));
        }
        return result;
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
            if (isMissingStateTable(exc)) {
                return emptyState();
            }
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
            if (isMissingStateTable(exc)) {
                return;
            }
            throw databaseUnavailable(exc);
        }
    }

    private boolean isMissingStateTable(DataAccessException exc) {
        String message = String.valueOf(exc.getMostSpecificCause().getMessage()).toLowerCase(Locale.ROOT);
        return message.contains("compliance_26as_state") && (message.contains("does not exist") || message.contains("not found"));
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
