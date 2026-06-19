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

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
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

    private record ClientYearScope(String clientId, String financialYear, Set<String> clientYearIds, boolean hasYearFilter) {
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
